import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { AppError } from './errors.js';
import { isExampleUpstream } from './config.js';
import { createAuthMiddleware, createRateLimiter, verifyNewApiKey } from './auth.js';
import { createApiRouter } from './routes/index.js';
import { createSiteReader } from './site.js';

function securityHeaders(req, res, logoOrigin = '') {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader(
    'Permissions-Policy',
    'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  );
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  res.setHeader(
    'Content-Security-Policy',
    `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:${logoOrigin}; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`,
  );
  if (req.path === '/api' || req.path.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store');
  }
}

function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);

  if (err instanceof AppError) {
    return res.status(err.status).json({ error: { code: err.code, message: err.message } });
  }

  if (err?.name === 'ZodError') {
    return res.status(400).json({
      error: { code: 'validation_error', message: err.issues?.[0]?.message || '参数校验失败' },
    });
  }

  if (err?.name === 'MulterError') {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res
        .status(413)
        .json({ error: { code: 'file_too_large', message: '文件超过大小限制' } });
    }
    return res.status(400).json({ error: { code: 'upload_error', message: '文件上传失败' } });
  }

  if (err instanceof SyntaxError && 'body' in err) {
    return res.status(400).json({ error: { code: 'validation_error', message: '请求体格式错误' } });
  }

  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ error: { code: 'payload_too_large', message: '请求体过大' } });
  }

  console.error('[http] internal_error', req.method, 500);
  return res.status(500).json({ error: { code: 'internal_error', message: '服务器内部错误' } });
}

export function createApp({ config, db, verifyKey, clock = () => Date.now(), fetchImpl = fetch }) {
  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', config.strictProduction ? 'loopback' : 1);

  app.use((req, _res, next) => {
    req.now = clock();
    next();
  });
  const readSite = createSiteReader({ config, fetchImpl, clock });
  app.use(async (req, res, next) => {
    if (config.strictProduction && !req.secure) {
      securityHeaders(req, res);
      return next(new AppError(403, 'https_required', '请通过 HTTPS 访问'));
    }
    let logoOrigin = '';
    // Restrict external images to the origin advertised by the configured site.
    if (
      (req.method === 'GET' || req.method === 'HEAD') &&
      !req.path.startsWith('/api/') &&
      (req.path === '/index.html' || !path.extname(req.path))
    ) {
      const { siteLogo, newapiBaseUrl } = await readSite({ maxWaitMs: 200 });
      // A cold lookup may finish after HTML is sent. Relative images use the configured origin.
      if (!siteLogo && newapiBaseUrl) logoOrigin = ' ' + new URL(newapiBaseUrl).origin;
      if (siteLogo && !siteLogo.startsWith('data:')) logoOrigin = ' ' + new URL(siteLogo).origin;
    }
    securityHeaders(req, res, logoOrigin);
    next();
  });
  app.use(express.json({ limit: '1mb' }));
  app.use(createAuthMiddleware({ db, config, clock }));

  const verify =
    verifyKey ??
    ((key) => {
      if (isExampleUpstream(config.newapiBaseUrl)) {
        throw new AppError(
          503,
          'upstream_not_configured',
          '请联系管理员配置 NEWAPI_BASE_URL 后再登录',
        );
      }
      return verifyNewApiKey(key, config.newapiBaseUrl, fetchImpl);
    });
  const loginLimiter = createRateLimiter({ ...config.loginRateLimit, clock });

  app.use(
    '/api',
    createApiRouter({ readSite, config, db, verifyKey: verify, clock, loginLimiter, fetchImpl }),
  );

  app.use('/api', (_req, _res, next) => next(new AppError(404, 'not_found', '接口不存在')));

  const indexFile = path.join(config.webDist, 'index.html');
  if (fs.existsSync(indexFile)) {
    const sendIndex = (_req, res) =>
      res.sendFile(indexFile, {
        cacheControl: false,
        headers: { 'Cache-Control': 'no-cache' },
      });
    app.get('/index.html', sendIndex);
    app.use(express.static(config.webDist, { index: false, maxAge: '1h' }));
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      if (path.extname(req.path)) return next();
      return sendIndex(req, res);
    });
  }

  app.use((_req, _res, next) => next(new AppError(404, 'not_found', '页面不存在')));
  app.use(errorHandler);

  return app;
}
