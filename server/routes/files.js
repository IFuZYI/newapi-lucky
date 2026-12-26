import { claim } from '../rewards.js';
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
  const isWinner = db.prepare('SELECT id FROM winners WHERE prize_id = ? AND user_id = ?');

  router.get('/prizes/:id/content', requireAuth, (req, res) => {
    const id = parseId(req.params.id),
      p = getPrize.get(id);
    if (!p) throw new AppError(404, 'not_found', '奖品不存在');
    const uid = req.user.is_admin && req.query.userId ? parseId(req.query.userId) : req.user.id;
    const w = isWinner.get(id, uid);
    if (!w && !req.user.is_admin) throw new AppError(403, 'forbidden', '仅中奖者或管理员可查看');
    const content =
      p.kind === 'code'
        ? w
          ? db.prepare('SELECT code FROM prize_codes WHERE winner_id=?').get(w.id)?.code
          : null
        : db.prepare('SELECT content FROM prize_contents WHERE prize_id=?').get(id)?.content;
    if (p.kind !== 'file' && !content) throw new AppError(404, 'not_found', '尚未分配');
    if (uid === req.user.id && p.kind !== 'file') claim(db, w, req.now);
    writeAudit(db, {
      actorUserId: req.user.id,
      action: 'prize.view',
      targetType: 'prize',
      targetId: id,
      now: req.now,
    });
    res.json({
      kind: p.kind,
      content,
      downloadUrl: p.kind === 'file' ? `/api/prizes/${id}/file` : null,
    });
  });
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
      if (prize.kind !== 'file') throw new AppError(404, 'not_found', '非文件奖品');
      sendPrizeFile(res, prize, config, { inline });
      claim(db, isWinner.get(id, req.user.id), req.now);
    } catch (error) {
      next(error);
    }
  });

  return router;
}
