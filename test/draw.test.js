import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  createSeed,
  commitmentOf,
  computeScore,
  drawWinners,
  verifyProof,
  DRAW_VERSION,
  DRAW_ALGORITHM,
} from '../server/draw.js';

test('createSeed returns 32 random bytes as hex and commitments are sha256 of the bytes', () => {
  const a = createSeed();
  const b = createSeed();
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.match(b, /^[0-9a-f]{64}$/);
  assert.notEqual(a, b);

  const expected = crypto.createHash('sha256').update(Buffer.from(a, 'hex')).digest('hex');
  assert.equal(commitmentOf(a), expected);
  assert.notEqual(commitmentOf(a), commitmentOf(b));
});

test('computeScore is HMAC-SHA256 keyed by the seed bytes over lotteryId:entryId', () => {
  const seed = '11'.repeat(32);
  const expected = crypto
    .createHmac('sha256', Buffer.from(seed, 'hex'))
    .update('7:42')
    .digest('hex');
  assert.equal(computeScore(seed, 7, 42), expected);
  assert.notEqual(computeScore(seed, 7, 42), computeScore(seed, 7, 43));
});

test('drawWinners is deterministic for the same seed and inputs', () => {
  const seed = 'ab'.repeat(32);
  const entries = [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }];
  const prizes = [{ id: 10, quantity: 2 }, { id: 11, quantity: 2 }];
  const first = drawWinners({ lotteryId: 3, seed, entries, prizes });
  const second = drawWinners({ lotteryId: 3, seed, entries, prizes });
  assert.deepEqual(first, second);
  assert.deepEqual(first.entries, second.entries);
});

test('drawWinners sorts entries by ascending score and never picks an entry twice', () => {
  const seed = 'cd'.repeat(32);
  const entries = [{ id: 11 }, { id: 12 }, { id: 13 }, { id: 14 }, { id: 15 }, { id: 16 }];
  const prizes = [{ id: 1, quantity: 2 }, { id: 2, quantity: 2 }];
  const result = drawWinners({ lotteryId: 9, seed, entries, prizes });

  const scores = result.entries.map((e) => e.score);
  assert.deepEqual(scores, [...scores].sort());
  for (const entry of result.entries) {
    assert.equal(entry.score, computeScore(seed, 9, entry.entryId));
  }

  const winnerEntries = result.winners.map((w) => w.entryId);
  assert.equal(winnerEntries.length, 4);
  assert.equal(new Set(winnerEntries).size, 4);

  // The winners are the first four entries in score order.
  assert.deepEqual(
    result.allocations.map((a) => a.winnerEntryIds),
    [result.entries.slice(0, 2).map((e) => e.entryId), result.entries.slice(2, 4).map((e) => e.entryId)],
  );
  assert.deepEqual(
    result.winners.map((w) => w.rank),
    [1, 2, 1, 2],
  );
  assert.deepEqual(result.winners.map((w) => w.prizeId), [1, 1, 2, 2]);
});

test('drawWinners records unfilled prize slots when there are fewer entries than prizes', () => {
  const seed = 'ef'.repeat(32);
  const result = drawWinners({
    lotteryId: 1,
    seed,
    entries: [{ id: 1 }, { id: 2 }],
    prizes: [{ id: 5, quantity: 5 }],
  });
  assert.equal(result.winners.length, 2);
  assert.deepEqual(result.allocations, [
    { prizeId: 5, quantity: 5, winnerEntryIds: result.entries.map((e) => e.entryId), unfilled: 3 },
  ]);
});

test('drawWinners handles zero entries and does not mutate its inputs', () => {
  const seed = '01'.repeat(32);
  const entries = [{ id: 1 }];
  const prizes = [{ id: 2, quantity: 1 }];
  const entriesCopy = structuredClone(entries);
  const prizesCopy = structuredClone(prizes);
  drawWinners({ lotteryId: 1, seed, entries, prizes });
  assert.deepEqual(entries, entriesCopy);
  assert.deepEqual(prizes, prizesCopy);

  const empty = drawWinners({ lotteryId: 1, seed, entries: [], prizes: [{ id: 2, quantity: 3 }] });
  assert.deepEqual(empty.winners, []);
  assert.deepEqual(empty.allocations, [{ prizeId: 2, quantity: 3, winnerEntryIds: [], unfilled: 3 }]);
});

function buildProof({
  lotteryId = 3,
  seed = 'ab'.repeat(32),
  entries = [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }],
  prizes = [
    { id: 10, quantity: 2 },
    { id: 11, quantity: 2 },
  ],
} = {}) {
  const result = drawWinners({ lotteryId, seed, entries, prizes });
  const proof = {
    version: DRAW_VERSION,
    algorithm: DRAW_ALGORITHM,
    seed,
    seedCommitment: commitmentOf(seed),
    lotteryId,
    drawnAt: 1_700_000_000_000,
    entries: result.entries,
    prizes: result.allocations.map((allocation) => ({
      prizeId: allocation.prizeId,
      quantity: allocation.quantity,
      winnerEntryIds: allocation.winnerEntryIds,
    })),
  };
  const context = {
    lotteryId,
    seedCommitment: proof.seedCommitment,
    prizes: prizes.map((prize) => ({ id: prize.id, quantity: prize.quantity })),
    winnerEntries: result.winners.map((winner) => ({
      prizeId: winner.prizeId,
      entryId: winner.entryId,
    })),
  };
  return { proof, context };
}

test('verifyProof accepts a proof bound to the lottery, commitment, prizes and winners', () => {
  const { proof, context } = buildProof();
  assert.deepEqual(verifyProof(proof, context), { ok: true });
});

test('verifyProof rejects tampered seed, commitment, order, allocation and algorithm', () => {
  const { proof } = buildProof();

  const tamperedSeed = structuredClone(proof);
  tamperedSeed.seed = `${tamperedSeed.seed[0] === '0' ? '1' : '0'}${tamperedSeed.seed.slice(1)}`;
  assert.equal(verifyProof(tamperedSeed).reason, 'commitment');

  const tamperedCommitment = structuredClone(proof);
  tamperedCommitment.seedCommitment = '0'.repeat(64);
  assert.equal(verifyProof(tamperedCommitment).reason, 'commitment');

  const tamperedOrder = structuredClone(proof);
  [tamperedOrder.entries[0], tamperedOrder.entries[1]] = [
    tamperedOrder.entries[1],
    tamperedOrder.entries[0],
  ];
  assert.equal(verifyProof(tamperedOrder).reason, 'order');

  const tamperedAllocation = structuredClone(proof);
  tamperedAllocation.prizes[0].winnerEntryIds.reverse();
  assert.equal(verifyProof(tamperedAllocation).reason, 'allocation');

  const tamperedAlgorithm = structuredClone(proof);
  tamperedAlgorithm.algorithm = 'SHA1';
  assert.equal(verifyProof(tamperedAlgorithm).reason, 'algorithm');
});

test('verifyProof rejects proofs that do not match the lottery, commitment, prizes or winners', () => {
  const { proof, context } = buildProof();
  assert.equal(verifyProof(proof, { ...context, lotteryId: 99 }).reason, 'lottery');
  assert.equal(
    verifyProof(proof, { ...context, seedCommitment: 'f'.repeat(64) }).reason,
    'commitment_binding',
  );
  assert.equal(
    verifyProof(proof, {
      ...context,
      prizes: [
        { id: 10, quantity: 1 },
        { id: 11, quantity: 2 },
      ],
    }).reason,
    'prizes',
  );
  assert.equal(
    verifyProof(proof, { ...context, winnerEntries: context.winnerEntries.slice(1) }).reason,
    'winners',
  );

  const swapped = structuredClone(context.winnerEntries);
  [swapped[0], swapped[1]] = [swapped[1], swapped[0]];
  assert.equal(verifyProof(proof, { ...context, winnerEntries: swapped }).reason, 'winners');
});
