import crypto from 'node:crypto';

export const DRAW_VERSION = 1;
export const DRAW_ALGORITHM = 'HMAC-SHA256';

/** 32 random bytes, hex-encoded. */
export function createSeed() {
  return crypto.randomBytes(32).toString('hex');
}

/** Commitment = sha256 of the raw seed bytes, hex-encoded. */
export function commitmentOf(seedHex) {
  return crypto.createHash('sha256').update(Buffer.from(seedHex, 'hex')).digest('hex');
}

/** Deterministic score for one entry: HMAC-SHA256(seedBytes, "<lotteryId>:<entryId>"). */
export function computeScore(seedHex, lotteryId, entryId) {
  return crypto
    .createHmac('sha256', Buffer.from(seedHex, 'hex'))
    .update(`${lotteryId}:${entryId}`)
    .digest('hex');
}

/**
 * Pure, deterministic draw.
 *
 * @param {object} input
 * @param {number} input.lotteryId
 * @param {string} input.seed hex string
 * @param {{id: number}[]} input.entries
 * @param {{id: number, quantity: number}[]} input.prizes ordered by sort_order, id
 * @returns {{
 *   entries: {entryId: number, score: string}[],
 *   allocations: {prizeId: number, quantity: number, winnerEntryIds: number[], unfilled: number}[],
 *   winners: {prizeId: number, entryId: number, score: string, rank: number}[]
 * }}
 */
export function drawWinners({ lotteryId, seed, entries, prizes }) {
  const scored = entries
    .map((entry) => ({
      entryId: entry.id,
      score: computeScore(seed, lotteryId, entry.id),
    }))
    .sort((a, b) => {
      if (a.score < b.score) return -1;
      if (a.score > b.score) return 1;
      return a.entryId - b.entryId;
    });

  const remaining = [...scored];
  const allocations = [];
  const winners = [];

  for (const prize of prizes) {
    const winnerEntryIds = [];
    for (let rank = 1; rank <= prize.quantity && remaining.length > 0; rank += 1) {
      const picked = remaining.shift();
      winnerEntryIds.push(picked.entryId);
      winners.push({
        prizeId: prize.id,
        entryId: picked.entryId,
        score: picked.score,
        rank,
      });
    }
    allocations.push({
      prizeId: prize.id,
      quantity: prize.quantity,
      winnerEntryIds,
      unfilled: prize.quantity - winnerEntryIds.length,
    });
  }

  return { entries: scored, allocations, winners };
}

/**
 * Verify a stored proof object. Used by tests; the browser has its own WebCrypto verifier.
 */
export function verifyProof(proof, expected = {}) {
  if (!proof || proof.version !== DRAW_VERSION) return { ok: false, reason: 'version' };
  if (proof.algorithm !== DRAW_ALGORITHM) return { ok: false, reason: 'algorithm' };
  if (expected.lotteryId !== undefined && proof.lotteryId !== expected.lotteryId) {
    return { ok: false, reason: 'lottery' };
  }
  if (
    expected.seedCommitment !== undefined &&
    proof.seedCommitment !== expected.seedCommitment
  ) {
    return { ok: false, reason: 'commitment_binding' };
  }
  if (commitmentOf(proof.seed) !== proof.seedCommitment) return { ok: false, reason: 'commitment' };

  const expectedEntries = proof.entries
    .map((e) => ({ entryId: e.entryId, score: computeScore(proof.seed, proof.lotteryId, e.entryId) }))
    .sort((a, b) => (a.score < b.score ? -1 : a.score > b.score ? 1 : a.entryId - b.entryId));
  if (expectedEntries.length !== proof.entries.length) return { ok: false, reason: 'entries' };
  for (let i = 0; i < expectedEntries.length; i += 1) {
    if (
      expectedEntries[i].entryId !== proof.entries[i].entryId ||
      expectedEntries[i].score !== proof.entries[i].score
    ) {
      return { ok: false, reason: 'order' };
    }
  }

  const used = new Set();
  const expectedPrizes = [];
  let cursor = 0;
  for (const prize of proof.prizes) {
    const ids = [];
    for (let i = 0; i < prize.quantity && cursor < expectedEntries.length; i += 1) {
      ids.push(expectedEntries[cursor].entryId);
      cursor += 1;
    }
    for (const id of ids) {
      if (used.has(id)) return { ok: false, reason: 'duplicate' };
      used.add(id);
    }
    expectedPrizes.push({ prizeId: prize.prizeId, quantity: prize.quantity, winnerEntryIds: ids });
  }
  for (let i = 0; i < expectedPrizes.length; i += 1) {
    const a = expectedPrizes[i];
    const b = proof.prizes[i];
    if (!b || a.prizeId !== b.prizeId || a.quantity !== b.quantity) return { ok: false, reason: 'prizes' };
    if (JSON.stringify(a.winnerEntryIds) !== JSON.stringify(b.winnerEntryIds)) {
      return { ok: false, reason: 'allocation' };
    }
  }

  if (expected.prizes) {
    if (expected.prizes.length !== proof.prizes.length) return { ok: false, reason: 'prizes' };
    for (let i = 0; i < proof.prizes.length; i += 1) {
      const a = expected.prizes[i];
      const b = proof.prizes[i];
      if (!a || a.id !== b.prizeId || a.quantity !== b.quantity) {
        return { ok: false, reason: 'prizes' };
      }
    }
  }

  if (expected.winnerEntries) {
    const prizeIds = new Set(proof.prizes.map((prize) => prize.prizeId));
    if (expected.winnerEntries.some((winner) => !prizeIds.has(winner.prizeId))) {
      return { ok: false, reason: 'winners' };
    }
    for (const prize of proof.prizes) {
      const ids = expected.winnerEntries
        .filter((winner) => winner.prizeId === prize.prizeId)
        .map((winner) => winner.entryId);
      if (JSON.stringify(ids) !== JSON.stringify(prize.winnerEntryIds)) {
        return { ok: false, reason: 'winners' };
      }
    }
  }

  return { ok: true };
}
