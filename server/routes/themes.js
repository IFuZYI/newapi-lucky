import multer from 'multer';
import { z } from 'zod';
import { requireAuth, requireAdmin, csrfProtection } from '../auth.js';
import { writeAudit } from '../audit.js';
import { withTransaction } from '../db.js';
import { AppError } from '../errors.js';
import { builtins, current, readTheme, settings, stylesheet, themeExists } from '../themes.js';
export function registerThemes(router, db) {
  const active = () =>
    db.prepare("SELECT value FROM site_settings WHERE key='theme'").get()?.value ?? 'classic';
  router.get('/themes/active', (req, res) => {
    const preview =
      req.user?.is_admin && typeof req.query.preview === 'string' ? req.query.preview : null;
    const assigned =
      typeof req.query.lottery === 'string'
        ? db
            .prepare("SELECT theme FROM lotteries WHERE id=? AND status IN ('drawn','published')")
            .get(req.query.lottery)?.theme
        : null;
    const { id, version, layouts, logo, banner, holiday } = current(
      db,
      preview || assigned || active(),
    );
    res.json({ id, version, layouts, logo, banner, holiday });
  });
  router.get('/themes/:id/styles.css', (req, res) =>
    res.type('text/css').send(stylesheet(current(db, req.params.id))),
  );
  const base = '/admin/themes';
  router.use(base, requireAuth, requireAdmin, csrfProtection);
  router.get(base, (req, res) => {
    const versions = db.prepare('SELECT id,version FROM themes ORDER BY rowid DESC').all();
    const ids = new Set([...builtins.keys(), ...versions.map((v) => v.id)]);
    res.json({
      active: active(),
      items: [...ids].map((id) => {
        const { styles, logo, banner, background, ...theme } = current(db, id);
        return { ...theme, versions: versions.filter((v) => v.id === id).map((v) => v.version) };
      }),
    });
  });
  function change(req, id, action, fn) {
    withTransaction(db, () => {
      fn();
      writeAudit(db, {
        actorUserId: req.user.id,
        action: 'theme.' + action,
        targetType: 'theme',
        targetId: id,
        now: req.now,
      });
    });
  }
  router.post(
    base + '/install',
    multer({
      limits: { files: 1, fields: 0, parts: 2, fileSize: 4 * 1024 * 1024 },
    }).single('file'),
    async (req, res) => {
      const t = await readTheme(req.file?.buffer);
      change(req, t.id, 'install', () => {
        if (
          builtins.has(t.id) ||
          db.prepare('SELECT 1 FROM themes WHERE id=? AND version=?').get(t.id, t.version)
        )
          throw new AppError(409, 'exists', '内置主题或同版本已存在，请修改 ID 或版本');
        db.prepare('UPDATE themes SET current=0 WHERE id=?').run(t.id);
        db.prepare('INSERT INTO themes VALUES(?,?,?,1)').run(t.id, t.version, JSON.stringify(t));
      });
      res.status(201).json({ id: t.id });
    },
  );
  router.use(base + '/:id', (req, res, next) =>
    themeExists(db, req.params.id) ? next() : next(new AppError(404, 'theme', '主题不存在')),
  );
  router.post(base + '/:id/:action', (req, res) => {
    const { id, action } = req.params;
    change(req, id, action, () => {
      if (action === 'activate')
        db.prepare("INSERT OR REPLACE INTO site_settings VALUES('theme',?)").run(id);
      else if (action === 'settings') {
        if (req.body?.reset !== undefined) {
          z.strictObject({ reset: z.literal(true) }).parse(req.body);
          db.prepare('DELETE FROM theme_settings WHERE id=?').run(id);
        } else
          db.prepare('INSERT OR REPLACE INTO theme_settings VALUES(?,?)').run(
            id,
            JSON.stringify(settings.parse(req.body)),
          );
      } else if (
        action === 'version' &&
        typeof req.body?.version === 'string' &&
        db.prepare('SELECT 1 FROM themes WHERE id=? AND version=?').get(id, req.body.version)
      )
        db.prepare('UPDATE themes SET current=(version=?) WHERE id=?').run(req.body.version, id);
      else throw new AppError(400, 'invalid_action', '版本或操作无效');
    });
    res.json({ ok: true });
  });
  router.delete(base + '/:id', (req, res) => {
    const { id } = req.params;
    change(req, id, 'delete', () => {
      if (
        builtins.has(id) ||
        id === active() ||
        db.prepare('SELECT 1 FROM lotteries WHERE theme=?').get(id)
      )
        throw new AppError(409, 'in_use', '内置或活动绑定的主题无法卸载');
      db.prepare('DELETE FROM themes WHERE id=?').run(id);
      db.prepare('DELETE FROM theme_settings WHERE id=?').run(id);
    });
    res.json({ ok: true });
  });
}
