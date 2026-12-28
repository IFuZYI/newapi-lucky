import { settleDue } from './engine.js';
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, PROJECT_ROOT } from './config.js';
import { openDb } from './db.js';
import { createApp } from './app.js';

process.umask(0o077);

const envFile = path.join(PROJECT_ROOT, '.env');
if (fs.existsSync(envFile)) {
  process.loadEnvFile(envFile);
}

const config = loadConfig();
const db = openDb(config.dbPath);
const app = createApp({ config, db });

const purgeSessions = db.prepare('DELETE FROM sessions WHERE expires_at <= ?');
function purgeExpiredSessions() {
  try {
    purgeSessions.run(Date.now());
  } catch {
    console.error('[sessions] 清理过期会话失败');
  }
}
purgeExpiredSessions();
const cleanup = setInterval(purgeExpiredSessions, 60 * 60 * 1000);
cleanup.unref();

settleDue(db);
const timer = setInterval(() => settleDue(db), 5000);
timer.unref();
const server = app.listen(config.port, config.host, () => {
  console.log(`NewAPI Lucky listening on http://${config.host}:${config.port}`);
  console.log(`Strict production: ${config.strictProduction}`);
});

let closing = false;
function shutdown() {
  if (closing) return;
  closing = true;
  clearInterval(cleanup);
  clearInterval(timer);
  server.close(() => {
    try {
      db.close();
    } catch {
      console.error('[db] 关闭数据库失败');
      process.exitCode = 1;
    }
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
