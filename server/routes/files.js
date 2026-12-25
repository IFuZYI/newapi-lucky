import { Router } from 'express';
import { AppError } from '../errors.js';
import { clientIp, requireAuth } from '../auth.js';
import { writeAudit } from '../audit.js';
import { sendPrizeFile } from '../files.js';
import { parseId } from './lotteries.js';

export function createFilesRouter({ db, config }) {
  const router = Router();

  const getPrize = db.prepare(`
    SELECT p.*, l.status AS lottery_status
    FROM prizes p
    JOIN lotteries l ON l.id = p.lottery_id
    WHERE p.id = ?
  `);
  const isWinner = db.prepare('SELECT 1 AS ok FROM winners WHERE prize_id = ? AND user_id = ?');

  router.get('/prizes/:id/file', requireAuth, (req, res, next) => {
    try {
      const id = parseId(req.params.id);
      const prize = getPrize.get(id);
      if (!prize) throw new AppError(404, 'not_found', '奖品不存在');

      const allowed = Boolean(req.user.is_admin) || Boolean(isWinner.get(id, req.user.id));
      if (!allowed) throw new AppError(403, 'forbidden', '仅中奖者或管理员可以查看该奖品');

      const inline = req.query.inline === '1' && req.query.download !== '1';
      writeAudit(db, {
        actorUserId: req.user.id,
        action: 'prize.download',
        targetType: 'prize',
        targetId: id,
        detail: { lotteryId: prize.lottery_id, inline },
        ip: clientIp(req),
        now: req.now,
      });
      sendPrizeFile(res, prize, config, { inline });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
