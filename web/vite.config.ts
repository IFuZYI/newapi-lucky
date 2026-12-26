import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { DEFAULT_PORT } from '../server/config.js';

const envFile = new URL('../.env', import.meta.url);
const env = existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')) : {};
const backendPort = Number((process.env.PORT ?? env.PORT)?.trim() || DEFAULT_PORT);

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    fs: { allow: ['.', '../shared'] },
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:' + backendPort,
        changeOrigin: false,
      },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
