import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../server/config.js';

test('loadConfig rejects weak session secrets and insecure non-local upstream URLs', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catcat-config-'));
  try {
    assert.throws(
      () => loadConfig({ DATA_DIR: dir, SESSION_SECRET: 'too-short' }),
      /SESSION_SECRET/,
    );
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
    assert.equal(local.newapiBaseUrl, 'http://localhost:3000');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
