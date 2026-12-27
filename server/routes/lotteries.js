import { onJoin, stock } from '../engine.js';
import { Router } from 'express';
import { z } from 'zod';

import { AppError } from '../errors.js';
import { clientIp, csrfProtection, requireAuth } from '../auth.js';
import { withTransaction } from '../db.js';
import { writeAudit } from '../audit.js';
import { iso, lotteryBaseView, lotterySummaryView, prizeView } from '../views.js';

const listQuery = z.object({
  status: z.enum(['all', 'open', 'upcoming', 'ended', 'drawn']).default('all'),
  q: z.string().trim().max(120).default(''),
  page: z.coerce.number().int().min(1).max(10000000).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(200),
});

export function parseId(raw) {
  const text = String(raw ?? '');
  if (!/^\d+$/.test(text)) throw new AppError(404, 'not_found', '资源不存在');
  const id = Number(text);
  if (!Number.isSafeInteger(id) || id <= 0) throw new AppError(404, 'not_found', '资源不存在');
  return id;
}

export function createLotteriesRouter({ db }) {
  const router = Router();

  const filtered = `
    WITH public AS (
      SELECT *, CASE WHEN status='drawn' THEN 'drawn'
        WHEN start_at > $now THEN 'upcoming'
        WHEN end_at > $now THEN 'open' ELSE 'ended' END AS phase
      FROM lotteries WHERE status IN ('published', 'drawn')
    ), matches AS (
      SELECT * FROM public WHERE ($status='all' OR phase=$status)
        AND ($q='' OR instr(lower(title), lower($q))
          OR instr(lower(summary), lower($q)) OR instr(lower(description), lower($q)))
    )`;
  const listCount = db.prepare(filtered + ' SELECT count(*) AS total FROM matches');
  const listStmt = db.prepare(filtered + `
    SELECT l.id,l.mode,l.pool,l.game,l.theme,l.rule_hash,l.title,l.summary,l.description,l.status,l.start_at,l.end_at,l.max_participants,l.seed_commitment,l.created_at,l.drawn_at,
      (SELECT COUNT(*) FROM entries e WHERE e.lottery_id = l.id) AS entry_count,
      (SELECT COUNT(*) FROM prizes p WHERE p.lottery_id = l.id) AS prize_count,
      (SELECT COALESCE(SUM(p.quantity), 0) FROM prizes p WHERE p.lottery_id = l.id) AS total_prize_quantity
    FROM matches l
    ORDER BY CASE phase WHEN 'open' THEN 0 WHEN 'upcoming' THEN 1 WHEN 'ended' THEN 2 ELSE 3 END,
      l.created_at DESC, l.id DESC
    LIMIT $limit OFFSET $offset
  `);
  const getLottery = db.prepare('SELECT * FROM lotteries WHERE id = ?');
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
  const getMyEntry = db.prepare(
    'SELECT id, joined_at FROM entries WHERE lottery_id = ? AND user_id = ?',
  );
  const getMyWins = db.prepare(`
    SELECT w.prize_id, w.rank, w.drawn_at, p.kind,p.name AS prize_name, p.description AS prize_description
    FROM winners w
    JOIN prizes p ON p.id = w.prize_id
    WHERE w.lottery_id = ? AND w.user_id = ?
    ORDER BY p.sort_order, p.id, w.rank
  `);
  const getEntry = db.prepare('SELECT id FROM entries WHERE lottery_id = ? AND user_id = ?');
  const positionForJoin = db.prepare(
    'SELECT coalesce(max(position),0) n FROM entries WHERE lottery_id=?',
  );
  const insertEntry = db.prepare(
    'INSERT INTO entries (lottery_id, user_id, joined_at,position) VALUES (?, ?, ?,?)',
  );
  const getEntryById = db.prepare('SELECT id, lottery_id, joined_at FROM entries WHERE id = ?');

  router.get('/', (req, res, next) => {
    try {
      const { status, q, page, pageSize } = listQuery.parse(req.query);
      const params = { status, q, now: req.now };
      const { total } = listCount.get(params);
      const rows = listStmt.all({ ...params, limit: pageSize, offset: (page - 1) * pageSize });
      const items = rows.map((row) =>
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
      res.json({ items, total, page, pageSize });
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

      const prizes = stock(db, id);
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
        if (lottery.status === 'drawn' || lottery.mode === 'instant') {
          myWins = getMyWins.all(id, req.user.id).map((win) => ({
            prizeId: win.prize_id,
            prizeName: win.prize_name,
            prizeDescription: win.prize_description,
            rank: win.rank,
            drawnAt: iso(win.drawn_at),
            kind: win.kind,
            downloadUrl: win.kind === 'file' ? `/api/prizes/${win.prize_id}/file` : null,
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
        result: !myEntry
          ? null
          : myWins.length
            ? 'won'
            : lottery.mode === 'instant' || lottery.status === 'drawn'
              ? 'lost'
              : 'pending',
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
        const previous = getEntry.get(id, req.user.id);
        if (lottery.mode === 'instant' && previous) return getEntryById.get(previous.id);
        if (lottery.status !== 'published') {
          throw new AppError(409, 'invalid_state', '该抽奖当前不可参与');
        }
        if (now < lottery.start_at) throw new AppError(409, 'not_started', '抽奖尚未开始');
        if (now >= lottery.end_at) throw new AppError(409, 'ended', '抽奖已结束');

        if (previous) {
          throw new AppError(409, 'already_joined', '你已经参与过这场抽奖');
        }
        const count = positionForJoin.get(id).n;

        if (lottery.max_participants !== null) {
          if ((lottery.mode === 'manual' ? countEntries.get(id).n : count) >= lottery.max_participants) {
            throw new AppError(409, 'full', '参与人数已满');
          }
        }

        const result = insertEntry.run(id, req.user.id, now, count + 1);
        const entryId = Number(result.lastInsertRowid);

        onJoin(db, lottery, { id: entryId, user_id: req.user.id }, count + 1, now);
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

      const current = getLottery.get(id);
      const win = getMyWins.get(id, req.user.id);
      res.json({
        result: win
          ? 'won'
          : current.mode === 'instant' || current.status === 'drawn'
            ? 'lost'
            : 'pending',
        prizeId: win?.prize_id ?? null,
        entry: { id: entry.id, lotteryId: entry.lottery_id, joinedAt: iso(entry.joined_at) },
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
