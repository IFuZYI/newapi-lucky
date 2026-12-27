import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { AppError } from '../errors.js';
import { clientIp, csrfProtection, requireAdmin, requireAuth } from '../auth.js';
import { withTransaction } from '../db.js';
import { writeAudit } from '../audit.js';
import { commitmentOf, createSeed } from '../draw.js';
import { finish, stock, publishRules } from '../engine.js';
import { fields, saveReward, addInventory } from '../rewards.js';
import { themeExists } from '../themes.js';
import { deleteUploadedFile, saveBufferToUpload } from '../files.js';
import { iso, lotteryBaseView, prizeView } from '../views.js';
import { parseId } from './lotteries.js';

function parseOrThrow(schema, data) {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw new AppError(400, 'validation_error', result.error.issues[0]?.message || '参数校验失败');
  }
  return result.data;
}

const MIN_TIMESTAMP = Date.UTC(2000, 0, 1);
const MAX_TIMESTAMP = Date.UTC(2100, 0, 1);

const dateValue = z
  .union([z.number(), z.string()])
  .transform((value) => (typeof value === 'number' ? value : Date.parse(value)))
  .refine(
    (value) => Number.isFinite(value) && value >= MIN_TIMESTAMP && value <= MAX_TIMESTAMP,
    '时间格式无效或超出范围',
  );

const options = {
  mode: z.enum(['manual', 'timed', 'full', 'instant']).optional(),
  pool: z.enum(['fixed', 'probability']).optional(),
  game: z.enum(['classic', 'wheel', 'grid', 'scratch', 'cards', 'box']).optional(),
  theme: z.string().max(50).nullable().optional(),
};
function setOptions(db, id, data) {
  if (data.theme && !themeExists(db, data.theme)) throw new AppError(400, 'theme', '主题不存在');
  db.prepare(
    'UPDATE lotteries SET mode=coalesce(?,mode),pool=coalesce(?,pool),game=coalesce(?,game),theme=CASE WHEN ? THEN ? ELSE theme END WHERE id=?',
  ).run(
    data.mode ?? null,
    data.pool ?? null,
    data.game ?? null,
    Number(data.theme !== undefined),
    data.theme || null,
    id,
  );
}
const createLotterySchema = z.object({
  ...options,
  title: z.string().trim().min(1, '请输入抽奖标题').max(120, '标题不能超过 120 个字符'),
  summary: z.string().trim().max(200, '简要描述过长').optional().default(''),
  description: z.string().max(5000, '描述过长').optional().default(''),
  rules: z.string().max(5000, '规则过长').optional().default(''),
  startAt: dateValue,
  endAt: dateValue,
  maxParticipants: z
    .number()
    .int()
    .min(1, '人数上限至少为 1')
    .max(1_000_000, '人数上限过大')
    .nullable()
    .optional()
    .default(null),
});

const patchLotterySchema = z.object({
  ...options,
  title: z.string().trim().min(1, '请输入抽奖标题').max(120, '标题不能超过 120 个字符').optional(),
  summary: z.string().trim().max(200, '简要描述过长').optional(),
  description: z.string().max(5000, '描述过长').optional(),
  rules: z.string().max(5000, '规则过长').optional(),
  startAt: dateValue.optional(),
  endAt: dateValue.optional(),
  maxParticipants: z
    .number()
    .int()
    .min(1, '人数上限至少为 1')
    .max(1_000_000, '人数上限过大')
    .nullable()
    .optional(),
});

const prizeCreateSchema = z.object({
  ...fields,
  kind: z.enum(['file', 'text', 'link', 'code']).default('file'),
  name: z.string().trim().min(1, '请输入奖品名称').max(120, '奖品名称过长'),
  description: z.string().max(2000, '奖品描述过长').optional().default(''),
  quantity: z.coerce.number().int().min(1, '奖品数量至少为 1').max(10000, '奖品数量过大'),
  sortOrder: z.coerce
    .number()
    .int()
    .min(0, '排序不能为负')
    .max(100000, '排序过大')
    .optional()
    .default(0),
});

const prizePatchSchema = z.object({
  ...fields,
  name: z.string().trim().min(1, '请输入奖品名称').max(120, '奖品名称过长').optional(),
  description: z.string().max(2000, '奖品描述过长').optional(),
  quantity: z.coerce.number().int().min(1, '奖品数量至少为 1').max(10000, '奖品数量过大').optional(),
  sortOrder: z.coerce.number().int().min(0, '排序不能为负').max(100000, '排序过大').optional(),
});

const drawSchema = z.object({
  force: z.boolean().optional().default(false),
});

function pageParams(query) {
  const page = Math.max(1, Number.parseInt(String(query.page ?? ''), 10) || 1);
  const pageSize = Math.min(100, Math.max(1, Number.parseInt(String(query.pageSize ?? ''), 10) || 20));
  return { page, pageSize, offset: (page - 1) * pageSize };
}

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

export function createAdminRouter({ db, config }) {
  const router = Router();
  router.use(requireAuth, requireAdmin, csrfProtection);

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: config.maxUploadBytes, files: 1 },
  });

  const getLottery = db.prepare('SELECT * FROM lotteries WHERE id = ?');
  const getPrize = db.prepare('SELECT * FROM prizes WHERE id = ?');
  const listPrizes = db.prepare('SELECT * FROM prizes WHERE lottery_id = ? ORDER BY sort_order, id');
  const countPrizes = db.prepare('SELECT COUNT(*) AS n FROM prizes WHERE lottery_id = ?');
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
  addInventory(router, db, upload);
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
  const insertLottery = db.prepare(
    `INSERT INTO lotteries (title, summary, description, rules, status, start_at, end_at, max_participants, seed, seed_commitment, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const updateLotteryFields = db.prepare(
    `UPDATE lotteries SET title = ?, summary = ?, description = ?, rules = ?, start_at = ?, end_at = ?, max_participants = ?, updated_at = ?
     WHERE id = ?`,
  );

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

  const mapAudit = (row) => ({
    id: row.id,
    action: row.action,
    actorUserId: row.actor_user_id,
    actorUsername: row.actor_username || null,
    targetType: row.target_type,
    targetId: row.target_id,
    detail: row.detail_json ? JSON.parse(row.detail_json) : null,
    ip: row.ip,
    createdAt: iso(row.created_at),
  });

  router.get('/stats', (req, res, next) => {
    try {
      const count = (table) => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
      const storage = db.prepare('SELECT COALESCE(SUM(file_size), 0) AS n FROM prizes').get().n;
      const recentAudit = db
        .prepare(
          `SELECT a.*, u.username AS actor_username
           FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_user_id
           ORDER BY a.id DESC LIMIT 10`,
        )
        .all()
        .map(mapAudit);
      res.json({
        users: count('users'),
        lotteries: count('lotteries'),
        entries: count('entries'),
        winners: count('winners'),
        storageBytes: Number(storage),
        pending: db.prepare("SELECT count(*) n FROM lotteries WHERE status='published'").get().n,
        inventory: db
          .prepare('SELECT coalesce(sum(quantity),0)-(SELECT count(*) FROM winners) n FROM prizes')
          .get().n,
        trend: db
          .prepare(
            "SELECT date(joined_at/1000,'unixepoch') day,count(*) n FROM entries WHERE joined_at>=? GROUP BY day ORDER BY day",
          )
          .all(req.now - 7 * 86400000),
        recentAudit,
      });
    } catch (error) {
      next(error);
    }
  });

  router.get('/lotteries', (req, res, next) => {
    try {
      const where = [];
      const params = [];
      const status = req.query.status ? String(req.query.status) : '';
      if (status) {
        if (!['draft', 'published', 'drawn', 'cancelled'].includes(status)) {
          throw new AppError(400, 'validation_error', '无效的状态筛选');
        }
        where.push('l.status = ?');
        params.push(status);
      }
      const q = req.query.q ? String(req.query.q).trim() : '';
      if (q) {
        where.push('l.title LIKE ?');
        params.push(`%${q}%`);
      }
      const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const { page, pageSize, offset } = pageParams(req.query);

      const total = db.prepare(`SELECT COUNT(*) AS n FROM lotteries l ${whereSql}`).get(...params).n;
      const rows = db
        .prepare(
          `SELECT l.*, u.username AS created_by_username,
             (SELECT COUNT(*) FROM entries e WHERE e.lottery_id = l.id) AS entry_count,
             (SELECT COUNT(*) FROM prizes p WHERE p.lottery_id = l.id) AS prize_count,
             (SELECT COUNT(*) FROM winners w WHERE w.lottery_id = l.id) AS winner_count
           FROM lotteries l JOIN users u ON u.id = l.created_by
           ${whereSql}
           ORDER BY l.created_at DESC, l.id DESC
           LIMIT ? OFFSET ?`,
        )
        .all(...params, pageSize, offset);

      res.json({
        items: rows.map((row) => ({
          ...lotteryBaseView(row, req.now),
          entryCount: row.entry_count,
          prizeCount: row.prize_count,
          winnerCount: row.winner_count,
          createdBy: row.created_by_username,
        })),
        total,
        page,
        pageSize,
      });
    } catch (error) {
      next(error);
    }
  });

  router.post('/lotteries', (req, res, next) => {
    try {
      const parsed = parseOrThrow(createLotterySchema, req.body ?? {});
      if (parsed.startAt >= parsed.endAt) {
        throw new AppError(400, 'validation_error', '结束时间必须晚于开始时间');
      }
      const now = req.now;
      const seed = createSeed();
      const commitment = commitmentOf(seed);
      const result = withTransaction(db, () => {
        const inserted = insertLottery.run(
          parsed.title,
          parsed.summary,
          parsed.description,
          parsed.rules,
          parsed.startAt,
          parsed.endAt,
          parsed.maxParticipants,
          seed,
          commitment,
          req.user.id,
          now,
          now,
        );
        const id = Number(inserted.lastInsertRowid);
        setOptions(db, id, parsed);
        writeAudit(db, {
          actorUserId: req.user.id,
          action: 'lottery.create',
          targetType: 'lottery',
          targetId: id,
          detail: { title: parsed.title },
          ip: clientIp(req),
          now,
        });
        return getLottery.get(id);
      });
      res.status(201).json({ lottery: lotteryBaseView(result, now) });
    } catch (error) {
      next(error);
    }
  });

  router.get('/lotteries/:id', (req, res, next) => {
    try {
      const id = parseId(req.params.id);
      const lottery = getLottery.get(id);
      if (!lottery) throw new AppError(404, 'not_found', '抽奖不存在');
      const prizes = stock(db, id);
      const entryCount = countEntries.get(id).n;
      const winners =
        lottery.status === 'drawn' || lottery.mode === 'instant'
          ? mapWinnersFlat(listWinnersFlat.all(id))
          : [];
      const view = { ...lotteryBaseView(lottery, req.now), entryCount };
      if (lottery.status === 'drawn') view.seed = lottery.seed;
      res.json({
        lottery: view,
        prizes: prizes.map((prize) => prizeView(prize, { admin: true })),
        winners,
        proof: lottery.proof_json ? JSON.parse(lottery.proof_json) : null,
        entryCount,
      });
    } catch (error) {
      next(error);
    }
  });

  router.patch('/lotteries/:id', (req, res, next) => {
    try {
      const id = parseId(req.params.id);
      const lottery = getLottery.get(id);
      if (!lottery) throw new AppError(404, 'not_found', '抽奖不存在');
      if (lottery.status !== 'draft') {
        throw new AppError(409, 'invalid_state', '只有草稿状态的抽奖可以修改');
      }
      const parsed = parseOrThrow(patchLotterySchema, req.body ?? {});
      const next = {
        title: parsed.title ?? lottery.title,
        summary: parsed.summary ?? lottery.summary,
        description: parsed.description ?? lottery.description,
        rules: parsed.rules ?? lottery.rules,
        startAt: parsed.startAt ?? lottery.start_at,
        endAt: parsed.endAt ?? lottery.end_at,
        maxParticipants:
          parsed.maxParticipants !== undefined ? parsed.maxParticipants : lottery.max_participants,
      };
      if (next.startAt >= next.endAt) {
        throw new AppError(400, 'validation_error', '结束时间必须晚于开始时间');
      }
      const now = req.now;
      withTransaction(db, () => {
        setOptions(db, id, parsed);
        updateLotteryFields.run(
          next.title,
          next.summary,
          next.description,
          next.rules,
          next.startAt,
          next.endAt,
          next.maxParticipants,
          now,
          id,
        );
        writeAudit(db, {
          actorUserId: req.user.id,
          action: 'lottery.update',
          targetType: 'lottery',
          targetId: id,
          detail: { fields: Object.keys(parsed) },
          ip: clientIp(req),
          now,
        });
      });
      res.json({ lottery: lotteryBaseView(getLottery.get(id), now) });
    } catch (error) {
      next(error);
    }
  });

  router.post('/lotteries/:id/probabilities', (req, res) => {
    const id = parseId(req.params.id);
    const { items } = z
      .object({
        items: z
          .array(
            z.object({ id: z.number().int(), probability: z.number().int().positive().max(1000000) }),
          )
          .max(config.maxPrizesPerLottery),
      })
      .parse(req.body);
    withTransaction(db, () => {
      const l = getLottery.get(id),
        prizes = listPrizes.all(id);
      if (
        l?.status !== 'draft' ||
        l.mode !== 'instant' ||
        l.pool !== 'probability' ||
        prizes.length !== items.length ||
        items.some((p, i) => p.id !== prizes[i].id) ||
        items.reduce((n, p) => n + p.probability, 0) > 1000000
      )
        throw new AppError(409, 'probability', '请检查奖品和概率设置');
      for (const p of items)
        db.prepare('UPDATE prizes SET probability=? WHERE id=?').run(p.probability, p.id);
      writeAudit(db, {
        actorUserId: req.user.id,
        action: 'lottery.probabilities',
        targetType: 'lottery',
        targetId: id,
        now: req.now,
      });
    });
    res.json({ ok: true });
  });
  router.post('/lotteries/:id/publish', (req, res, next) => {
    try {
      const id = parseId(req.params.id);
      const lottery = getLottery.get(id);
      if (!lottery) throw new AppError(404, 'not_found', '抽奖不存在');
      if (lottery.status !== 'draft') {
        throw new AppError(409, 'invalid_state', '只有草稿状态的抽奖可以发布');
      }
      const prizes = stock(db, id);
      if (prizes.length === 0) {
        throw new AppError(409, 'no_prizes', '请先至少添加一个奖品');
      }
      const hash = publishRules(lottery, prizes);
      if (lottery.theme && !themeExists(db, lottery.theme))
        throw new AppError(409, 'theme', '主题不存在');
      for (const prize of prizes) {
        if (prize.kind === 'code' && prize.codes < prize.quantity)
          throw new AppError(409, 'stock', '兑换码库存不足');
        if (prize.kind === 'file' && !fs.existsSync(path.join(config.uploadDir, prize.file_key))) {
          throw new AppError(409, 'missing_file', '奖品文件缺失，请重新上传');
        }
      }
      const now = req.now;
      if (lottery.end_at <= now) {
        throw new AppError(400, 'validation_error', '结束时间必须晚于当前时间');
      }
      withTransaction(db, () => {
        db.prepare(
          `UPDATE lotteries SET status = 'published',rule_hash=?, published_at = ?, updated_at = ? WHERE id = ?`,
        ).run(hash, now, now, id);
        writeAudit(db, {
          actorUserId: req.user.id,
          action: 'lottery.publish',
          targetType: 'lottery',
          targetId: id,
          detail: { prizes: prizes.length },
          ip: clientIp(req),
          now,
        });
      });
      res.json({ lottery: lotteryBaseView(getLottery.get(id), now) });
    } catch (error) {
      next(error);
    }
  });

  router.post('/lotteries/:id/cancel', (req, res, next) => {
    try {
      const id = parseId(req.params.id);
      const lottery = getLottery.get(id);
      if (!lottery) throw new AppError(404, 'not_found', '抽奖不存在');
      if (lottery.mode === 'instant' && countEntries.get(id).n)
        throw new AppError(409, 'invalid_state', '已有参与记录，请提前结束');
      if (!['draft', 'published'].includes(lottery.status)) {
        throw new AppError(409, 'invalid_state', '该抽奖当前无法取消');
      }
      const now = req.now;
      withTransaction(db, () => {
        db.prepare(`UPDATE lotteries SET status = 'cancelled', updated_at = ? WHERE id = ?`).run(
          now,
          id,
        );
        writeAudit(db, {
          actorUserId: req.user.id,
          action: 'lottery.cancel',
          targetType: 'lottery',
          targetId: id,
          ip: clientIp(req),
          now,
        });
      });
      res.json({ lottery: lotteryBaseView(getLottery.get(id), now) });
    } catch (error) {
      next(error);
    }
  });

  router.delete('/lotteries/:id', (req, res, next) => {
    try {
      const id = parseId(req.params.id);
      const lottery = getLottery.get(id);
      if (!lottery) throw new AppError(404, 'not_found', '抽奖不存在');
      if (!['draft', 'cancelled'].includes(lottery.status)) {
        throw new AppError(409, 'invalid_state', '只有草稿或已取消的抽奖可以删除');
      }
      const prizes = listPrizes.all(id);
      const now = req.now;
      withTransaction(db, () => {
        writeAudit(db, {
          actorUserId: req.user.id,
          action: 'lottery.delete',
          targetType: 'lottery',
          targetId: id,
          detail: { title: lottery.title },
          ip: clientIp(req),
          now,
        });
        db.prepare('DELETE FROM lotteries WHERE id = ?').run(id);
      });
      for (const prize of prizes) deleteUploadedFile(config, prize.file_key);
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  router.post('/lotteries/:id/prizes', upload.single('file'), (req, res, next) => {
    try {
      const id = parseId(req.params.id);
      const lottery = getLottery.get(id);
      if (!lottery) throw new AppError(404, 'not_found', '抽奖不存在');
      if (lottery.status !== 'draft') {
        throw new AppError(409, 'invalid_state', '只有草稿状态的抽奖可以添加奖品');
      }
      if (countPrizes.get(id).n >= config.maxPrizesPerLottery) {
        throw new AppError(409, 'too_many_prizes', `每场抽奖最多 ${config.maxPrizesPerLottery} 个奖品`);
      }
      const parsed = parseOrThrow(prizeCreateSchema, req.body ?? {});
      if (parsed.kind === 'file' && !req.file)
        throw new AppError(400, 'file_required', '请选择奖品文件');
      if (req.file && parsed.kind !== 'file')
        throw new AppError(400, 'invalid_file', '此类型不支持附件');
      const saved = req.file
        ? saveBufferToUpload(req.file.buffer, req.file.originalname, req.file.mimetype, config)
        : null;
      const now = req.now;
      let prize;
      try {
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
      } catch (error) {
        if (saved) deleteUploadedFile(config, saved.fileKey);
        throw error;
      }
      res.status(201).json({ prize: prizeView(prize, { admin: true }) });
    } catch (error) {
      next(error);
    }
  });

  router.patch('/prizes/:id', upload.single('file'), (req, res, next) => {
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

      if (req.file && prize.kind !== 'file') throw new AppError(400, 'invalid_file', '此类型不支持附件');
      let saved = null;
      if (req.file) {
        saved = saveBufferToUpload(req.file.buffer, req.file.originalname, req.file.mimetype, config);
      }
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
      try {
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
            detail: { lotteryId: lottery.id, fields: Object.keys(parsed), replacedFile: Boolean(saved) },
            ip: clientIp(req),
            now,
          });
        });
      } catch (error) {
        if (saved) deleteUploadedFile(config, saved.fileKey);
        throw error;
      }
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
            row.prize_id ? '是' : lottery.status === 'cancelled' ? '已取消'
              : lottery.status === 'drawn' || lottery.mode === 'instant' ? '否' : '待开奖',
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

  router.get('/users', (req, res, next) => {
    try {
      const { page, pageSize, offset } = pageParams(req.query);
      const q = req.query.q ? String(req.query.q).trim() : '';
      const params = [];
      let whereSql = '';
      if (q) {
        whereSql = 'WHERE (u.username LIKE ? OR u.email LIKE ? OR u.display_name LIKE ?)';
        params.push(`%${q}%`, `%${q}%`, `%${q}%`);
      }
      const total = db.prepare(`SELECT COUNT(*) AS n FROM users u ${whereSql}`).get(...params).n;
      const rows = db
        .prepare(
          `SELECT u.*,
             (SELECT COUNT(*) FROM entries e WHERE e.user_id = u.id) AS entry_count,
             (SELECT COUNT(*) FROM winners w WHERE w.user_id = u.id) AS win_count
           FROM users u ${whereSql}
           ORDER BY u.id DESC
           LIMIT ? OFFSET ?`,
        )
        .all(...params, pageSize, offset);

      res.json({
        items: rows.map((row) => ({
          id: row.id,
          username: row.username,
          email: row.email,
          displayName: row.display_name || row.username,
          groupName: row.group_name,
          role: row.role,
          isAdmin: Boolean(row.is_admin),
          createdAt: iso(row.created_at),
          lastLoginAt: iso(row.last_login_at),
          entryCount: row.entry_count,
          winCount: row.win_count,
        })),
        total,
        page,
        pageSize,
      });
    } catch (error) {
      next(error);
    }
  });

  router.get('/audit', (req, res, next) => {
    try {
      const { page, pageSize, offset } = pageParams(req.query);
      const total = db.prepare('SELECT COUNT(*) AS n FROM audit_logs').get().n;
      const rows = db
        .prepare(
          `SELECT a.*, u.username AS actor_username
           FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_user_id
           ORDER BY a.id DESC LIMIT ? OFFSET ?`,
        )
        .all(pageSize, offset);
      res.json({ items: rows.map(mapAudit), total, page, pageSize });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
