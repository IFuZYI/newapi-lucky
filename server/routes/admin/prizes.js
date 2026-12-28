import multer from 'multer';
import { z } from 'zod';
import { AppError } from '../../errors.js';
import { clientIp } from '../../auth.js';
import { withTransaction } from '../../db.js';
import { writeAudit } from '../../audit.js';
import { fields, saveReward, addInventory } from '../../rewards.js';
import { createPrizeUpload, deleteUploadedFile, describeUpload } from '../../files.js';
import { prizeView } from '../../views.js';
import { parseId } from '../lotteries.js';
import { parseOrThrow } from './common.js';

const prizeFields = z.object({
  ...fields,
  name: z.string().trim().min(1, '请输入奖品名称').max(120, '奖品名称过长'),
  description: z.string().max(2000, '奖品描述过长'),
  quantity: z.coerce.number().int().min(1, '奖品数量至少为 1').max(10000, '奖品数量过大'),
  sortOrder: z.coerce.number().int().min(0, '排序不能为负').max(100000, '排序过大'),
});
const prizeCreateSchema = prizeFields.extend({
  kind: z.enum(['file', 'text', 'link', 'code']).default('file'),
  description: prizeFields.shape.description.default(''),
  sortOrder: prizeFields.shape.sortOrder.default(0),
});
const prizePatchSchema = prizeFields.partial();

export function registerPrizes(router, { db, config, getLottery }) {
  const receivePrize = createPrizeUpload(config);
  addInventory(
    router,
    db,
    multer({
      storage: multer.memoryStorage(),
      limits: { fileSize: Math.min(config.maxUploadBytes, 3600000), files: 1, fields: 4, parts: 6 },
    }),
  );
  const getPrize = db.prepare('SELECT * FROM prizes WHERE id = ?');
  const countPrizes = db.prepare('SELECT COUNT(*) AS n FROM prizes WHERE lottery_id = ?');
  const insertPrize = db.prepare(
    `INSERT INTO prizes (lottery_id, name, description, quantity, sort_order, file_key, file_name, file_size, file_mime, file_sha256, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const updatePrize = db.prepare(
    `UPDATE prizes SET name = ?, description = ?, quantity = ?, sort_order = ?,
       file_key = ?, file_name = ?, file_size = ?, file_mime = ?, file_sha256 = ?
     WHERE id = ?`,
  );
  const deletePrize = db.prepare('DELETE FROM prizes WHERE id = ?');
  router.post('/lotteries/:id/prizes', receivePrize, (req, res, next) => {
    try {
      const id = parseId(req.params.id);
      const lottery = getLottery.get(id);
      if (!lottery) throw new AppError(404, 'not_found', '抽奖不存在');
      if (lottery.status !== 'draft') {
        throw new AppError(409, 'invalid_state', '只有草稿状态的抽奖可以添加奖品');
      }
      if (countPrizes.get(id).n >= config.maxPrizesPerLottery) {
        throw new AppError(
          409,
          'too_many_prizes',
          `每场抽奖最多 ${config.maxPrizesPerLottery} 个奖品`,
        );
      }
      const parsed = parseOrThrow(prizeCreateSchema, req.body ?? {});
      if (parsed.kind === 'file' && !req.file)
        throw new AppError(400, 'file_required', '请选择奖品文件');
      if (req.file && parsed.kind !== 'file')
        throw new AppError(400, 'invalid_file', '此类型不支持附件');
      const saved = req.file ? describeUpload(req.file) : null;
      const now = req.now;
      let prize;
      withTransaction(db, () => {
        const inserted = insertPrize.run(
          id,
          parsed.name,
          parsed.description,
          parsed.quantity,
          parsed.sortOrder,
          saved?.fileKey ?? null,
          saved?.fileName ?? null,
          saved?.fileSize ?? null,
          saved?.fileMime ?? null,
          saved?.fileSha256 ?? null,
          now,
        );
        const prizeId = Number(inserted.lastInsertRowid);
        saveReward(db, prizeId, parsed.kind, parsed);
        writeAudit(db, {
          actorUserId: req.user.id,
          action: 'prize.create',
          targetType: 'prize',
          targetId: prizeId,
          detail: { lotteryId: id, name: parsed.name, quantity: parsed.quantity },
          ip: clientIp(req),
          now,
        });
        prize = getPrize.get(prizeId);
      });
      if (saved) req.file.committed = true;
      res.status(201).json({ prize: prizeView(prize, { admin: true }) });
    } catch (error) {
      next(error);
    }
  });

  router.patch('/prizes/:id', receivePrize, (req, res, next) => {
    try {
      const id = parseId(req.params.id);
      const prize = getPrize.get(id);
      if (!prize) throw new AppError(404, 'not_found', '奖品不存在');
      const lottery = getLottery.get(prize.lottery_id);
      if (!lottery) throw new AppError(404, 'not_found', '抽奖不存在');
      if (lottery.status !== 'draft') {
        throw new AppError(409, 'invalid_state', '只有草稿状态的抽奖可以修改奖品');
      }
      const parsed = parseOrThrow(prizePatchSchema, req.body ?? {});
      if (Object.keys(parsed).length === 0 && !req.file) {
        throw new AppError(400, 'validation_error', '没有需要更新的内容');
      }

      if (req.file && prize.kind !== 'file')
        throw new AppError(400, 'invalid_file', '此类型不支持附件');
      const saved = req.file ? describeUpload(req.file) : null;
      const next = {
        name: parsed.name ?? prize.name,
        description: parsed.description ?? prize.description,
        quantity: parsed.quantity ?? prize.quantity,
        sortOrder: parsed.sortOrder ?? prize.sort_order,
        fileKey: saved ? saved.fileKey : prize.file_key,
        fileName: saved ? saved.fileName : prize.file_name,
        fileSize: saved ? saved.fileSize : prize.file_size,
        fileMime: saved ? saved.fileMime : prize.file_mime,
        fileSha256: saved ? saved.fileSha256 : prize.file_sha256,
      };
      const now = req.now;
      withTransaction(db, () => {
        saveReward(db, id, prize.kind, parsed);
        updatePrize.run(
          next.name,
          next.description,
          next.quantity,
          next.sortOrder,
          next.fileKey,
          next.fileName,
          next.fileSize,
          next.fileMime,
          next.fileSha256,
          id,
        );
        writeAudit(db, {
          actorUserId: req.user.id,
          action: 'prize.update',
          targetType: 'prize',
          targetId: id,
          detail: {
            lotteryId: lottery.id,
            fields: Object.keys(parsed),
            replacedFile: Boolean(saved),
          },
          ip: clientIp(req),
          now,
        });
      });
      if (saved) req.file.committed = true;
      if (saved) deleteUploadedFile(config, prize.file_key);
      res.json({ prize: prizeView(getPrize.get(id), { admin: true }) });
    } catch (error) {
      next(error);
    }
  });

  router.delete('/prizes/:id', (req, res, next) => {
    try {
      const id = parseId(req.params.id);
      const prize = getPrize.get(id);
      if (!prize) throw new AppError(404, 'not_found', '奖品不存在');
      const lottery = getLottery.get(prize.lottery_id);
      if (!lottery) throw new AppError(404, 'not_found', '抽奖不存在');
      if (lottery.status !== 'draft') {
        throw new AppError(409, 'invalid_state', '只有草稿状态的抽奖可以删除奖品');
      }
      const now = req.now;
      withTransaction(db, () => {
        deletePrize.run(id);
        writeAudit(db, {
          actorUserId: req.user.id,
          action: 'prize.delete',
          targetType: 'prize',
          targetId: id,
          detail: { lotteryId: lottery.id, name: prize.name },
          ip: clientIp(req),
          now,
        });
      });
      deleteUploadedFile(config, prize.file_key);
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });
}
