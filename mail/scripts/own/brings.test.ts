/** What a person brings back or takes elsewhere, with the real start command: a backup, a disk with several of them, another Deft. Nothing here needs the internet. */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, test } from 'vitest';
import { startFakeDeft } from '../../test/fake-deft/index.ts';
import type { Page } from '../../test/help/server.ts';
import { letter, root, signIn, threads, until, type Computer } from '../test/computer.ts';
import { desk, OPEN } from '../test/desk.ts';
import { Tab } from '../test/tab.ts';
import { readSettings, saveSettings } from './settings.ts';

const at = desk();
/** A computer in use with a backup, and with the copy of its key on a stick. */
const withBackup = async (address?: string) => {
  const it = await at.computer(), one = at.start(it), base = (await one.shows(OPEN))[1]!, { page, mailbox } = await at.connect(base, address);
  await at.waiting(page, mailbox);
  await one.talk([/^/, 'b'], [/The newest: \d.*type its folder/, '']);
  await at.quit(one);
  const stick = join(it.user, 'stick.txt'), folder = join(it.places.backups, readdirSync(it.places.backups)[0]!), all = () => readdirSync(folder).filter((name) => name.endsWith('.backup')).sort().reverse().map((name) => join(folder, name));
  copyFileSync(it.places.key, stick);
  return { it, page, stick, folder, all };
};
/** The end of a backup is broken. Its beginning is whole, so the key opens it. */
const damage = (from: string, to: string) => { const bytes = readFileSync(from); bytes.fill(1, bytes.length - 4096 * 3, bytes.length - 4096); writeFileSync(to, bytes); };
const boxes = async (page: Page) => (await page.ask('me')).body.mailboxes as unknown[];

describe('a backup', () => {
  test('on a new computer r works from the first moment. Afterwards Email goes on as after any start', async () => {
    const from = await withBackup(), it = await at.computer(undefined, { is: 'new' }), one = at.start(it), tab = await new Tab((await one.shows(/open this one yourself: (\S+)/))[1]!).enter();
    await one.talk([/^/, 'r'], ['type its folder', from.it.places.backups], [/The newest backup there is of .*, from 127_0_0_1_\d+\. Bring it back\? \(yes or no\)/, 'yes'], ['Where is your copy of the key?', from.stick]);
    await one.shows('Your mail is back as it was on');
    const base = (await one.shows(OPEN))[1]!;
    await one.shows('Type a letter, then press Enter:');
    // The page that waited goes there by itself.
    expect((await tab.ask('state')).url).toBe(base);
    const page = await signIn(base);
    expect([(await boxes(page)).length, await at.waits(page)]).toEqual([1, [['on-hold', 'restored']]]);
    expect(one.said()).not.toContain('What was here is kept');
  }, 120_000);
  test('the key was missing, and r brings everything back. What was here is kept, and the question names it', async () => {
    const { it, page, stick, folder } = await withBackup();
    rmSync(it.places.key);
    const one = at.start(it);
    await one.talk(['The key that opens your mail is missing.', 'r'], ['type its folder', folder], [/Bring it back\? What you have here now of 127_0_0_1_\w+ is put aside and kept\./, 'yes'], ['Where is your copy of the key?', join(it.user, 'nowhere.txt')], ['That is not the file with the key.', stick]);
    await one.shows(/What was here is kept in this folder: .*restore-/, 40_000);
    await one.shows(OPEN);
    expect(await at.waits(page)).toEqual([['on-hold', 'restored']]);
  }, 120_000);
  test('one that does not come in: the real reason is said, and what is here is as it was', async () => {
    const from = await withBackup(), it = await at.computer(undefined, { env: { DISK_IS: 'to be set' } }), disk = join(it.user, 'disk'), bad = join(it.user, 'bad.backup'), wrong = join(it.user, 'wrong.txt');
    Object.assign(it.env, { DISK_IS: disk, NODE_OPTIONS: `${it.env.NODE_OPTIONS} --import=${pathToFileURL(join(root, 'scripts', 'test', 'full.mjs')).href}` });
    damage(from.all()[0]!, bad);
    writeFileSync(wrong, `${Buffer.alloc(32, 9).toString('base64')}\n`);
    const one = at.start(it), { page, mailbox } = await at.connect((await one.shows(OPEN))[1]!);
    await at.waiting(page, mailbox);
    const key = readFileSync(it.places.key), as = async (words: string | RegExp) => { await one.shows(words, 40_000); await until(async () => (await page.ask('me').catch(() => null))?.status === 200, 'it did not come back', 30_000); expect([(await boxes(page)).length, await at.waits(page), readFileSync(it.places.key), existsSync(it.places.change), existsSync(it.places.next)]).toEqual([1, [['scheduled', null]], key, false, false]); };
    // Damaged.
    await one.talk([/^/, 'r'], ['type its folder', bad], ['Bring it back?', 'yes'], ['Where is your copy of the key?', from.stick]);
    await as(/This backup is damaged\. Try an older one: type r, and pull its file into this window\. Nothing was changed\./);
    // Another key.
    await one.talk([/^/, 'r'], ['type its folder', from.folder], ['Bring it back?', 'yes'], ['Where is your copy of the key?', wrong], [/This key does not open this backup\..*Where is your copy of the key\?/, '']);
    await as('Without the key the backup cannot be opened. Nothing was changed.');
    // A disk that is full, before and while things change places, and a file that something holds.
    for (const [is, words] of [['ENOSPC workspace.restoring', 'The disk is full. Make room on it, then try again.'], ['ENOSPC next/master.key', 'The disk is full.'], ['EIO before/restore', null]] as const) {
      writeFileSync(disk, is);
      await one.talk([/^/, 'r'], ['type its folder', from.folder], ['Bring it back?', 'yes'], ['Where is your copy of the key?', from.stick]);
      await as(words ? new RegExp(`The backup could not be brought back\\. ${words.replace(/\./g, '\\.')}.*What you have here is as it was\\.`) : 'That did not work.');
      rmSync(disk);
      one.mark();
    }
  }, 120_000);
  test('a key that opens the one before is the right key: then the newest is damaged, and nobody is sent to look for another key', async () => {
    const { it, folder, all } = await withBackup();
    copyFileSync(all()[0]!, join(folder, 'email-2020-01-01T00-00-00-000Z.backup'));
    writeFileSync(join(folder, 'email-2099-01-01T00-00-00-000Z.backup'), Buffer.alloc(8192, 5));
    const one = at.start(it);
    await one.shows(OPEN);
    await one.talk([/^/, 'r'], ['type its folder', folder]);
    await one.shows('This backup is damaged. Try an older one');
    expect(one.said()).not.toContain('copy of the key');
  }, 120_000);
  test('files that are missing beside it are counted, and nobody has to look for them', async () => {
    const it = await at.computer(), one = at.start(it), { page, mailbox } = await at.connect((await one.shows(OPEN))[1]!);
    const draft = (await page.ask('newDraft', { in: { key: crypto.randomUUID(), mode: 'new', mailbox, to: [], subject: 'With a file', html: '' } })).body;
    expect((await page.ask('addFile', { params: { id: draft.id }, body: new TextEncoder().encode('words'), headers: { 'Content-Type': 'text/plain', 'X-File-Name': 'notes.txt' } })).status).toBe(200);
    await one.talk([/^/, 'b'], [/The newest: \d.*type its folder/, '']);
    await at.quit(one);
    const folder = join(it.places.backups, readdirSync(it.places.backups)[0]!), stick = join(it.user, 'stick.txt'), other = await at.computer(undefined, { is: 'new' }), next = at.start(other);
    copyFileSync(it.places.key, stick);
    rmSync(join(folder, 'files'), { recursive: true });
    await next.talk([/open this one yourself/, 'r'], ['type its folder', folder], ['Bring it back?', 'yes'], ['Where is your copy of the key?', stick]);
    await next.shows('One file of your drafts could not be found beside the backup. The drafts they belong to say so.');
    await next.shows(OPEN);
  }, 120_000);
});

describe('a disk that several use', () => {
  /** Backups go to this folder from now on. */
  const to = async (it: Computer, disk: string) => { const one = at.start(it); await one.shows(OPEN); await one.talk([/^/, 'b'], ['type its folder', disk]); await one.shows(/Email backup.*The newest: \d/); return one; };
  test('two computers with the same Deft have a folder each, never tidy each other away, and r asks which', async () => {
    const [ana, bo] = [await withBackup('ana@home.example'), await withBackup('bo@home.example')], disk = join(at.outside.path, 'one disk');
    mkdirSync(disk);
    await at.quit(await to(ana.it, disk)); await at.quit(await to(bo.it, disk));
    const folders = readdirSync(join(disk, 'Email backup'));
    expect(folders.sort()).toEqual([ana, bo].map(({ it }) => `${readdirSync(it.places.data)[0]} ${readSettings(it.places).id}`).sort());
    // An old one of the other computer stays where it is.
    const old = join(disk, 'Email backup', folders.find((name) => name.endsWith(readSettings(ana.it.places).id!))!, 'email-2020-01-01T00-00-00-000Z.backup');
    writeFileSync(old, 'x');
    await at.quit(await to(bo.it, disk));
    expect(existsSync(old)).toBe(true);
    rmSync(old);
    const cy = await at.computer(undefined, { is: 'new' }), one = at.start(cy);
    await one.shows('open this one yourself');
    await one.talk([/^/, 'r'], ['type its folder', disk], [/There are backups of more than one Email\. The newest is of 127_0_0_1_\d+\. Which one do you want\? Type its number, or press Enter to leave it\. 1 127_0_0_1_\d+, the newest of .* 2 127_0_0_1_\d+, the newest of/, '2'], ['Bring it back?', 'yes'], ['Where is your copy of the key?', ana.stick]);
    const page = await signIn((await one.shows(OPEN, 40_000))[1]!);
    expect((await page.ask('me')).body.mailboxes).toMatchObject([{ email: 'ana@home.example' }]);
  }, 120_000);
  test('a disk that was away while Email started gets its folder when it is back', async () => {
    const it = await at.computer(), disk = join(at.outside.path, 'comes later', 'Email backup');
    await saveSettings(it.places, { ...readSettings(it.places), backups: disk });
    const one = at.start(it);
    await one.shows(/The disk with your backups is not connected.*comes later/);
    await one.shows(OPEN);
    expect(existsSync(join(disk, '..'))).toBe(false);
    mkdirSync(disk, { recursive: true });
    await one.talk([/^/, 'b']);
    await one.shows(/comes later.*The newest: \d/);
    expect(readdirSync(disk)).toHaveLength(1);
  }, 120_000);
  test('after another key came in, the backups under the old one are put aside with the data, and the new ones are in order', async () => {
    const [from, { it, folder }] = [await withBackup(), await withBackup()], one = at.start(it);
    await one.shows(OPEN);
    await one.talk([/^/, 'r'], ['type its folder', from.folder], ['Bring it back?', 'yes'], ['Where is your copy of the key?', from.stick]);
    const kept = (await one.shows(/What was here is kept in this folder: (.*?restore-[\w-]+)/, 40_000))[1]!;
    await one.shows(OPEN);
    one.mark();
    await one.talk([/^/, 'b']);
    await one.shows(/The newest: \d/);
    expect(one.said()).not.toMatch(/Look at this: (?!The backups lie on the same disk)/);
    expect(readdirSync(it.places.backups)).toEqual([expect.not.stringMatching(folder.split(/[\\/]/).at(-1)!)]);
    expect(readdirSync(join(kept, 'backups'))).toEqual([folder.split(/[\\/]/).at(-1)]);
  }, 120_000);
  test('nowhere in our own folder but where they lie by themselves', async () => {
    const it = await at.computer(), one = at.start(it);
    await one.shows(OPEN);
    for (const place of [it.places.home, it.places.data, it.places.versions, join(it.places.before)]) { mkdirSync(place, { recursive: true }); await one.talk([/^/, 'b'], ['type its folder', place]); await one.shows('That is in the folder where Email itself keeps your mail. Choose a folder on another disk. Nothing was changed.'); }
    await one.talk([/^/, 'b'], ['type its folder', it.places.backups]);
    await one.shows(/The newest: \d/);
    expect([readSettings(it.places).backups, readdirSync(it.places.backups)]).toEqual([null, [expect.stringMatching(/ [0-9a-z]{6}$/)]]);
  }, 120_000);
});

describe('another Deft', () => {
  test('what belongs to the first one is kept, and comes back with it', async () => {
    const other = await startFakeDeft(), it = await at.computer(), one = at.start(it);
    try {
      const base = (await one.shows(OPEN))[1]!, { page } = await at.connect(base), ask = 'Type the address of the other Deft';
      // What does not work changes nothing.
      await one.talk([/^/, 'd'], [ask, 'http://127.0.0.1:1']);
      await one.shows('does not answer. Is your Deft running, and can you open it in the browser? Nothing was changed.');
      await one.talk([/^/, 'd'], [ask, other.url], ['the same Deft as before', 'no'], ['begin anew there? What you have now is kept', 'no']);
      await one.shows('Nothing was changed.');
      expect((await page.ask('me')).status).toBe(200);
      await one.talk([/^/, 'd'], [ask, other.url], ['the same Deft as before', 'no'], ['begin anew there? What you have now is kept', 'yes']);
      await one.shows(`Your Deft is ${other.url} now.`);
      const there = await signIn(base);
      expect((await there.ask('me')).body).toMatchObject({ workspace: { url: other.url }, mailboxes: [] });
      await one.talk([/^/, 'd'], [ask, at.outside.deft.url], ['with what you had there before', 'yes']);
      await one.shows(`Your Deft is ${at.outside.deft.url} now.`);
      expect(await boxes(page)).toHaveLength(1);
    } finally { await other.stop(); }
  }, 120_000);
  test('the same Deft at a new address: everything stays, and only the sign-in is new', async () => {
    at.outside.imap.add(letter('Paper samples', 'They have arrived.'));
    const moved = await startFakeDeft(), it = await at.computer(), one = at.start(it);
    try {
      const { page, mailbox } = await at.connect((await one.shows(OPEN))[1]!);
      await until(async () => (await threads(page)).length === 1);
      const [mail] = await threads(page);
      await page.ask('addNote', { params: { id: mail!.id }, in: { key: crypto.randomUUID(), text: 'Too warm.', mentions: [] } });
      expect((await page.ask('makeTask', { params: { id: mail!.id }, in: { key: crypto.randomUUID(), title: 'Ask', text: '', project: 'pr_site', who: null, due: null } })).status).toBe(200);
      await at.waiting(page, mailbox);
      const [name] = readdirSync(it.places.data);
      writeFileSync(join(it.places.data, name!, 'workspace.before-restore-2026-01-01T00-00-00-000Z'), 'from before');
      await one.talk([/^/, 'd'], ['Type the address of the other Deft', moved.url], ['the same Deft as before', 'yes']);
      await one.shows(`Your Deft is ${moved.url} now.`);
      expect(readdirSync(it.places.data)).toEqual([expect.not.stringMatching(name!)]);
      expect(existsSync(join(it.places.data, readdirSync(it.places.data)[0]!, 'workspace.before-restore-2026-01-01T00-00-00-000Z'))).toBe(true);
      // The old session is for the old address.
      expect((await page.ask('me')).status).toBe(401);
      expect(await at.waits(page)).toEqual([['scheduled', null]]);
      await until(async () => (await threads(page)).length === 1);
      expect((await threads(page))[0]).toMatchObject({ subject: 'Paper samples', notes: 1, links: 1 });
      expect((await page.ask('links', { params: { id: mail!.id } })).body.links[0].url).toContain(moved.url);
    } finally { await moved.stop(); }
  }, 120_000);
});
