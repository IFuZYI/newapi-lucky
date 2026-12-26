import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { openDb, withTransaction } from '../server/db.js';
import { onJoin, stock, settleDue, publishRules } from '../server/engine.js';
import { commitmentOf, verifyProof } from '../server/draw.js';
import { saveReward, claim } from '../server/rewards.js';
import { parseCodes } from '../shared/codes.js';
import { pick, verifyInstant } from '../shared/instant.js';
import { builtins, readTheme, stylesheet } from '../server/themes.js';

function activity(
  t,
  { pool = 'fixed', mode = 'instant', limit = 10, quantity = 3, probability = 1000000 } = {},
) {
  const db = openDb(':memory:');
  t.after(() => db.close());
  const user = db.prepare(
    'INSERT INTO users(username,email,created_at,updated_at) VALUES(?,?,1,1)',
  );
  for (let i = 1; i <= 12; i++) user.run('user' + i, '');
  const seed = '12'.repeat(32);
  db.prepare(
    `INSERT INTO lotteries(title,status,start_at,end_at,max_participants,seed,seed_commitment,created_by,created_at,updated_at,mode,pool) VALUES('demo','published',1,100,?,?,?,1,1,1,?,?)`,
  ).run(limit, seed, commitmentOf(seed), mode, pool);
  db.prepare(
    `INSERT INTO prizes(lottery_id,name,quantity,probability,created_at) VALUES(1,'gift',?,?,1)`,
  ).run(quantity, probability);
  saveReward(db, 1, 'code', { codes: 'one\ntwo\nthree\none\n' });
  const get = () => db.prepare('SELECT * FROM lotteries').get();
  const ruleHash = publishRules(get(), stock(db, 1));
  const join = (position) =>
    withTransaction(db, () => {
      const { lastInsertRowid: id } = db
        .prepare('INSERT INTO entries(lottery_id,user_id,position,joined_at) VALUES(1,?,?,2)')
        .run(position, position);
      onJoin(db, get(), { id, user_id: position }, position, 2);
    });
  return { db, join, get, ruleHash };
}

test('fixed pool draws without replacement and proof replays all losses and wins', async (t) => {
  const { db, join, get, ruleHash } = activity(t);
  for (let i = 1; i <= 10; i++) join(i);
  assert.equal(get().status, 'drawn');
  assert.equal(stock(db, 1)[0].remaining, 0);
  const winners = db.prepare('SELECT entry_id entryId,prize_id prizeId FROM winners').all();
  assert.equal(winners.length, 3);
  assert.equal(db.prepare('SELECT count(distinct winner_id) n FROM prize_codes').get().n, 3);
  const proof = JSON.parse(get().proof_json);
  const expected = {
    ruleHash,
    seedCommitment: get().seed_commitment,
    lotteryId: 1,
    prizes: stock(db, 1),
    entryCount: 10,
    winnerEntries: winners,
  };
  assert.equal(await verifyInstant(proof, expected), true);
  assert.equal(await verifyInstant(proof, { ...expected, entryCount: 11 }), false);
  const tampered = structuredClone(proof);
  tampered.entries[0].prizeId = proof.entries[0].prizeId ? null : 1;
  assert.equal(await verifyInstant(tampered, expected), false);
  proof.rules.limit = 20;
  assert.equal(await verifyInstant(proof, expected), false);
});
test('probability mode ends on stock exhaustion, no duplicate claims', (t) => {
  const { db, join, get } = activity(t, { pool: 'probability', limit: null });
  join(1);
  assert.equal(get().status, 'published');
  assert.throws(() => join(1));
  join(2);
  join(3);
  assert.equal(get().status, 'drawn');
  claim(db, { id: 1 }, 10);
  claim(db, { id: 1 }, 20);
  assert.equal(db.prepare('SELECT claimed_at FROM prize_claims').get().claimed_at, 10);
});
test('stock shortage rolls back entry, award and code', (t) => {
  const { db, join } = activity(t, { limit: 3 });
  db.exec('DELETE FROM prize_codes');
  assert.throws(() => join(1), /兑换码不足/);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM entries').get().n, 0);
  assert.equal(stock(db, 1)[0].remaining, 3);
});
test('exhausted probability bands remain losses and retain exact boundaries', () => {
  const rules = {
    pool: 'probability',
    prizes: [
      { id: 1, probability: 500000 },
      { id: 2, probability: 1 },
    ],
  };
  const draw = (n) =>
    pick(
      rules,
      new Map([
        [1, 0],
        [2, 1],
      ]),
      0,
      n.toString(16),
    );
  assert.equal(draw(499999), null);
  assert.equal(draw(500000), 2);
  assert.equal(draw(500001), null);
  assert.throws(() =>
    publishRules({ mode: 'instant', pool: 'probability' }, [...rules.prizes, ...rules.prizes]),
  );
  assert.throws(() =>
    publishRules({ mode: 'instant', pool: 'fixed', max_participants: 1 }, [{ quantity: 2 }]),
  );
});
for (const mode of ['timed', 'full'])
  test(mode + ' settles once, including missed deadlines', (t) => {
    const { db, join, get } = activity(t, { mode, limit: 2 });
    join(1);
    settleDue(db, 99);
    assert.equal(get().status, 'published');
    if (mode === 'full') join(2);
    else settleDue(db, 100);
    assert.equal(get().status, 'drawn');
    settleDue(db, 101);
    assert.equal(db.prepare('SELECT count(*) n FROM audit_logs').get().n, 1);
    assert.equal(verifyProof(JSON.parse(get().proof_json)).ok, true);
  });
test('single column CSV validates rows and de-duplicates codes', () => {
  assert.deepEqual(parseCodes('code\r\n"a,b"\r\nb\nb\nc,d\n', true), {
    codes: ['a,b', 'b'],
    invalid: [5],
    duplicates: 1,
  });
});
test('all sample themes parse and produce scoped CSS, broken packages rejected', async () => {
  assert.equal(builtins.size, 13);
  const holidays = [...builtins.values()].filter((t) => t.holiday);
  assert.deepEqual(
    holidays.map((t) => t.holiday),
    [
      '元旦',
      '春节',
      '元宵节',
      '清明节',
      '劳动节',
      '端午节',
      '中秋节',
      '国庆节',
      '万圣节',
      '圣诞节',
    ],
  );
  assert.equal(new Set(holidays.map((t) => t.preview)).size, 10);
  for (const theme of holidays) {
    assert.ok(theme.banner.startsWith('data:image/png'));
    assert.ok(theme.background.startsWith('data:image/png'));
  }
  for (const [id, theme] of builtins) {
    assert.ok(stylesheet(theme).startsWith(`.app-shell[data-theme="${id}"]`));
    assert.ok(theme.preview.startsWith('data:image/png'));
  }
  const data = readFileSync(new URL('../web/public/themes/classic.zip', import.meta.url));
  await assert.rejects(readTheme(data.subarray(0, 100)), /主题包无效/);
  await assert.rejects(
    readTheme(
      Buffer.from(data.toString('latin1').replaceAll('styles.css', 'script.mjs'), 'latin1'),
    ),
    /主题包无效/,
  );
});

test('custom theme keeps the specified lottery component order', async () => {
  const theme = await readTheme(
    readFileSync(new URL('../web/public/themes/lagoon.zip', import.meta.url)),
  );
  assert.equal(theme.id, 'lagoon');
  assert.ok(stylesheet(theme).includes('[data-block="rules"]{order:3}'));
});
