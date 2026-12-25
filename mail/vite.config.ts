import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const server = process.env.DEFT_EMAIL_DEV_SERVER ?? 'http://127.0.0.1:8790';

export default defineConfig({
  root: 'web',
  plugins: [react()],
  // No small file is put into the page as a data address: the page policy does not allow that for scripts and fonts.
  build: { outDir: '../dist/web', emptyOutDir: true, target: 'es2023', assetsInlineLimit: 0, modulePreload: { polyfill: false } },
  server: { port: 5190, strictPort: true, proxy: { '/api': server, '/mcp': server } },
});
