import { z } from 'zod';
import { parseId } from './routes/lotteries.js';
import { parseCodes } from '../shared/codes.js';
import { AppError } from './errors.js';
import { withTransaction } from './db.js';
import { writeAudit } from './audit.js';
export const fields = {
  probability: z.coerce.number().int().min(0).max(1000000).optional(),
  level: z.string().max(30).optional(),
  cover: z
    .string()
    .max(300000)
    .regex(/^(?:data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+)?$/)
    .optional(),
  content: z.string().max(50000).optional(),
  codes: z.string().max(900000).optional(),
  csv: z.union([z.boolean(), z.enum(['true', 'false'])]).optional(),
};
function importCodes(db, id, input, csv) {
  const { codes, duplicates, invalid } = parseCodes(input, csv);
  if (invalid.length || !codes.length)
    throw new AppError(
      400,
      'invalid_codes',
      invalid.length ? '无效行 ' + invalid.slice(0, 10).join(',') : '请输入兑换码',
    );
  const add = db.prepare(
    'INSERT INTO prize_codes(prize_id,code) VALUES (?,?) ON CONFLICT(prize_id,code) DO NOTHING',
  );
  let inserted = 0;
  for (const code of codes) inserted += add.run(id, code).changes;
  const total = db.prepare('SELECT count(*) n FROM prize_codes WHERE prize_id=?').get(id).n;
  if (total > 10000) throw new AppError(400, 'capacity', '每个奖品最多导入 10000 条');
  return { inserted, duplicates: duplicates + codes.length - inserted, total };
}
export function saveReward(db, id, kind, data) {
  db.prepare(
    'UPDATE prizes SET kind=?, probability=coalesce(?,probability), level=coalesce(?,level),cover=coalesce(?,cover) WHERE id=?',
  ).run(kind, data.probability ?? null, data.level ?? null, data.cover ?? null, id);
  if (kind === 'code' && data.codes) importCodes(db, id, data.codes, String(data.csv) === 'true');
  if (kind === 'text' || kind === 'link') {
    if (data.content !== undefined) {
      if (
        !data.content.trim() ||
        (kind === 'link' && !z.url({ protocol: /^https?$/ }).safeParse(data.content.trim()).success)
      )
        throw new AppError(400, 'content', '请输入有效文本或 HTTP(S) 链接');
      db.prepare('INSERT OR REPLACE INTO prize_contents VALUES(?,?)').run(id, data.content);
    }
    if (!db.prepare('SELECT 1 FROM prize_contents WHERE prize_id=?').get(id))
      throw new AppError(400, 'content', '缺少奖品内容');
  }
}
export function addInventory(router, db, upload) {
  router.post('/prizes/:id/codes', upload.single('file'), (req, res) => {
    const id = parseId(req.params.id);
    const input = req.file ? req.file.buffer.toString('utf8') : z.string().parse(req.body?.codes);
    if (input.length > 900000) throw new AppError(400, 'size', '请分批导入');
    res.json(
      withTransaction(db, () => {
        if (
          !db
            .prepare(
              "SELECT 1 FROM prizes p JOIN lotteries l ON l.id=p.lottery_id WHERE p.id=? AND p.kind='code' AND l.status='draft'",
            )
            .get(id)
        )
          throw new AppError(409, 'invalid_state', '只能向草稿中的兑换码奖品导入');
        const result = importCodes(
          db,
          id,
          input,
          /\.csv$/i.test(req.file?.originalname || '') || String(req.body?.csv) === 'true',
        );
        writeAudit(db, {
          actorUserId: req.user.id,
          action: 'prize.import',
          targetType: 'prize',
          targetId: id,
          detail: result,
          now: req.now,
        });
        return result;
      }),
    );
  });
  router.get('/prizes/:id/stock', (req, res) => {
    const p = db.prepare('SELECT id,quantity,kind FROM prizes WHERE id=?').get(parseId(req.params.id));
    if (!p) throw new AppError(404, 'not_found', '奖品不存在');
    const total =
      p.kind === 'code'
        ? db.prepare('SELECT count(*) n FROM prize_codes WHERE prize_id=?').get(p.id).n
        : p.quantity;
    const records = db
      .prepare(
        'SELECT u.username,w.drawn_at drawnAt,c.claimed_at claimedAt FROM winners w JOIN users u ON u.id=w.user_id LEFT JOIN prize_claims c ON c.winner_id=w.id WHERE w.prize_id=? ORDER BY w.rank',
      )
      .all(p.id);
    res.json({ total, assigned: records.length, remaining: total - records.length, records });
  });
  router.get('/inventory', (req, res) =>
    res.json({
      items: db
        .prepare(
          `SELECT p.id,p.name,p.kind,l.title,l.id lotteryId,p.quantity,
 CASE WHEN p.kind='code' THEN (SELECT count(*) FROM prize_codes WHERE prize_id=p.id) ELSE p.quantity END total,
 count(w.id) assigned,count(c.winner_id) claimed FROM prizes p JOIN lotteries l ON l.id=p.lottery_id LEFT JOIN winners w ON w.prize_id=p.id LEFT JOIN prize_claims c ON c.winner_id=w.id GROUP BY p.id ORDER BY p.id DESC`,
        )
        .all(),
    }),
  );
}
export function claim(db, winner, now) {
  if (winner) db.prepare('INSERT OR IGNORE INTO prize_claims VALUES(?,?)').run(winner.id, now);
}
