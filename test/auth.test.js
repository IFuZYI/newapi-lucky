import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { makeTestContext, verifierFor, loginAs, authed, dbDump, ALICE, ADMIN } from './helpers.js';
import { verifyNewApiKey } from '../server/auth.js';
import { AppError } from '../server/errors.js';

const jsonResponse = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('verifyNewApiKey calls /api/user/self with the bearer key and normalizes identity', async () => {
  let called;
  const fetchImpl = async (url, init) => {
    called = { url, init };
    return jsonResponse({
      success: true,
      data: {
        id: 309,
        username: ' admin ',
        email: 'Foo@Example.COM',
        display_name: 'admin',
        group: 'default',
        role: 10,
      },
    });
  };
  const identity = await verifyNewApiKey('nap_x', 'https://api.example.com/', fetchImpl);
  assert.equal(called.url, 'https://api.example.com/api/user/self');
  assert.equal(called.init.headers.Authorization, 'Bearer nap_x');
  assert.deepEqual(identity, {
    username: 'admin',
    email: 'foo@example.com',
    displayName: 'admin',
    groupName: 'default',
    upstreamUserId: 309,
    role: 10,
  });
});

test('verifyNewApiKey rejects upstream 401 and malformed responses with invalid_token', async () => {
  for (const fetchImpl of [
    async () => jsonResponse({ success: false, message: 'Invalid token' }, 401),
    async () => jsonResponse({ success: false }, 200),
    async () => new Response('not json', { status: 200 }),
    async () => jsonResponse({ success: true, data: { username: '', email: 'a@b.c' } }, 200),
  ]) {
    await assert.rejects(
      () => verifyNewApiKey('nap_bad', 'https://api.example.com', fetchImpl),
      (err) => err instanceof AppError && err.status === 401 && err.code === 'invalid_token',
    );
  }
});

test('verifyNewApiKey allows accounts without email and reports upstream outages separately', async () => {
  const identity = await verifyNewApiKey('nap_x', 'https://api.example.com', async () =>
    jsonResponse({ success: true, data: { username: 'admin', email: '', display_name: 'admin' } }),
  );
  assert.equal(identity.username, 'admin');
  assert.equal(identity.email, '');
  assert.equal(identity.displayName, 'admin');

  await assert.rejects(
    () =>
      verifyNewApiKey('nap_x', 'https://api.example.com', async () => {
        throw new TypeError('fetch failed');
      }),
    (err) => err instanceof AppError && err.status === 502 && err.code === 'upstream_unavailable',
  );
});

test('verifyNewApiKey rejects disabled upstream accounts', async () => {
  await assert.rejects(
    () =>
      verifyNewApiKey('nap_x', 'https://api.example.com', async () =>
        jsonResponse({ success: true, data: { username: 'u', email: '', status: 2 } }),
      ),
    (err) => err instanceof AppError && err.status === 403 && err.code === 'account_disabled',
  );
});

test('verifyNewApiKey maps upstream 5xx and 429 responses to upstream_unavailable', async () => {
  for (const status of [429, 500, 503]) {
    await assert.rejects(
      () =>
        verifyNewApiKey('nap_x', 'https://api.example.com', async () =>
          new Response('upstream error', { status }),
        ),
      (err) => err instanceof AppError && err.status === 502 && err.code === 'upstream_unavailable',
    );
  }
});

test('login sets an HttpOnly session cookie, returns csrf token, and never persists the key', async () => {
  const ctx = makeTestContext();
  try {
    const { agent, res } = await loginAs(ctx.app, 'nap_alice');
    assert.equal(res.status, 200);
    assert.equal(res.body.user.username, 'alice');
    assert.equal(res.body.user.email, 'alice@example.com');
    assert.equal(res.body.user.isAdmin, false);
    assert.match(res.body.csrfToken, /^[A-Za-z0-9_-]{20,}$/);

    const setCookie = res.headers['set-cookie'].join(';');
    assert.match(setCookie, /catcat_session=/);
    assert.match(setCookie, /HttpOnly/);
    assert.match(setCookie, /SameSite=Lax/);

    assert.equal(dbDump(ctx.db).includes('nap_alice'), false);

    const me = await agent.get('/api/auth/me');
    assert.equal(me.status, 200);
    assert.equal(me.body.user.username, 'alice');
    assert.equal(me.body.user.isAdmin, false);
    assert.equal(me.body.csrfToken, res.body.csrfToken);
  } finally {
    ctx.cleanup();
  }
});

test('anonymous /api/auth/me returns null and invalid login is 401', async () => {
  const ctx = makeTestContext();
  try {
    const anon = await request(ctx.app).get('/api/auth/me');
    assert.equal(anon.status, 200);
    assert.equal(anon.body.user, null);
    assert.equal(anon.body.csrfToken, null);

    const bad = await request(ctx.app).post('/api/auth/login').send({ key: 'nap_wrong' });
    assert.equal(bad.status, 401);
    assert.equal(bad.body.error.code, 'invalid_token');

    const sk = await request(ctx.app).post('/api/auth/login').send({ key: 'sk-1234567890' });
    assert.equal(sk.status, 401);
    assert.match(sk.body.error.message, /访问令牌/);
    assert.match(sk.body.error.message, /sk-/);
  } finally {
    ctx.cleanup();
  }
});

test('accounts without email can log in and are identified by username + empty email', async () => {
  const map = {
    nap_noemail: {
      username: 'noemail',
      email: '',
      displayName: 'No Email',
      groupName: '',
      upstreamUserId: 7,
      role: 1,
    },
  };
  const ctx = makeTestContext({ verifyKey: verifierFor(map) });
  try {
    const first = await loginAs(ctx.app, 'nap_noemail');
    assert.equal(first.res.status, 200);
    assert.equal(first.res.body.user.username, 'noemail');
    assert.equal(first.res.body.user.email, '');
    assert.equal(first.res.body.user.isAdmin, false);

    const me = await first.agent.get('/api/auth/me');
    assert.equal(me.body.user.email, '');

    const second = await loginAs(ctx.app, 'nap_noemail');
    assert.equal(second.res.status, 200);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 1);
  } finally {
    ctx.cleanup();
  }
});

test('login validates its JSON body', async () => {
  const ctx = makeTestContext();
  try {
    const missing = await request(ctx.app).post('/api/auth/login').send({});
    assert.equal(missing.status, 400);
    assert.equal(missing.body.error.code, 'validation_error');

    const wrongType = await request(ctx.app).post('/api/auth/login').send({ key: 42 });
    assert.equal(wrongType.status, 400);
  } finally {
    ctx.cleanup();
  }
});

test('username + email is the user identity; either changing creates a new user', async () => {
  const base = { displayName: 'x', groupName: 'g', upstreamUserId: 1, role: 1 };
  const map = {
    nap_a: { ...base, username: 'alice', email: 'alice@example.com' },
    nap_a2: { ...base, username: 'alice', email: 'ALICE@example.com' },
    nap_b: { ...base, username: 'alice', email: 'other@example.com' },
    nap_c: { ...base, username: 'alice2', email: 'alice@example.com' },
  };
  const ctx = makeTestContext({ verifyKey: verifierFor(map) });
  try {
    for (const key of ['nap_a', 'nap_a2', 'nap_b', 'nap_c']) {
      const { res } = await loginAs(ctx.app, key);
      assert.equal(res.status, 200);
    }
    const users = ctx.db.prepare('SELECT username, email FROM users ORDER BY id').all();
    assert.equal(users.length, 3);
    assert.deepEqual(
      users.map((u) => `${u.username}|${u.email}`),
      ['alice|alice@example.com', 'alice|other@example.com', 'alice2|alice@example.com'],
    );
  } finally {
    ctx.cleanup();
  }
});

test('admin comes from upstream role >= 10 or env allowlists', async () => {
  const ctx = makeTestContext();
  try {
    const admin = await loginAs(ctx.app, 'nap_admin');
    assert.equal(admin.res.status, 200);
    assert.equal(admin.res.body.user.isAdmin, true);
    assert.equal(admin.res.body.user.role, 10);
  } finally {
    ctx.cleanup();
  }

  const allowName = makeTestContext({ config: { adminUsernames: ['alice'] } });
  try {
    const { res } = await loginAs(allowName.app, 'nap_alice');
    assert.equal(res.body.user.isAdmin, true);
  } finally {
    allowName.cleanup();
  }

  const allowEmail = makeTestContext({ config: { adminEmails: ['alice@example.com'] } });
  try {
    const { res } = await loginAs(allowEmail.app, 'nap_alice');
    assert.equal(res.body.user.isAdmin, true);
  } finally {
    allowEmail.cleanup();
  }
});

test('mutations require the session CSRF token; logout removes the session', async () => {
  const ctx = makeTestContext();
  try {
    const { agent, res } = await loginAs(ctx.app, 'nap_alice');
    const csrf = res.body.csrfToken;

    const noToken = await agent.post('/api/auth/logout');
    assert.equal(noToken.status, 403);
    assert.equal(noToken.body.error.code, 'csrf_failed');

    const wrongToken = await agent.post('/api/auth/logout').set('X-CSRF-Token', 'nope');
    assert.equal(wrongToken.status, 403);

    const ok = await agent.post('/api/auth/logout').set('X-CSRF-Token', csrf);
    assert.equal(ok.status, 200);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 0);

    const me = await agent.get('/api/auth/me');
    assert.equal(me.body.user, null);
  } finally {
    ctx.cleanup();
  }
});

test('login rate limit returns 429 after repeated failures', async () => {
  const ctx = makeTestContext({ config: { loginRateLimit: { windowMs: 60_000, max: 2 } } });
  try {
    const one = await request(ctx.app).post('/api/auth/login').send({ key: 'nap_bad1' });
    const two = await request(ctx.app).post('/api/auth/login').send({ key: 'nap_bad2' });
    const three = await request(ctx.app).post('/api/auth/login').send({ key: 'nap_bad3' });
    assert.equal(one.status, 401);
    assert.equal(two.status, 401);
    assert.equal(three.status, 429);
    assert.equal(three.body.error.code, 'rate_limited');
  } finally {
    ctx.cleanup();
  }
});

test('expired sessions no longer authenticate', async () => {
  let now = 1_700_000_000_000;
  const ctx = makeTestContext({ clock: () => now });
  try {
    const { agent, res } = await loginAs(ctx.app, 'nap_alice');
    assert.equal(res.status, 200);
    const fresh = await agent.get('/api/auth/me');
    assert.equal(fresh.body.user.username, 'alice');

    now += ctx.config.sessionTtlMs + 1;
    const stale = await agent.get('/api/auth/me');
    assert.equal(stale.body.user, null);
  } finally {
    ctx.cleanup();
  }
});

test('login rejects cross-site fetch metadata and mismatched origins', async () => {
  const ctx = makeTestContext();
  try {
    const crossSite = await request(ctx.app)
      .post('/api/auth/login')
      .set('Sec-Fetch-Site', 'cross-site')
      .send({ key: 'nap_alice' });
    assert.equal(crossSite.status, 403);
    assert.equal(crossSite.body.error.code, 'csrf_failed');

    const badOrigin = await request(ctx.app)
      .post('/api/auth/login')
      .set('Origin', 'https://evil.example')
      .send({ key: 'nap_alice' });
    assert.equal(badOrigin.status, 403);
    assert.equal(badOrigin.body.error.code, 'csrf_failed');
  } finally {
    ctx.cleanup();
  }
});

test('session cookie becomes Secure when the request is HTTPS', async () => {
  const ctx = makeTestContext({ config: { trustProxy: true } });
  try {
    const res = await request(ctx.app)
      .post('/api/auth/login')
      .set('X-Forwarded-Proto', 'https')
      .send({ key: 'nap_alice' });
    assert.equal(res.status, 200);
    assert.match(res.headers['set-cookie'].join(';'), /; Secure/);
  } finally {
    ctx.cleanup();
  }
});

test('responses carry hardened security headers and API responses are not cached', async () => {
  const ctx = makeTestContext();
  try {
    const res = await request(ctx.app).get('/api/health');
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
    assert.equal(res.headers['x-frame-options'], 'DENY');
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.equal(res.headers['strict-transport-security'], 'max-age=31536000');
    assert.match(res.headers['permissions-policy'], /camera=\(\)/);
    const csp = res.headers['content-security-policy'];
    assert.match(csp, /frame-ancestors 'none'/);
    assert.match(csp, /object-src 'none'/);
    assert.match(csp, /style-src 'self'/);
    assert.equal(csp.includes("'unsafe-inline'"), false);
  } finally {
    ctx.cleanup();
  }
});

test('failed logins are audited without storing the attempted key', async () => {
  const ctx = makeTestContext();
  try {
    const res = await request(ctx.app)
      .post('/api/auth/login')
      .send({ key: 'nap_this_key_must_not_be_logged' });
    assert.equal(res.status, 401);
    const rows = ctx.db
      .prepare("SELECT action, detail_json FROM audit_logs WHERE action = 'auth.login_failed'")
      .all();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].detail_json.includes('nap_this_key_must_not_be_logged'), false);
  } finally {
    ctx.cleanup();
  }
});

test('tampered session cookies are ignored', async () => {
  const ctx = makeTestContext();
  try {
    const { res } = await loginAs(ctx.app, 'nap_alice');
    const [pair] = res.headers['set-cookie'][0].split(';');
    const [name, value] = pair.split('=');
    const tamperedValue = `${value.slice(0, -2)}${value.endsWith('AA') ? 'BB' : 'AA'}`;
    const me = await request(ctx.app)
      .get('/api/auth/me')
      .set('Cookie', `${name}=${tamperedValue}`);
    assert.equal(me.body.user, null);
  } finally {
    ctx.cleanup();
  }
});

test('a CSRF token from another session is rejected', async () => {
  const ctx = makeTestContext();
  try {
    const alice = await authed(ctx.app, 'nap_alice');
    const bob = await authed(ctx.app, 'nap_bob');
    const res = await bob.agent
      .post('/api/auth/logout')
      .set('X-CSRF-Token', alice.csrf);
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, 'csrf_failed');

    const me = await bob.agent.get('/api/auth/me');
    assert.equal(me.body.user.username, 'bob');
  } finally {
    ctx.cleanup();
  }
});

test('strict production accepts HTTPS from a single proxy and issues secure cookies', async (t) => {
  const ctx = makeTestContext({
    config: { strictProduction: true, cookieSecure: true, trustProxy: true },
  });
  t.after(() => ctx.cleanup());
  await request(ctx.app).get('/api/health').expect(403);
  await request(ctx.app).get('/api/health').set('X-Forwarded-Proto', 'https').expect(200);
  const result = await request(ctx.app)
    .post('/api/auth/login')
    .set('X-Forwarded-Proto', 'https')
    .send({ key: 'nap_alice' })
    .expect(200);
  assert.match(result.headers['set-cookie'][0], /; Secure/);
});

test('internal error logging excludes request and upstream details', async (t) => {
  const ctx = makeTestContext({
    verifyKey: async () => {
      throw new Error('private-upstream-detail');
    },
  });
  t.after(() => ctx.cleanup());
  const log = t.mock.method(console, 'error', () => {});
  const result = await request(ctx.app)
    .post('/api/auth/login')
    .send({ key: 'nap_private_test' })
    .expect(500);
  assert.equal(result.body.error.code, 'internal_error');
  assert.deepEqual(
    log.mock.calls.map(({ arguments: args }) => args),
    [['[http] internal_error', 'POST', 500]],
  );
});
