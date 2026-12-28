import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Writable } from 'node:stream';
import request from 'supertest';
import { makeTestContext, authed, verifierFor, ADMIN } from './helpers.js';
import { verifyProof } from '../server/draw.js';
import { iso } from '../server/views.js';

async function createDraft(agent, csrf, overrides = {}) {
  const now = Date.now();
  const res = await agent
    .post('/api/admin/lotteries')
    .set('X-CSRF-Token', csrf)
    .send({
      title: '测试抽奖',
      description: '测试描述',
      rules: '测试规则',
      startAt: now - 60_000,
      endAt: now + 3_600_000,
      ...overrides,
    });
  return res;
}

function addPrize(agent, csrf, lotteryId, options = {}) {
  const {
    name = '奖品',
    description = '奖品描述',
    quantity = 1,
    sortOrder = 0,
    file = 'hello prize',
    filename = 'prize.txt',
    contentType = 'text/plain',
  } = options;
  const req = agent
    .post(`/api/admin/lotteries/${lotteryId}/prizes`)
    .set('X-CSRF-Token', csrf)
    .field('name', name)
    .field('description', description)
    .field('quantity', String(quantity))
    .field('sortOrder', String(sortOrder));
  if (file !== null) {
    req.attach('file', Buffer.isBuffer(file) ? file : Buffer.from(file), { filename, contentType });
  }
  return req;
}

function publish(agent, csrf, id) {
  return agent.post(`/api/admin/lotteries/${id}/publish`).set('X-CSRF-Token', csrf);
}

function draw(agent, csrf, id, body = {}) {
  return agent.post(`/api/admin/lotteries/${id}/draw`).set('X-CSRF-Token', csrf).send(body);
}

async function setupPublished(ctx, prizeOptions = {}, lotteryOptions = {}) {
  const admin = await authed(ctx.app, 'nap_admin');
  const draft = await createDraft(admin.agent, admin.csrf, lotteryOptions);
  assert.equal(draft.status, 201, JSON.stringify(draft.body));
  const id = draft.body.lottery.id;
  const prize = await addPrize(admin.agent, admin.csrf, id, prizeOptions);
  assert.equal(prize.status, 201, JSON.stringify(prize.body));
  const pub = await publish(admin.agent, admin.csrf, id);
  assert.equal(pub.status, 200, JSON.stringify(pub.body));
  return { admin, id, prize: prize.body.prize };
}

test('homepage summary and multiline details survive editing and publishing independently', async (t) => {
  const ctx = makeTestContext();
  t.after(() => ctx.cleanup());
  const { agent, csrf } = await authed(ctx.app, 'nap_admin');
  const description = '第一段\n\n第二段';
  const summary = '首页亮点\n第二行';
  const prizeDescription = '奖品说明第一行\n\n奖品说明第二段';
  const draft = await createDraft(agent, csrf, { summary: '初稿', description });
  assert.equal(draft.body.lottery.summary, '初稿');
  const id = draft.body.lottery.id;
  await agent.patch('/api/admin/lotteries/' + id).set('X-CSRF-Token', csrf).send({ summary }).expect(200);
  await addPrize(agent, csrf, id, { description: prizeDescription }).expect(201);
  await publish(agent, csrf, id).expect(200);
  const list = await request(ctx.app).get('/api/lotteries').query({ q: '首页亮点' }).expect(200);
  assert.equal(list.body.items[0].summary, summary);
  const detail = await request(ctx.app).get('/api/lotteries/' + id).expect(200);
  assert.equal(detail.body.description, description);
  assert.equal(detail.body.prizes[0].description, prizeDescription);
});

test('homepage summary is optional, capped at 200 and independently clearable', async (t) => {
  const ctx = makeTestContext();
  t.after(ctx.cleanup);
  const { agent, csrf } = await authed(ctx.app, 'nap_admin');
  const summary = '奖'.repeat(200);
  const draft = await createDraft(agent, csrf);
  assert.equal(draft.body.lottery.summary, '');
  assert.equal((await createDraft(agent, csrf, { summary: summary + '品' })).status, 400);
  const patch = (data) => agent.patch('/api/admin/lotteries/' + draft.body.lottery.id)
    .set('X-CSRF-Token', csrf).send(data);
  await patch({ summary }).expect(200);
  await patch({ summary: summary + '品' }).expect(400);
  const edited = await patch({ description: '更新详情' }).expect(200);
  assert.equal(edited.body.lottery.summary, summary);
  const cleared = await patch({ summary: '' }).expect(200);
  assert.equal(cleared.body.lottery.summary, '');
  assert.equal(cleared.body.lottery.description, '更新详情');
});

test('admin routes require an admin session and CSRF', async () => {
  const ctx = makeTestContext();
  try {
    const anon = await request(ctx.app).get('/api/admin/stats');
    assert.equal(anon.status, 401);

    const alice = await authed(ctx.app, 'nap_alice');
    const forbidden = await alice.agent.get('/api/admin/stats');
    assert.equal(forbidden.status, 403);

    const admin = await authed(ctx.app, 'nap_admin');
    const noCsrf = await admin.agent.post('/api/admin/lotteries').send({ title: 'x' });
    assert.equal(noCsrf.status, 403);
    assert.equal(noCsrf.body.error.code, 'csrf_failed');

    const ok = await createDraft(admin.agent, admin.csrf);
    assert.equal(ok.status, 201);
  } finally {
    ctx.cleanup();
  }
});

test('draft creation validates times and stays private until published', async () => {
  const ctx = makeTestContext();
  try {
    const admin = await authed(ctx.app, 'nap_admin');
    const created = await createDraft(admin.agent, admin.csrf);
    assert.equal(created.status, 201);
    const lottery = created.body.lottery;
    assert.equal(lottery.status, 'draft');
    assert.match(lottery.seedCommitment, /^[0-9a-f]{64}$/);
    assert.equal(lottery.seed, undefined);

    const bad = await createDraft(admin.agent, admin.csrf, { startAt: 1000, endAt: 500 });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error.code, 'validation_error');

    const badTitle = await createDraft(admin.agent, admin.csrf, { title: '   ' });
    assert.equal(badTitle.status, 400);

    const publicList = await request(ctx.app).get('/api/lotteries');
    assert.equal(publicList.status, 200);
    assert.deepEqual(publicList.body.items, []);

    const publicDetail = await request(ctx.app).get(`/api/lotteries/${lottery.id}`);
    assert.equal(publicDetail.status, 404);

    const adminDetail = await admin.agent.get(`/api/admin/lotteries/${lottery.id}`);
    assert.equal(adminDetail.status, 200);
    assert.equal(adminDetail.body.lottery.id, lottery.id);
    assert.deepEqual(adminDetail.body.prizes, []);
    assert.equal(adminDetail.body.lottery.seed, undefined);
  } finally {
    ctx.cleanup();
  }
});

test('prize upload stores a file and publish requires at least one valid prize', async () => {
  const ctx = makeTestContext();
  try {
    const admin = await authed(ctx.app, 'nap_admin');
    const draft = await createDraft(admin.agent, admin.csrf);
    const id = draft.body.lottery.id;

    const noPrize = await publish(admin.agent, admin.csrf, id);
    assert.equal(noPrize.status, 409);
    assert.equal(noPrize.body.error.code, 'no_prizes');

    const missingFile = await addPrize(admin.agent, admin.csrf, id, { file: null });
    assert.equal(missingFile.status, 400);
    assert.equal(missingFile.body.error.code, 'file_required');

    const badQty = await addPrize(admin.agent, admin.csrf, id, { quantity: 0 });
    assert.equal(badQty.status, 400);

    const uploaded = await addPrize(admin.agent, admin.csrf, id, {
      name: '一等奖',
      description: '一份文件',
      quantity: 2,
      sortOrder: 1,
      file: 'hello prize',
      filename: 'prize.txt',
      contentType: 'text/plain',
    });
    assert.equal(uploaded.status, 201, JSON.stringify(uploaded.body));
    const prize = uploaded.body.prize;
    assert.equal(prize.name, '一等奖');
    assert.equal(prize.quantity, 2);
    assert.equal(prize.fileName, 'prize.txt');
    assert.equal(prize.fileSize, 11);
    assert.equal(prize.fileMime, 'text/plain');
    assert.equal(prize.fileSha256, crypto.createHash('sha256').update('hello prize').digest('hex'));

    const row = ctx.db.prepare('SELECT * FROM prizes WHERE id = ?').get(prize.id);
    const storedPath = path.join(ctx.config.uploadDir, row.file_key);
    assert.equal(fs.existsSync(storedPath), true);
    assert.equal(fs.readFileSync(storedPath, 'utf8'), 'hello prize');

    const published = await publish(admin.agent, admin.csrf, id);
    assert.equal(published.status, 200);
    assert.equal(published.body.lottery.status, 'published');
    assert.ok(published.body.lottery.publishedAt);

    const again = await publish(admin.agent, admin.csrf, id);
    assert.equal(again.status, 409);

    const addAfterPublish = await addPrize(admin.agent, admin.csrf, id);
    assert.equal(addAfterPublish.status, 409);
    assert.equal(addAfterPublish.body.error.code, 'invalid_state');

    const publicList = await request(ctx.app).get('/api/lotteries');
    assert.equal(publicList.body.items.length, 1);
    assert.equal(publicList.body.items[0].entryCount, 0);
    assert.equal(publicList.body.items[0].prizeCount, 1);

    const detail = await request(ctx.app).get(`/api/lotteries/${id}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.body.title, '测试抽奖');
    assert.equal(detail.body.prizes.length, 1);
    assert.equal(detail.body.prizes[0].fileName, 'prize.txt');
    assert.equal(detail.body.prizes[0].fileKey, undefined);
    assert.equal(detail.body.seed, null);
    assert.equal(detail.body.proof, null);
    assert.equal(detail.body.phase, 'open');
  } finally {
    ctx.cleanup();
  }
});

test('users join once within the time window and capacity is enforced', async () => {
  let now = 1_800_000_000_000;
  const ctx = makeTestContext({ clock: () => now });
  try {
    const alice = await authed(ctx.app, 'nap_alice');
    const bob = await authed(ctx.app, 'nap_bob');
    const admin = await authed(ctx.app, 'nap_admin');

    const draft = await createDraft(admin.agent, admin.csrf, {
      startAt: now - 1000,
      endAt: now + 60_000,
    });
    const id = draft.body.lottery.id;
    await addPrize(admin.agent, admin.csrf, id, { quantity: 1 });
    await publish(admin.agent, admin.csrf, id);

    const anonJoin = await request(ctx.app).post(`/api/lotteries/${id}/join`);
    assert.equal(anonJoin.status, 401);

    const noCsrf = await alice.agent.post(`/api/lotteries/${id}/join`);
    assert.equal(noCsrf.status, 403);

    const joined = await alice.agent.post(`/api/lotteries/${id}/join`).set('X-CSRF-Token', alice.csrf);
    assert.equal(joined.status, 200, JSON.stringify(joined.body));
    assert.ok(joined.body.entry.id);

    const duplicate = await alice.agent
      .post(`/api/lotteries/${id}/join`)
      .set('X-CSRF-Token', alice.csrf);
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.body.error.code, 'already_joined');

    const detail = await alice.agent.get(`/api/lotteries/${id}`);
    assert.equal(detail.body.entryCount, 1);
    assert.equal(detail.body.myEntry.id, joined.body.entry.id);
    assert.equal(JSON.stringify(detail.body).includes('alice@example.com'), false);

    const anonDetail = await request(ctx.app).get(`/api/lotteries/${id}`);
    assert.equal(anonDetail.body.myEntry, null);

    const bobDetail = await bob.agent.get(`/api/lotteries/${id}`);
    assert.equal(bobDetail.body.myEntry, null);

    const entries = await alice.agent.get('/api/me/entries');
    assert.equal(entries.status, 200);
    assert.equal(entries.body.items.length, 1);
    assert.equal(entries.body.items[0].lotteryId, id);
    assert.equal(entries.body.items[0].win, null);

    // Capacity limit.
    const limitedDraft = await createDraft(admin.agent, admin.csrf, {
      startAt: now - 1000,
      endAt: now + 60_000,
      maxParticipants: 1,
      title: '限额抽奖',
    });
    const limitedId = limitedDraft.body.lottery.id;
    await addPrize(admin.agent, admin.csrf, limitedId, { quantity: 1 });
    await publish(admin.agent, admin.csrf, limitedId);
    const first = await alice.agent
      .post(`/api/lotteries/${limitedId}/join`)
      .set('X-CSRF-Token', alice.csrf);
    assert.equal(first.status, 200);
    const full = await bob.agent.post(`/api/lotteries/${limitedId}/join`).set('X-CSRF-Token', bob.csrf);
    assert.equal(full.status, 409);
    assert.equal(full.body.error.code, 'full');

    // Time window.
    const timedDraft = await createDraft(admin.agent, admin.csrf, {
      startAt: now + 10_000,
      endAt: now + 20_000,
      title: '定时抽奖',
    });
    const timedId = timedDraft.body.lottery.id;
    await addPrize(admin.agent, admin.csrf, timedId, { quantity: 1 });
    await publish(admin.agent, admin.csrf, timedId);

    const early = await alice.agent
      .post(`/api/lotteries/${timedId}/join`)
      .set('X-CSRF-Token', alice.csrf);
    assert.equal(early.status, 409);
    assert.equal(early.body.error.code, 'not_started');

    now += 11_000;
    const onTime = await alice.agent
      .post(`/api/lotteries/${timedId}/join`)
      .set('X-CSRF-Token', alice.csrf);
    assert.equal(onTime.status, 200);

    now += 10_000;
    const late = await bob.agent.post(`/api/lotteries/${timedId}/join`).set('X-CSRF-Token', bob.csrf);
    assert.equal(late.status, 409);
    assert.equal(late.body.error.code, 'ended');
  } finally {
    ctx.cleanup();
  }
});

test('draw requires force before the end, is deterministic, verifiable and idempotent', async () => {
  let now = 1_800_000_000_000;
  const ctx = makeTestContext({ clock: () => now });
  try {
    const admin = await authed(ctx.app, 'nap_admin');
    const alice = await authed(ctx.app, 'nap_alice');
    const bob = await authed(ctx.app, 'nap_bob');

    const draft = await createDraft(admin.agent, admin.csrf, {
      startAt: now - 1000,
      endAt: now + 60_000,
    });
    const id = draft.body.lottery.id;
    const prizeRes = await addPrize(admin.agent, admin.csrf, id, {
      name: '唯一奖品',
      quantity: 1,
      file: 'winner content',
      filename: 'winner.txt',
    });
    const prizeId = prizeRes.body.prize.id;
    await publish(admin.agent, admin.csrf, id);

    await alice.agent.post(`/api/lotteries/${id}/join`).set('X-CSRF-Token', alice.csrf);
    await bob.agent.post(`/api/lotteries/${id}/join`).set('X-CSRF-Token', bob.csrf);

    const nonAdmin = await alice.agent
      .post(`/api/admin/lotteries/${id}/draw`)
      .set('X-CSRF-Token', alice.csrf)
      .send({});
    assert.equal(nonAdmin.status, 403);

    const early = await draw(admin.agent, admin.csrf, id);
    assert.equal(early.status, 409);
    assert.equal(early.body.error.code, 'not_ended');

    const drawn = await draw(admin.agent, admin.csrf, id, { force: true });
    assert.equal(drawn.status, 200, JSON.stringify(drawn.body));
    assert.equal(drawn.body.lottery.status, 'drawn');
    assert.equal(drawn.body.winners.length, 1);
    assert.equal(verifyProof(drawn.body.proof).ok, true);
    assert.equal(drawn.body.proof.seedCommitment, drawn.body.lottery.seedCommitment);
    assert.equal(
      crypto.createHash('sha256').update(Buffer.from(drawn.body.proof.seed, 'hex')).digest('hex'),
      drawn.body.lottery.seedCommitment,
    );

    const winner = drawn.body.winners[0];
    assert.ok([alice.user.username, bob.user.username].includes(winner.username));

    const again = await draw(admin.agent, admin.csrf, id, { force: true });
    assert.equal(again.status, 409);
    assert.equal(again.body.error.code, 'already_drawn');

    const detail = await request(ctx.app).get(`/api/lotteries/${id}`);
    assert.equal(detail.body.status, 'drawn');
    assert.equal(detail.body.phase, 'drawn');
    assert.equal(detail.body.seed, drawn.body.proof.seed);
    assert.equal(verifyProof(detail.body.proof).ok, true);
    assert.equal(detail.body.winners.length, 1);
    assert.equal(detail.body.winners[0].winners.length, 1);
    assert.equal(JSON.stringify(detail.body).includes('@example.com'), false);
    assert.equal(typeof detail.body.winners[0].winners[0].entryId, 'number');

    const publicContext = {
      lotteryId: detail.body.id,
      seedCommitment: detail.body.seedCommitment,
      prizes: detail.body.prizes.map((item) => ({ id: item.id, quantity: item.quantity })),
      winnerEntries: detail.body.winners.flatMap((group) =>
        group.winners.map((item) => ({ prizeId: group.prizeId, entryId: item.entryId })),
      ),
    };
    assert.equal(verifyProof(detail.body.proof, publicContext).ok, true);
    assert.equal(
      verifyProof(detail.body.proof, { ...publicContext, lotteryId: detail.body.id + 1 }).ok,
      false,
    );
    assert.equal(
      verifyProof(detail.body.proof, {
        ...publicContext,
        winnerEntries: [],
      }).ok,
      false,
    );

    // Winner/loser access to the prize file.
    const winnerAgent = winner.username === 'alice' ? alice : bob;
    const loserAgent = winner.username === 'alice' ? bob : alice;

    const winnerFile = await winnerAgent.agent.get(`/api/prizes/${prizeId}/file`);
    assert.equal(winnerFile.status, 200);
    assert.equal(winnerFile.body.toString('utf8'), 'winner content');
    assert.match(winnerFile.headers['content-disposition'], /^attachment/);
    assert.equal(winnerFile.headers['x-content-type-options'], 'nosniff');

    const inlineFile = await winnerAgent.agent.get(`/api/prizes/${prizeId}/file?inline=1`);
    assert.equal(inlineFile.status, 200);
    assert.match(inlineFile.headers['content-disposition'], /^inline/);
    assert.match(inlineFile.headers['content-type'], /^text\/plain/);

    const loserFile = await loserAgent.agent.get(`/api/prizes/${prizeId}/file`);
    assert.equal(loserFile.status, 403);

    const anonFile = await request(ctx.app).get(`/api/prizes/${prizeId}/file`);
    assert.equal(anonFile.status, 401);

    const adminFile = await admin.agent.get(`/api/prizes/${prizeId}/file`);
    assert.equal(adminFile.status, 200);

    const winnerWins = await winnerAgent.agent.get('/api/me/wins');
    assert.equal(winnerWins.body.items.length, 1);
    assert.equal(winnerWins.body.items[0].prizeId, prizeId);
    assert.equal(winnerWins.body.items[0].downloadUrl, `/api/prizes/${prizeId}/file`);

    const loserWins = await loserAgent.agent.get('/api/me/wins');
    assert.equal(loserWins.body.items.length, 0);

    // Joining after the draw is rejected.
    const lateJoin = await loserAgent.agent
      .post(`/api/lotteries/${id}/join`)
      .set('X-CSRF-Token', loserAgent.csrf);
    assert.equal(lateJoin.status, 409);

    // Published/drawn lotteries cannot be edited, cancelled or deleted.
    const edit = await admin.agent
      .patch(`/api/admin/lotteries/${id}`)
      .set('X-CSRF-Token', admin.csrf)
      .send({ title: '改名' });
    assert.equal(edit.status, 409);
    const cancel = await admin.agent
      .post(`/api/admin/lotteries/${id}/cancel`)
      .set('X-CSRF-Token', admin.csrf);
    assert.equal(cancel.status, 409);
    const del = await admin.agent.delete(`/api/admin/lotteries/${id}`).set('X-CSRF-Token', admin.csrf);
    assert.equal(del.status, 409);

    // A lottery with no entries cannot be drawn.
    const emptyDraft = await createDraft(admin.agent, admin.csrf, {
      title: '无人抽奖',
      startAt: now - 1000,
      endAt: now + 60_000,
    });
    const emptyId = emptyDraft.body.lottery.id;
    await addPrize(admin.agent, admin.csrf, emptyId);
    await publish(admin.agent, admin.csrf, emptyId);
    const emptyDraw = await draw(admin.agent, admin.csrf, emptyId, { force: true });
    assert.equal(emptyDraw.status, 409);
    assert.equal(emptyDraw.body.error.code, 'no_entries');
  } finally {
    ctx.cleanup();
  }
});

test('draft and cancelled lotteries can be deleted and their files removed', async () => {
  const ctx = makeTestContext();
  try {
    const admin = await authed(ctx.app, 'nap_admin');

    const draft = await createDraft(admin.agent, admin.csrf);
    const draftId = draft.body.lottery.id;
    const prize = await addPrize(admin.agent, admin.csrf, draftId);
    const row = ctx.db.prepare('SELECT * FROM prizes WHERE id = ?').get(prize.body.prize.id);
    const filePath = path.join(ctx.config.uploadDir, row.file_key);
    assert.equal(fs.existsSync(filePath), true);

    const deleted = await admin.agent
      .delete(`/api/admin/lotteries/${draftId}`)
      .set('X-CSRF-Token', admin.csrf);
    assert.equal(deleted.status, 200);
    assert.equal(fs.existsSync(filePath), false);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM lotteries WHERE id = ?').get(draftId).n, 0);
    assert.equal(
      ctx.db.prepare('SELECT COUNT(*) AS n FROM prizes WHERE lottery_id = ?').get(draftId).n,
      0,
    );

    const pub = await createDraft(admin.agent, admin.csrf, { title: '取消测试' });
    const pubId = pub.body.lottery.id;
    await addPrize(admin.agent, admin.csrf, pubId);
    await publish(admin.agent, admin.csrf, pubId);

    const cancel = await admin.agent
      .post(`/api/admin/lotteries/${pubId}/cancel`)
      .set('X-CSRF-Token', admin.csrf);
    assert.equal(cancel.status, 200);
    assert.equal(cancel.body.lottery.status, 'cancelled');

    const publicDetail = await request(ctx.app).get(`/api/lotteries/${pubId}`);
    assert.equal(publicDetail.status, 404);

    const del = await admin.agent
      .delete(`/api/admin/lotteries/${pubId}`)
      .set('X-CSRF-Token', admin.csrf);
    assert.equal(del.status, 200);
  } finally {
    ctx.cleanup();
  }
});

test('admin can inspect participants, users and audit logs and export CSV', async () => {
  const ctx = makeTestContext();
  try {
    const admin = await authed(ctx.app, 'nap_admin');
    const alice = await authed(ctx.app, 'nap_alice');
    const bob = await authed(ctx.app, 'nap_bob');

    const draft = await createDraft(admin.agent, admin.csrf);
    const id = draft.body.lottery.id;
    const prize = await addPrize(admin.agent, admin.csrf, id, { quantity: 1, name: 'CSV 奖品' });
    await publish(admin.agent, admin.csrf, id);
    await alice.agent.post(`/api/lotteries/${id}/join`).set('X-CSRF-Token', alice.csrf);
    await bob.agent.post(`/api/lotteries/${id}/join`).set('X-CSRF-Token', bob.csrf);
    const drawn = await draw(admin.agent, admin.csrf, id, { force: true });
    assert.equal(drawn.status, 200);

    const page1 = await admin.agent.get(`/api/admin/lotteries/${id}/participants?page=1&pageSize=1`);
    assert.equal(page1.status, 200);
    assert.equal(page1.body.total, 2);
    assert.equal(page1.body.items.length, 1);
    assert.match(page1.body.items[0].email, /@example\.com$/);

    const page2 = await admin.agent.get(`/api/admin/lotteries/${id}/participants?page=2&pageSize=1`);
    assert.equal(page2.body.items.length, 1);
    assert.notEqual(page2.body.items[0].entryId, page1.body.items[0].entryId);
    const participants = [...page1.body.items, ...page2.body.items];
    assert.equal(participants.filter((item) => item.winner).length, 1);
    assert.equal(participants.filter((item) => !item.winner).length, 1);

    const search = await admin.agent.get(
      `/api/admin/lotteries/${id}/participants?q=${encodeURIComponent('alice@example.com')}`,
    );
    assert.equal(search.body.total, 1);
    assert.equal(search.body.items[0].username, 'alice');

    const users = await admin.agent.get('/api/admin/users?q=alice');
    assert.equal(users.status, 200);
    assert.equal(users.body.total, 1);
    assert.equal(users.body.items[0].username, 'alice');
    assert.equal(users.body.items[0].entryCount, 1);
    assert.equal(users.body.items[0].winCount, drawn.body.winners[0].username === 'alice' ? 1 : 0);

    const audit = await admin.agent.get('/api/admin/audit?page=1&pageSize=100');
    assert.equal(audit.status, 200);
    const actions = new Set(audit.body.items.map((item) => item.action));
    for (const action of [
      'auth.login',
      'lottery.create',
      'prize.create',
      'lottery.publish',
      'lottery.draw',
    ]) {
      assert.equal(actions.has(action), true, `missing audit action ${action}`);
    }

    const stats = await admin.agent.get('/api/admin/stats');
    assert.equal(stats.status, 200);
    assert.equal(stats.body.users, 3);
    assert.equal(stats.body.lotteries, 1);
    assert.equal(stats.body.entries, 2);
    assert.equal(stats.body.winners, 1);

    const participantsCsv = await admin.agent.get(`/api/admin/lotteries/${id}/export?type=participants`);
    assert.equal(participantsCsv.status, 200);
    assert.match(participantsCsv.headers['content-type'], /text\/csv/);
    assert.equal(participantsCsv.text.charCodeAt(0), 0xfeff);
    assert.match(participantsCsv.text, /用户名,邮箱/);
    assert.match(participantsCsv.text, /alice@example\.com/);
    assert.match(participantsCsv.text, /bob@example\.com/);

    const winnersCsv = await admin.agent.get(`/api/admin/lotteries/${id}/export?type=winners`);
    assert.equal(winnersCsv.status, 200);
    assert.match(winnersCsv.text, /奖品,序号/);
    assert.match(winnersCsv.text, /CSV 奖品/);

    const auditAfterExport = await admin.agent.get('/api/admin/audit?page=1&pageSize=100');
    assert.equal(
      auditAfterExport.body.items.some((item) => item.action === 'lottery.export'),
      true,
    );

    const nonAdmin = await alice.agent.get(`/api/admin/lotteries/${id}/export?type=participants`);
    assert.equal(nonAdmin.status, 403);

    const adminDetail = await admin.agent.get(`/api/admin/lotteries/${id}`);
    assert.equal(adminDetail.status, 200);
    assert.equal(adminDetail.body.prizes[0].id, prize.body.prize.id);
    assert.equal(adminDetail.body.winners[0].email.includes('@example.com'), true);
    assert.equal(
      verifyProof(adminDetail.body.proof, {
        lotteryId: adminDetail.body.lottery.id,
        seedCommitment: adminDetail.body.lottery.seedCommitment,
        prizes: adminDetail.body.prizes.map((item) => ({ id: item.id, quantity: item.quantity })),
        winnerEntries: adminDetail.body.winners.map((item) => ({
          prizeId: item.prizeId,
          entryId: item.entryId,
        })),
      }).ok,
      true,
    );
  } finally {
    ctx.cleanup();
  }
});

test('upload security: filenames are sanitized and empty/oversized files are rejected', async () => {
  const ctx = makeTestContext();
  try {
    const admin = await authed(ctx.app, 'nap_admin');
    const draft = await createDraft(admin.agent, admin.csrf);
    const id = draft.body.lottery.id;

    const traversal = await addPrize(admin.agent, admin.csrf, id, {
      filename: '../../evil.txt',
      file: 'evil',
    });
    assert.equal(traversal.status, 201);
    assert.equal(traversal.body.prize.fileName, 'evil.txt');
    assert.equal(traversal.body.prize.fileName.includes('/'), false);

    const row = ctx.db.prepare('SELECT * FROM prizes WHERE id = ?').get(traversal.body.prize.id);
    assert.match(row.file_key, /^[0-9a-f-]{36}$/);
    assert.equal(fs.existsSync(path.join(ctx.config.uploadDir, row.file_key)), true);
    assert.equal(fs.existsSync(path.join(ctx.config.dataDir, 'evil.txt')), false);

    const empty = await addPrize(admin.agent, admin.csrf, id, {
      filename: 'empty.txt',
      file: Buffer.alloc(0),
    });
    assert.equal(empty.status, 400);
    assert.equal(empty.body.error.code, 'empty_file');

    const tinyCtx = makeTestContext({ config: { maxUploadBytes: 10 } });
    try {
      const tinyAdmin = await authed(tinyCtx.app, 'nap_admin');
      const tinyDraft = await createDraft(tinyAdmin.agent, tinyAdmin.csrf);
      const tooBig = await addPrize(tinyAdmin.agent, tinyAdmin.csrf, tinyDraft.body.lottery.id, {
        file: 'more than ten bytes',
        filename: 'big.txt',
      });
      assert.equal(tooBig.status, 413);
      assert.equal(tooBig.body.error.code, 'file_too_large');
    } finally {
      tinyCtx.cleanup();
    }
  } finally {
    ctx.cleanup();
  }
});

test('binary prize files are forced to download and inline preview stays sandboxed', async () => {
  const ctx = makeTestContext();
  try {
    const admin = await authed(ctx.app, 'nap_admin');
    const alice = await authed(ctx.app, 'nap_alice');
    const draft = await createDraft(admin.agent, admin.csrf);
    const id = draft.body.lottery.id;
    const prize = await addPrize(admin.agent, admin.csrf, id, {
      file: Buffer.from([0, 1, 2, 3, 4, 5]),
      filename: 'data.bin',
      contentType: 'application/octet-stream',
    });
    await publish(admin.agent, admin.csrf, id);
    await alice.agent.post(`/api/lotteries/${id}/join`).set('X-CSRF-Token', alice.csrf);
    await draw(admin.agent, admin.csrf, id, { force: true });

    const download = await alice.agent.get(`/api/prizes/${prize.body.prize.id}/file?inline=1`);
    assert.equal(download.status, 200);
    assert.match(download.headers['content-disposition'], /^attachment/);
    assert.equal(download.headers['content-type'], 'application/octet-stream');
    assert.match(download.headers['content-security-policy'], /sandbox/);
    assert.equal(download.headers['cache-control'], 'private, no-store');
  } finally {
    ctx.cleanup();
  }
});

test('CSV export neutralizes spreadsheet formula injection', async () => {
  const map = {
    nap_admin: { ...ADMIN },
    nap_evil: {
      username: '=cmd',
      email: '+evil@example.com',
      displayName: '@evil',
      groupName: 'g',
      upstreamUserId: 999,
      role: 1,
    },
  };
  const ctx = makeTestContext({ verifyKey: verifierFor(map) });
  try {
    const admin = await authed(ctx.app, 'nap_admin');
    const evil = await authed(ctx.app, 'nap_evil');
    const draft = await createDraft(admin.agent, admin.csrf);
    const id = draft.body.lottery.id;
    await addPrize(admin.agent, admin.csrf, id);
    await publish(admin.agent, admin.csrf, id);
    await evil.agent.post(`/api/lotteries/${id}/join`).set('X-CSRF-Token', evil.csrf);
    await draw(admin.agent, admin.csrf, id, { force: true });

    const csv = await admin.agent.get(`/api/admin/lotteries/${id}/export?type=participants`);
    assert.equal(csv.status, 200);
    assert.match(csv.text, /'=cmd/);
    assert.match(csv.text, /'\+evil@example\.com/);
    assert.match(csv.text, /'@evil/);
  } finally {
    ctx.cleanup();
  }
});

test('extreme/invalid timestamps are rejected before persistence and iso() is safe', async () => {
  const ctx = makeTestContext();
  try {
    const admin = await authed(ctx.app, 'nap_admin');
    const bad = await createDraft(admin.agent, admin.csrf, {
      startAt: 1e20,
      endAt: 1e20 + 1000,
    });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error.code, 'validation_error');
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM lotteries').get().n, 0);

    const list = await admin.agent.get('/api/admin/lotteries');
    assert.equal(list.status, 200);
    assert.equal(list.body.total, 0);
    assert.equal(iso(1e20), null);
  } finally {
    ctx.cleanup();
  }
});

test('admin lottery list supports pagination, status filtering and search', async () => {
  const ctx = makeTestContext();
  try {
    const admin = await authed(ctx.app, 'nap_admin');
    const now = Date.now();
    for (const title of ['Alpha', 'Beta', 'Gamma']) {
      const res = await createDraft(admin.agent, admin.csrf, {
        title,
        startAt: now - 1000,
        endAt: now + 60_000,
      });
      assert.equal(res.status, 201);
    }

    const page = await admin.agent.get('/api/admin/lotteries?page=1&pageSize=2');
    assert.equal(page.status, 200);
    assert.equal(page.body.total, 3);
    assert.equal(page.body.items.length, 2);
    assert.equal(page.body.page, 1);
    assert.equal(page.body.pageSize, 2);

    const second = await admin.agent.get('/api/admin/lotteries?page=2&pageSize=2');
    assert.equal(second.body.items.length, 1);

    const filtered = await admin.agent.get('/api/admin/lotteries?status=draft&q=Alpha');
    assert.equal(filtered.body.total, 1);
    assert.equal(filtered.body.items[0].title, 'Alpha');

    const none = await admin.agent.get('/api/admin/lotteries?status=drawn');
    assert.equal(none.body.total, 0);
  } finally {
    ctx.cleanup();
  }
});

test('draft lottery metadata can be edited; published lotteries are locked', async () => {
  const ctx = makeTestContext();
  try {
    const admin = await authed(ctx.app, 'nap_admin');
    const now = Date.now();
    const draft = await createDraft(admin.agent, admin.csrf, {
      startAt: now - 1000,
      endAt: now + 60_000,
    });
    const id = draft.body.lottery.id;

    const patch = await admin.agent
      .patch(`/api/admin/lotteries/${id}`)
      .set('X-CSRF-Token', admin.csrf)
      .send({
        title: '改名抽奖',
        description: '新描述',
        rules: '新规则',
        maxParticipants: 5,
        startAt: now - 2000,
        endAt: now + 120_000,
      });
    assert.equal(patch.status, 200, JSON.stringify(patch.body));
    assert.equal(patch.body.lottery.title, '改名抽奖');
    assert.equal(patch.body.lottery.description, '新描述');
    assert.equal(patch.body.lottery.rules, '新规则');
    assert.equal(patch.body.lottery.maxParticipants, 5);
    assert.equal(patch.body.lottery.endAt, new Date(now + 120_000).toISOString());

    const bad = await admin.agent
      .patch(`/api/admin/lotteries/${id}`)
      .set('X-CSRF-Token', admin.csrf)
      .send({ startAt: 1e20, endAt: 1e20 + 1 });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error.code, 'validation_error');

    await addPrize(admin.agent, admin.csrf, id);
    await publish(admin.agent, admin.csrf, id);
    const locked = await admin.agent
      .patch(`/api/admin/lotteries/${id}`)
      .set('X-CSRF-Token', admin.csrf)
      .send({ title: '不能改' });
    assert.equal(locked.status, 409);
    assert.equal(locked.body.error.code, 'invalid_state');
  } finally {
    ctx.cleanup();
  }
});

test('prizes can be edited, replaced and deleted only while draft', async () => {
  const ctx = makeTestContext();
  try {
    const admin = await authed(ctx.app, 'nap_admin');
    const draft = await createDraft(admin.agent, admin.csrf);
    const id = draft.body.lottery.id;

    const created = await addPrize(admin.agent, admin.csrf, id, {
      name: '旧奖品',
      quantity: 1,
      file: 'old content',
      filename: 'old.txt',
    });
    const prizeId = created.body.prize.id;
    let row = ctx.db.prepare('SELECT * FROM prizes WHERE id = ?').get(prizeId);
    const oldPath = path.join(ctx.config.uploadDir, row.file_key);
    assert.equal(fs.existsSync(oldPath), true);

    const jsonEdit = await admin.agent
      .patch(`/api/admin/prizes/${prizeId}`)
      .set('X-CSRF-Token', admin.csrf)
      .send({ name: '新名字', quantity: 3, sortOrder: 2 });
    assert.equal(jsonEdit.status, 200, JSON.stringify(jsonEdit.body));
    assert.equal(jsonEdit.body.prize.name, '新名字');
    assert.equal(jsonEdit.body.prize.quantity, 3);
    assert.equal(jsonEdit.body.prize.sortOrder, 2);

    const replace = await admin.agent
      .patch(`/api/admin/prizes/${prizeId}`)
      .set('X-CSRF-Token', admin.csrf)
      .field('name', '替换后')
      .field('quantity', '2')
      .attach('file', Buffer.from('new content'), {
        filename: 'new.txt',
        contentType: 'text/plain',
      });
    assert.equal(replace.status, 200, JSON.stringify(replace.body));
    assert.equal(replace.body.prize.name, '替换后');
    assert.equal(replace.body.prize.fileName, 'new.txt');
    row = ctx.db.prepare('SELECT * FROM prizes WHERE id = ?').get(prizeId);
    assert.equal(fs.existsSync(oldPath), false);
    const newPath = path.join(ctx.config.uploadDir, row.file_key);
    assert.equal(fs.existsSync(newPath), true);

    const del = await admin.agent.delete(`/api/admin/prizes/${prizeId}`).set('X-CSRF-Token', admin.csrf);
    assert.equal(del.status, 200);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM prizes WHERE id = ?').get(prizeId).n, 0);
    assert.equal(fs.existsSync(newPath), false);

    const second = await addPrize(admin.agent, admin.csrf, id);
    await publish(admin.agent, admin.csrf, id);
    const lockedEdit = await admin.agent
      .patch(`/api/admin/prizes/${second.body.prize.id}`)
      .set('X-CSRF-Token', admin.csrf)
      .send({ name: '不能改' });
    assert.equal(lockedEdit.status, 409);
    const lockedDelete = await admin.agent
      .delete(`/api/admin/prizes/${second.body.prize.id}`)
      .set('X-CSRF-Token', admin.csrf);
    assert.equal(lockedDelete.status, 409);
  } finally {
    ctx.cleanup();
  }
});

test('a lottery can have at most maxPrizesPerLottery prizes', async () => {
  const ctx = makeTestContext({ config: { maxPrizesPerLottery: 2 } });
  try {
    const admin = await authed(ctx.app, 'nap_admin');
    const draft = await createDraft(admin.agent, admin.csrf);
    const id = draft.body.lottery.id;
    assert.equal((await addPrize(admin.agent, admin.csrf, id)).status, 201);
    assert.equal((await addPrize(admin.agent, admin.csrf, id)).status, 201);
    const third = await addPrize(admin.agent, admin.csrf, id);
    assert.equal(third.status, 409);
    assert.equal(third.body.error.code, 'too_many_prizes');
  } finally {
    ctx.cleanup();
  }
});

test('instant joins are idempotent, awards private and redeemable before close', async (t) => {
  const ctx = makeTestContext();
  t.after(() => ctx.cleanup());
  const admin = await authed(ctx.app, 'nap_admin'),
    alice = await authed(ctx.app, 'nap_alice'),
    bob = await authed(ctx.app, 'nap_bob');
  const {
    body: {
      lottery: { id },
    },
  } = await createDraft(admin.agent, admin.csrf, {
    mode: 'instant',
    pool: 'fixed',
    maxParticipants: 2,
    game: 'wheel',
  });
  const post = (path) => admin.agent.post('/api/admin/' + path).set('X-CSRF-Token', admin.csrf);
  const {
    body: { prize },
  } = await post(`lotteries/${id}/prizes`)
    .send({ name: 'pass', kind: 'code', quantity: 2, codes: 'secret-one\nsecret-one' })
    .expect(201);
  await post(`lotteries/${id}/publish`).expect(409);
  await post(`prizes/${prize.id}/codes`)
    .attach('file', Buffer.from('"兑换码"\n"secret-two"\nsecret-two'), 'batch.csv')
    .expect(200);
  await post(`lotteries/${id}/publish`).expect(200);
  const join = (u) => u.agent.post(`/api/lotteries/${id}/join`).set('X-CSRF-Token', u.csrf);
  const [a, b] = await Promise.all([join(alice), join(alice)]);
  assert.deepEqual(a.body, b.body);
  assert.equal(a.body.result, 'won');
  const content = `/api/prizes/${prize.id}/content`;
  await bob.agent.get(content).expect(403);
  const first = await alice.agent.get(content).expect(200);
  assert.equal(first.body.content, 'secret-one');
  await post(`lotteries/${id}/cancel`).expect(409);
  await join(bob).expect(200);
  assert.equal((await bob.agent.get(content)).body.content, 'secret-two');
  assert.equal((await alice.agent.get(content)).body.content, first.body.content);
  const detail = await request(ctx.app).get(`/api/lotteries/${id}`).expect(200);
  assert.equal(detail.body.proof.version, 2);
  assert.doesNotMatch(detail.text, /secret-/);
  assert.doesNotMatch(JSON.stringify(ctx.db.prepare('SELECT * FROM audit_logs').all()), /secret-/);
});

test('theme package install, preview, activation and removal are isolated', async (t) => {
  const ctx = makeTestContext();
  t.after(() => ctx.cleanup());
  const { agent, csrf } = await authed(ctx.app, 'nap_admin');
  const theme = '/api/admin/themes',
    active = '/api/themes/active';
  const catalog = (await agent.get(theme).expect(200)).body;
  assert.equal(catalog.items.length, 13);
  assert.equal(catalog.items.filter((item) => item.holiday).length, 10);
  assert.ok((await agent.get(active + '?preview=mid-autumn')).body.banner.startsWith('data:image/png'));
  assert.equal((await agent.get(active)).body.id, 'classic');
  const sample = fs.readFileSync(new URL('../web/public/themes/lagoon.zip', import.meta.url));
  const install = () =>
    agent
      .post(theme + '/install')
      .set('X-CSRF-Token', csrf)
      .attach('file', sample, 'lagoon.zip');
  await install().expect(201);
  await install().expect(409);
  assert.equal((await agent.get(active + '?preview=lagoon')).body.id, 'lagoon');
  assert.equal((await request(ctx.app).get(active + '?preview=lagoon')).body.id, 'classic');
  const activate = (id) => agent.post(theme + '/' + id + '/activate').set('X-CSRF-Token', csrf);
  await activate('lagoon').expect(200);
  const remove = () => agent.delete(theme + '/lagoon').set('X-CSRF-Token', csrf);
  await remove().expect(409);
  await activate('classic').expect(200);
  await remove().expect(200);
});

for (const mode of ['timed', 'full']) {
  test(mode + ' cannot be drawn early by an administrator', async (t) => {
    const ctx = makeTestContext();
    t.after(ctx.cleanup);
    const { admin, id } = await setupPublished(ctx, {}, { mode, maxParticipants: 100 });
    await draw(admin.agent, admin.csrf, id, { force: true }).expect(409);
    assert.equal(ctx.db.prepare('SELECT status FROM lotteries WHERE id=?').get(id).status, 'published');
  });
}

test('public list filters and sorts before paging with a maximum of 200 results', async (t) => {
  const ctx = makeTestContext();
  t.after(ctx.cleanup);
  const { user } = await authed(ctx.app, 'nap_admin');
  const add = ctx.db.prepare(
    "INSERT INTO lotteries(title,status,start_at,end_at,seed,seed_commitment,created_by,created_at,updated_at) VALUES(?,'published',0,?,'','',?,?,1)",
  );
  add.run('First', Date.now() + 100000, user.id, 1);
  for (let i = 2; i <= 201; i++) add.run('Past-' + i, 1, user.id, i);
  const list = (query) => request(ctx.app).get('/api/lotteries').query(query);
  const { body } = await list({}).expect(200);
  assert.equal(body.total, 201);
  assert.equal(body.items.length, 200);
  assert.equal(body.items[0].title, 'First');
  const last = await list({ page: 2 }).expect(200);
  assert.deepEqual(last.body.items.map((item) => item.title), ['Past-2']);
  const found = await list({ status: 'ended', q: 'past-2', pageSize: 1 }).expect(200);
  assert.equal(found.body.total, 13);
  assert.equal(found.body.items[0].title, 'Past-201');
  await list({ pageSize: 201 }).expect(400);
});

test('theme reset must be an explicit boolean true', async (t) => {
  const ctx = makeTestContext();
  t.after(ctx.cleanup);
  const { agent, csrf } = await authed(ctx.app, 'nap_admin');
  const reset = (value) => agent.post('/api/admin/themes/classic/settings')
    .set('X-CSRF-Token', csrf).send({ reset: value });
  await reset('false').expect(400);
  await reset(true).expect(200);
});

test('streamed prize files survive commit and are discarded on validation failure', async (t) => {
  const ctx = makeTestContext();
  t.after(() => ctx.cleanup());
  const { agent, csrf } = await authed(ctx.app, 'nap_admin');
  const {
    body: { lottery },
  } = await createDraft(agent, csrf);
  const file = Buffer.alloc(1024 * 1024 + 9, 65);
  const created = await addPrize(agent, csrf, lottery.id, { file });
  assert.equal(created.status, 201);
  assert.equal(
    created.body.prize.fileSha256,
    crypto.createHash('sha256').update(file).digest('hex'),
  );
  const files = fs.readdirSync(ctx.config.uploadDir);
  assert.equal(files.length, 1);
  const rejected = await addPrize(agent, csrf, lottery.id, { file: Buffer.alloc(0) });
  assert.equal(rejected.status, 400);
  await agent
    .post('/api/admin/lotteries/' + lottery.id + '/prizes')
    .set('X-CSRF-Token', csrf)
    .attach('file', file, 'test.txt')
    .expect(400);
  assert.deepEqual(fs.readdirSync(ctx.config.uploadDir), files);
});

test('a disk write error removes partial prize data without changing inventory', async (t) => {
  const ctx = makeTestContext();
  t.after(() => ctx.cleanup());
  const { agent, csrf } = await authed(ctx.app, 'nap_admin');
  const {
    body: { lottery },
  } = await createDraft(agent, csrf);
  t.mock.method(console, 'error', () => {});
  t.mock.method(
    fs,
    'createWriteStream',
    (target) =>
      new Writable({
        write(chunk, _encoding, callback) {
          fs.writeFileSync(target, chunk.subarray(0, 2));
          callback(new Error('Simulated incomplete write'));
        },
      }),
  );

  const result = await addPrize(agent, csrf, lottery.id);
  assert.equal(result.status, 500);
  assert.equal(ctx.db.prepare('SELECT count(*) AS n FROM prizes').get().n, 0);
  assert.deepEqual(fs.readdirSync(ctx.config.uploadDir), []);
});
