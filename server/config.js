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

function readOrCreateSessionSecret(dataDir, strictProduction) {
  const secretFile = path.join(dataDir, '.session-secret');
  if (fs.existsSync(secretFile)) {
    try {
      fs.chmodSync(secretFile, 0o600);
    } catch {
      if (strictProduction) throw new Error('SESSION_SECRET 文件权限设置失败');
    }
    const existing = fs.readFileSync(secretFile, 'utf8').trim();
    if (existing || strictProduction) return existing;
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
  if (
    url.username ||
    url.password ||
    url.href.includes('?') ||
    url.href.includes('#') ||
    url.hostname.includes('*')
  ) {
    throw new Error('NEWAPI_BASE_URL 不允许凭据、查询参数、片段或通配符');
  }
  return url.href.replace(/\/+$/, '');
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

function parseFlag(env, name) {
  const value = String(env[name] ?? '')
    .trim()
    .toLowerCase();
  if (['true', '1'].includes(value)) return true;
  if (['false', '0', ''].includes(value)) return false;
  throw new Error(name + ' 必须是 true 或 false');
}

export function loadConfig(env = process.env) {
  const strictProduction = parseFlag(env, 'STRICT_PRODUCTION');
  const cookieSecure = parseFlag(env, 'COOKIE_SECURE');
  const trustProxy = parseFlag(env, 'TRUST_PROXY');
  const newapiBaseUrl = validateNewApiBaseUrl(env.NEWAPI_BASE_URL?.trim() || EXAMPLE_UPSTREAM);
  if (strictProduction) {
    if (isExampleUpstream(newapiBaseUrl) || !newapiBaseUrl.startsWith('https:'))
      throw new Error('严格生产模式需要配置真实的 HTTPS NEWAPI_BASE_URL');
    if (!cookieSecure || !trustProxy)
      throw new Error('严格生产模式需要 HTTPS 反向代理、TRUST_PROXY=true 和 COOKIE_SECURE=true');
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

  const dataDir = path.resolve(env.DATA_DIR || path.join(PROJECT_ROOT, 'data'));
  const uploads = path.join(dataDir, 'uploads');
  const uploadDir = path.join(uploads, 'prizes');
  const directories = [dataDir, uploads, uploadDir];
  const web = path.join(PROJECT_ROOT, 'web');
  for (const dir of directories) {
    if (strictProduction && fs.lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink())
      throw new Error('DATA_DIR 和上传目录必须是独立目录');
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const real = fs.realpathSync(dir);
    if (
      real === path.parse(real).root ||
      real === PROJECT_ROOT ||
      PROJECT_ROOT.startsWith(real + path.sep) ||
      real === web ||
      real.startsWith(web + path.sep)
    )
      throw new Error('DATA_DIR 必须是独立的私有数据目录');
    try {
      fs.chmodSync(dir, 0o700);
    } catch {
      if (strictProduction) throw new Error('DATA_DIR 无法设置私有目录权限');
    }
  }
  if (strictProduction) {
    for (const name of ['catcat.db', 'catcat.db-wal', 'catcat.db-shm', '.session-secret']) {
      const file = path.join(dataDir, name);
      const stat = fs.lstatSync(file, { throwIfNoEntry: false });
      if (!stat) continue;
      if (!stat.isFile()) throw new Error('DATA_DIR 中的数据库和会话密钥必须是普通文件');
      fs.chmodSync(file, 0o600);
    }
  }
  const sessionSecret = envSecret || readOrCreateSessionSecret(dataDir, strictProduction);
  if (strictProduction && sessionSecret.length < 32)
    throw new Error('SESSION_SECRET 至少需要 32 个字符');
  return {
    strictProduction,
    port,
    host: env.HOST || (strictProduction ? '127.0.0.1' : '0.0.0.0'),
    newapiBaseUrl,
    dataDir,
    uploadDir,
    dbPath: path.join(dataDir, 'catcat.db'),
    sessionSecret,
    sessionTtlMs: sessionTtlDays * 24 * 60 * 60 * 1000,
    adminUsernames: splitList(env.ADMIN_USERNAMES),
    adminEmails: splitList(env.ADMIN_EMAILS).map((email) => email.toLowerCase()),
    maxUploadBytes: Math.floor(maxUploadMb * 1024 * 1024),
    maxPrizesPerLottery: 20,
    cookieName: 'catcat_session',
    cookieSecure,
    trustProxy,
    loginRateLimit: {
      windowMs: 5 * 60 * 1000,
      max: loginRateLimitMax,
    },
    webDist: path.join(PROJECT_ROOT, 'web', 'dist'),
  };
}
