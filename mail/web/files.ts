/**
 * For the build: tells the worker beside the page (worker.ts) which files belong to this page, and gives the page and its worker one mark. It is made out of all of them, so another page has another mark.
 * What lies in `public` (the icons, the manifest) is not among them: no page needs it to open.
 */
import { createHash } from 'node:crypto';
import type { Plugin } from 'vite';

export const WORKER = 'worker.js', MARK = '__PAGE_MARK__', FILES = '__PAGE_FILES__';
export const files = (): Plugin => ({
  name: 'deft-email-files', apply: 'build', enforce: 'post',
  generateBundle: {
    order: 'post',
    handler(_, bundle) {
      const worker = bundle[WORKER], page = bundle['index.html'];
      if (worker?.type !== 'chunk' || page?.type !== 'asset') return;
      const names = Object.keys(bundle).filter((name) => name.startsWith('assets/')).sort(), html = String(page.source);
      const mark = createHash('sha256').update([...names, html, worker.code].join('\n')).digest('hex').slice(0, 16);
      page.source = html.replace(MARK, mark);
      worker.code = worker.code.replace(MARK, mark).replace(FILES, names.map((name) => `/${name}`).join(' '));
    },
  },
});
/** The worker has a name that stays: the browser asks for it by that name whether there is a newer one. */
export const entryFileNames = (chunk: { name: string }) => (chunk.name === 'worker' ? WORKER : 'assets/[name]-[hash].js');
