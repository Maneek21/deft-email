/** The page as `npm run build` makes it, once for each worker, and a word about everything that goes wrong in it without being seen. */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test as base, type Page } from '@playwright/test';
import { build } from 'vite';

/** `but`: one line of the console, with the address it is about, that is right in this test. */
export type Quiet = (page: Page, but?: RegExp) => string[];
export const test = base.extend<{ quiet: Quiet }, { site: string }>({
  site: [async ({}, use) => { // eslint-disable-line no-empty-pattern
    const outDir = await mkdtemp(join(tmpdir(), 'deft-email-page-'));
    await build({ configFile: join(import.meta.dirname, '../../vite.config.ts'), logLevel: 'warn', build: { outDir, emptyOutDir: true } });
    await use(outDir);
    await rm(outDir, { recursive: true, force: true, maxRetries: 5 });
  }, { scope: 'worker' }],
  quiet: async ({}, use) => { // eslint-disable-line no-empty-pattern
    const all: string[][] = [];
    await use((page, but) => {
      const wrong: string[] = [];
      all.push(wrong);
      page.on('pageerror', (error) => wrong.push(String(error.stack ?? error)));
      // 501: a part of the server that another session builds.
      page.on('console', (line) => { if (line.type() === 'error' && !/status of 501/.test(line.text()) && !but?.test(`${line.text()} ${line.location().url}`)) wrong.push(`${line.text()} ${line.location().url}`); });
      return wrong;
    });
    expect(all.flat()).toEqual([]);
  },
});
export { expect };
export const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) <= 720;
