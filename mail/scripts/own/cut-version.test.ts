/** Another version, cut off before every single step of it. Real versions, real data, real processes. */
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { putTogether } from '../test/computer.ts';
import { everyStep, filesUnder, runWish, seen, set, writeData } from '../test/cut.ts';
import type { Places } from './places.ts';
import { dataOf } from './server.ts';
import { readSettings } from './settings.ts';

const DEFT = 'https://team.example', OTHER = 'https://other.example';
let path: string, versions: Record<string, string>;
beforeAll(async () => {
  path = realpathSync(mkdtempSync(join(tmpdir(), 'deft é ू ')));
  // The form of tomorrow, one that runs with it, and one that brings the data to it and then breaks.
  const tomorrow = (put: (file: string, from: RegExp | string, to: string) => void) => put('server/store/workspace.ts', /`\];\s*$/, "`, 'CREATE TABLE from_tomorrow (id TEXT) STRICT'];\n");
  const [old, good, bad] = await Promise.all([
    putTogether({ path }, { name: 'old' }), putTogether({ path }, { name: 'good', change: tomorrow }),
    putTogether({ path }, { name: 'bad', change: (put) => { tomorrow(put); put('server/main.ts', 'backup.start();', "backup.start();\n    if (config.port) throw new Error('this version is broken');"); } }),
  ]);
  versions = { old, good, bad };
}, 120_000);
afterAll(() => rmSync(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

const make = async (name: string) => {
  const places = await set(join(path, name), versions, { deft: DEFT, version: 'old' });
  await writeData(places, DEFT, 'mine');
  await writeData(places, OTHER, 'theirs');
  return places;
};
const kept = (places: Places) => (existsSync(places.before) ? readdirSync(places.before) : []);
/** Nothing is under way any more. */
const over = (places: Places) => { expect([existsSync(places.change), existsSync(places.next), kept(places).filter((name) => name.endsWith('.part'))]).toEqual([false, false, []]); };

test.concurrent('a version that comes in: it is finished, and what waited still waits', async ({ expect }) => {
  const steps = await everyStep(await make('forward'), versions, { up: 'good' }, { up: 'good' }, (places) => {
    over(places);
    expect(readSettings(places)).toMatchObject({ version: 'good', replaced: ['old'], before: { version: 'old', for: 'good' } });
    expect(seen(dataOf(places, DEFT), places.key)).toMatchObject({ word: 'mine', file: true, waits: 'scheduled', sessions: 1 });
    // The copy that belongs to this change is there, and it is the data from before it.
    expect(seen(join(places.before, readSettings(places).before!.copy!, 'team.example'), places.key)).toMatchObject({ word: 'mine', waits: 'scheduled' });
  });
  expect(steps).toBeGreaterThan(10);
}, 240_000);

test.concurrent('a version that brings the data to a new form and does not run: the one before is back, with everything, and what waited is on hold', async ({ expect }) => {
  const steps = await everyStep(await make('back'), versions, { up: 'bad' }, { up: 'old' }, (places) => {
    over(places);
    expect(readSettings(places)).toMatchObject({ version: 'old', before: null });
    // Cut off before the new one was started, the data was never touched.
    const now = seen(dataOf(places, DEFT), places.key)!;
    expect(now).toMatchObject({ word: 'mine', file: true });
    expect(['scheduled', 'on-hold restored']).toContain(now.waits);
    expect(now.waits === 'scheduled').toBe(!kept(places).some((name) => name.startsWith('not-used-')));
    // The other Deft was never touched by it.
    expect(seen(dataOf(places, OTHER), places.key)).toMatchObject({ word: 'theirs', waits: 'scheduled' });
  }, (places) => {
    // At no moment is there live data from before the change in which mail still waits, once the new version had the real one.
    const aside = kept(places).find((name) => name.startsWith('not-used-')), live = seen(dataOf(places, DEFT), places.key);
    if (aside && live && filesUnder(join(places.before, aside)).some((file) => file.endsWith('workspace.db'))) expect(live.waits).toBe('on-hold restored');
  });
  expect(steps).toBeGreaterThan(20);
}, 240_000);

test.concurrent('a change is told in one sentence at the next start', async ({ expect }) => {
  const places = await make('told'), { steps } = await runWish(places.home, { up: 'good' });
  expect(steps[0]).toContain('change.json.part');
  const again = await make('told again');
  await runWish(again.home, { up: 'good' }, 1 + steps.findIndex((step) => step.startsWith('openSync settings.json')));
  expect(JSON.parse(readFileSync(again.change, 'utf8'))).toMatchObject({ is: 'version', from: 'old', to: 'good' });
  // Somebody starts the old folder now. The data has its new form already.
  expect((await runWish(again.home, { settle: true })).says).toEqual(['Email was cut off while a new version came in. That is finished now: the new version is in use.']);
}, 60_000);
