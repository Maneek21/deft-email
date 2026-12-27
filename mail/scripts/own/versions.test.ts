import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { until } from '../../test/help/server.ts';
import { placesIn, type Places } from './places.ts';
import { compare, filesOf, isNumber, isReady, isWhole, mend, numberIn, numberOf, onlyHashed, prepare, setReady, tidy, versionOf, type Version } from './versions.ts';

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
test('numbers are compared part by part', () => {
  expect(['0.10.0', '1.0.0', '0.9.1', '0.9.0', '0.0.12'].sort(compare)).toEqual(['0.0.12', '0.9.0', '0.9.1', '0.10.0', '1.0.0']);
  expect(compare('1.2.3', '1.2.3')).toBe(0);
  expect(['0.1.0', '10.20.30'].every(isNumber)).toBe(true);
  expect([undefined, null, 1, '', '1', '1.2', '1.2.3.4', '01.2.3', '1.2.3-a', 'v1.2.3', ' 1.2.3', '1.2.3\n', '1.9.0-preview.35'].filter(isNumber)).toEqual([]);
  expect([isNumber(numberOf(root)), numberOf(path)]).toEqual([true, null]);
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
test('only the versions that are needed stay, and always the one whose window is open', async () => {
  const places = placesIn(join(path, 'tidy')), all = ['a', 'b', 'c', 'd'];
  for (const one of all) { mkdirSync(join(places.versions, one, 'scripts'), { recursive: true }); writeFileSync(join(places.versions, one, 'ready'), ''); }
  await tidy(places, join(places.versions, 'd'), ['a', 'c', null]);
  const there = () => all.filter((stamp) => isReady({ stamp, folder: join(places.versions, stamp) }));
  expect(there()).toEqual(['a', 'c', 'd']);
  await tidy(places, join(path, 'the folder of the program'), ['a', undefined]);
  expect(there()).toEqual(['a']);
});
test('the number of a version is known also when its package.json is gone', async () => {
  const version = { stamp: 'n', folder: join(path, 'numbered') }, file = join(version.folder, 'package.json');
  mkdirSync(version.folder, { recursive: true });
  writeFileSync(file, '{"version":"0.2.0"}');
  expect(numberIn(version)).toBe('0.2.0');
  await setReady(version);
  rmSync(file);
  expect([numberOf(version.folder), numberIn(version), isWhole(version)]).toEqual([null, '0.2.0', false]);
  rmSync(join(version.folder, 'ready'));
  expect(numberIn(version)).toBeNull();
});
test('a file that is gone, shorter or different is noticed', async () => {
  const version = { stamp: 'x', folder: join(path, 'whole') }, put = (name: string, words: string) => { mkdirSync(join(version.folder, name, '..'), { recursive: true }); writeFileSync(join(version.folder, name), words); };
  const make = async () => { put('dist/server/main.js', 'let a = 1;'); put('node_modules/a/index.js', 'let b = 2;'); await setReady(version); };
  await make();
  expect([isWhole(version), isWhole(version, true)]).toEqual([true, true]);
  put('dist/server/main.js', 'let a = 2;');
  expect([isWhole(version), isWhole(version, true)]).toEqual([true, false]);
  put('dist/server/main.js', 'let a');
  expect(isWhole(version)).toBe(false);
  await make();
  rmSync(join(version.folder, 'node_modules', 'a', 'index.js'));
  expect(isWhole(version)).toBe(false);
  await make();
  writeFileSync(join(version.folder, 'ready'), '');
  expect([isReady(version), isWhole(version)]).toEqual([true, false]);
});

describe('putting it together', () => {
  // npm and the build are played by one small program each. What they do to the folder is what counts here.
  let places: Places, program: string, did: () => string[], version: Version, npm: () => string;
  const usual = { ...process.env }, say = () => {}, never = new AbortController().signal;
  beforeEach(() => {
    const base = mkdtempSync(join(path, 'made '));
    places = placesIn(join(base, 'home')); program = join(base, 'program');
    for (const folder of ['server', 'shared', 'web']) { mkdirSync(join(program, folder), { recursive: true }); writeFileSync(join(program, folder, 'a.ts'), folder); }
    mkdirSync(join(program, 'scripts')); mkdirSync(places.home, { recursive: true });
    const log = join(base, 'did');
    writeFileSync(log, '');
    did = () => readFileSync(log, 'utf8').split('\n').filter(Boolean);
    writeFileSync(join(program, 'package.json'), '{}'); writeFileSync(join(program, 'package-lock.json'), '{"packages":{}}');
    writeFileSync(join(program, 'scripts', 'build.ts'), `import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'; if (!existsSync('node_modules/for-building')) { console.log('cannot build'); process.exit(1); } mkdirSync('dist', { recursive: true }); writeFileSync('dist/main.js', 'built'); appendFileSync(${JSON.stringify(log)}, 'build\\n');`);
    const file = join(base, 'bin', 'node_modules', 'npm', 'bin', 'npm-cli.js');
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, `const fs = require('node:fs'), [what] = process.argv.slice(2); if (what === 'ci') { fs.rmSync('node_modules', { recursive: true, force: true }); for (const one of ['for-building', 'needed']) fs.mkdirSync('node_modules/' + one, { recursive: true }), fs.writeFileSync('node_modules/' + one + '/a.js', one); }
      if (what === 'prune') { fs.rmSync('node_modules/for-building', { recursive: true, force: true }); if (process.env.NPM_DIES) { fs.appendFileSync(${JSON.stringify(log)}, 'prune was stopped\\n'); process.exit(1); } } fs.appendFileSync(${JSON.stringify(log)}, what + '\\n');`);
    npm = () => file;
    version = versionOf(program, places);
  });
  afterEach(() => { process.env = { ...usual }; });
  test('it is stopped while the packages for building are taken out: the next start goes on from there', async () => {
    await prepare(version, program, places, say, never, npm);
    expect(did()).toEqual(['ci', 'build', 'prune']);
    // As it lies there when the power goes in the middle of the last step.
    rmSync(join(version.folder, 'ready'));
    expect(existsSync(join(version.folder, 'node_modules', 'for-building'))).toBe(false);
    await prepare(version, program, places, say, never, npm);
    expect([did().slice(3), isWhole(version, true)]).toEqual([['prune'], true]);
  });
  test('when they cannot be taken out, the next start begins with them again', async () => {
    process.env.NPM_DIES = '1';
    await expect(prepare(version, program, places, say, never, npm)).rejects.toThrow('Email could not be put together.');
    delete process.env.NPM_DIES;
    await prepare(version, program, places, say, never, npm);
    expect([did(), isWhole(version, true)]).toEqual([['ci', 'build', 'prune was stopped', 'ci', 'build', 'prune'], true]);
  });
  test('one that is damaged is put together again from its own files, or from the folder of the program, and not from another version', async () => {
    await prepare(version, program, places, say, never, npm);
    writeFileSync(join(version.folder, 'dist', 'main.js'), 'x');
    expect([await mend(version, join(path, 'nowhere'), places, say, never, npm), isWhole(version, true)]).toEqual([true, true]);
    writeFileSync(join(version.folder, 'server', 'a.ts'), 'eaten');
    expect([await mend(version, program, places, say, never, npm), readFileSync(join(version.folder, 'server', 'a.ts'), 'utf8'), isWhole(version, true)]).toEqual([true, 'server', true]);
    writeFileSync(join(version.folder, 'server', 'a.ts'), 'eaten');
    writeFileSync(join(program, 'server', 'a.ts'), 'another version');
    expect(await mend(version, program, places, say, never, npm)).toBe(false);
    rmSync(version.folder, { recursive: true });
    expect(await mend(version, program, places, say, never, npm)).toBe(false);
  });
  test('a window that is killed takes its step along, and the next one waits until that is over', async () => {
    const file = npm(), log = join(places.home, '..', 'did'), code = readFileSync(file, 'utf8');
    writeFileSync(file, `const fs = require('node:fs'); fs.appendFileSync(${JSON.stringify(log)}, 'began\\n'); setTimeout(() => { fs.appendFileSync(${JSON.stringify(log)}, 'left behind\\n'); }, 2000);`);
    const window = spawn(process.execPath, ['--input-type=module', '-e', `const { prepare } = await import(${JSON.stringify(pathToFileURL(join(import.meta.dirname, 'versions.ts')).href)}); await prepare(${JSON.stringify(version)}, ${JSON.stringify(program)}, ${JSON.stringify(places)}, () => {}, new AbortController().signal, () => ${JSON.stringify(file)});`], { stdio: 'inherit' });
    await until(() => did().includes('began'));
    window.kill('SIGKILL');
    writeFileSync(file, code);
    await prepare(version, program, places, say, never, npm);
    await new Promise((done) => setTimeout(done, 2500));
    expect([did(), isWhole(version, true)]).toEqual([['began', 'ci', 'build', 'prune'], true]);
  });
  test('it stops when Email ends', async () => {
    const end = new AbortController();
    end.abort();
    await expect(prepare(version, program, places, say, end.signal, npm)).rejects.toThrow(/abort/i);
    expect(did()).toEqual([]);
  });
});
