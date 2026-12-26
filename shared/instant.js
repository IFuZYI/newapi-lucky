// A unit is 0.0001%. Fixed pools use remaining ticket counts instead.
export function pick(rules, remaining, index, score) {
  const fixed = rules.pool === 'fixed';
  const range = fixed ? rules.limit - index : 1000000;
  let ticket = Number(BigInt('0x' + score) % BigInt(range));
  for (const p of rules.prizes) {
    ticket -= fixed ? remaining.get(p.id) : p.probability;
    if (ticket < 0) return remaining.get(p.id) > 0 ? p.id : null;
  }
  return null;
}
export const message = (id, position, entryId) => `instant:${id}:${position}:${entryId}`;
const hex = (bytes) =>
  Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
export async function verifyInstant(proof, expected) {
  const { rules, entries, lotteryId, seed } = proof;
  if (
    proof.version !== 2 ||
    proof.algorithm !== 'HMAC-SHA256' ||
    lotteryId !== expected.lotteryId ||
    !/^[a-f0-9]{64}$/.test(seed)
  )
    return false;
  const bytes = Uint8Array.from(seed.match(/../g), (pair) => parseInt(pair, 16));
  const encode = (s) => new TextEncoder().encode(s);
  const digest = async (data) => hex(await crypto.subtle.digest('SHA-256', data));
  if (
    (await digest(bytes)) !== expected.seedCommitment ||
    proof.seedCommitment !== expected.seedCommitment ||
    (await digest(encode(JSON.stringify(rules)))) !== expected.ruleHash ||
    entries.length !== expected.entryCount
  )
    return false;
  if (
    rules.prizes.length !== expected.prizes.length ||
    rules.prizes.some(
      (p, i) =>
        p.id !== expected.prizes[i].id ||
        p.quantity !== expected.prizes[i].quantity ||
        p.probability !== expected.prizes[i].probability,
    )
  )
    return false;
  const key = await crypto.subtle.importKey('raw', bytes, { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
  const remaining = new Map(rules.prizes.map((p) => [p.id, p.quantity]));
  const winners = new Map(expected.winnerEntries.map((w) => [w.entryId, w.prizeId]));
  if (winners.size !== expected.winnerEntries.length) return false;
  let previous = 0;
  for (const [i, e] of entries.entries()) {
    if (e.entryId <= previous || (rules.limit && i >= rules.limit)) return false;
    previous = e.entryId;
    const score = hex(
      await crypto.subtle.sign('HMAC', key, encode(message(lotteryId, i + 1, e.entryId))),
    );
    const id = pick(rules, remaining, i, score);
    if (id !== e.prizeId || id !== (winners.get(e.entryId) ?? null)) return false;
    if (id) remaining.set(id, remaining.get(id) - 1);
    winners.delete(e.entryId);
  }
  return winners.size === 0;
}
