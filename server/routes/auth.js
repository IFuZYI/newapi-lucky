import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../errors.js';
import {
  clientIp,
  createSession,
  csrfProtection,
  isAdminIdentity,
  originMatches,
  publicUser,
  requireAuth,
  signSessionCookie,
} from '../auth.js';
import { withTransaction } from '../db.js';
import { writeAudit } from '../audit.js';

const loginSchema = z.object({
  key: z.string().trim().min(1, '请输入访问令牌').max(4096, '访问令牌过长'),
});

export function createAuthRouter({ db, config, verifyKey, clock, loginLimiter }) {
  const router = Router();

  const selectUserByIdentity = db.prepare('SELECT * FROM users WHERE username = ? AND email = ?');
  const insertUser = db.prepare(
    `INSERT INTO users (username, email, display_name, group_name, upstream_user_id, role, is_admin, created_at, updated_at, last_login_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const updateUser = db.prepare(
    `UPDATE users SET display_name = ?, group_name = ?, upstream_user_id = ?, role = ?, is_admin = ?, updated_at = ?, last_login_at = ?
     WHERE id = ?`,
  );
  const deleteSession = db.prepare('DELETE FROM sessions WHERE id = ?');

  router.post('/login', async (req, res, next) => {
    try {
      if (!originMatches(req)) {
        throw new AppError(403, 'csrf_failed', '请求来源校验失败');
      }

      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(400, 'validation_error', parsed.error.issues[0]?.message || '请输入访问令牌');
      }
      const key = parsed.data.key;

      const ip = clientIp(req);
      const limited = loginLimiter.check(ip);
      if (!limited.allowed) {
        res.set('Retry-After', String(Math.max(1, Math.ceil(limited.retryAfterMs / 1000))));
        throw new AppError(429, 'rate_limited', '尝试次数过多，请稍后再试');
      }

      let identity;
      try {
        identity = await verifyKey(key);
      } catch (error) {
        if (error instanceof AppError && error.code === 'invalid_token' && key.startsWith('sk-')) {
          throw new AppError(
            401,
            'invalid_token',
            '请使用 New API 访问令牌（nap_ 开头），而不是模型 API Key（sk-）',
          );
        }
        throw error;
      }

      const username = String(identity.username ?? '').trim();
      const email = String(identity.email ?? '').trim().toLowerCase();
      if (!username) throw new AppError(401, 'invalid_token', '访问令牌对应的账号缺少用户名');

      const normalized = {
        username,
        email,
        displayName: String(identity.displayName || username),
        groupName: String(identity.groupName || ''),
        upstreamUserId: Number.isFinite(Number(identity.upstreamUserId))
          ? Number(identity.upstreamUserId)
          : null,
        role: Number.isFinite(Number(identity.role)) ? Number(identity.role) : 0,
      };
      const isAdmin = isAdminIdentity(normalized, config);
      const now = req.now ?? clock();

      const { user, session } = withTransaction(db, () => {
        const existing = selectUserByIdentity.get(username, email);
        let userId;
        if (existing) {
          updateUser.run(
            normalized.displayName,
            normalized.groupName,
            normalized.upstreamUserId,
            normalized.role,
            isAdmin ? 1 : 0,
            now,
            now,
            existing.id,
          );
          userId = existing.id;
        } else {
          const result = insertUser.run(
            normalized.username,
            normalized.email,
            normalized.displayName,
            normalized.groupName,
            normalized.upstreamUserId,
            normalized.role,
            isAdmin ? 1 : 0,
            now,
            now,
            now,
          );
          userId = Number(result.lastInsertRowid);
        }

        db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now);
        const created = createSession(db, userId, {
          ttlMs: config.sessionTtlMs,
          now,
          ip,
          userAgent: req.get('user-agent'),
        });

        writeAudit(db, {
          actorUserId: userId,
          action: 'auth.login',
          targetType: 'user',
          targetId: userId,
          detail: { username: normalized.username },
          ip,
          now,
        });

        return {
          user: db.prepare('SELECT * FROM users WHERE id = ?').get(userId),
          session: created,
        };
      });

      loginLimiter.reset(ip);
      res.cookie(config.cookieName, signSessionCookie(session.id, config.sessionSecret), {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        maxAge: config.sessionTtlMs,
        secure: config.cookieSecure || req.secure,
      });
      res.json({ user: publicUser(user), csrfToken: session.csrfToken });
    } catch (error) {
      if (
        error instanceof AppError &&
        ['invalid_token', 'account_disabled'].includes(error.code)
      ) {
        try {
          writeAudit(db, {
            actorUserId: null,
            action: 'auth.login_failed',
            targetType: 'auth',
            targetId: null,
            detail: { reason: error.code },
            ip: clientIp(req),
            now: req.now ?? clock(),
          });
        } catch {
          // Never let audit failures mask the authentication error.
        }
      }
      next(error);
    }
  });

  router.post('/logout', requireAuth, csrfProtection, (req, res) => {
    const now = req.now ?? clock();
    deleteSession.run(req.session.id);
    writeAudit(db, {
      actorUserId: req.user.id,
      action: 'auth.logout',
      targetType: 'user',
      targetId: req.user.id,
      ip: clientIp(req),
      now,
    });
    res.clearCookie(config.cookieName, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: config.cookieSecure || req.secure,
    });
    res.json({ ok: true });
  });

  router.get('/me', (req, res) => {
    if (!req.user) return res.json({ user: null, csrfToken: null });
    return res.json({
      user: publicUser(req.user),
      csrfToken: req.session.csrf_token,
    });
  });

  return router;
}
