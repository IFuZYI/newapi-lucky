import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseEnv } from 'node:util';
import { loadConfig } from '../server/config.js';

test('template and runtime use the same portable defaults', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucky-config-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const example = parseEnv(fs.readFileSync(new URL('../.env.example', import.meta.url), 'utf8'));
  assert.equal(example.PORT, '3000');
  assert.equal(example.NEWAPI_BASE_URL, 'https://api.example.com');
  for (const env of [{}, example, { PORT: '', NEWAPI_BASE_URL: '' }]) {
    const config = loadConfig({ ...env, DATA_DIR: dir });
    assert.equal(config.port, 3000);
    assert.equal(config.newapiBaseUrl, 'https://api.example.com');
  }
});

test('loadConfig rejects weak session secrets and insecure non-local upstream URLs', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catcat-config-'));
  try {
    assert.throws(() => loadConfig({ DATA_DIR: dir, SESSION_SECRET: 'too-short' }), /SESSION_SECRET/);
    assert.throws(
      () =>
        loadConfig({
          DATA_DIR: dir,
          SESSION_SECRET: 'x'.repeat(32),
          NEWAPI_BASE_URL: 'http://api.example.com',
        }),
      /HTTPS/,
    );

    const local = loadConfig({
      DATA_DIR: dir,
      SESSION_SECRET: 'x'.repeat(32),
      NEWAPI_BASE_URL: 'http://localhost:3000/',
    });
    assert.equal(local.host, '0.0.0.0');
    assert.equal(local.port, 3000);
    assert.equal(local.newapiBaseUrl, 'http://localhost:3000');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('loadConfig validates numeric environment variables', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catcat-config-'));
  try {
    const base = { DATA_DIR: dir, SESSION_SECRET: 'x'.repeat(32) };
    assert.throws(() => loadConfig({ ...base, LOGIN_RATE_LIMIT_MAX: 'ten' }), /LOGIN_RATE_LIMIT_MAX/);
    assert.throws(() => loadConfig({ ...base, SESSION_TTL_DAYS: 'seven' }), /SESSION_TTL_DAYS/);
    assert.throws(() => loadConfig({ ...base, MAX_UPLOAD_MB: 'abc' }), /MAX_UPLOAD_MB/);
    assert.throws(() => loadConfig({ ...base, PORT: '99999' }), /PORT/);
    assert.throws(() => loadConfig({ ...base, PORT: '0' }), /PORT/);

    const ok = loadConfig({
      ...base,
      PORT: '9000',
      SESSION_TTL_DAYS: '3',
      MAX_UPLOAD_MB: '10',
      LOGIN_RATE_LIMIT_MAX: '25',
    });
    assert.equal(ok.port, 9000);
    assert.equal(ok.sessionTtlMs, 3 * 24 * 60 * 60 * 1000);
    assert.equal(ok.maxUploadBytes, 10 * 1024 * 1024);
    assert.equal(ok.loginRateLimit.max, 25);
    assert.equal(path.isAbsolute(ok.webDist), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('loadConfig tightens an existing session secret file to 600', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catcat-secret-'));
  try {
    const secretFile = path.join(dir, '.session-secret');
    fs.writeFileSync(secretFile, 'x'.repeat(64), { mode: 0o644 });
    loadConfig({ DATA_DIR: dir });
    assert.equal(fs.statSync(secretFile).mode & 0o777, 0o600);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
