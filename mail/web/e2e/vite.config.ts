/** The client together with the stand-in, for tests in a browser. `npm run build` never uses this. */
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { join } from 'node:path';

const web = join(import.meta.dirname, '..');
export default defineConfig({
  root: web, plugins: [react()], logLevel: 'warn',
  build: { outDir: join(web, '../.dev/web-stand-in'), emptyOutDir: true, target: 'es2023', assetsInlineLimit: 0, modulePreload: { polyfill: false }, rollupOptions: { input: { app: join(web, 'index.html'), page: join(web, 'stand-in.html'), deft: join(web, 'e2e/deft.html') } } },
  preview: { port: 5191, strictPort: true, host: '127.0.0.1' }, server: { port: 5192, strictPort: true, host: '127.0.0.1' },
});
