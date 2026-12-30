/** Files of drafts and finished mail: beside the workspace file, sealed, whole or not at all, and along with every backup that needs them. */
import { randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { addMailbox, addPerson, filesIn, folder, storeIn } from '../../test/help/store.ts';
import { createBackup, timeOf } from './backup.ts';
import { vault } from './cipher.ts';
import { openFile } from './file.ts';
import { filesFolder, holdFiles, keepFile, namedFiles, readKept, sweepFiles } from './files.ts';
import { openWorkspace, workspaceKey, workspacePath, type Store } from './index.ts';
import { restore } from './restore.ts';
import { workspaceSteps } from './workspace.ts';

const MINUTE = 60_000, DAY = 24 * 60 * MINUTE;
let place: ReturnType<typeof folder>, backups: string, config: ReturnType<typeof filesIn>, store: Store, mailbox: string, person: string, ahead: number;
const now = () => Date.now() + ahead, here = () => (existsSync(filesFolder(config.data)) ? readdirSync(filesFolder(config.data)).sort() : []), there = () => (existsSync(filesFolder(backups)) ? readdirSync(filesFolder(backups)).sort() : []);
const begin = () => { store = storeIn(place.path, { now }); };
const it = () => ({ store, config });
beforeEach(() => {
  place = folder(); backups = join(place.path, 'backups'); mkdirSync(backups); config = filesIn(place.path); ahead = 0;
  begin(); person = addPerson(store); mailbox = addMailbox(store, person);
});
afterEach(() => { if (store.db.open) store.close(); place.remove(); });

const draft = (id: string) => store.db.prepare("INSERT INTO drafts (id, person, mailbox, key, body, revision, saved_at, started_at) VALUES (?, ?, ?, ?, '{}', 1, 1, 1)").run(id, person, mailbox, id);
/** Adds a file to a draft, as `send` does. */
const add = (to: string, name: string, bytes: Uint8Array) => keepFile(it(), bytes, (file) => { store.db.prepare("INSERT INTO draft_files VALUES (?, ?, ?, 'application/pdf', ?, ?, 'mark', 1)").run(to, name, name, bytes.length, file); return file; });
const backup = () => createBackup({ data: config.data, backups }, store, '1', () => {});
const copies = () => readdirSync(backups).filter((name) => timeOf(name) !== null).sort();
const bring = (file: string) => { const lines: string[] = []; restore(config, file, (line) => lines.push(line)); return lines.join('\n'); };

describe('a file', () => {
  test('is given back as it was, lies sealed under a name that says nothing, and only its owner may read it', async () => {
    draft('d');
    const words = Buffer.from('The plan for the spring book. '.repeat(50)), file = await add('d', 'plan.pdf', words);
    expect((await readKept(it(), file))!.equals(words)).toBe(true);
    expect(here()).toEqual([file]);
    expect(file).toMatch(/^[0-9a-f]{40}$/);
    const raw = readFileSync(join(filesFolder(config.data), file));
    expect(raw.includes('spring')).toBe(false);
    if (process.platform !== 'win32') expect(statSync(join(filesFolder(config.data), file)).mode & 0o777).toBe(0o600);
    // Another one with the same bytes looks different, and the two can not stand in for each other.
    const other = await add('d', 'again.pdf', words);
    expect(readFileSync(join(filesFolder(config.data), other)).subarray(13, 60).equals(raw.subarray(13, 60))).toBe(false);
    writeFileSync(join(filesFolder(config.data), other), raw);
    expect(await readKept(it(), other)).toBeNull();
    expect(await readKept(it(), 'none')).toBeNull();
  });

  test('that goes away while it is read is not there', async () => {
    draft('d');
    const file = await add('d', 'film.mov', randomBytes(2_000_000)), reading = readKept(it(), file);
    store.db.exec("DELETE FROM draft_files WHERE draft = 'd'; DELETE FROM files");
    expect(await reading).toBeNull();
  });

  test('is whole before a row names it, and nothing stays when the row can not be written', async () => {
    draft('d');
    let seen: string[] = [];
    await keepFile(it(), Buffer.from('x'), (file) => { seen = here(); store.db.prepare("INSERT INTO draft_files VALUES ('d', 'a', 'a', 'b', 1, ?, 'm', 1)").run(file); });
    expect(seen).toEqual(namedFiles(store.db));
    await expect(keepFile(it(), Buffer.from('y'), () => { throw new Error('not now'); })).rejects.toThrow('not now');
    expect([here(), store.db.prepare('SELECT count(*) FROM files').pluck().get()]).toEqual([seen, 1]);
  });

  test('goes when no row names it any more, and not while it is written or a backup is made', async () => {
    draft('d'); draft('e');
    const first = await add('d', 'a', Buffer.from('a')), second = await add('d', 'b', Buffer.from('b'));
    store.db.prepare("INSERT INTO draft_files SELECT 'e', id, name, type, size, file, mark, 1 FROM draft_files WHERE file = ?").run(first);
    // What a dead server left behind.
    writeFileSync(join(filesFolder(config.data), 'f'.repeat(40)), 'x'); writeFileSync(join(filesFolder(config.data), `${'e'.repeat(40)}.part`), 'x');
    const writing = keepFile(it(), randomBytes(3_000_000), (file) => store.db.prepare("INSERT INTO draft_files VALUES ('e', 'c', 'c', 'c', 1, ?, 'm', 1)").run(file));
    sweepFiles(it());
    await writing;
    expect(here()).toEqual(namedFiles(store.db).sort());
    expect(here().length).toBe(3);
    store.db.prepare("DELETE FROM drafts WHERE id = 'd'").run();
    const letGo = holdFiles(store);
    sweepFiles(it());
    expect(here()).toContain(second);
    letGo();
    sweepFiles(it());
    // The other version of the draft still names the first one.
    expect([here().includes(first), here().includes(second), here().length]).toEqual([true, false, 2]);
    expect(() => store.db.prepare('DELETE FROM files WHERE name = ?').run(first)).toThrow(/FOREIGN KEY/);
  });
});

test('a file from before there were files: what was waiting is a draft again, and what may have gone stays as it is', () => {
  store.close();
  rmSync(config.data, { recursive: true });
  mkdirSync(config.data, { recursive: true });
  const keys = vault(Buffer.from(readFileSync(config.keyFile, 'utf8'), 'base64')), old = openFile(workspacePath(config.data), workspaceKey(keys));
  old.exec(workspaceSteps[0] as string); old.pragma('user_version = 1');
  old.exec(`INSERT INTO people (id, deft, workspace, person, name, email, role, workspace_name) VALUES ('p', 'x', 'w', 'u', 'Maya', '', 'member', 'Studio');
    INSERT INTO mailboxes (id, workspace, person, kind, name, email, health, sign_in, file_key, made_at) VALUES ('m', 'w', 'p', 'fake', 'Maya', 'm@studio.example', '{}', x'00', x'00', 1);`);
  for (const [id, state, hold] of [['held', 'held', null], ['late', 'on-hold', 'late'], ['restored', 'on-hold', 'restored'], ['unsure', 'unsure', null], ['accepted', 'accepted', null]]) {
    old.prepare("INSERT INTO drafts (id, person, mailbox, key, body, revision, saved_at, started_at, sent_at) VALUES (?, 'p', 'm', ?, '{}', 1, 1, 1, 1)").run(id, id);
    old.prepare("INSERT INTO outgoing (id, person, mailbox, key, draft, revision, kind, state, hold, subject, goes_at, made_at, message_id, sender, wire, filed) VALUES (?, 'p', 'm', ?, ?, 1, 'mail', ?, ?, '', 1, 1, 'x', 'x', x'01', x'01')").run(id, id, id, state, hold);
  }
  old.close();
  const db = openWorkspace(workspacePath(config.data), keys);
  expect(db.prepare('SELECT d.id FROM drafts d JOIN outgoing o ON o.draft = d.id WHERE d.sent_at IS NULL AND o.closed_at IS NOT NULL ORDER BY d.id').pluck().all()).toEqual(['held', 'late']);
  expect(db.prepare('SELECT state, copy, mail FROM outgoing WHERE closed_at IS NULL ORDER BY id').raw().all()).toEqual([['accepted', 'failed', null], ['on-hold', 'waiting', null], ['unsure', 'waiting', null]]);
  db.close();
});

describe('the backup', () => {
  test('a draft with 20 MB does not make the copy of every five minutes larger, and its file goes along once', async () => {
    draft('d');
    const one = backup();
    await one.run();
    const before = statSync(join(backups, copies()[0]!)).size;
    const file = await add('d', 'film.mov', randomBytes(20_000_000)), path = join(filesFolder(backups), file);
    ahead += 5 * MINUTE;
    await one.run();
    expect(statSync(join(backups, copies()[1]!)).size - before).toBeLessThanOrEqual(8192);
    expect(statSync(path).size).toBeGreaterThan(20_000_000);
    utimesSync(path, 1, 1);
    ahead += 5 * MINUTE;
    await one.run();
    // It was not written again.
    expect([statSync(path).mtimeMs, copies().length, there()]).toEqual([1000, 3, [file]]);
  });

  test('a file leaves the backup when the last copy that needs it has gone', async () => {
    draft('d');
    const one = backup(), first = await add('d', 'a', Buffer.from('a'));
    await one.run();
    store.db.prepare("DELETE FROM draft_files WHERE draft = 'd'").run();
    const second = await add('d', 'b', Buffer.from('b'));
    sweepFiles(it());
    ahead += 5 * MINUTE;
    await one.run();
    expect([here(), there()]).toEqual([[second], [first, second].sort()]);
    // A copy with a name of the owner's own counts too, and other papers do not disturb.
    cpSync(join(backups, copies()[0]!), join(backups, 'before-the-move'));
    writeFileSync(join(backups, 'notes.txt'), 'Call the printer.');
    ahead += 40 * DAY;
    await one.run();
    expect([copies().length, there()]).toEqual([1, [first, second].sort()]);
    rmSync(join(backups, 'before-the-move'));
    ahead += 5 * MINUTE;
    await one.run();
    expect(there()).toEqual([second]);
    // A copy that nobody can read: then nothing is taken away.
    writeFileSync(join(backups, 'email-2020-01-01T00-00-00-000Z.backup'), 'damaged');
    store.db.prepare("DELETE FROM draft_files WHERE draft = 'd'").run();
    ahead += MINUTE;
    await one.run();
    expect(there()).toEqual([second]);
  });

  test('an old copy that is damaged does not make the new one count as failed, and no file is taken away until it has gone', async () => {
    draft('d');
    const lines: string[] = [], one = createBackup({ data: config.data, backups }, store, '1', (line) => lines.push(line)), file = await add('d', 'a', Buffer.from('a'));
    await one.run();
    writeFileSync(join(backups, copies()[0]!), 'damaged');
    store.db.prepare("DELETE FROM draft_files WHERE draft = 'd'").run();
    for (let i = 0; i < 2; i++) { ahead += 5 * MINUTE; await one.run(); }
    expect([one.status().backup.lastAt, one.status().backup.problem, there()]).toEqual([timeOf(copies().at(-1)!), expect.stringContaining('same disk'), [file]]);
    expect(lines).toEqual([expect.stringContaining('can not be read. The newest is good.')]);
    rmSync(join(backups, copies()[0]!));
    ahead += 5 * MINUTE;
    await one.run();
    expect(there()).toEqual([]);
  });

  test('a file that is not whole in the backup is brought anew, and what is nowhere is counted', async () => {
    draft('d');
    const one = backup(), file = await add('d', 'plan.pdf', randomBytes(5000)), lost = await add('d', 'gone.pdf', randomBytes(50)), path = join(filesFolder(backups), file);
    await one.run();
    expect(one.status().backup.missing).toBe(0);
    writeFileSync(path, readFileSync(path).subarray(0, 3000));
    rmSync(join(filesFolder(backups), lost));
    rmSync(join(filesFolder(config.data), lost));
    ahead += 5 * MINUTE;
    await one.run();
    expect(readFileSync(path).equals(readFileSync(join(filesFolder(config.data), file)))).toBe(true);
    expect(one.status().backup).toMatchObject({ missing: 1, problem: 'One file is missing in the backup, and in the data folder too. Only an earlier copy of that folder can still have it.' });
    // Half a file in the data folder is no file for the backup either.
    writeFileSync(path, 'half');
    writeFileSync(join(filesFolder(config.data), file), 'half');
    ahead += 5 * MINUTE;
    await one.run();
    expect(one.status().backup.missing).toBe(2);
  });

  test('what the person keeps in the same folders is never touched', async () => {
    draft('d');
    const one = backup();
    await add('d', 'a', Buffer.from('a'));
    await one.run();
    for (const beside of [backups, config.data]) { writeFileSync(join(filesFolder(beside), 'holiday.jpg'), 'sea'); mkdirSync(join(filesFolder(beside), 'letters')); writeFileSync(join(filesFolder(beside), 'letters', 'one.txt'), 'Dear Sam'); writeFileSync(join(filesFolder(beside), `${'a'.repeat(40)}.part`), 'half'); }
    store.db.prepare("DELETE FROM draft_files WHERE draft = 'd'").run();
    sweepFiles(it());
    ahead += 40 * DAY;
    await one.run();
    expect([here(), there()]).toEqual([['holiday.jpg', 'letters'], ['holiday.jpg', 'letters']]);
    expect(readdirSync(join(filesFolder(backups), 'letters'))).toEqual(['one.txt']);
  });

  test('a file that is dropped while the backup is made still goes along', { timeout: 60_000 }, async () => {
    const one = backup();
    let needed = 0;
    // The file goes a little later each time, until the copy was quicker at least once, however slow the computer is.
    for (let round = 0; round < 12 || (!needed && round < 40); round++) {
      draft(`d${round}`);
      await add(`d${round}`, 'a', randomBytes(400_000));
      const before = copies().length, running = one.run();
      await new Promise((done) => setTimeout(done, round * 15));
      store.db.prepare('DELETE FROM draft_files').run();
      sweepFiles(it());
      await running;
      ahead += 1000;
      const copy = openFile(join(backups, copies()[before]!), workspaceKey(store.vault), { readonly: true }), needs = namedFiles(copy);
      copy.close();
      // Whatever the copy names lies beside it, whichever of the two was quicker.
      for (const file of needs) expect(there()).toContain(file);
      needed += needs.length;
      sweepFiles(it());
      expect(here()).toEqual([]);
    }
    expect(needed).toBeGreaterThan(0);
  });
});

describe('restore', () => {
  test('brings the files of its copy back after the disk was lost', async () => {
    draft('d');
    const words = randomBytes(50_000), file = await add('d', 'plan.pdf', words);
    await backup().run();
    store.close();
    rmSync(config.data, { recursive: true });
    const said = bring(join(backups, copies()[0]!));
    expect(said).not.toContain('missing');
    begin();
    expect((await readKept(it(), file))!.equals(words)).toBe(true);
    if (process.platform !== 'win32') expect(statSync(filesFolder(config.data)).mode & 0o777).toBe(0o700);
  });

  test('says which are missing, to the owner and on the draft, and keeps the files that were here', async () => {
    draft('d'); draft('e');
    const lost = await add('d', 'plan.pdf', Buffer.from('plan')), damaged = await add('e', 'cover.pdf', Buffer.from('cover')), good = await add('e', 'list.pdf', Buffer.from('list'));
    store.db.prepare("INSERT INTO outgoing (id, person, mailbox, key, draft, revision, kind, state, subject, goes_at, made_at, message_id, sender, mail) VALUES ('o', ?, ?, 'k', 'd', 1, 'mail', 'accepted', '', 1, 1, 'x', 'x', ?)").run(person, mailbox, lost);
    await backup().run();
    const after = await add('e', 'after.pdf', Buffer.from('after the backup'));
    store.close();
    // One is in neither place, one is damaged in the backup and whole in the folder of the server, one is damaged in both.
    rmSync(join(filesFolder(backups), lost)); rmSync(join(filesFolder(config.data), lost));
    writeFileSync(join(filesFolder(backups), good), 'damaged'); writeFileSync(join(filesFolder(backups), damaged), 'damaged'); writeFileSync(join(filesFolder(config.data), damaged), 'damaged');
    const said = bring(join(backups, copies()[0]!));
    expect(said).toContain('Files that are missing: 2');
    for (const one of [lost, damaged]) expect(said).toContain(one);
    expect(said).not.toContain('plan.pdf');
    begin();
    expect(store.db.prepare("SELECT may_have_gone FROM drafts WHERE id = 'd'").pluck().get()).toMatch(/may have gone out already.* The file plan\.pdf is missing: take it out and add it again\.$/);
    expect([(await readKept(it(), good))!.toString(), await readKept(it(), lost), store.db.prepare("SELECT mail FROM outgoing WHERE id = 'o'").pluck().get()]).toEqual(['list', null, null]);
    sweepFiles(it());
    expect(here()).toEqual([good]);
    // Nothing of the folder as it was is thrown away.
    const aside = readdirSync(config.data).find((name) => name.startsWith('files.before-restore-'))!;
    expect(readdirSync(join(config.data, aside))).toContain(after);
  });

  test('a copy in another place still finds the files that are in the folder of the server', async () => {
    draft('d');
    const file = await add('d', 'plan.pdf', Buffer.from('plan'));
    await backup().run();
    store.close();
    const away = join(place.path, 'by-hand');
    renameSync(join(backups, copies()[0]!), away);
    expect(bring(away)).not.toContain('missing');
    begin();
    expect((await readKept(it(), file))!.toString()).toBe('plan');
  });
});
