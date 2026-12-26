/** Another version, with the real start command: it comes in, it does not start, or a file of it is gone. Nothing here needs the internet. */
import { copyFileSync, existsSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, test } from 'vitest';
import { startFakeDeft } from '../../test/fake-deft/index.ts';
import { install, putTogether, type Computer } from '../test/computer.ts';
import { desk, OPEN } from '../test/desk.ts';
import { readSettings, saveSettings } from './settings.ts';

const at = desk();
type Put = (file: string, from: string | RegExp, to: string) => void;
/** The form of the data of tomorrow. */
const tomorrow = (put: Put) => put('server/store/workspace.ts', /`\];\s*$/, "`, 'CREATE TABLE from_tomorrow (id TEXT) STRICT'];\n");
/** It ends before it is ready. */
const breaks = (before: string) => (put: Put) => put('server/main.ts', 'backup.start();', `backup.start();\n    ${before}\n    if (config.port) throw new Error('this version is broken');`);
let made: Record<'broken' | 'brokenNewer' | 'alone', string>;
beforeAll(async () => {
  const make = (name: string, ...changes: ((put: Put) => void)[]) => putTogether(at.outside, { name, change: (put) => { for (const one of changes) one(put); } });
  made = { broken: await make('broken', breaks('')), brokenNewer: await make('broken newer', tomorrow, breaks("store.db.prepare(\"UPDATE outgoing SET state = 'accepted'\").run();")), alone: await make('alone', (put) => put('package.json', '"version": "0.1.0"', '"version": "0.1.1"')) };
}, 120_000);

const comes = (it: Computer, folder: string, ...words: string[]) => { if (!existsSync(join(it.places.versions, stampOf(folder)))) stamps.set(folder, install(it, folder)); return at.from(folder, it, ...words); };
const stamps = new Map<string, string>(), stampOf = (folder: string) => stamps.get(folder) ?? 'none';
const aside = (it: Computer) => readdirSync(it.places.before).filter((name) => name.startsWith('not-used-'));

describe('a version that does not start', () => {
  test('the one before goes on with the data as it is, and what waited still waits. It is not tried a second time', async () => {
    const { it, page, old } = await at.inUse(), one = comes(it, made.broken);
    await one.shows('The new version did not start, so Email went back to the one before.', 40_000);
    await one.shows(OPEN);
    expect([await at.waits(page), one.said().includes('on hold'), aside(it), readSettings(it.places)]).toMatchObject([[['scheduled', null]], false, [], { version: old, before: null }]);
    await at.quit(one);
    const again = at.from(made.broken, it);
    await again.shows(OPEN);
    expect(again.said()).not.toContain('did not start');
  }, 120_000);
  test('one that changed the form of the data and sent something: the copy comes back, and nobody knows what went, so nothing that waited goes by itself', async () => {
    const { it, page } = await at.inUse(), one = comes(it, made.brokenNewer);
    await one.shows(/so Email went back to the one before\. It cannot read your data as the other one left it, so it goes on with the copy from before\. Mail that waited to go out is on hold: look at it in Email\. What was written since then is kept in this folder: .*not-used-/, 40_000);
    await one.shows(OPEN);
    expect([await at.waits(page), aside(it).length]).toEqual([[['on-hold', 'restored']], 1]);
  }, 120_000);
  test('when the data cannot be copied, the new one is not used', async () => {
    const it = await at.computer(), first = at.start(it);
    await first.shows(OPEN);
    await at.quit(first);
    const old = install(it, at.made, 'the-one-before');
    await saveSettings(it.places, { ...readSettings(it.places), version: old });
    writeFileSync(it.places.before, 'no folder can be here');
    const one = at.start(it);
    await one.shows('Your data could not be copied, so the new version is not used yet');
    await one.shows(OPEN);
    expect([readSettings(it.places).version, existsSync(it.places.change)]).toEqual([old, false]);
    await at.quit(one);
    rmSync(it.places.before);
    const next = at.start(it);
    await next.shows('The new version is in use.');
    expect(readSettings(it.places)).toMatchObject({ version: expect.not.stringMatching(old), replaced: [old], before: { version: old } });
  }, 120_000);
});

test('nothing starts, and the window stays: every letter works that can work, and the others say why not', async () => {
  const from = await at.inUse(), other = await startFakeDeft(), stick = join(from.it.user, 'stick.txt'), it = await at.computer(undefined, { made: made.broken, env: { DEFT_EMAIL_UPDATE: 'http://127.0.0.1:1/' } }), one = at.from(made.broken, it), again = /Email did not start: this version is broken Type o to try again, or u to fetch the newest version\./;
  try {
    copyFileSync(from.it.places.key, stick);
    const first = at.start(from.it);
    await first.talk([OPEN, 'b'], [/The newest: \d.*type its folder/, '']);
    await at.quit(first);
    await one.shows(again);
    await one.talk([/^/, 'k'], ['Put a copy of it into your folder for downloads now?', '']);
    await one.talk([/^/, 'b'], ['Email makes a backup only while it runs, and it does not run now.', 's'], ['Should Email start with your computer?', ''], ['Nothing was changed.', 'x'], ['Type 1 to remove everything', ''], ['Nothing was removed.', 'u']);
    await one.shows('The new version could not be fetched. Is this computer on the internet? Email stays as it is.');
    await one.talk([/^/, 'o']);
    await one.shows(again);
    await one.talk([/^/, 'd'], ['Type the address of the other Deft', other.url], ['the same Deft as before', 'no'], ['begin anew there?', 'yes'], [`Your Deft is ${other.url} now.`, '']);
    await one.shows(again);
    // The data comes back, though the version still does not start.
    await one.talk([/^/, 'r'], ['type its folder', from.it.places.backups], ['Bring it back?', 'yes'], ['Where is your copy of the key?', stick], ['Your mail is back', '']);
    await one.shows(again);
    expect(readSettings(it.places).deft).toBe(at.outside.deft.url);
    one.type('q');
    expect(await one.ended).toBe(0);
  } finally { await other.stop(); }
}, 120_000);

describe('a file of a version is gone', () => {
  test('the window stays and says what helps, and goes on when the file is back', async () => {
    const it = await at.computer(undefined, { made: made.alone }), away = ['server/main.ts', 'dist/server/main.js'].map((file) => join(made.alone, file));
    // The folder that was started has another version, so nobody has the right file.
    await saveSettings(it.places, { ...readSettings(it.places), replaced: [install(it, at.made)] });
    for (const file of away) renameSync(file, `${file}.away`);
    const one = at.start(it);
    try { await one.shows('A part of Email is gone or damaged, and the folder you started has another version. Type u to fetch the newest version. Your data stays as it is.'); }
    finally { for (const file of away) renameSync(`${file}.away`, file); }
    one.type('o');
    await one.shows(OPEN);
  }, 120_000);
  test('the version whose window is open is never tidied away', async () => {
    const { it, old } = await at.inUse(), third = install(it, made.alone), one = at.from(join(it.places.versions, third), it);
    await one.shows('The new version is in use.', 40_000);
    await at.quit(one);
    // One more takes its place, brought by the window of the third.
    await saveSettings(it.places, { ...readSettings(it.places), version: old, replaced: [] });
    install(it, made.alone, 'nobody needs this one');
    const two = at.from(join(it.places.versions, third), it);
    await two.shows(OPEN, 40_000);
    expect(readdirSync(it.places.versions).sort()).toEqual([old, third].sort());
  }, 120_000);
});
