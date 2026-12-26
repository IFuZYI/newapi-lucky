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

settleDue(db);
const timer = setInterval(() => settleDue(db), 5000);
timer.unref();
const server = app.listen(config.port, config.host, () => {
  console.log(`NewAPI Lucky listening on http://${config.host}:${config.port}`);
  console.log(`New API base: ${config.newapiBaseUrl}`);
  console.log(`Data dir: ${config.dataDir}`);
});

function shutdown() {
  clearInterval(timer);
  server.close(() => {
    try {
      db.close();
    } catch {
      // ignore
    }
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
