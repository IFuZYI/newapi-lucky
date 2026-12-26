import { createSiteReader } from '../site.js';
import { registerThemes } from './themes.js';
import { Router } from 'express';
import { createAuthRouter } from './auth.js';
import { createLotteriesRouter } from './lotteries.js';
import { createMeRouter } from './me.js';
import { createFilesRouter } from './files.js';
import { createAdminRouter } from './admin.js';

export function createApiRouter(deps) {
  const router = Router();
  registerThemes(router, deps.db);
  const readSite = createSiteReader(deps);
  router.get('/site', async (_req, res) => res.json(await readSite()));

  router.get('/health', (_req, res) => {
    res.json({
      ok: true,
      name: 'newapi-lucky',
      time: new Date().toISOString(),
      newapiBaseUrl: deps.config.newapiBaseUrl,
    });
  });

  router.use('/auth', createAuthRouter(deps));
  router.use('/lotteries', createLotteriesRouter(deps));
  router.use('/me', createMeRouter(deps));
  router.use('/admin', createAdminRouter(deps));
  router.use('/', createFilesRouter(deps));

  return router;
}
