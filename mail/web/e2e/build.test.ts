/// <reference types="node" />
/** What goes to a browser: no made-up mail in it, and a small first load. */
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { build } from 'vite';

const weighed: [number, number, string][] = [];
let dir = '', files: { name: string; bytes: Buffer }[] = [];
beforeAll(async () => {
  // As `npm run build` makes it, not the slower one for tests.
  process.env.NODE_ENV = 'production';
  dir = await mkdtemp(join(tmpdir(), 'deft-email-built-'));
  await build({ configFile: join(import.meta.dirname, '../../vite.config.ts'), root: join(import.meta.dirname, '..'), logLevel: 'error', plugins: [{ name: 'weigh', generateBundle(_: unknown, bundle: Record<string, any>) { for (const one of Object.values(bundle)) if (one.type === 'chunk' && one.isEntry && /index/.test(one.name + one.fileName)) for (const [id, m] of Object.entries(one.modules as Record<string, any>)) weighed.push([gzipSync(Buffer.from(m.code ?? '')).length, m.renderedLength, id.replace(/.*\/(node_modules|mail)\//, '')]); } } as never], build: { outDir: dir, emptyOutDir: true } });
  for (const one of await readdir(dir, { recursive: true, withFileTypes: true })) if (one.isFile()) files.push({ name: one.name, bytes: await readFile(join(one.parentPath, one.name)) });
});
afterAll(() => rm(dir, { recursive: true, force: true }));
const text = (name: RegExp) => files.filter((one) => name.test(one.name)).map((one) => one.bytes.toString()).join('\n');

test('the stand-in is not in the built client', () => {
  expect(files.map((one) => one.name).filter((name) => /stand-in|^page|ines|tomas/.test(name))).toEqual([]);
  expect(text(/\.(js|html)$/)).not.toMatch(/Saltmarsh|standIn|Amara/);
});
test('the schema library is not in it either', () => { expect(text(/\.js$/)).not.toMatch(/ZodError|safeParse/); });
test('the first load is small', () => {
  const html = text(/index\.html$/), first = files.filter((one) => /\.(js|css)$/.test(one.name) && html.includes(one.name)), size = first.reduce((n, one) => n + gzipSync(one.bytes).length, 0);
  expect(first.length).toBeGreaterThan(1);
  console.log(first.map((one) => `FILE ${one.name} ${gzipSync(one.bytes).length}`).join('\n')); console.log(weighed.sort((a, b) => b[0] - a[0]).slice(0, 90).map((one) => `MOD ${one.join(' ')}`).join('\n'));
  expect(size / 1024, 'KB of script and style, packed').toBeLessThanOrEqual(1);
});
test('what is not needed for the first list comes after it, in files of its own', () => {
  const html = text(/index\.html$/), first = files.filter((one) => /\.(js|css)$/.test(one.name) && html.includes(one.name)).map((one) => one.bytes.toString()).join('\n'), all = text(/\.(js|css)$/);
  // The thread, menus, the names of buttons, the bar over chosen rows, a row of a draft, the menu behind one's own picture, notices, messages at the foot, the menu with names, the bar under a thread, and their looks.
  for (const one of ['Fold this message', 'menuitemcheckbox', 'Stop choosing', 'To no one yet', 'Light mode', 'You were not here for 30 days', 'Close this message', 'Labels and folders', 'Your inbox is empty', 'This thread', '.message-head', '.menu-heading', '.settings-top', '.toast-do', '.notice']) expect([one, all.includes(one), first.includes(one)]).toEqual([one, true, false]);
});
