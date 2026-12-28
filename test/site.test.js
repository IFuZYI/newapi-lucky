import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import request from 'supertest';
import { createApp } from '../server/app.js';
import { makeTestContext } from './helpers.js';

function htmlFixture(t) {
  const webDist = mkdtempSync(join(tmpdir(), 'lucky-web-'));
  t.after(() => rmSync(webDist, { recursive: true, force: true }));
  writeFileSync(join(webDist, 'index.html'), '<!doctype html><title>Lucky</title>');
  return webDist;
}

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

test('navigation logo resolves against the upstream and updates with the cached site', async (t) => {
  let now = 1000;
  let logo = 'img/logo.png';
  const ctx = makeTestContext({
    config: { newapiBaseUrl: 'https://example.org/newapi', webDist: htmlFixture(t) },
    clock: () => now,
    fetchImpl: async () => Response.json({ data: { system_name: '星河', logo } }),
  });
  t.after(ctx.cleanup);
  const read = async () => (await request(ctx.app).get('/api/site').expect(200)).body;
  assert.equal((await read()).siteLogo, 'https://example.org/newapi/img/logo.png');
  logo = 'https://images.example.org/star.svg';
  now += 60_000;
  const page = await request(ctx.app).get('/').expect(200).expect('Content-Type', /text\/html/)
    .expect('Cache-Control', 'no-cache');
  assert.match(page.headers['content-security-policy'], /img-src [^;]*https:\/\/images\.example\.org;/);
  assert.equal((await read()).siteLogo, logo);
  logo = 'invalid:logo';
  now += 60_000;
  const site = await read();
  assert.equal(site.siteLogo, undefined);
  assert.equal(site.siteName, '星河');
});

test('the index allows relative logos on a cold lookup and revalidates its HTML', async (t) => {
  const refresh = Promise.withResolvers();
  const webDist = htmlFixture(t);
  writeFileSync(join(webDist, 'base.css'), 'body { color: black; }');
  const ctx = makeTestContext({
    config: { newapiBaseUrl: 'https://example.org/base', webDist },
    fetchImpl: () => refresh.promise,
  });
  t.after(ctx.cleanup);
  const page = await request(ctx.app).get('/index.html').timeout(1500)
    .expect(200).expect('Cache-Control', 'no-cache');
  assert.match(page.headers['content-security-policy'], /img-src [^;]* https:\/\/example\.org;/);
  const asset = await request(ctx.app).get('/base.css').expect(200);
  assert.match(asset.headers['cache-control'], /max-age=3600/);
  assert.doesNotMatch(asset.headers['content-security-policy'], /https:\/\/example\.org/);
  refresh.resolve(Response.json({ data: { system_name: '星河', logo: 'brand.svg' } }));
  const { body } = await request(ctx.app).get('/api/site').expect(200);
  assert.equal(body.siteLogo, 'https://example.org/base/brand.svg');
});

test('HTML uses cached branding while a slow upstream refresh continues', async (t) => {
  let now = 1000;
  let calls = 0;
  const refresh = Promise.withResolvers();
  const ctx = makeTestContext({
    config: { newapiBaseUrl: 'https://example.org', webDist: htmlFixture(t) },
    clock: () => now,
    fetchImpl: async () => {
      if (++calls === 1) return Response.json({ data: { system_name: '星河', logo: '/old.png' } });
      return refresh.promise;
    },
  });
  t.after(ctx.cleanup);
  await request(ctx.app).get('/api/site').expect(200);
  now += 60_000;
  const page = await request(ctx.app).get('/lotteries/1').timeout(1500)
    .expect(200).expect('Content-Type', /text\/html/);
  assert.match(page.headers['content-security-policy'], /img-src [^;]*https:\/\/example\.org;/);
  assert.equal(calls, 2);
  refresh.resolve(Response.json({ data: { system_name: '星河', logo: '/new.png' } }));
  const site = await request(ctx.app).get('/api/site').expect(200);
  assert.equal(site.body.siteLogo, 'https://example.org/new.png');
  assert.equal(calls, 2);
});
