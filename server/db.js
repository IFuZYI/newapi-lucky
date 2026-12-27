import { DatabaseSync } from 'node:sqlite';

export const MIGRATIONS = [
  {
    version: 1,
    sql: `
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL,
        email TEXT NOT NULL,
        display_name TEXT NOT NULL DEFAULT '',
        group_name TEXT NOT NULL DEFAULT '',
        upstream_user_id INTEGER,
        role INTEGER NOT NULL DEFAULT 0,
        is_admin INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        last_login_at INTEGER,
        UNIQUE(username, email)
      );

      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        csrf_token TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        ip TEXT,
        user_agent TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
      CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

      CREATE TABLE IF NOT EXISTS lotteries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        rules TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','drawn','cancelled')),
        start_at INTEGER NOT NULL,
        end_at INTEGER NOT NULL,
        max_participants INTEGER,
        seed TEXT NOT NULL,
        seed_commitment TEXT NOT NULL,
        proof_json TEXT,
        created_by INTEGER NOT NULL REFERENCES users(id),
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        published_at INTEGER,
        drawn_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_lotteries_status ON lotteries(status);
      CREATE INDEX IF NOT EXISTS idx_lotteries_created_by ON lotteries(created_by);

      CREATE TABLE IF NOT EXISTS prizes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        lottery_id INTEGER NOT NULL REFERENCES lotteries(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        quantity INTEGER NOT NULL CHECK (quantity > 0),
        sort_order INTEGER NOT NULL DEFAULT 0,
        file_key TEXT NOT NULL,
        file_name TEXT NOT NULL,
        file_size INTEGER NOT NULL,
        file_mime TEXT NOT NULL,
        file_sha256 TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_prizes_lottery ON prizes(lottery_id);

      CREATE TABLE IF NOT EXISTS entries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        lottery_id INTEGER NOT NULL REFERENCES lotteries(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        joined_at INTEGER NOT NULL,
        UNIQUE(lottery_id, user_id)
      );
      CREATE INDEX IF NOT EXISTS idx_entries_lottery ON entries(lottery_id);
      CREATE INDEX IF NOT EXISTS idx_entries_user ON entries(user_id);

      CREATE TABLE IF NOT EXISTS winners (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        lottery_id INTEGER NOT NULL REFERENCES lotteries(id) ON DELETE CASCADE,
        prize_id INTEGER NOT NULL REFERENCES prizes(id) ON DELETE CASCADE,
        entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        rank INTEGER NOT NULL,
        drawn_at INTEGER NOT NULL,
        UNIQUE(prize_id, entry_id)
      );
      CREATE INDEX IF NOT EXISTS idx_winners_lottery ON winners(lottery_id);
      CREATE INDEX IF NOT EXISTS idx_winners_user ON winners(user_id);

      CREATE TABLE IF NOT EXISTS audit_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        action TEXT NOT NULL,
        target_type TEXT,
        target_id TEXT,
        detail_json TEXT,
        ip TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at);
    `,
  },
  {
    version: 2,
    rebuild: true,
    sql: `
      ALTER TABLE lotteries ADD COLUMN mode TEXT NOT NULL DEFAULT 'manual';
      ALTER TABLE lotteries ADD COLUMN pool TEXT NOT NULL DEFAULT 'fixed';
      ALTER TABLE lotteries ADD COLUMN game TEXT NOT NULL DEFAULT 'classic';
      ALTER TABLE lotteries ADD COLUMN theme TEXT;
      ALTER TABLE lotteries ADD COLUMN rule_hash TEXT;
      ALTER TABLE entries ADD COLUMN position INTEGER;
      CREATE UNIQUE INDEX entry_position ON entries(lottery_id,position);
      CREATE UNIQUE INDEX winner_once ON winners(entry_id);
      CREATE UNIQUE INDEX winner_stock ON winners(prize_id,rank);
      CREATE TABLE new_prizes (
        id INTEGER PRIMARY KEY AUTOINCREMENT, lottery_id INTEGER NOT NULL REFERENCES lotteries(id) ON DELETE CASCADE,
        name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', quantity INTEGER NOT NULL CHECK(quantity>0),
        sort_order INTEGER NOT NULL DEFAULT 0, file_key TEXT, file_name TEXT, file_size INTEGER, file_mime TEXT, file_sha256 TEXT,
        created_at INTEGER NOT NULL, kind TEXT NOT NULL DEFAULT 'file', probability INTEGER NOT NULL DEFAULT 0,
        level TEXT NOT NULL DEFAULT '', cover TEXT NOT NULL DEFAULT ''
      );
      INSERT INTO new_prizes(id,lottery_id,name,description,quantity,sort_order,file_key,file_name,file_size,file_mime,file_sha256,created_at)
        SELECT id,lottery_id,name,description,quantity,sort_order,file_key,file_name,file_size,file_mime,file_sha256,created_at FROM prizes;
      -- Keep deleted IDs reserved when rebuilding the AUTOINCREMENT table.
      UPDATE sqlite_sequence SET seq = max(seq, coalesce((
        SELECT seq FROM sqlite_sequence WHERE name='prizes'
      ), 0)) WHERE name='new_prizes';
      DROP TABLE prizes;
      ALTER TABLE new_prizes RENAME TO prizes;
      CREATE INDEX idx_prizes_lottery ON prizes(lottery_id);
      CREATE TABLE prize_contents(prize_id INTEGER PRIMARY KEY REFERENCES prizes(id) ON DELETE CASCADE, content TEXT NOT NULL);
      CREATE TABLE prize_codes(id INTEGER PRIMARY KEY, prize_id INTEGER NOT NULL REFERENCES prizes(id) ON DELETE CASCADE,
        code TEXT NOT NULL, winner_id INTEGER UNIQUE REFERENCES winners(id), UNIQUE(prize_id,code));
      CREATE INDEX spare_codes ON prize_codes(prize_id,winner_id,id);
      CREATE TABLE prize_claims(winner_id INTEGER PRIMARY KEY REFERENCES winners(id) ON DELETE CASCADE, claimed_at INTEGER NOT NULL);
      CREATE TABLE themes(id TEXT, version TEXT, manifest TEXT NOT NULL, current INTEGER NOT NULL, PRIMARY KEY(id,version));
      CREATE TABLE theme_settings(id TEXT PRIMARY KEY, settings TEXT NOT NULL);
      CREATE TABLE site_settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
    `,
  },
  {
    version: 3,
    sql: `
      ALTER TABLE lotteries ADD COLUMN summary TEXT NOT NULL DEFAULT '';
      -- Public activities can no longer be edited. Preserve their homepage copy once.
      UPDATE lotteries SET summary = substr(trim(description), 1, 200)
        WHERE status IN ('published', 'drawn') AND description <> '';
    `,
  },
];

export function openDb(dbPath) {
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at INTEGER NOT NULL
    );
  `);

  const applied = new Set(
    db
      .prepare('SELECT version FROM schema_migrations')
      .all()
      .map((row) => row.version),
  );

  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) continue;
    if (migration.rebuild) db.exec('PRAGMA foreign_keys=OFF');
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.exec(migration.sql);
      if (migration.rebuild && db.prepare('PRAGMA foreign_key_check').get())
        throw new Error('迁移后外键检查失败');
      db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
        migration.version,
        Date.now(),
      );
      db.exec('COMMIT;');
    } catch (error) {
      db.exec('ROLLBACK;');
      throw error;
    } finally {
      if (migration.rebuild) db.exec('PRAGMA foreign_keys=ON');
    }
  }

  return db;
}

export function withTransaction(db, fn) {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn();
    db.exec('COMMIT;');
    return result;
  } catch (error) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // ignore rollback errors
    }
    throw error;
  }
}
