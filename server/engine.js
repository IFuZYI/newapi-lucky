import { createHash, createHmac } from 'node:crypto';
import { pick, message } from '../shared/instant.js';
import { drawWinners, DRAW_VERSION, DRAW_ALGORITHM } from './draw.js';
import { withTransaction } from './db.js';
import { AppError } from './errors.js';
import { writeAudit } from './audit.js';

export function rulesFor(l, prizes) {
  return {
    pool: l.pool,
    limit: l.max_participants,
    prizes: prizes.map(({ id, quantity, probability }) => ({ id, quantity, probability })),
  };
}
export function publishRules(l, prizes) {
  const fixed = l.mode === 'instant' && l.pool === 'fixed';
  if ((fixed || l.mode === 'full') && !l.max_participants)
    throw new AppError(400, 'capacity', '请设置总参与名额');
  if (fixed && prizes.reduce((n, p) => n + p.quantity, 0) > l.max_participants)
    throw new AppError(400, 'capacity', '奖品数量超过奖池名额');
  if (l.mode !== 'instant') return null;
  if (
    !fixed &&
    (prizes.some((p) => p.probability <= 0) || prizes.reduce((n, p) => n + p.probability, 0) > 1000000)
  )
    throw new AppError(400, 'probability', '各奖品概率须大于零且总和不能超过 100%');
  return createHash('sha256')
    .update(JSON.stringify(rulesFor(l, prizes)))
    .digest('hex');
}
export function stock(db, id) {
  return db
    .prepare(
      `SELECT p.*,quantity-(SELECT count(*) FROM winners WHERE prize_id=p.id) remaining,
 (SELECT count(*) FROM prize_codes WHERE prize_id=p.id) codes FROM prizes p WHERE lottery_id=? ORDER BY sort_order,id`,
    )
    .all(id);
}
function award(db, l, p, entry, rank, now) {
  const winner = db
    .prepare(
      'INSERT INTO winners(lottery_id,prize_id,entry_id,user_id,rank,drawn_at) VALUES(?,?,?,?,?,?)',
    )
    .run(l.id, p.id, entry.id, entry.user_id, rank, now);
  if (
    p.kind === 'code' &&
    !db
      .prepare(
        'UPDATE prize_codes SET winner_id=? WHERE id=(SELECT id FROM prize_codes WHERE prize_id=? AND winner_id IS NULL ORDER BY id LIMIT 1)',
      )
      .run(winner.lastInsertRowid, p.id).changes
  )
    throw new AppError(409, 'stock', '兑换码不足');
}
// Called inside the same immediate transaction as the entry insert.
export function onJoin(db, l, entry, position, now) {
  const full = position === l.max_participants;
  if (l.mode === 'full' && full) return finish(db, l, now);
  if (l.mode !== 'instant') return;
  const prizes = db
    .prepare(
      `SELECT p.id,kind,quantity,probability,quantity-coalesce((SELECT max(rank) FROM winners WHERE prize_id=p.id),0) remaining FROM prizes p WHERE lottery_id=? ORDER BY sort_order,id`,
    )
    .all(l.id);
  const score = createHmac('sha256', Buffer.from(l.seed, 'hex'))
    .update(message(l.id, position, entry.id))
    .digest('hex');
  const id = pick(
    rulesFor(l, prizes),
    new Map(prizes.map((p) => [p.id, p.remaining])),
    position - 1,
    score,
  );
  const prize = prizes.find((p) => p.id === id);
  if (prize) {
    prize.remaining--;
    award(db, l, prize, entry, prize.quantity - prize.remaining, now);
  }
  if (full || (l.pool === 'probability' && prizes.every((p) => !p.remaining))) finish(db, l, now);
}
// All manual and scheduled callers hold a write transaction before reading l.
export function finish(db, l, now, actorUserId = null, forced = false, ip = null) {
  if (l.status !== 'published') throw new AppError(409, 'invalid_state', '活动已结束或尚未发布');
  const id = l.id,
    prizes = stock(db, id);
  const proof = {
    version: DRAW_VERSION,
    algorithm: DRAW_ALGORITHM,
    seed: l.seed,
    seedCommitment: l.seed_commitment,
    lotteryId: id,
    drawnAt: now,
  };
  if (l.mode === 'instant') {
    proof.version = 2;
    proof.rules = rulesFor(l, prizes);
    proof.entries = db
      .prepare(
        'SELECT e.id entryId,w.prize_id prizeId FROM entries e LEFT JOIN winners w ON w.entry_id=e.id WHERE e.lottery_id=? ORDER BY e.position',
      )
      .all(id);
  } else {
    const entries = db.prepare('SELECT id,user_id FROM entries WHERE lottery_id=? ORDER BY id').all(id);
    if (!entries.length && actorUserId) throw new AppError(409, 'no_entries', '无人参与，无法开奖');
    const result = drawWinners({ lotteryId: id, seed: l.seed, entries, prizes });
    proof.entries = result.entries;
    proof.prizes = result.allocations.map(({ prizeId, quantity, winnerEntryIds }) => ({
      prizeId,
      quantity,
      winnerEntryIds,
    }));
    const users = new Map(entries.map((e) => [e.id, e]));
    for (const w of result.winners)
      award(
        db,
        l,
        prizes.find((p) => p.id === w.prizeId),
        users.get(w.entryId),
        w.rank,
        now,
      );
  }
  db.prepare("UPDATE lotteries SET status='drawn',drawn_at=?,proof_json=?,updated_at=? WHERE id=?").run(
    now,
    JSON.stringify(proof),
    now,
    id,
  );
  const winners = db.prepare('SELECT count(*) n FROM winners WHERE lottery_id=?').get(id).n;
  writeAudit(db, {
    actorUserId,
    action: 'lottery.draw',
    targetType: 'lottery',
    targetId: id,
    detail: { winners, forced },
    now,
    ip,
  });
  return proof;
}
export function settleDue(db, now = Date.now()) {
  for (const { id } of db
    .prepare("SELECT id FROM lotteries WHERE status='published' AND mode!='manual' AND end_at<=?")
    .all(now)) {
    try {
      withTransaction(db, () => {
        const l = db.prepare('SELECT * FROM lotteries WHERE id=?').get(id);
        if (l?.status === 'published') finish(db, l, now);
      });
    } catch (e) {
      console.error('自动开奖失败', id, e.code);
    }
  }
}
