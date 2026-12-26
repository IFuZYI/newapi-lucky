import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_PORT = 3000;
const EXAMPLE_UPSTREAM = 'https://api.example.com';

export function isExampleUpstream(baseUrl) {
  return new URL(baseUrl).hostname === new URL(EXAMPLE_UPSTREAM).hostname;
}

function splitList(value) {
  return String(value || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function readOrCreateSessionSecret(dataDir) {
  const secretFile = path.join(dataDir, '.session-secret');
  if (fs.existsSync(secretFile)) {
    try {
      fs.chmodSync(secretFile, 0o600);
    } catch {
      // Best-effort permission tightening.
    }
    const existing = fs.readFileSync(secretFile, 'utf8').trim();
    if (existing) return existing;
  }
  const secret = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(secretFile, `${secret}\n`, { mode: 0o600 });
  return secret;
}

function validateNewApiBaseUrl(value) {
  const base = String(value).replace(/\/+$/, '');
  let url;
  try {
    url = new URL(base);
  } catch {
    throw new Error('NEWAPI_BASE_URL 不是有效的 URL');
  }
  const isLocal = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLocal)) {
    throw new Error('NEWAPI_BASE_URL 必须使用 HTTPS（仅 localhost 允许 HTTP）');
  }
  return base;
}

function parseNumericEnv(name, raw, { fallback, min, max, integer = false }) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const value = Number(raw);
  const valid =
    Number.isFinite(value) && value >= min && value <= max && (!integer || Number.isInteger(value));
  if (!valid) {
    throw new Error(`${name} 必须是 ${min} 到 ${max} 之间的${integer ? '整数' : '数字'}`);
  }
  return value;
}

export function loadConfig(env = process.env) {
  const dataDir = path.resolve(env.DATA_DIR || path.join(PROJECT_ROOT, 'data'));
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });

  const uploadDir = path.join(dataDir, 'uploads', 'prizes');
  fs.mkdirSync(uploadDir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dataDir, 0o700);
    fs.chmodSync(path.join(dataDir, 'uploads'), 0o700);
    fs.chmodSync(uploadDir, 0o700);
  } catch {
    // Best-effort permission tightening; filesystems may not support chmod.
  }

  const envSecret = String(env.SESSION_SECRET || '').trim();
  if (envSecret && envSecret.length < 32) {
    throw new Error('SESSION_SECRET 至少需要 32 个字符');
  }

  const port = parseNumericEnv('PORT', env.PORT, {
    fallback: DEFAULT_PORT,
    min: 1,
    max: 65535,
    integer: true,
  });
  const sessionTtlDays = parseNumericEnv('SESSION_TTL_DAYS', env.SESSION_TTL_DAYS, {
    fallback: 7,
    min: 1,
    max: 3650,
  });
  const maxUploadMb = parseNumericEnv('MAX_UPLOAD_MB', env.MAX_UPLOAD_MB, {
    fallback: 50,
    min: 0.1,
    max: 2048,
  });
  const loginRateLimitMax = parseNumericEnv('LOGIN_RATE_LIMIT_MAX', env.LOGIN_RATE_LIMIT_MAX, {
    fallback: 10,
    min: 1,
    max: 1_000_000,
    integer: true,
  });

  return {
    port,
    host: env.HOST || '0.0.0.0',
    newapiBaseUrl: validateNewApiBaseUrl(env.NEWAPI_BASE_URL?.trim() || EXAMPLE_UPSTREAM),
    dataDir,
    uploadDir,
    dbPath: path.join(dataDir, 'catcat.db'),
    sessionSecret: envSecret || readOrCreateSessionSecret(dataDir),
    sessionTtlMs: sessionTtlDays * 24 * 60 * 60 * 1000,
    adminUsernames: splitList(env.ADMIN_USERNAMES),
    adminEmails: splitList(env.ADMIN_EMAILS).map((email) => email.toLowerCase()),
    maxUploadBytes: Math.floor(maxUploadMb * 1024 * 1024),
    maxPrizesPerLottery: 20,
    cookieName: 'catcat_session',
    cookieSecure: env.COOKIE_SECURE === 'true',
    trustProxy: env.TRUST_PROXY === 'true' || env.TRUST_PROXY === '1',
    loginRateLimit: {
      windowMs: 5 * 60 * 1000,
      max: loginRateLimitMax,
    },
    webDist: path.join(PROJECT_ROOT, 'web', 'dist'),
  };
}
