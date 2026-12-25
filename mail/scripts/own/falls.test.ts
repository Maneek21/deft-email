/** A version that says it is ready and ends again and again, with the real start command. Nothing here needs the internet. */
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { beforeAll, describe, expect, test } from 'vitest';
import { install, putTogether, root, windows, type Computer } from '../test/computer.ts';
import { desk, OPEN } from '../test/desk.ts';
import { readSettings, saveSettings } from './settings.ts';

const at = desk();
type Put = (file: string, from: string | RegExp, to: string) => void;
/** The form of the data of tomorrow. */
const tomorrow = (put: Put) => put('server/store/workspace.ts', /`\];\s*$/, "`, 'CREATE TABLE from_tomorrow (id TEXT) STRICT'];\n");
/** It says that it is ready, and ends a moment later. */
const falls = (put: Put) => put('server/main.ts', 'backup.start();', 'backup.start();\n    if (config.port) setTimeout(() => process.exit(3), 300);');
let made: Record<'falls' | 'fallsNewer', string>;
beforeAll(async () => {
  const make = (name: string, ...changes: ((put: Put) => void)[]) => putTogether(at.outside, { name, change: (put) => { for (const one of changes) one(put); } });
  made = { falls: await make('falls', falls), fallsNewer: await make('falls newer', tomorrow, falls) };
}, 120_000);

const comes = (it: Computer, folder: string, ...words: string[]) => { if (!existsSync(join(it.places.versions, stampOf(folder)))) stamps.set(folder, install(it, folder)); return at.from(folder, it, ...words); };
const stamps = new Map<string, string>(), stampOf = (folder: string) => stamps.get(folder) ?? 'none';
const aside = (it: Computer) => readdirSync(it.places.before).filter((name) => name.startsWith('not-used-'));

describe('a version that ends again and again', () => {
  const OFTEN = 'This version of Email ended again and again.';
  test('the one before can read the data: the window offers it, and everything stays', async () => {
    const { it, page, old } = await at.inUse(), one = comes(it, made.falls);
    await one.shows('The new version is in use.', 80_000);
    await one.talk([`${OFTEN} Go back to the one before? Everything you have stays as it is.`, 'yes']);
    await one.shows('Email went back to the version before.');
    await one.shows(OPEN);
    expect([await at.waits(page), aside(it), readSettings(it.places)]).toMatchObject([[['scheduled', null]], [], { version: old, before: null, fell: null, replaced: [stampOf(made.falls)] }]);
  }, 180_000);
  test('the one before cannot read it: the question names the day and the newest version first, nothing goes back without a yes, and what was written since is kept', async () => {
    const { it, page, old } = await at.inUse(), one = comes(it, made.fallsNewer), says = /ended again and again\. Best is a newer one\. Type 1, and Email fetches the newest: everything you have stays as it is\. Type 2 to go back to the version before\. That one cannot read your data as it is now, so it goes on with the copy of \d+ \w+ \d{4} at \d\d:\d\d\. Mail that waited to go out is on hold then\. What you wrote since that day is not in Email any more, and is kept aside in this folder: .*not-used-/;
    await one.talk([says, '']);
    await one.shows(/Type o to try it again, or u to fetch the newest version\./);
    expect([readSettings(it.places), aside(it)]).toMatchObject([{ version: stampOf(made.fallsNewer), fell: stampOf(made.fallsNewer) }, []]);
    await at.quit(one);
    // The next start asks before anything runs.
    const again = at.from(made.fallsNewer, it);
    await again.talk([says, '2']);
    await again.shows('Email went back to the version before.', 80_000);
    await again.shows(OPEN);
    expect([await at.waits(page), readSettings(it.places)]).toMatchObject([[['on-hold', 'restored']], { version: old, before: null, fell: null }]);
    const kept = join(it.places.before, aside(it)[0]!, 'data');
    expect(existsSync(join(kept, readdirSync(kept)[0]!, 'workspace.db'))).toBe(true);
  }, 180_000);
  test('q at the question is no answer, and neither is a window that is closed: the next start asks again, and does not run it before', async () => {
    const { it } = await at.inUse(), one = comes(it, made.falls), ASKS = `${OFTEN} Go back to the one before?`;
    await one.shows(ASKS, 80_000);
    await at.quit(one);
    for (const end of ['q', 'closed']) {
      const next = at.from(made.falls, it);
      await next.shows(ASKS);
      const second = at.from(made.falls, it);
      await second.shows('Email runs in another window, and it waits there for your answer. Go to that window.');
      if (end === 'q') next.type('q'); else next.process.stdin!.end();
      expect(await next.ended).toBe(end === 'q' ? 0 : 1);
      expect([end, next.said().includes('Open Email here'), readSettings(it.places).fell]).toEqual([end, false, stampOf(made.falls)]);
    }
    // Enter is an answer: it is tried again.
    const last = at.from(made.falls, it);
    await last.talk([ASKS, '']);
    await last.shows(OPEN);
    expect(readSettings(it.places)).toMatchObject({ version: stampOf(made.falls), fell: null });
  }, 180_000);
  test('its change could not be written down before it fell for the last time: that is done first, and the way back is the one to the version before it', async () => {
    const disk = join(at.outside.path, 'disk that is full'), it = await at.computer(undefined, { env: { DISK_IS: disk } }), first = at.start(it);
    Object.assign(it.env, { NODE_OPTIONS: `${it.env.NODE_OPTIONS} --import=${pathToFileURL(join(root, 'scripts', 'test', 'full.mjs')).href}` });
    await first.shows(OPEN);
    await at.quit(first);
    const { version: old } = readSettings(it.places);
    // Before the version in use there was another one. Nobody is asked about that.
    await saveSettings(it.places, { ...readSettings(it.places), before: { version: install(it, at.made, 'long-ago'), for: old!, copy: null } });
    // Each of its five starts could not be written down. After that there is room again.
    writeFileSync(disk, 'ENOSPC settings.json 5');
    const one = comes(it, made.falls);
    await one.shows(`${OFTEN} Go back to the one before? Everything you have stays as it is.`, 80_000);
    one.type('yes');
    await one.shows('Email went back to the version before.');
    await one.shows(OPEN);
    expect(existsSync(disk)).toBe(false);
    expect(readSettings(it.places)).toMatchObject({ version: old, before: null, fell: null, replaced: [stampOf(made.falls)] });
  }, 180_000);
  test('when there is none before it, it stops there, and the window stays', async () => {
    const it = await at.computer(undefined, { made: made.falls }), one = at.from(made.falls, it);
    await one.shows(`${OFTEN} There is no version before it to go back to. Type u to fetch the newest one, or o to try again.`, 80_000);
    expect(one.said()).not.toContain('yes or no');
    one.mark();
    one.type('k');
    await one.shows('Your key lies here:');
  }, 180_000);
  test.skipIf(windows)('started with the computer there is nobody to ask: it stops, does not run round after round, and asks at the next start with a window', async () => {
    const { it, page } = await at.inUse(), one = comes(it, made.falls);
    await one.shows('The new version is in use.', 80_000);
    await at.quit(one);
    // Nobody can type there.
    const alone = at.from(made.falls, it, '--login');
    alone.process.stdin!.end();
    expect(await alone.ended).toBe(1);
    expect(alone.said()).toContain('Start Email yourself: it asks you then what to do.');
    const next = at.from(made.falls, it, '--login'), began = Date.now();
    next.process.stdin!.end();
    expect(await next.ended).toBe(1);
    expect([next.said().includes('Open Email here'), Date.now() - began < 5000]).toEqual([false, true]);
    const seen = at.from(made.falls, it);
    await seen.talk([OFTEN, 'yes']);
    await seen.shows(OPEN);
    expect(await at.waits(page)).toEqual([['scheduled', null]]);
  }, 180_000);
});
