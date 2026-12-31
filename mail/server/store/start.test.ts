/** The start: settings, the lock, the master key and what lies on the disk. Runs on Windows too. */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { withDisk } from '../../test/help/disk.ts';
import { addMailbox, addPerson, filesIn, folder, newMail, storeIn } from '../../test/help/store.ts';
import { CannotStart, readConfig } from '../config.ts';
import { vault } from './cipher.ts';
import { migrations as push } from '../push/index.ts';
import { migrations as send } from '../send/index.ts';
import { migrate, openFile, TooNew, type Db, type Migration } from './file.ts';
import { openStore, openWorkspace, workspacePath, type Store } from './index.ts';
import { lock } from './lock.ts';
import { mailboxSteps } from './mailbox.ts';
import { workspaceSteps } from './workspace.ts';

let place: ReturnType<typeof folder>, open: Store[] = [];
const start = (options: Parameters<typeof storeIn>[1] = {}) => { const store = storeIn(place.path, options); open.push(store); return store; };
beforeEach(() => { place = folder(); });
afterEach(() => { for (const store of open.splice(0)) if (store.db.open) store.close(); place.remove(); });
const files = (path: string): string[] => readdirSync(path, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => join(one.parentPath, one.name));

test('the mailboxes of a person stand in the order in which they were connected, also when two came in the same moment', () => {
  const store = start({ now: () => 1_000 }), person = addPerson(store), all = Array.from({ length: 12 }, () => addMailbox(store, person));
  expect(store.mailboxesOf(person).map((one) => one.id)).toEqual(all);
});

describe('settings', () => {
  const base = { DEFT_URL: 'https://team.example' };
  test('one address is enough', () => {
    expect(readConfig(base)).toMatchObject({ url: 'http://127.0.0.1:8790', deft: { url: 'https://team.example', api: 'https://team.example' }, host: '127.0.0.1', port: 8790, data: join(homedir(), '.deft-email', 'data'), backups: null, workspace: null });
    expect(readConfig({ ...base, DEFT_EMAIL_WORKSPACE: ' w_studio ' }).workspace).toBe('w_studio');
  });
  test('says what is wrong in plain words', () => {
    for (const [env, words] of [
      [{}, 'DEFT_URL is not set'], [{ DEFT_URL: 'http://team.example' }, 'must begin with https://'], [{ DEFT_URL: 'https://team.example/app' }, 'without a path'], [{ DEFT_URL: 'team' }, 'is not an address'],
      [{ ...base, DEFT_EMAIL_PORT: 'x' }, 'DEFT_EMAIL_PORT'], [{ ...base, DEFT_EMAIL_GOOGLE_ID: 'x' }, 'belong together'], [{ ...base, DEFT_EMAIL_URL: 'http://mail.example' }, 'must begin with https://'],
    ] as const) expect(() => readConfig(env), words).toThrow(words);
  });
});

describe('the lock', () => {
  test('a second server on the same data does not start, and a new one can after the first has ended', () => {
    const first = start();
    expect(() => storeIn(place.path)).toThrow(/Another server already works with/);
    first.close();
    start();
  });
  test('it holds against another process, and is let go when that process dies', { timeout: 30_000 }, async () => {
    // The other process throws away what `lock` gave back and clears its memory: the lock must stay all the same.
    const { data } = filesIn(place.path), code = `const { lock } = await import(${JSON.stringify(new URL('./lock.ts', import.meta.url).href)}); lock(${JSON.stringify(data)});
      for (let i = 0; i < 5; i++) { gc(); await new Promise((done) => setTimeout(done, 10)); } console.log('held'); setInterval(() => {}, 1000);`;
    const other = spawn(process.execPath, ['--expose-gc', '--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'inherit'] });
    const ended = new Promise((done) => other.once('exit', done));
    try {
      await new Promise((done) => other.stdout.once('data', done));
      expect(() => lock(data)).toThrow(CannotStart);
    } finally { other.kill('SIGKILL'); await ended; }
    await expect.poll(() => { try { lock(data)(); return true; } catch { return false; } }, { timeout: 10_000 }).toBe(true);
  });
  test('of two that start in the same moment one gets it, always', { timeout: 60_000 }, async () => {
    // Both wait for the same tick of the clock, ten times, each time with another folder. Who does not get it has waited for half a second.
    const at = Date.now() + 2500, code = `const { lock } = await import(${JSON.stringify(new URL('./lock.ts', import.meta.url).href)}); const got = [];
      for (let i = 0; i < 10; i++) { while (Date.now() < ${at} + i * 700); try { lock(${JSON.stringify(place.path)} + '/' + i); got.push(i); } catch { /* the other one */ } } console.log(JSON.stringify(got)); setInterval(() => {}, 1000);`;
    const two = [0, 1].map(() => spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'inherit'] })), ended = two.map((one) => new Promise((done) => one.once('exit', done)));
    try {
      const got = await Promise.all(two.map((one) => new Promise<number[]>((done) => one.stdout.once('data', (text: Buffer) => done(JSON.parse(text.toString()) as number[])))));
      expect(got.flat().sort((a, b) => a - b)).toEqual(Array.from({ length: 10 }, (_, i) => i));
    } finally { for (const one of two) one.kill('SIGKILL'); await Promise.all(ended); }
  });
});

describe('a start that fails', () => {
  /** The whole server in a process of its own, as Docker starts it. It has a mail part whose clock runs already when the start fails. */
  const begins = async (more = '') => {
    const harm = `import { EventEmitter } from 'node:events'; import http from 'node:http'; const { on } = EventEmitter.prototype;
      EventEmitter.prototype.on = function (name, run) { if (name === 'wishes') throw new Error('this part does not begin'); return on.call(this, name, run); }; ${more}`;
    // Nothing of the settings in the shell of whoever runs this: a backup folder that is named there would be written to, and tidied.
    const shell = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^DEFT_/i.test(name)));
    const one = spawn(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(harm)}`, fileURLToPath(new URL('../main.ts', import.meta.url))], { env: { ...shell, DEFT_URL: 'https://team.example', DEFT_EMAIL_DATA: filesIn(place.path).data, DEFT_EMAIL_KEY_FILE: filesIn(place.path).keyFile, DEFT_EMAIL_PORT: '0' }, stdio: ['ignore', 'ignore', 'pipe'] });
    let said = '';
    one.stderr.on('data', (text: Buffer) => { said += text; });
    const limit = setTimeout(() => one.kill('SIGKILL'), 15_000), [code] = await once(one, 'close') as [number | null];
    clearTimeout(limit);
    return { code, said };
  };
  test('ends the process with the words and not with 0, whatever has begun already: only then it is started again', { timeout: 30_000 }, async () => {
    expect(await begins()).toEqual({ code: 1, said: expect.stringContaining('this part does not begin') });
  });
  test('ends it also when the door does not close, after the time that a stop may take', { timeout: 30_000 }, async () => {
    // The 20 seconds go by faster here.
    expect(await begins('http.Server.prototype.close = function () { return this; }; const later = globalThis.setTimeout; globalThis.setTimeout = (run, ms, ...all) => later(run, ms === 20_000 ? 300 : ms, ...all);')).toEqual({ code: 1, said: expect.stringContaining('this part does not begin') });
  });
});

describe('the master key', () => {
  test('is made once, at the very first start, outside the data, and only its owner may read it', () => {
    const lines: string[] = [];
    start({ say: (line) => lines.push(line) }).close();
    const { keyFile } = filesIn(place.path), key = readFileSync(keyFile, 'utf8');
    expect(Buffer.from(key, 'base64')).toHaveLength(32);
    if (process.platform !== 'win32') expect(statSync(keyFile).mode & 0o777).toBe(0o600);
    expect(lines.join()).toContain('Keep a copy in a safe place');
    expect(lines.join()).not.toContain(key.trim());
    start({ say: (line) => lines.push(line) });
    expect(lines).toHaveLength(1);
    expect(readFileSync(keyFile, 'utf8')).toBe(key);
  });
  test('is on the disk, with its folder, before anything is written with it', async () => {
    const settings = { ...filesIn(place.path), keyFile: join(place.path, 'keys', 'mail', 'master.key') }, open_ = new Map<number, string>(), flushed: string[] = [];
    await withDisk({
      openSync: (real) => (...args) => { const file = (real as (...all: unknown[]) => number)(...args); open_.set(file, String(args[0])); return file; },
      fsyncSync: (real) => (file: number) => { expect(existsSync(workspacePath(settings.data))).toBe(false); flushed.push(open_.get(file)!); real(file); },
    }, () => { open.push(openStore(settings)); });
    const folders = [join(place.path, 'keys', 'mail'), join(place.path, 'keys'), place.path];
    expect(flushed).toEqual([settings.keyFile, ...(process.platform === 'win32' ? [] : folders)]);
  });
  test('missing over data that is there: the start stops and makes no new one', () => {
    start().close();
    const { keyFile } = filesIn(place.path);
    renameSync(keyFile, `${keyFile}.away`);
    const before = files(place.path).map((file) => [file, statSync(file).size]);
    expect(() => storeIn(place.path)).toThrow(/The master key is missing.*No new key was made/);
    expect(existsSync(keyFile)).toBe(false);
    expect(files(place.path).map((file) => [file, statSync(file).size])).toEqual(before);
    renameSync(`${keyFile}.away`, keyFile);
    start();
  });
  test('a wrong one: the start stops, and the right one still opens everything', () => {
    const store = start();
    addPerson(store, { name: 'Maya Lindqvist' });
    store.close();
    const settings = filesIn(place.path);
    expect(() => openStore({ ...settings, key: randomBytes(32).toString('hex') })).toThrow(/The master key does not open/);
    expect(() => openStore({ ...settings, key: 'short' })).toThrow(/is not a key/);
    expect(start().db.prepare('SELECT name FROM people').pluck().get()).toBe('Maya Lindqvist');
  });
  test('inside the data folder it is not taken', () => {
    const { data } = filesIn(place.path);
    expect(() => openStore({ data, key: null, keyFile: join(data, 'keys', 'master.key') })).toThrow(/must not lie in the data folder/);
  });
  test('the workspace file is gone but other data is there: the start stops', () => {
    const store = start();
    store.mail(addMailbox(store, addPerson(store)));
    store.close();
    rmSync(workspacePath(filesIn(place.path).data));
    expect(() => storeIn(place.path)).toThrow(/workspace.db is missing/);
  });
  test('a sealed value opens only as what it was sealed for', () => {
    const keys = vault(randomBytes(32)), sealed = keys.seal({ password: 'x' }, 'sign-in mb_1');
    expect(keys.open(sealed, 'sign-in mb_1')).toEqual({ password: 'x' });
    expect(() => keys.open(sealed, 'sign-in mb_2')).toThrow();
    sealed[sealed.length - 1]! ^= 1;
    expect(() => keys.open(sealed, 'sign-in mb_1')).toThrow();
  });
});

describe('what lies on the disk', () => {
  test('shows no name, word, address or password, also while the server runs', () => {
    const personName = 'SyntheticPersonMarker-7f4e9c2a-8b1d', mailboxName = 'SyntheticMailboxMarker-3a6c1e9f-5d2b';
    const hasWord = (bytes: Buffer, word: string) => bytes.includes(word);
    expect(hasWord(Buffer.from(`prefix ${personName} suffix`), personName)).toBe(true);
    expect(hasWord(Buffer.from(`prefix ${mailboxName} suffix`), mailboxName)).toBe(true);
    const store = start(), person = addPerson(store, { name: personName }), mailbox = store.addMailbox({ person, kind: 'imap', name: mailboxName, email: 'maya@studio.example', signIn: { password: 'correct horse' } });
    store.mail(mailbox).put([newMail({ subject: 'Paper samples', text: 'The quick brown fox' })]);
    const look = () => { for (const file of files(filesIn(place.path).data)) for (const word of [personName, mailboxName, 'studio.example', 'Paper samples', 'quick brown', 'correct horse', 'CREATE TABLE', 'SQLite format']) expect(hasWord(readFileSync(file), word), `${word} in ${file}`).toBe(file.endsWith('.lock') && word === 'SQLite format' && readFileSync(file).length > 0); };
    look();
    store.close();
    look();
  });
  test('each mailbox file has a key of its own', () => {
    const store = start(), person = addPerson(store), [first, second] = [addMailbox(store, person), addMailbox(store, person)];
    for (const mailbox of [first, second]) store.mail(mailbox).put([newMail({})]);
    store.close();
    const at = (mailbox: string) => join(filesIn(place.path).data, 'mailboxes', `${mailbox}.db`);
    writeFileSync(at(first), readFileSync(at(second)));
    const lines: string[] = [], again = start({ say: (line) => lines.push(line) });
    // A file under the wrong name does not open. It is thrown away, to be filled again.
    expect(again.mail(first).refs()).toEqual([]);
    expect(again.mail(second).refs()).toHaveLength(1);
    expect(lines.join()).toContain('will be filled again');
  });
  test('a mailbox that is removed leaves no file, and one nobody knows is cleared away', () => {
    const store = start(), mailbox = addMailbox(store, addPerson(store));
    store.mail(mailbox).put([newMail({})]);
    store.removeMailbox(mailbox);
    const folderOf = join(filesIn(place.path).data, 'mailboxes');
    expect(readdirSync(folderOf)).toEqual([]);
    store.close();
    mkdirSync(folderOf, { recursive: true });
    writeFileSync(join(folderOf, 'mb_old.db'), 'x');
    start();
    expect(readdirSync(folderOf)).toEqual([]);
  });
});

describe('the form of the files', () => {
  test('each step runs once and whole: a step that breaks leaves nothing of itself', () => {
    const db = openFile(join(place.path, 'x.db'), randomBytes(32));
    migrate(db, ['CREATE TABLE a (x)']);
    expect(() => migrate(db, ['CREATE TABLE a (x)', 'CREATE TABLE b (x); CREATE TABLE a (x)'])).toThrow();
    expect(db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").pluck().all()).toEqual(['a']);
    migrate(db, ['CREATE TABLE a (x)', 'CREATE TABLE b (x)']);
    expect(db.pragma('user_version', { simple: true })).toBe(2);
    expect(() => migrate(db, ['CREATE TABLE a (x)'])).toThrow(TooNew);
    db.close();
  });
  test('what people have allowed at Deft stays through the step that knows one more permission', () => {
    const db = openFile(join(place.path, 'grants.db'), randomBytes(32)), grants = () => db.prepare('SELECT * FROM grants ORDER BY kind').all(), add = (kind: string) => db.prepare("INSERT INTO grants VALUES ('p_1', ?, ?, x'0102', 'good')").run(kind, `g_${kind}`);
    migrate(db, workspaceSteps.slice(0, workspaceSteps.findIndex((step) => String(step).includes('grants_now'))));
    db.exec("INSERT INTO people (id, deft, workspace, person, name, email, role, workspace_name) VALUES ('p_1', 'https://team.example', 'w', 'u_maya', 'Maya Lindqvist', 'maya@studio.example', 'member', 'Studio')");
    for (const kind of ['basic', 'events', 'files']) add(kind);
    const before = grants();
    expect(() => add('defty')).toThrow(/CHECK/);
    migrate(db, workspaceSteps);
    expect(grants()).toEqual(before);
    add('defty');
    expect(() => add('else')).toThrow(/CHECK/);
    db.prepare("DELETE FROM people WHERE id = 'p_1'").run();
    expect(grants()).toEqual([]);
    db.close();
  });
  test('a store of the version before keeps everything, and nothing changes for a mailbox that is shared already', () => {
    const db = openFile(join(place.path, 'before.db'), randomBytes(32)), rows = (table: string) => db.prepare(`SELECT * FROM ${table}`).all() as Record<string, unknown>[], TABLES = ['people', 'mailboxes', 'access', 'drafts', 'outgoing', 'outgoing_people', 'snoozes', 'notes', 'pins'];
    migrate(db, workspaceSteps.slice(0, workspaceSteps.findIndex((step) => String(step).includes('CREATE TABLE reminders'))));
    db.exec(`INSERT INTO people (id, deft, workspace, person, name, email, role, workspace_name) VALUES ('p_1', 'https://team.example', 'w', 'u_maya', 'Maya Lindqvist', 'maya@studio.example', 'member', 'Studio');
      INSERT INTO mailboxes (id, workspace, person, kind, name, email, shared, health, sign_in, file_key, made_at) VALUES ('mb_1', 'w', 'p_1', 'fake', 'Hello', 'hello@studio.example', 1, '{}', x'00', x'00', 1);
      INSERT INTO access VALUES ('mb_1', 'p_1', 'reply');
      INSERT INTO drafts (id, person, mailbox, key, body, revision, saved_at, started_at, sent_at, restored) VALUES ('d_1', 'p_1', 'mb_1', 'k', '{}', 1, 1, 1, 1, 7);
      INSERT INTO outgoing (id, person, mailbox, key, draft, revision, thread, kind, state, subject, goes_at, made_at, message_id, sender) VALUES ('o_1', 'p_1', 'mb_1', 'k', 'd_1', 1, 'mb_1.t', 'mail', 'accepted', 'Hi', 1, 1, 'x', 'x');
      INSERT INTO outgoing_people (outgoing, email, field) VALUES ('o_1', 'ana@studio.example', 'to');
      INSERT INTO snoozes (message, mailbox, thread, person, until) VALUES ('mb_1.m', 'mb_1', 'mb_1.t', 'p_1', 5);
      INSERT INTO notes (id, mailbox, thread, person, key, text, at) VALUES ('n_1', 'mb_1', 'mb_1.t', 'p_1', 'k', 'Mind the gap.', 1);
      INSERT INTO pins (mailbox, message, thread) VALUES ('mb_1', 'mb_1.m', 'mb_1.t');`);
    const before = TABLES.map(rows);
    migrate(db, workspaceSteps);
    expect(TABLES.map((table) => rows(table).map(({ names: _, ...row }) => row))).toEqual(before);
    expect([rows('mailboxes')[0]!.names, rows('reminders')]).toEqual([null, []]);
    db.close();
  });
  test('the devices of the version before stay, with what each was told', () => {
    const db = openFile(join(place.path, 'before.db'), randomBytes(32)), rows = (table: string) => db.prepare(`SELECT * FROM ${table}`).all() as Record<string, unknown>[];
    migrate(db, [...workspaceSteps, push[0]!]);
    db.exec(`INSERT INTO people (id, deft, workspace, person, name, email, role, workspace_name) VALUES ('p_1', 'https://team.example', 'w', 'u_maya', 'Maya Lindqvist', 'maya@studio.example', 'member', 'Studio');
      INSERT INTO push_devices (id, person, root, mark, sealed, name, says, which, clears, made_at) VALUES ('v_1', 'p_1', 'r', 'm', x'00', 'Phone', 'who', 'needs', 0, 1);
      INSERT INTO push_mail (device, same, mail, at, state, notice) VALUES ('v_1', 's', 'mb_1.m', 1, 'told', 'n_1');`);
    const devices = rows('push_devices'), mail = rows('push_mail');
    migrate(db, [...workspaceSteps, ...push]);
    expect([rows('push_devices'), rows('push_mail')]).toEqual([devices, mail.map((row) => ({ ...row, back: null }))]);
    db.close();
  });
  test('a file that had a later step under the number of an earlier one gets the one it missed', () => {
    const form = (db: Db) => (db.prepare("SELECT name FROM sqlite_schema WHERE type IN ('table', 'index', 'trigger') ORDER BY name").pluck().all() as string[]).map((name) => [name, (db.prepare('SELECT name FROM pragma_table_info(?) ORDER BY name').pluck().all(name) as string[]).join()].join(' '));
    const open = () => openFile(join(place.path, `${randomBytes(4).toString('hex')}.db`), randomBytes(32));
    // Which step stood where, in the files of both kinds, and in the tables that the part for sending brings.
    for (const [name, steps, taken, late] of [['workspace', workspaceSteps, 3, 5], ['mailbox', mailboxSteps, 1, 2], ['send', [...workspaceSteps, ...send], workspaceSteps.length + 1, workspaceSteps.length + 2]] as [string, Migration[], number, number][]) {
      const straight = open(), other = open();
      migrate(straight, steps);
      migrate(other, steps.slice(0, taken));
      (steps[late] as (db: Db) => void)(other);
      other.pragma(`user_version = ${taken + 1}`);
      migrate(other, steps);
      expect(form(other), name).toEqual(form(straight));
      straight.close(); other.close();
    }
  });
  test('data of a newer server is left alone', () => {
    const store = start();
    store.db.pragma('user_version = 99');
    store.close();
    expect(() => storeIn(place.path)).toThrow(/written by a newer version/);
  });
  test('a part brings its own tables, numbered for itself', () => {
    const one = { parts: { threads: ['CREATE TABLE threads_extra (x)'] } };
    start(one).close();
    start({ parts: { threads: [...one.parts.threads, 'ALTER TABLE threads_extra ADD y'] } }).db.prepare('INSERT INTO threads_extra VALUES (1, 2)').run();
  });
  test('after a crash the rows of threads are brought up to date with what people did', () => {
    const store = start(), person = addPerson(store), mailbox = addMailbox(store, person), file = store.mail(mailbox);
    file.put([newMail({ ref: 'x' })]);
    const thread = file.byRef('x')!.thread, note = (key: string) => store.db.prepare('INSERT INTO notes (id, mailbox, thread, person, key, text, at) VALUES (?, ?, ?, ?, ?, ?, 1)').run(key, mailbox, thread, person, key, 'x');
    note('a');
    file.refresh([thread]);
    // Written down, and then the server dies before the row is refreshed.
    note('b');
    store.close();
    const { data, keyFile } = filesIn(place.path), db = openWorkspace(workspacePath(data), vault(Buffer.from(readFileSync(keyFile, 'utf8'), 'base64')));
    db.prepare("DELETE FROM meta WHERE key = 'closed well'").run();
    db.close();
    const again = start();
    expect(again.mail(mailbox).row(thread)!.notes).toEqual({ '': 2 });
  });
});

describe('after a stop that was not clean', () => {
  let person: string, first: string, second: string;
  const note = (store: Store, mailbox: string, key: string) => {
    const { thread } = store.mail(mailbox).byRef('x')!;
    store.db.prepare('INSERT INTO notes (id, mailbox, thread, person, key, text, at) VALUES (?, ?, ?, ?, ?, ?, 1)').run(key, mailbox, thread, person, key, 'x');
    return thread;
  };
  const notes = (store: Store, mailbox: string) => { const file = store.mail(mailbox); return file.row(file.byRef('x')!.thread)!.notes[''] ?? 0; };
  /** The server dies: nothing says that it has closed well. */
  const die = (store: Store) => { store.close(); const { data, keyFile } = filesIn(place.path), db = openWorkspace(workspacePath(data), vault(Buffer.from(readFileSync(keyFile, 'utf8'), 'base64'))); db.prepare("DELETE FROM meta WHERE key = 'closed well'").run(); db.close(); };
  beforeEach(() => {
    const store = start();
    person = addPerson(store);
    [first, second] = [addMailbox(store, person), addMailbox(store, person)];
    for (const mailbox of [first, second]) { store.mail(mailbox).put([newMail({ ref: 'x' })]); store.mail(mailbox).refresh([note(store, mailbox, `old ${mailbox}`)]); }
    for (const mailbox of [first, second]) note(store, mailbox, `new ${mailbox}`);
    die(store);
  });

  test('a mailbox nobody opened is still brought up to date at the start after that', () => {
    const one = start();
    expect(notes(one, first)).toBe(2);
    one.close();
    const two = start();
    expect([notes(two, first), notes(two, second)]).toEqual([2, 2]);
    two.close();
    expect(start().meta('closed well')).toBeNull();
  });
  test('a start that fails does not lose it either', () => {
    start().close();
    const store = start();
    expect([notes(store, first), notes(store, second)]).toEqual([2, 2]);
  });
  test('when the last thing somebody did to a thread was to take it away, its row learns that too', () => {
    const store = start();
    for (const mailbox of [first, second]) store.mail(mailbox);
    store.db.exec('DELETE FROM notes');
    die(store);
    const again = start();
    expect([notes(again, first), notes(again, second)]).toEqual([0, 0]);
  });
  test('a mailbox that is removed needs nothing any more', () => {
    const store = start();
    store.mail(first);
    store.removeMailbox(second);
    store.close();
    const { data, keyFile } = filesIn(place.path), db = openWorkspace(workspacePath(data), vault(Buffer.from(readFileSync(keyFile, 'utf8'), 'base64')));
    expect(db.prepare("SELECT value FROM meta WHERE key = 'closed well'").pluck().get()).toBe('1');
    db.close();
  });
});

describe('the database itself', () => {
  let store: Store, person: string, mailbox: string;
  beforeEach(() => { store = start(); person = addPerson(store); mailbox = addMailbox(store, person); });
  const add = (key: string, draft: string, state: string, more: { hold?: string; again?: string } = {}) => store.db.prepare(`INSERT INTO outgoing (id, person, mailbox, key, draft, revision, again_of, kind, state, hold, subject, goes_at, made_at, message_id, sender)
    VALUES (?, ?, ?, ?, ?, 1, ?, 'mail', ?, ?, '', 1, 1, 'x', 'x')`).run(key, person, mailbox, key, draft, more.again ?? null, state, more.hold ?? null);
  /** What was said about single people of this mail. */
  const people = (id: string, ...states: string[]) => states.forEach((state, i) => store.db.prepare("INSERT INTO outgoing_people (outgoing, email, name, field, state) VALUES (?, ?, '', 'to', ?)").run(id, `p${i}@x.example`, state));
  const set = (id: string, change: string) => store.db.prepare(`UPDATE outgoing SET ${change} WHERE id = ?`).run(id);

  test('lets a draft have at most one live operation, and a key works once', () => {
    for (const state of ['held', 'scheduled', 'queued', 'sending']) {
      add(state, state, state);
      for (const other of ['held', 'scheduled', 'queued', 'sending']) expect(() => add(`${state} ${other}`, state, other), `${state} then ${other}`).toThrow(/UNIQUE/);
    }
    set('held', 'closed_at = 1');
    add('new', 'held', 'held');
    expect(() => add('held', 'another', 'held')).toThrow(/UNIQUE/);
  });
  test('never lets a mail out again that was answered, closed or came from a backup', () => {
    for (const state of ['accepted', 'partly', 'refused', 'unsure']) { add(state, state, state); for (const next of ['held', 'scheduled', 'queued', 'sending']) expect(() => set(state, `state = '${next}'`), `${state} to ${next}`).toThrow(/can not be sent/); }
    expect(() => set('unsure', "state = 'on-hold', hold = 'late'")).toThrow(/can not be sent/);
    add('restored', 'restored', 'on-hold', { hold: 'restored' });
    for (const change of ["state = 'queued', hold = NULL", "hold = 'late'"]) expect(() => set('restored', change)).toThrow(/can not be sent/);
    set('restored', "state = 'accepted', hold = NULL");
    add('late', 'late', 'on-hold', { hold: 'late' });
    set('late', "state = 'queued', hold = NULL");
    set('late', 'closed_at = 1');
    expect(() => set('late', 'closed_at = NULL')).toThrow(/can not be sent/);
  });
  test('allows no new mail for a draft that has reached anybody, whatever its revision and whatever became of the row', () => {
    for (const state of ['accepted', 'partly']) {
      add(state, state, state);
      expect(() => add(`${state} again`, state, 'held'), state).toThrow(/has reached somebody/);
      set(state, 'closed_at = 1');
      expect(() => store.db.prepare(`INSERT INTO outgoing (id, person, mailbox, key, draft, revision, kind, state, subject, goes_at, made_at, message_id, sender) VALUES ('x', ?, ?, 'x', ?, 7, 'mail', 'held', '', 1, 1, 'x', 'x')`).run(person, mailbox, state), state).toThrow(/has reached somebody/);
    }
    // For those it was refused for there is a new try, and it says of which mail.
    people('partly', 'accepted', 'refused');
    add('rest', 'partly', 'held', { again: 'partly' });
    expect(() => add('nobody left', 'accepted', 'held', { again: 'accepted' })).toThrow(/has reached somebody|for no mail/);
  });
  test('a new try names a mail that somebody refused, and has a draft of its own', () => {
    add('first', 'd', 'partly');
    expect(() => add('none', 'd', 'held', { again: 'nothing' })).toThrow(/for no mail/);
    // Somebody of it must have been refused.
    people('first', 'accepted', 'unsure');
    expect(() => add('nobody', 'own', 'held', { again: 'first' })).toThrow(/for no mail/);
    store.db.prepare("UPDATE outgoing_people SET state = 'refused' WHERE state = 'unsure'").run();
    for (const state of ['held', 'refused']) { add(state, state, state); expect(() => add(`${state} again`, 'other', 'held', { again: state }), state).toThrow(/for no mail/); }
    add('second', 'own', 'held', { again: 'first' });
    // Unsure, and the person has said that it did not go.
    add('lost', 'e', 'unsure');
    set('lost', 'closed_at = 1');
    add('new', 'e', 'held');
  });
  test('asks the person first when a mail may have gone, but lets them try again for those it was refused for', () => {
    add('first', 'd', 'unsure');
    expect(() => add('second', 'd', 'held')).toThrow(/may have gone out/);
    people('first', 'unsure', 'refused');
    add('again', 'd', 'held', { again: 'first' });
    expect(() => add('again twice', 'd', 'held', { again: 'first' })).toThrow(/UNIQUE/);
    set('again', 'closed_at = 1');
    set('first', 'closed_at = 1');
    add('third', 'd', 'held');
  });
});
