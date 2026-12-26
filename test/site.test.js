import assert from 'node:assert/strict';
import test from 'node:test';
import request from 'supertest';
import { createApp } from '../server/app.js';
import { makeTestContext } from './helpers.js';

test('the example upstream receives neither status lookups nor login tokens', async (t) => {
  const ctx = makeTestContext();
  t.after(ctx.cleanup);
  let calls = 0;
  const app = createApp({
    config: ctx.config,
    db: ctx.db,
    fetchImpl: async () => {
      calls++;
      throw new Error('unexpected upstream request');
    },
  });
  await request(app).get('/api/site').expect(200, {
    siteName: '本站', newapiBaseUrl: '', configured: false,
  });
  const res = await request(app).post('/api/auth/login').send({ key: 'nap_example' }).expect(503);
  assert.equal(res.body.error.code, 'upstream_not_configured');
  assert.equal(calls, 0);
});

test('site name follows the configured upstream, caches and survives a failed refresh', async (t) => {
  let now = 1000;
  const newapiBaseUrl = 'https://example.org/newapi';
  let calls = 0;
  const ctx = makeTestContext({
    config: { newapiBaseUrl },
    clock: () => now,
    fetchImpl: async (url, options) => {
      assert.equal(options.redirect, 'error');
      assert.equal(url, newapiBaseUrl + '/api/status');
      calls++;
      if (calls === 1) throw Error('offline');
      const system_name = [null, null, ' 星河 ', '', '新名称'][calls];
      return Response.json({ data: { system_name, extra: 'private' } });
    },
  });
  t.after(ctx.cleanup);
  const check = (siteName) => request(ctx.app).get('/api/site').expect(200, { siteName, newapiBaseUrl });
  await check('example.org');
  now += 10_000;
  await check('星河');
  await check('星河');
  assert.equal(calls, 2);
  now += 60_000;
  await check('星河');
  now += 10_000;
  await check('新名称');
});

test('site lookup falls back to the configured host for oversized responses', async (t) => {
  const ctx = makeTestContext({
    config: { newapiBaseUrl: 'https://example.org/base' },
    fetchImpl: async () => Response.json({ data: { system_name: 'A'.repeat(1024 * 1024) } }),
  });
  t.after(ctx.cleanup);
  const { body } = await request(ctx.app).get('/api/site').expect(200);
  assert.equal(body.siteName, 'example.org');
});
