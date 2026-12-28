import { iso } from '../../views.js';
import { pageParams } from './common.js';

export function registerReports(router, { db }) {
  const mapAudit = (row) => ({
    id: row.id,
    action: row.action,
    actorUserId: row.actor_user_id,
    actorUsername: row.actor_username || null,
    targetType: row.target_type,
    targetId: row.target_id,
    detail: row.detail_json ? JSON.parse(row.detail_json) : null,
    ip: row.ip,
    createdAt: iso(row.created_at),
  });

  router.get('/stats', (req, res, next) => {
    try {
      const count = (table) => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
      const storage = db.prepare('SELECT COALESCE(SUM(file_size), 0) AS n FROM prizes').get().n;
      const recentAudit = db
        .prepare(
          `SELECT a.*, u.username AS actor_username
           FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_user_id
           ORDER BY a.id DESC LIMIT 10`,
        )
        .all()
        .map(mapAudit);
      res.json({
        users: count('users'),
        lotteries: count('lotteries'),
        entries: count('entries'),
        winners: count('winners'),
        storageBytes: Number(storage),
        pending: db.prepare("SELECT count(*) n FROM lotteries WHERE status='published'").get().n,
        inventory: db
          .prepare('SELECT coalesce(sum(quantity),0)-(SELECT count(*) FROM winners) n FROM prizes')
          .get().n,
        trend: db
          .prepare(
            "SELECT date(joined_at/1000,'unixepoch') day,count(*) n FROM entries WHERE joined_at>=? GROUP BY day ORDER BY day",
          )
          .all(req.now - 7 * 86400000),
        recentAudit,
      });
    } catch (error) {
      next(error);
    }
  });

  router.get('/users', (req, res, next) => {
    try {
      const { page, pageSize, offset } = pageParams(req.query);
      const q = req.query.q ? String(req.query.q).trim() : '';
      const params = [];
      let whereSql = '';
      if (q) {
        whereSql = 'WHERE (u.username LIKE ? OR u.email LIKE ? OR u.display_name LIKE ?)';
        params.push(`%${q}%`, `%${q}%`, `%${q}%`);
      }
      const total = db.prepare(`SELECT COUNT(*) AS n FROM users u ${whereSql}`).get(...params).n;
      const rows = db
        .prepare(
          `SELECT u.*,
             (SELECT COUNT(*) FROM entries e WHERE e.user_id = u.id) AS entry_count,
             (SELECT COUNT(*) FROM winners w WHERE w.user_id = u.id) AS win_count
           FROM users u ${whereSql}
           ORDER BY u.id DESC
           LIMIT ? OFFSET ?`,
        )
        .all(...params, pageSize, offset);

      res.json({
        items: rows.map((row) => ({
          id: row.id,
          username: row.username,
          email: row.email,
          displayName: row.display_name || row.username,
          groupName: row.group_name,
          role: row.role,
          isAdmin: Boolean(row.is_admin),
          createdAt: iso(row.created_at),
          lastLoginAt: iso(row.last_login_at),
          entryCount: row.entry_count,
          winCount: row.win_count,
        })),
        total,
        page,
        pageSize,
      });
    } catch (error) {
      next(error);
    }
  });

  router.get('/audit', (req, res, next) => {
    try {
      const { page, pageSize, offset } = pageParams(req.query);
      const total = db.prepare('SELECT COUNT(*) AS n FROM audit_logs').get().n;
      const rows = db
        .prepare(
          `SELECT a.*, u.username AS actor_username
           FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_user_id
           ORDER BY a.id DESC LIMIT ? OFFSET ?`,
        )
        .all(pageSize, offset);
      res.json({ items: rows.map(mapAudit), total, page, pageSize });
    } catch (error) {
      next(error);
    }
  });
}
