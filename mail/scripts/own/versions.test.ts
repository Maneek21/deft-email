import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { placesIn } from './places.ts';
import { filesOf, isReady, onlyHashed, prepare, tidy, versionOf } from './versions.ts';

const root = join(import.meta.dirname, '..', '..');
let path: string;
beforeAll(() => { path = mkdtempSync(join(tmpdir(), 'deft é ू ')); });
afterAll(() => rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

test('a version is what it needs to run, without tests and documents', () => {
  const files = filesOf(root);
  for (const needed of ['package-lock.json', '.npmrc', 'server/main.ts', 'server/store/copy.ts', 'server/content/work.ts', 'web/index.html', 'web/src/assets/icon.webp', 'scripts/email.mjs', 'scripts/build.ts', 'scripts/own/deft.html']) expect(files).toContain(needed);
  expect(files.filter((one) => /\.test\.|(^|\/)(test|e2e|docs|node_modules|dist)\/|\.md$|try-/.test(one))).toEqual([]);
});
test('the same files have the same name, wherever they lie. Another word in them makes another version', () => {
  const places = placesIn(join(path, 'home')), copy = join(path, 'a copy');
  for (const file of filesOf(root)) { mkdirSync(join(copy, file, '..'), { recursive: true }); copyFileSync(join(root, file), join(copy, file)); }
  const mine = versionOf(root, places).stamp;
  writeFileSync(join(copy, 'README.md'), 'Words for people.');
  mkdirSync(join(copy, 'node_modules'));
  expect(versionOf(copy, places).stamp).toBe(mine);
  writeFileSync(join(copy, 'server', 'main.ts'), `${readFileSync(join(copy, 'server', 'main.ts'), 'utf8')}\n`);
  expect(versionOf(copy, places).stamp).not.toBe(mine);
});
test('everything in the lock file comes from the one public place and has a hash', () => {
  expect(onlyHashed(JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8')))).toEqual([]);
  const good = { resolved: 'https://registry.npmjs.org/a/-/a-1.0.0.tgz', integrity: 'sha512-abc' };
  expect(onlyHashed({ packages: { '': {}, a: good, b: { ...good, integrity: undefined }, c: { ...good, resolved: 'git+ssh://git@github.com/x/y.git' }, d: { ...good, integrity: 'sha1-x' }, e: { ...good, link: true } } })).toEqual(['b', 'c', 'd', 'e']);
});
test('a version with a part that nobody can check is not put together', async () => {
  const places = placesIn(join(path, 'other')), odd = join(path, 'odd');
  mkdirSync(odd, { recursive: true });
  writeFileSync(join(odd, 'package-lock.json'), JSON.stringify({ packages: { '': {}, 'node_modules/x': { resolved: 'https://elsewhere.example/x.tgz' } } }));
  await expect(prepare({ stamp: 'x', folder: join(places.versions, 'x') }, odd, places, () => {}, new AbortController().signal)).rejects.toThrow('has a hash to check it with (node_modules/x)');
});
test('only the versions that are needed stay', async () => {
  const places = placesIn(join(path, 'tidy'));
  for (const one of ['a', 'b', 'c']) { mkdirSync(join(places.versions, one), { recursive: true }); writeFileSync(join(places.versions, one, 'ready'), ''); }
  await tidy(places, ['a', 'c', null]);
  expect(['a', 'b', 'c'].map((stamp) => isReady({ stamp, folder: join(places.versions, stamp) }))).toEqual([true, false, true]);
});
