import crypto from 'node:crypto';
import { AppError } from './errors.js';

export async function readJsonLimited(response, limit = 1024 * 1024) {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > limit) {
    throw new AppError(502, 'upstream_unavailable', 'New API 返回内容过大');
  }
  if (!response.body) {
    return JSON.parse(await response.text());
  }
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      throw new AppError(502, 'upstream_unavailable', 'New API 返回内容过大');
    }
    chunks.push(Buffer.from(value));
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

export async function verifyNewApiKey(key, baseUrl, fetchImpl = fetch) {
  const base = String(baseUrl).replace(/\/+$/, '');
  let response;
  try {
    response = await fetchImpl(`${base}/api/user/self`, {
      method: 'GET',
      redirect: 'error',
      headers: {
        Authorization: `Bearer ${key}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new AppError(502, 'upstream_unavailable', '无法连接 New API 验证服务，请稍后重试');
  }

  if (!response.ok) {
    if (response.status >= 500 || response.status === 429) {
      throw new AppError(502, 'upstream_unavailable', 'New API 服务暂时不可用，请稍后重试');
    }
    throw new AppError(401, 'invalid_token', '访问令牌无效或已过期');
  }

  let body;
  try {
    body = await readJsonLimited(response);
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(401, 'invalid_token', '访问令牌无效或已过期');
  }

  if (!body || body.success !== true || !body.data) {
    throw new AppError(401, 'invalid_token', '访问令牌无效或已过期');
  }

  const data = body.data;
  const username = String(data.username ?? '').trim();
  const email = String(data.email ?? '').trim().toLowerCase();
  if (!username) {
    throw new AppError(401, 'invalid_token', '访问令牌对应的账号缺少用户名');
  }
  if (data.status !== undefined && data.status !== null && Number(data.status) !== 1) {
    throw new AppError(403, 'account_disabled', '该账号已被禁用');
  }

  return {
    username,
    email,
    displayName: String(data.display_name || username),
    groupName: String(data.group || ''),
    upstreamUserId:
      data.id === null || data.id === undefined || data.id === ''
        ? null
        : Number.isFinite(Number(data.id))
          ? Number(data.id)
          : null,
    role: Number.isFinite(Number(data.role)) ? Number(data.role) : 0,
  };
}

export function publicUser(row) {
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    displayName: row.display_name || row.username,
    groupName: row.group_name || '',
    role: row.role,
    isAdmin: Boolean(row.is_admin),
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at ?? null,
  };
}

export function isAdminIdentity(identity, config) {
  if (Number(identity.role) >= 10) return true;
  if (config.adminUsernames.includes(identity.username)) return true;
  if (config.adminEmails.includes(String(identity.email).toLowerCase())) return true;
  return false;
}

export function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(value);
    } catch {
      out[key] = value;
    }
  }
  return out;
}

function sign(value, secret) {
  return crypto.createHmac('sha256', secret).update(value).digest('base64url');
}

export function signSessionCookie(id, secret) {
  return `${id}.${sign(id, secret)}`;
}

export function verifySessionCookie(raw, secret) {
  if (typeof raw !== 'string') return null;
  const index = raw.lastIndexOf('.');
  if (index <= 0) return null;
  const id = raw.slice(0, index);
  const signature = raw.slice(index + 1);
  const expected = sign(id, secret);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return id;
}

export function createSession(db, userId, { ttlMs, now, ip = null, userAgent = null }) {
  const id = crypto.randomBytes(32).toString('base64url');
  const csrfToken = crypto.randomBytes(24).toString('base64url');
  const expiresAt = now + ttlMs;
  db.prepare(
    `INSERT INTO sessions (id, user_id, csrf_token, created_at, expires_at, ip, user_agent)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, userId, csrfToken, now, expiresAt, ip, userAgent ? String(userAgent).slice(0, 300) : null);
  return { id, csrfToken, expiresAt };
}

export function createAuthMiddleware({ db, config, clock }) {
  const findSession = db.prepare('SELECT * FROM sessions WHERE id = ?');
  const findUser = db.prepare('SELECT * FROM users WHERE id = ?');
  const deleteSession = db.prepare('DELETE FROM sessions WHERE id = ?');

  return function authMiddleware(req, _res, next) {
    req.user = null;
    req.session = null;
    const cookies = parseCookies(req.headers.cookie || '');
    const raw = cookies[config.cookieName];
    if (!raw) return next();

    const sessionId = verifySessionCookie(raw, config.sessionSecret);
    if (!sessionId) return next();

    const session = findSession.get(sessionId);
    if (!session) return next();

    const now = req.now ?? clock();
    if (session.expires_at <= now) {
      deleteSession.run(session.id);
      return next();
    }

    const user = findUser.get(session.user_id);
    if (!user) {
      deleteSession.run(session.id);
      return next();
    }

    req.session = session;
    req.user = user;
    next();
  };
}

export function requireAuth(req, _res, next) {
  if (!req.user) return next(new AppError(401, 'unauthorized', '请先登录'));
  next();
}

export function requireAdmin(req, _res, next) {
  if (!req.user) return next(new AppError(401, 'unauthorized', '请先登录'));
  if (!req.user.is_admin) return next(new AppError(403, 'forbidden', '需要管理员权限'));
  next();
}

export function csrfProtection(req, _res, next) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  if (!req.user || !req.session) return next();

  const provided = req.get('x-csrf-token') || '';
  const expected = req.session.csrf_token || '';
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return next(new AppError(403, 'csrf_failed', 'CSRF 校验失败，请刷新页面后重试'));
  }
  next();
}

export function originMatches(req) {
  if (req.get('sec-fetch-site') === 'cross-site') return false;
  const origin = req.get('origin');
  if (!origin) return true;
  try {
    return new URL(origin).host === req.get('host');
  } catch {
    return false;
  }
}

export function createRateLimiter({ windowMs, max, clock = () => Date.now() }) {
  const hits = new Map();
  return {
    check(key) {
      const now = clock();
      if (hits.size > 1000) {
        for (const [mapKey, times] of hits) {
          const recent = times.filter((time) => now - time < windowMs);
          if (recent.length === 0) hits.delete(mapKey);
          else hits.set(mapKey, recent);
        }
      }
      if (hits.size > 5000) {
        let excess = hits.size - 5000;
        for (const mapKey of hits.keys()) {
          hits.delete(mapKey);
          excess -= 1;
          if (excess <= 0) break;
        }
      }
      const recent = (hits.get(key) || []).filter((time) => now - time < windowMs);
      if (recent.length >= max) {
        hits.set(key, recent);
        return { allowed: false, retryAfterMs: windowMs - (now - recent[0]) };
      }
      recent.push(now);
      hits.set(key, recent);
      return { allowed: true };
    },
    reset(key) {
      hits.delete(key);
    },
    clear() {
      hits.clear();
    },
  };
}

export function clientIp(req) {
  return req.ip || req.socket?.remoteAddress || 'unknown';
}
