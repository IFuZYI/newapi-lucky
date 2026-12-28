import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { AppError } from '../../errors.js';
import { clientIp } from '../../auth.js';
import { withTransaction } from '../../db.js';
import { writeAudit } from '../../audit.js';
import { commitmentOf, createSeed } from '../../draw.js';
import { stock, publishRules } from '../../engine.js';
import { themeExists } from '../../themes.js';
import { deleteUploadedFile } from '../../files.js';
import { lotteryBaseView, prizeView } from '../../views.js';
import { parseId } from '../lotteries.js';
import { parseOrThrow, pageParams } from './common.js';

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
const lotteryFields = z.object({
  ...options,
  title: z.string().trim().min(1, '请输入抽奖标题').max(120, '标题不能超过 120 个字符'),
  summary: z.string().trim().max(200, '简要描述过长'),
  description: z.string().max(5000, '描述过长'),
  rules: z.string().max(5000, '规则过长'),
  startAt: dateValue,
  endAt: dateValue,
  maxParticipants: z
    .number()
    .int()
    .min(1, '人数上限至少为 1')
    .max(1_000_000, '人数上限过大')
    .nullable(),
});
const createLotterySchema = lotteryFields.extend({
  summary: lotteryFields.shape.summary.default(''),
  description: lotteryFields.shape.description.default(''),
  rules: lotteryFields.shape.rules.default(''),
  maxParticipants: lotteryFields.shape.maxParticipants.default(null),
});
const patchLotterySchema = lotteryFields.partial();

export function registerLotteries(
  router,
  { db, config, getLottery, listPrizes, countEntries, listWinnersFlat, mapWinnersFlat },
) {
  const insertLottery = db.prepare(
    `INSERT INTO lotteries (title, summary, description, rules, status, start_at, end_at, max_participants, seed, seed_commitment, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const updateLotteryFields = db.prepare(
    `UPDATE lotteries SET title = ?, summary = ?, description = ?, rules = ?, start_at = ?, end_at = ?, max_participants = ?, updated_at = ?
     WHERE id = ?`,
  );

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

      const total = db
        .prepare(`SELECT COUNT(*) AS n FROM lotteries l ${whereSql}`)
        .get(...params).n;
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
            z.object({
              id: z.number().int(),
              probability: z.number().int().positive().max(1000000),
            }),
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
      const updateProbability = db.prepare('UPDATE prizes SET probability=? WHERE id=?');
      for (const p of items) updateProbability.run(p.probability, p.id);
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
}
