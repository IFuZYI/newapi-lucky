import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb } from '../server/db.js';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { AppError } from '../server/errors.js';

export const ALICE = {
  username: 'alice',
  email: 'alice@example.com',
  displayName: 'Alice',
  groupName: 'default',
  upstreamUserId: 101,
  role: 1,
};

export const ADMIN = {
  username: 'admin',
  email: 'admin@example.com',
  displayName: 'admin',
  groupName: 'default',
  upstreamUserId: 309,
  role: 10,
};

export const BOB = {
  username: 'bob',
  email: 'bob@example.com',
  displayName: 'Bob',
  groupName: 'default',
  upstreamUserId: 202,
  role: 1,
};

export function makeTestContext({ verifyKey, clock, config: overrides = {}, fetchImpl } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catcat-test-'));
  const baseConfig = loadConfig({
    DATA_DIR: dir,
    SESSION_SECRET: 'test-session-secret-0123456789abcdef',
  });
  const config = { ...baseConfig, ...overrides };
  const db = openDb(config.dbPath);
  const defaultVerify = async (key) => {
    if (key === 'nap_alice') return { ...ALICE };
    if (key === 'nap_bob') return { ...BOB };
    if (key === 'nap_admin') return { ...ADMIN };
    throw new AppError(401, 'invalid_token', '访问令牌无效');
  };
  const app = createApp({
    config,
    db,
    verifyKey: verifyKey ?? defaultVerify,
    clock: clock ?? (() => Date.now()),
    fetchImpl,
  });
  return {
    dir,
    config,
    db,
    app,
    cleanup() {
      try {
        db.close();
      } catch {
        // already closed
      }
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

export function verifierFor(map) {
  return async (key) => {
    const identity = map[key];
    if (!identity) throw new AppError(401, 'invalid_token', '访问令牌无效');
    return { ...identity };
  };
}

export function agentFor(app) {
  // Lazy import keeps helpers usable from node:test files.
  return import('supertest').then(({ default: request }) => request.agent(app));
}

export async function loginAs(app, key) {
  const { default: request } = await import('supertest');
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ key });
  return { agent, res };
}

export async function authed(app, key) {
  const { agent, res } = await loginAs(app, key);
  if (res.status !== 200) {
    throw new Error(`login failed for ${key}: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return { agent, csrf: res.body.csrfToken, user: res.body.user };
}

export function dbDump(db) {
  const tables = ['users', 'sessions', 'lotteries', 'prizes', 'entries', 'winners', 'audit_logs'];
  const out = {};
  for (const table of tables) {
    try {
      out[table] = db.prepare(`SELECT * FROM ${table}`).all();
    } catch {
      out[table] = [];
    }
  }
  return JSON.stringify(out);
}
