import { z } from 'zod';
import { AppError } from '../../errors.js';
import { clientIp } from '../../auth.js';
import { withTransaction } from '../../db.js';
import { writeAudit } from '../../audit.js';
import { finish } from '../../engine.js';
import { iso, lotteryBaseView } from '../../views.js';
import { parseId } from '../lotteries.js';
import { parseOrThrow, pageParams } from './common.js';

const drawSchema = z.object({
  force: z.boolean().optional().default(false),
});

function csvEscape(value) {
  const text = value === null || value === undefined ? '' : String(value);
  // Guard against spreadsheet formula injection for user-controlled cells.
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

function toCsv(header, rows) {
  const lines = [header, ...rows].map((cols) => cols.map(csvEscape).join(','));
  return `\ufeff${lines.join('\r\n')}\r\n`;
}

export function registerResults(
  router,
  { db, getLottery, countEntries, listWinnersFlat, mapWinnersFlat },
) {
  router.post(['/lotteries/:id/draw', '/lotteries/:id/finish'], (req, res, next) => {
    try {
      const id = parseId(req.params.id);
      const parsed = parseOrThrow(drawSchema, req.body ?? {});
      const now = req.now;

      const proof = withTransaction(db, () => {
        const lottery = getLottery.get(id);
        if (!lottery) throw new AppError(404, 'not_found', '抽奖不存在');
        if (lottery.status === 'drawn') throw new AppError(409, 'already_drawn', '该抽奖已经开奖');
        if (lottery.status !== 'published') {
          throw new AppError(409, 'invalid_state', '只有已发布的抽奖可以开奖');
        }
        if (now < lottery.end_at && ['timed', 'full'].includes(lottery.mode)) {
          throw new AppError(409, 'not_ended', '该活动将在截止或满足开奖条件后自动开奖');
        }
        if (now < lottery.end_at && !parsed.force) {
          throw new AppError(409, 'not_ended', '抽奖尚未结束，如需提前开奖请确认强制开奖');
        }

        if ((lottery.mode === 'instant') !== req.path.endsWith('/finish'))
          throw new AppError(409, 'invalid_state', '开奖方式不符');
        return finish(db, lottery, now, req.user.id, parsed.force, clientIp(req));
      });

      const lottery = getLottery.get(id);
      const winners = mapWinnersFlat(listWinnersFlat.all(id));
      res.json({
        lottery: {
          ...lotteryBaseView(lottery, now),
          entryCount: countEntries.get(id).n,
          seed: lottery.seed,
        },
        proof,
        winners,
      });
    } catch (error) {
      next(error);
    }
  });

  router.get('/lotteries/:id/participants', (req, res, next) => {
    try {
      const id = parseId(req.params.id);
      const lottery = getLottery.get(id);
      if (!lottery) throw new AppError(404, 'not_found', '抽奖不存在');
      const { page, pageSize, offset } = pageParams(req.query);
      const q = req.query.q ? String(req.query.q).trim() : '';
      const params = [id];
      let whereExtra = '';
      if (q) {
        whereExtra = 'AND (u.username LIKE ? OR u.email LIKE ? OR u.display_name LIKE ?)';
        params.push(`%${q}%`, `%${q}%`, `%${q}%`);
      }

      const total = db
        .prepare(
          `SELECT COUNT(*) AS n FROM entries e JOIN users u ON u.id = e.user_id
           WHERE e.lottery_id = ? ${whereExtra}`,
        )
        .get(...params).n;
      const rows = db
        .prepare(
          `SELECT e.id AS entry_id, e.user_id, e.joined_at, u.username, u.email, u.display_name,
                  w.prize_id, w.rank, p.name AS prize_name
           FROM entries e
           JOIN users u ON u.id = e.user_id
           LEFT JOIN winners w ON w.entry_id = e.id
           LEFT JOIN prizes p ON p.id = w.prize_id
           WHERE e.lottery_id = ? ${whereExtra}
           ORDER BY e.joined_at ASC, e.id ASC
           LIMIT ? OFFSET ?`,
        )
        .all(...params, pageSize, offset);

      res.json({
        items: rows.map((row) => ({
          entryId: row.entry_id,
          userId: row.user_id,
          username: row.username,
          email: row.email,
          displayName: row.display_name || row.username,
          joinedAt: iso(row.joined_at),
          winner: row.prize_id
            ? { prizeId: row.prize_id, prizeName: row.prize_name, rank: row.rank }
            : null,
        })),
        total,
        page,
        pageSize,
      });
    } catch (error) {
      next(error);
    }
  });

  router.get('/lotteries/:id/export', (req, res, next) => {
    try {
      const id = parseId(req.params.id);
      const lottery = getLottery.get(id);
      if (!lottery) throw new AppError(404, 'not_found', '抽奖不存在');
      const type = String(req.query.type || '');
      if (!['participants', 'winners'].includes(type)) {
        throw new AppError(400, 'validation_error', '导出类型无效');
      }

      let csv;
      if (type === 'participants') {
        const rows = db
          .prepare(
            `SELECT u.username, u.email, u.display_name, e.joined_at, w.prize_id, p.name AS prize_name
             FROM entries e
             JOIN users u ON u.id = e.user_id
             LEFT JOIN winners w ON w.entry_id = e.id
             LEFT JOIN prizes p ON p.id = w.prize_id
             WHERE e.lottery_id = ?
             ORDER BY e.joined_at ASC, e.id ASC`,
          )
          .all(id);
        csv = toCsv(
          ['用户名', '邮箱', '显示名', '参与时间', '是否中奖', '奖品'],
          rows.map((row) => [
            row.username,
            row.email,
            row.display_name,
            iso(row.joined_at),
            row.prize_id
              ? '是'
              : lottery.status === 'cancelled'
                ? '已取消'
                : lottery.status === 'drawn' || lottery.mode === 'instant'
                  ? '否'
                  : '待开奖',
            row.prize_name || '',
          ]),
        );
      } else {
        const rows = db
          .prepare(
            `SELECT u.username, u.email, u.display_name, p.name AS prize_name, w.rank, w.drawn_at
             FROM winners w
             JOIN users u ON u.id = w.user_id
             JOIN prizes p ON p.id = w.prize_id
             WHERE w.lottery_id = ?
             ORDER BY p.sort_order, p.id, w.rank`,
          )
          .all(id);
        csv = toCsv(
          ['用户名', '邮箱', '显示名', '奖品', '序号', '开奖时间'],
          rows.map((row) => [
            row.username,
            row.email,
            row.display_name,
            row.prize_name,
            row.rank,
            iso(row.drawn_at),
          ]),
        );
      }

      writeAudit(db, {
        actorUserId: req.user.id,
        action: 'lottery.export',
        targetType: 'lottery',
        targetId: id,
        detail: { type },
        ip: clientIp(req),
        now: req.now,
      });
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename*=UTF-8''${encodeURIComponent(`lottery-${id}-${type}.csv`)}`,
      );
      res.send(csv);
    } catch (error) {
      next(error);
    }
  });
}
