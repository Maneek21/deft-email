/**
 * A change that is cut off before every single step, and then the person does something else before it is settled: another version, another key, a backup, another Deft, a new address.
 * Whatever they do, the next start works, nothing they wrote is lost, and mail that waits is live once at most. With ALL_CUTS=1 every one of these is done after every step, which takes minutes.
 */
import { copyFileSync, existsSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { putTogether } from '../test/computer.ts';
import { backUp, everything, seen, set, thenOthers, writeData } from '../test/cut.ts';
import type { Wish } from '../test/cut-run.ts';
import type { Places } from './places.ts';
import { dataOf } from './server.ts';
import { readSettings } from './settings.ts';

const DEFT = 'https://team.example', OTHER = 'https://other.example', NEW = 'https://new.example', THIRD = 'https://third.example', ALL = process.env.ALL_CUTS === '1';
let path: string, versions: Record<string, string>, theirs: { file: string; key: string };
beforeAll(async () => {
  path = realpathSync(mkdtempSync(join(tmpdir(), 'deft é ू ')));
  const tomorrow = (put: (file: string, from: RegExp | string, to: string) => void) => put('server/store/workspace.ts', /`\];\s*$/, "`, 'CREATE TABLE from_tomorrow (id TEXT) STRICT'];\n");
  const [old, good, bad] = await Promise.all([
    putTogether({ path }, { name: 'old' }), putTogether({ path }, { name: 'good', change: tomorrow }),
    putTogether({ path }, { name: 'bad', change: (put) => { tomorrow(put); put('server/main.ts', 'backup.start();', "backup.start();\n    if (config.port) throw new Error('this version is broken');"); } }),
  ]);
  versions = { old, good, bad, later: good };
  // The backup of another computer, with its key.
  const from = await set(join(path, 'their computer'), versions, { deft: DEFT, version: 'old' });
  await writeData(from, DEFT, 'foreign');
  theirs = { file: backUp(from, DEFT, join(path, 'their disk')), key: join(path, 'their key.txt') };
  copyFileSync(from.key, theirs.key);
}, 60_000);
afterAll(() => rmSync(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

/** A folder with the data of two Defts, and what a person can do there. */
const make = async (name: string) => {
  const places = await set(join(path, name), versions, { deft: DEFT, version: 'old' });
  await writeData(places, DEFT, 'earlier');
  const file = backUp(places, DEFT, join(path, `disk of ${name}`)), key = join(path, `key of ${name}.txt`);
  copyFileSync(places.key, key);
  rmSync(places.data, { recursive: true });
  await writeData(places, DEFT, 'mine');
  await writeData(places, OTHER, 'theirs');
  const others: Record<string, Wish> = {
    'a later version': { up: 'later' }, 'the version from before': { up: 'old' }, 'a backup': { restore: { file, deft: DEFT } }, 'a backup with another key': { restore: { file: theirs.file, deft: DEFT, key: theirs.key } },
    'the key again': { key: { file: key, deft: DEFT } }, 'another key': { key: { file: theirs.key, deft: DEFT } }, 'another Deft': { deft: OTHER }, 'a new address': { moved: { from: DEFT, to: THIRD } }, 'the same start': { start: true },
  };
  return { places, file, others };
};
const looks = (places: Places, what: string) => {
  const { deft, version } = readSettings(places), all = everything(places), live = seen(dataOf(places, deft!), places.key), words = [...all.values()].map((one) => one.word);
  expect([what, existsSync(places.change), existsSync(places.next), existsSync(places.trying)]).toEqual([what, false, false, false]);
  // Email has data, and the version in use can read it: it ran.
  expect([what, live?.file, version]).toEqual([what, true, expect.any(String)]);
  for (const word of ['mine', 'theirs']) expect([what, words]).toEqual([what, expect.arrayContaining([word])]);
  // Each of them is live once at most, and what a version that broke has had does not go out by itself from the copy.
  const alive = [...all].filter(([where]) => where.startsWith('data/'));
  for (const word of ['mine', 'theirs', 'earlier', 'foreign']) expect([what, word, alive.filter(([, one]) => one.word === word).length]).toEqual([what, word, expect.toBeOneOf([0, 1])]);
  const aside = existsSync(places.before) ? readdirSync(places.before).filter((name) => name.startsWith('not-used-')) : [];
  if (aside.length && live?.word === 'mine' && all.has(`before/${aside[0]}/data/${new URL(DEFT).host}`)) expect([what, live.waits]).toEqual([what, 'on-hold restored']);
  for (const word of ['earlier', 'foreign']) if (live?.word === word) expect([what, live.waits]).toEqual([what, 'on-hold restored']);
};
for (const [name, wish] of [
  ['a new version', () => ({ up: 'good' })], ['a version that breaks', () => ({ up: 'bad' })], ['a backup', (file) => ({ restore: { file, deft: DEFT } })],
  ['a backup with another key', () => ({ restore: { file: theirs.file, deft: DEFT, key: theirs.key } })], ['a new address', () => ({ moved: { from: DEFT, to: NEW } })],
] as [string, (file: string) => Wish][]) test.concurrent(name, async () => {
  const { places, file, others } = await make(name);
  expect(await thenOthers(places, versions, wish(file), others, looks, ALL)).toBeGreaterThan(5);
}, ALL ? 1_800_000 : 240_000);
