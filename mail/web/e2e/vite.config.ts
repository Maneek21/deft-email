/** The client together with the stand-in, for tests in a browser. `npm run build` never uses this. */
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { join } from 'node:path';
import { preload } from '../../vite.config.ts';

const web = join(import.meta.dirname, '..'), outDir = process.env.WEB_SITE ?? join(web, '../test-results/site');
/** What the server says about the page (`headers` in server/http.ts), so that nothing works here that would not work there. Only frames may come from more places: the made-up Deft lives on the same site. */
export const policy = (deft: string) => ["default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' blob: data:", "font-src 'self'", "connect-src 'self'", "media-src 'self' blob:",
  "worker-src 'self'", "manifest-src 'self'", "frame-src 'self' blob: http://127.0.0.1:*", "object-src 'none'", "base-uri 'none'", "form-action 'none'", `frame-ancestors ${deft}`].join('; ');
/** The made-up page brings the true one with an import. In the true page that is no part but the page itself, and its files come side by side. */
const whole: typeof preload = { ...preload, resolveDependencies: (file, needs, host) => (/\/main-/.test(file) ? needs : preload.resolveDependencies(file, needs, host)) };
export default defineConfig({
  root: web, plugins: [react()], logLevel: 'warn',
  build: { outDir, emptyOutDir: true, target: 'es2023', assetsInlineLimit: 0, modulePreload: whole, rollupOptions: { input: { app: join(web, 'index.html'), page: join(web, 'stand-in.html'), deft: join(web, 'e2e/deft.html') } } },
  preview: { port: 5191, host: '127.0.0.1' },
});
