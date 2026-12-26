import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { join } from 'node:path';
import { entryFileNames, files } from './web/files.ts';

const server = process.env.DEFT_EMAIL_DEV_SERVER ?? 'http://127.0.0.1:8790';

/** A part is asked for by its own file first, and what that needs comes after it. Some browsers never ask again for a file that did not come, and `fetched` in web/src/data/client.ts can give another name only to the first one. Its looks come before it. */
export const preload = { polyfill: false, resolveDependencies: (_file: string, needs: string[], { hostType }: { hostType: 'html' | 'js' }) => (hostType === 'html' ? needs : needs.filter((one) => one.endsWith('.css'))) };

export default defineConfig({
  root: 'web',
  plugins: [react(), files()],
  // No small file is put into the page as a data address: the page policy does not allow that for scripts and fonts.
  build: { outDir: '../dist/web', emptyOutDir: true, target: 'es2023', assetsInlineLimit: 0, modulePreload: preload,
    // The page, and the worker beside it.
    rollupOptions: { input: { index: join(import.meta.dirname, 'web/index.html'), worker: join(import.meta.dirname, 'web/worker.ts') }, output: { entryFileNames } } },
  server: { port: 5190, strictPort: true, proxy: { '/api': server, '/mcp': server } },
});
