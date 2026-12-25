import { Router } from 'express';
import { AppError } from '../errors.js';
import { clientIp, csrfProtection, requireAuth } from '../auth.js';
import { withTransaction } from '../db.js';
import { writeAudit } from '../audit.js';
import { iso, lotteryBaseView, lotterySummaryView, prizeView } from '../views.js';

export function parseId(raw) {
  const text = String(raw ?? '');
  if (!/^\d+$/.test(text)) throw new AppError(404, 'not_found', '资源不存在');
  const id = Number(text);
  if (!Number.isSafeInteger(id) || id <= 0) throw new AppError(404, 'not_found', '资源不存在');
  return id;
}

export function createLotteriesRouter({ db }) {
  const router = Router();

  const listStmt = db.prepare(`
    SELECT l.*,
      (SELECT COUNT(*) FROM entries e WHERE e.lottery_id = l.id) AS entry_count,
      (SELECT COUNT(*) FROM prizes p WHERE p.lottery_id = l.id) AS prize_count,
      (SELECT COALESCE(SUM(p.quantity), 0) FROM prizes p WHERE p.lottery_id = l.id) AS total_prize_quantity
    FROM lotteries l
    WHERE l.status IN ('published', 'drawn')
    ORDER BY l.created_at DESC, l.id DESC
    LIMIT 200
  `);
  const getLottery = db.prepare('SELECT * FROM lotteries WHERE id = ?');
  const listPrizes = db.prepare('SELECT * FROM prizes WHERE lottery_id = ? ORDER BY sort_order, id');
  const countEntries = db.prepare('SELECT COUNT(*) AS n FROM entries WHERE lottery_id = ?');
  const listPublicWinners = db.prepare(`
    SELECT w.prize_id, w.entry_id, w.rank, p.name AS prize_name, p.sort_order,
           u.username, u.display_name
    FROM winners w
    JOIN prizes p ON p.id = w.prize_id
    JOIN users u ON u.id = w.user_id
    WHERE w.lottery_id = ?
    ORDER BY p.sort_order, p.id, w.rank
  `);
  const getMyEntry = db.prepare('SELECT id, joined_at FROM entries WHERE lottery_id = ? AND user_id = ?');
  const getMyWins = db.prepare(`
    SELECT w.prize_id, w.rank, w.drawn_at, p.name AS prize_name, p.description AS prize_description
    FROM winners w
    JOIN prizes p ON p.id = w.prize_id
    WHERE w.lottery_id = ? AND w.user_id = ?
    ORDER BY p.sort_order, p.id, w.rank
  `);
  const getEntry = db.prepare('SELECT id FROM entries WHERE lottery_id = ? AND user_id = ?');
  const countEntriesForJoin = db.prepare('SELECT COUNT(*) AS n FROM entries WHERE lottery_id = ?');
  const insertEntry = db.prepare('INSERT INTO entries (lottery_id, user_id, joined_at) VALUES (?, ?, ?)');
  const getEntryById = db.prepare('SELECT id, lottery_id, joined_at FROM entries WHERE id = ?');

  router.get('/', (req, res, next) => {
    try {
      const allowed = new Set(['all', 'open', 'upcoming', 'ended', 'drawn']);
      const statusFilter = req.query.status ? String(req.query.status) : 'all';
      if (!allowed.has(statusFilter)) {
        throw new AppError(400, 'validation_error', '无效的状态筛选');
      }

      let items = listStmt.all().map((row) =>
        lotterySummaryView(
          row,
          {
            entryCount: row.entry_count,
            prizeCount: row.prize_count,
            totalPrizeQuantity: row.total_prize_quantity,
          },
          req.now,
        ),
      );
      if (statusFilter !== 'all') items = items.filter((item) => item.phase === statusFilter);

      const priority = { open: 0, upcoming: 1, ended: 2, drawn: 3 };
      items.sort((a, b) => {
        const diff = (priority[a.phase] ?? 9) - (priority[b.phase] ?? 9);
        if (diff !== 0) return diff;
        return Date.parse(b.createdAt) - Date.parse(a.createdAt);
      });

      res.json({ items });
    } catch (error) {
      next(error);
    }
  });

  router.get('/:id', (req, res, next) => {
    try {
      const id = parseId(req.params.id);
      const lottery = getLottery.get(id);
      if (!lottery || !['published', 'drawn'].includes(lottery.status)) {
        throw new AppError(404, 'not_found', '抽奖不存在');
      }

      const prizes = listPrizes.all(id);
      const entryCount = countEntries.get(id).n;

      const grouped = [];
      if (lottery.status === 'drawn') {
        for (const row of listPublicWinners.all(id)) {
          let group = grouped.find((item) => item.prizeId === row.prize_id);
          if (!group) {
            group = { prizeId: row.prize_id, prizeName: row.prize_name, winners: [] };
            grouped.push(group);
          }
          group.winners.push({
            entryId: row.entry_id,
            username: row.username,
            displayName: row.display_name || row.username,
            rank: row.rank,
          });
        }
      }

      let myEntry = null;
      let myWins = [];
      if (req.user) {
        const entry = getMyEntry.get(id, req.user.id);
        if (entry) myEntry = { id: entry.id, joinedAt: iso(entry.joined_at) };
        if (lottery.status === 'drawn') {
          myWins = getMyWins.all(id, req.user.id).map((win) => ({
            prizeId: win.prize_id,
            prizeName: win.prize_name,
            prizeDescription: win.prize_description,
            rank: win.rank,
            drawnAt: iso(win.drawn_at),
            downloadUrl: `/api/prizes/${win.prize_id}/file`,
          }));
        }
      }

      res.json({
        ...lotteryBaseView(lottery, req.now),
        entryCount,
        prizes: prizes.map((prize) => prizeView(prize)),
        winners: grouped,
        proof: lottery.proof_json ? JSON.parse(lottery.proof_json) : null,
        seed: lottery.status === 'drawn' ? lottery.seed : null,
        myEntry,
        myWins,
      });
    } catch (error) {
      next(error);
    }
  });

  router.post('/:id/join', requireAuth, csrfProtection, (req, res, next) => {
    try {
      const id = parseId(req.params.id);
      const now = req.now;
      const entry = withTransaction(db, () => {
        const lottery = getLottery.get(id);
        if (!lottery) throw new AppError(404, 'not_found', '抽奖不存在');
        if (lottery.status !== 'published') {
          throw new AppError(409, 'invalid_state', '该抽奖当前不可参与');
        }
        if (now < lottery.start_at) throw new AppError(409, 'not_started', '抽奖尚未开始');
        if (now >= lottery.end_at) throw new AppError(409, 'ended', '抽奖已结束');

        if (getEntry.get(id, req.user.id)) {
          throw new AppError(409, 'already_joined', '你已经参与过这场抽奖');
        }
        if (lottery.max_participants !== null) {
          const count = countEntriesForJoin.get(id).n;
          if (count >= lottery.max_participants) {
            throw new AppError(409, 'full', '参与人数已满');
          }
        }

        const result = insertEntry.run(id, req.user.id, now);
        const entryId = Number(result.lastInsertRowid);
        writeAudit(db, {
          actorUserId: req.user.id,
          action: 'lottery.join',
          targetType: 'lottery',
          targetId: id,
          detail: { entryId },
          ip: clientIp(req),
          now,
        });
        return getEntryById.get(entryId);
      });

      res.json({
        entry: { id: entry.id, lotteryId: entry.lottery_id, joinedAt: iso(entry.joined_at) },
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
