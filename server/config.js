import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

function splitList(value) {
  return String(value || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function readOrCreateSessionSecret(dataDir) {
  const secretFile = path.join(dataDir, '.session-secret');
  if (fs.existsSync(secretFile)) {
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

export function loadConfig(env = process.env) {
  const dataDir = path.resolve(env.DATA_DIR || 'data');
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

  return {
    port: Number(env.PORT || 8787),
    host: env.HOST || '0.0.0.0',
    newapiBaseUrl: validateNewApiBaseUrl(env.NEWAPI_BASE_URL || 'https://api.catcat.top'),
    dataDir,
    uploadDir,
    dbPath: path.join(dataDir, 'catcat.db'),
    sessionSecret: envSecret || readOrCreateSessionSecret(dataDir),
    sessionTtlMs: Number(env.SESSION_TTL_DAYS || 7) * 24 * 60 * 60 * 1000,
    adminUsernames: splitList(env.ADMIN_USERNAMES),
    adminEmails: splitList(env.ADMIN_EMAILS).map((email) => email.toLowerCase()),
    maxUploadBytes: Number(env.MAX_UPLOAD_MB || 50) * 1024 * 1024,
    maxPrizesPerLottery: 20,
    cookieName: 'catcat_session',
    cookieSecure: env.COOKIE_SECURE === 'true',
    trustProxy: env.TRUST_PROXY === 'true' || env.TRUST_PROXY === '1',
    loginRateLimit: {
      windowMs: 5 * 60 * 1000,
      max: Number(env.LOGIN_RATE_LIMIT_MAX || 10),
    },
    webDist: path.resolve('web', 'dist'),
  };
}
