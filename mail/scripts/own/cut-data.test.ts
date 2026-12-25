/** A backup that is brought back, and a Deft with a new address, cut off before every single step. Real versions, real data, real processes. */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { putTogether } from '../test/computer.ts';
import { backUp, everyStep, filesUnder, runWish, seen, set, writeData } from '../test/cut.ts';
import type { Places } from './places.ts';
import { dataOf } from './server.ts';
import { readSettings } from './settings.ts';

const DEFT = 'https://team.example', OTHER = 'https://other.example', NEW = 'https://new.example';
let path: string, versions: Record<string, string>;
beforeAll(async () => { path = realpathSync(mkdtempSync(join(tmpdir(), 'deft é ू '))); versions = { now: await putTogether({ path }, { name: 'now' }) }; }, 120_000);
afterAll(() => rmSync(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
const make = async (name: string, word: string, deft = DEFT) => { const places = await set(join(path, name), versions, { deft, version: 'now' }); await writeData(places, deft, word); return places; };
const over = (places: Places) => { expect([existsSync(places.change), existsSync(places.next)]).toEqual([false, false]); };
const key = (places: Places) => readFileSync(places.key, 'utf8');

test.concurrent('a backup with the same key: all of it, or all that was here', async () => {
  const places = await make('same', 'earlier'), file = backUp(places, DEFT, join(path, 'disk one'));
  // Since then everything is different.
  rmSync(places.data, { recursive: true });
  await writeData(places, DEFT, 'now');
  await writeData(places, OTHER, 'theirs');
  const found = new Set<string>(), steps = await everyStep(places, versions, { restore: { file, deft: DEFT } }, { settle: true }, (at, _, says) => {
    over(at);
    const now = seen(dataOf(at, DEFT), at.key)!, aside = join(at.before, 'restore-test', 'data', 'team.example');
    found.add(now.word);
    if (now.word === 'earlier') { expect(now).toMatchObject({ file: true, waits: 'on-hold restored', sessions: 0 }); expect(seen(aside, at.key)).toMatchObject({ word: 'now', file: true, waits: 'scheduled' }); }
    else { expect(now).toMatchObject({ word: 'now', file: true, waits: 'scheduled', sessions: 1 }); expect(existsSync(aside)).toBe(false); }
    expect(says.length).toBeLessThan(2);
    expect(seen(dataOf(at, OTHER), at.key)).toMatchObject({ word: 'theirs', waits: 'scheduled' });
  });
  expect(found).toEqual(new Set(['now', 'earlier']));
  expect(steps).toBeGreaterThan(10);
}, 240_000);

test.concurrent('a backup with another key: the data never stands beside a key that is not its own, and Email never starts empty', async () => {
  const from = await make('their computer', 'theirs'), file = backUp(from, DEFT, join(path, 'disk two')), stick = join(path, 'stick.txt');
  copyFileSync(from.key, stick);
  const places = await make('another', 'mine'), mine = key(places), theirs = key(from);
  mkdirSync(join(places.backups, 'team.example aaaaaa'), { recursive: true });
  writeFileSync(join(places.backups, 'team.example aaaaaa', 'one.backup'), 'under the old key');
  const found = new Set<string>(), steps = await everyStep(places, versions, { restore: { file, deft: DEFT, key: stick } }, { settle: true }, (at) => {
    over(at);
    const now = seen(dataOf(at, DEFT), at.key)!, aside = join(at.before, 'restore-test');
    found.add(now.word);
    if (now.word === 'theirs') {
      expect([key(at), key({ ...at, key: join(aside, 'master.key') })]).toEqual([theirs, mine]);
      expect(now).toMatchObject({ file: true, waits: 'on-hold restored' });
      expect(seen(join(aside, 'data', 'team.example'), join(aside, 'master.key'))).toMatchObject({ word: 'mine', waits: 'scheduled' });
      // The backups under the old key go along, and the new ones get a folder of their own.
      expect([existsSync(join(aside, 'backups', 'team.example aaaaaa', 'one.backup')), readSettings(at).id]).toEqual([true, 'newone']);
    } else { expect([key(at), now.waits, existsSync(aside), readSettings(at).id, existsSync(join(at.backups, 'team.example aaaaaa', 'one.backup'))]).toEqual([mine, 'scheduled', false, 'aaaaaa', true]); }
  });
  expect(found).toEqual(new Set(['mine', 'theirs']));
  expect(steps).toBeGreaterThan(15);
}, 240_000);

test.concurrent('a Deft with a new address: it goes only forward, and at no moment is there a second copy of mail that waits', async () => {
  const places = await make('moves', 'mine');
  // What an earlier restore put aside in this folder, and an empty folder that has the new name already.
  writeFileSync(join(dataOf(places, DEFT), 'workspace.before-restore-2026-01-01T00-00-00-000Z'), 'from before');
  mkdirSync(dataOf(places, NEW), { recursive: true });
  writeFileSync(join(dataOf(places, NEW), '.lock'), '');
  const steps = await everyStep(places, versions, { moved: { from: DEFT, to: NEW } }, { settle: true }, (at, step) => {
    over(at);
    // Before it was written down nothing had begun.
    const begun = !/^task opens$|change\.json\.part/.test(step), name = begun ? NEW : DEFT;
    expect([step, readSettings(at).deft]).toEqual([step, name]);
    expect(seen(dataOf(at, name), at.key)).toMatchObject({ word: 'mine', file: true, waits: 'scheduled', deft: name, sessions: begun ? 0 : 1 });
    expect(readFileSync(join(dataOf(at, name), 'workspace.before-restore-2026-01-01T00-00-00-000Z'), 'utf8')).toBe('from before');
  }, (at) => { expect(filesUnder(at.home).filter((file) => file.endsWith('workspace.db'))).toHaveLength(1); });
  expect(steps).toBeGreaterThan(5);
}, 240_000);

test.concurrent('the next start says in one sentence what became of it', async () => {
  const says = async (name: string, before: RegExp) => {
    const places = await make(name, 'earlier'), wish = { restore: { file: backUp(places, DEFT, join(path, `disk of ${name}`)), deft: DEFT } }, whole = await make(`${name} whole`, 'x');
    const { steps } = await runWish(whole.home, { restore: { ...wish.restore, file: backUp(whole, DEFT, join(path, `disk of ${name} whole`)) } });
    await runWish(places.home, wish, 1 + steps.findIndex((step) => before.test(step)));
    return (await runWish(places.home, { settle: true })).says;
  };
  expect(await says('early', /^mkdirSync next/)).toEqual(['Email was cut off while a backup was brought back. Nothing was changed. Type r to begin again.']);
  expect(await says('late', /^renameSync next.data.team\.example -> data/)).toEqual([expect.stringMatching(/^Email was cut off while a backup was brought back\. That is finished now: your mail is as it was on 1 January 1970.*Mail that was waiting is on hold, and you decide\.$/)]);
}, 60_000);
