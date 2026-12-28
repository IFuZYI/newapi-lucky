import { Router } from 'express';
import { csrfProtection, requireAdmin, requireAuth } from '../auth.js';
import { iso } from '../views.js';
import { registerLotteries } from './admin/lotteries.js';
import { registerPrizes } from './admin/prizes.js';
import { registerResults } from './admin/results.js';
import { registerReports } from './admin/reports.js';

export function createAdminRouter({ db, config }) {
  const router = Router();
  router.use(requireAuth, requireAdmin, csrfProtection);

  const getLottery = db.prepare('SELECT * FROM lotteries WHERE id = ?');
  const listPrizes = db.prepare(
    'SELECT * FROM prizes WHERE lottery_id = ? ORDER BY sort_order, id',
  );
  const countEntries = db.prepare('SELECT COUNT(*) AS n FROM entries WHERE lottery_id = ?');
  const listWinnersFlat = db.prepare(`
    SELECT w.prize_id, w.rank, w.drawn_at, w.entry_id, w.user_id,
           u.username, u.email, u.display_name, p.name AS prize_name, p.sort_order
    FROM winners w
    JOIN users u ON u.id = w.user_id
    JOIN prizes p ON p.id = w.prize_id
    WHERE w.lottery_id = ?
    ORDER BY p.sort_order, p.id, w.rank
  `);
  const mapWinnersFlat = (rows) =>
    rows.map((row) => ({
      prizeId: row.prize_id,
      prizeName: row.prize_name,
      rank: row.rank,
      entryId: row.entry_id,
      userId: row.user_id,
      username: row.username,
      email: row.email,
      displayName: row.display_name || row.username,
      drawnAt: iso(row.drawn_at),
    }));

  const context = {
    db,
    config,
    getLottery,
    listPrizes,
    countEntries,
    listWinnersFlat,
    mapWinnersFlat,
  };
  registerLotteries(router, context);
  registerPrizes(router, context);
  registerResults(router, context);
  registerReports(router, context);
  return router;
}
