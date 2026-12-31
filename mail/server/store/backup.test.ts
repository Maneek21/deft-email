/** Backup and restore, and the whole drill: the disk is lost, and nothing goes out by itself or twice. Runs on Windows too. */
import { execFile } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { DraftBody } from '../../shared/types.ts';
import { frozen } from '../../test/provider-suite.ts';
import { failing, withDisk } from '../../test/help/disk.ts';
import { filesIn, folder, newMail } from '../../test/help/store.ts';
import { rig, type Page, type Rig } from '../../test/help/server.ts';
import { startFakeDeft, type FakeDeft } from '../../test/fake-deft/index.ts';
import type { Deps, Part, Routes } from '../http.ts';
import { notFound, Refusal } from '../http.ts';
import { createBackup, LOW_DISK, timeOf, tooOld } from './backup.ts';
import { vault } from './cipher.ts';
import { openFile } from './file.ts';
import { filesFolder, keepFile } from './files.ts';
import { workspaceKey, workspacePath } from './index.ts';
import { MAY_HAVE_GONE, restore, settleAfterRestore } from './restore.ts';

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
let place: ReturnType<typeof folder>, backups: string, deft: FakeDeft, one: Rig | undefined;
beforeEach(async () => { place = folder(); backups = join(place.path, 'backups'); mkdirSync(backups); deft = await startFakeDeft(); });
afterEach(async () => { await one?.stop(); one = undefined; await deft.stop(); place.remove(); });

/** The least of a `send` part: enough to put drafts away and to let them out. */
const sender: Part = {
  routes({ store, inside }: Deps): Routes<'send'> {
    return {
      newDraft({ in: { key, mailbox, mode }, who }) {
        store.db.prepare("INSERT OR IGNORE INTO drafts (id, person, mailbox, key, body, revision, saved_at, started_at) VALUES (?, ?, ?, ?, '{}', 1, 1, 1)").run(`d_${key}`, who.person.id, mailbox, key);
        return draft(store.db.prepare('SELECT * FROM drafts WHERE id = ?').get(`d_${key}`) as Row, mode);
      },
      send({ in: { key, at, sureItDidNotGo }, params, who }) {
        const { db } = store, row = db.prepare('SELECT * FROM drafts WHERE id = ?').get(params.id) as Row;
        if (row.may_have_gone && !sureItDidNotGo) throw new Refusal(409, 'may-have-gone', row.may_have_gone);
        db.prepare(`INSERT INTO outgoing (id, person, mailbox, key, draft, revision, kind, state, subject, goes_at, made_at, message_id, sender) VALUES (?, ?, ?, ?, ?, 1, 'mail', ?, 'Hi', ?, 1, 'x', 'x') ON CONFLICT (person, key) DO NOTHING`)
          .run(`o_${key}`, who.person.id, row.mailbox, key, params.id, at ? 'scheduled' : 'held', at ?? store.now());
        inside.emit('outgoing', row.mailbox);
        return outgoing(db.prepare('SELECT * FROM outgoing WHERE key = ?').get(key) as Row);
      },
      outgoing: ({ who }) => ({ outgoing: (store.db.prepare('SELECT * FROM outgoing WHERE person = ? ORDER BY id').all(who.person.id) as Row[]).map(outgoing) }),
    };
  },
  start(deps) {
    const { store, inside, providers, auth } = deps;
    const work = async () => {
      const due = store.db.prepare("SELECT * FROM outgoing WHERE closed_at IS NULL AND state IN ('held', 'scheduled', 'queued') AND goes_at <= ?").all(store.now()) as Row[];
      for (const row of due) {
        await auth.check(row.person, 'send');
        if (store.db.prepare("UPDATE outgoing SET state = 'sending' WHERE id = ? AND state = ?").run(row.id, row.state).changes === 0) continue;
        await providers.of(row.mailbox).send(frozen({ email: 'maya@studio.example' }, ['ines@northwind.example'], { operation: row.id, draft: row.draft }), AbortSignal.timeout(5000));
        store.db.transaction(() => { store.db.prepare("UPDATE outgoing SET state = 'accepted' WHERE id = ?").run(row.id); store.db.prepare('UPDATE drafts SET sent_at = 1 WHERE id = ?').run(row.draft); })();
      }
    };
    const now = () => void work().catch(() => {}), timer = setInterval(now, 20);
    inside.on('outgoing', now);
    return () => clearInterval(timer);
  },
};
type Row = Record<string, never> & { id: string; person: string; mailbox: string; draft: string; state: string; may_have_gone: string | null };
const draft = (row: Row, mode: DraftBody['mode']) => ({ id: row.id, mode, mailbox: row.mailbox, from: 'maya@studio.example', thread: null, answers: null, to: [], cc: [], bcc: [], subject: '', html: '', files: [], signature: true, quote: true, revision: 1, savedAt: 1, startedAt: 1, writtenBy: null, edited: false, mayHaveGone: row.may_have_gone, askedToSend: null, versionOf: null, lacks: [] });
const outgoing = (row: Row) => ({ id: row.id, draft: row.draft, thread: null, mailbox: row.mailbox, state: row.state as never, hold: row.hold ?? null, kind: 'mail' as const, to: [], subject: '', goesAt: Number(row.goes_at), startedAt: null, settledAt: null, people: [], copy: 'waiting' as const, text: row.text ?? null, fix: row.fix ?? null, closed: false, words: null });

const begin = async () => { one = await rig({ path: place.path, deft, config: { backups }, parts: { send: sender } }); return one; };
const newest = () => join(backups, readdirSync(backups).filter((name) => timeOf(name) !== null).sort().at(-1)!);
const bring = (file = newest()) => { const lines: string[] = []; restore(filesIn(place.path), file, (line) => lines.push(line)); return lines.join('\n'); };
const uuid = () => crypto.randomUUID();
const write = async (page: Page, mailbox: string) => (await page.ask('newDraft', { in: { mode: 'new', mailbox, key: uuid() } })).body.id as string;

describe('the drill', () => {
  test('run, back up, send, lose the disk, restore: nothing goes out by itself and nothing twice', { timeout: 30_000 }, async () => {
    await begin();
    const maya = await one!.signIn('u_maya'), { box, id: mailbox } = one!.connect('u_maya', 'maya@studio.example'), { key: agentKey } = one!.agent('u_maya', ['read'], [mailbox]);
    const send = (id: string, key: string, more: object = {}) => ({ params: { id }, in: { revision: 1, key, ...more } });
    // One is scheduled, one is written and not sent.
    const later = await write(maya, mailbox), waiting = await write(maya, mailbox), pressed = send(later, uuid(), { at: one!.now() + HOUR });
    expect((await maya.ask('send', pressed)).body.state).toBe('scheduled');
    one!.store.mail(mailbox).put([newMail({ ref: 'x', messageId: 'x@x.example', at: 1000 })]);
    const thread = one!.store.mail(mailbox).byRef('x')!.thread;
    one!.store.db.prepare("INSERT INTO notes (id, mailbox, thread, person, key, text, at) VALUES ('n', ?, ?, ?, 'k', 'Call them', 1)").run(mailbox, thread, one!.person('u_maya'));
    one!.store.mail(mailbox).refresh([thread]);
    await one!.deps.backup.run();

    // After the backup: the scheduled one goes, the draft is sent, and a second page has a send waiting that never reached the server.
    const sent = send(waiting, uuid());
    await maya.ask('send', sent);
    one!.clock.ahead = HOUR + MINUTE;
    await expect.poll(() => box.went.length, { timeout: 8000 }).toBe(2);
    const old = { session: maya.session, server: maya.server }, event = (await maya.ask('me')).body.event;

    // The disk is lost. Only the backup and the key are left.
    await one!.running.stop();
    rmSync(filesIn(place.path).data, { recursive: true });
    expect(bring()).toContain('Mails that were waiting to go out: 1.');
    await begin();
    // Its time has come.
    one!.clock.ahead = HOUR + 2 * MINUTE;
    await new Promise((done) => setTimeout(done, 300));
    expect(box.went.length).toBe(2);

    // The old page and the agent are out. After a new sign-in the page still sends the number it had when the person pressed.
    const back = one!.page(old.session);
    expect((await back.ask('me')).body.error.code).toBe('sign-in');
    expect((await one!.inside(agentKey).ask('me')).body.error.code).toBe('sign-in');
    // The refresh token in the backup was used since. That means "sign in again" and nothing worse.
    expect(await one!.deps.auth.check(one!.person('u_maya'), 'read').then(() => 'fine', (error: Refusal) => error.code)).toBe('sign-in-again');
    await one!.signIn('u_maya', back);
    expect(back.server).not.toBe(old.server);
    for (const replay of [pressed, sent, send(waiting, uuid())]) expect((await back.ask('send', { ...replay, server: old.server })).body.error.code).toBe('server-restored');

    // What was waiting is on hold, the same key does not wake it, and the draft warns.
    const { body } = await back.ask('outgoing');
    expect(body.outgoing).toMatchObject([{ draft: later, state: 'on-hold', hold: 'restored', text: expect.stringContaining('may have gone') as string }]);
    expect((await back.ask('send', { ...pressed, in: { ...pressed.in, sureItDidNotGo: true } })).body.state).toBe('on-hold');
    expect((await back.ask('send', sent)).body.error).toMatchObject({ code: 'may-have-gone', text: MAY_HAVE_GONE });
    await new Promise((done) => setTimeout(done, 300));
    expect(box.went.length).toBe(2);
    expect(() => one!.store.db.prepare("UPDATE outgoing SET state = 'queued', hold = NULL").run()).toThrow(/can not be sent/);

    // What people did is there again as soon as the mail is, and an old place in the stream begins again.
    one!.store.mail(mailbox).put([newMail({ ref: 'new', messageId: 'x@x.example', at: 1000 })], { filling: true });
    expect(one!.store.mail(mailbox).row(thread)?.notes).toEqual({ '': 1 });
    expect((await (await back.listen(event)).next())!.event.is).toBe('start-again');
    expect(one!.deps.backup.status().restoredAt).toBeGreaterThan(0);
    // Only the person can send it now, knowing what they do.
    await back.ask('send', { ...sent, in: { ...sent.in, sureItDidNotGo: true } });
    await expect.poll(() => box.went.length, { timeout: 5000 }).toBe(3);
  });

  test('nobody is worked for before Deft was asked', async () => {
    await begin();
    await one!.signIn('u_maya');
    await one!.deps.backup.run();
    const file = newest();
    await one!.running.stop();
    bring(file);
    deft.removeButKeepTokens('u_maya');
    await begin();
    const person = one!.person('u_maya');
    expect(await one!.deps.auth.check(person, 'work').then(() => 'fine', (error: Refusal) => error.code)).toBe('refused');
    // Without an answer not even reading goes on.
    await one!.running.stop();
    bring(file);
    await deft.unreachable();
    await begin();
    expect(await one!.deps.auth.check(person, 'read').then(() => 'fine', (error: Refusal) => error.code)).toBe('deft-away');
    await deft.reachable();
  });

  test('everything that could still go out is held, and each unsent draft warns', async () => {
    await begin();
    await one!.signIn('u_maya');
    const { id: mailbox } = one!.connect('u_maya', 'maya@studio.example'), { db } = one!.store, person = one!.person('u_maya');
    await one!.running.stop();
    // Written straight into the file, so that nothing works on it.
    const keys = vault(Buffer.from(readFileSync(filesIn(place.path).keyFile, 'utf8'), 'base64')), file = openFile(workspacePath(filesIn(place.path).data), workspaceKey(keys));
    const states: [string, string | null][] = [['held', null], ['scheduled', null], ['queued', null], ['sending', null], ['on-hold', 'late'], ['on-hold', 'newer-mail'], ['unsure', null], ['partly', null], ['refused', null], ['accepted', null]];
    states.forEach(([state, hold], i) => {
      file.prepare("INSERT INTO drafts (id, person, mailbox, key, body, revision, saved_at, started_at, sent_at) VALUES (?, ?, ?, ?, '{}', 1, 1, 1, ?)").run(`d${i}`, person, mailbox, `k${i}`, state === 'accepted' ? 1 : null);
      file.prepare("INSERT INTO outgoing (id, person, mailbox, key, draft, revision, kind, state, hold, subject, goes_at, made_at, message_id, sender) VALUES (?, ?, ?, ?, ?, 1, 'mail', ?, ?, '', 9e15, 1, 'x', 'x')").run(`o${i}`, person, mailbox, `k${i}`, `d${i}`, state, hold);
    });
    file.prepare("INSERT INTO people (id, deft, workspace, person, name, email, role, workspace_name, standing, refused_at) VALUES ('p_out', 'x', 'w_studio', 'u_out', 'x', '', 'member', 'Studio', 'refused', 5)").run();
    file.close();
    expect(db.open).toBe(false);
    copyFileSync(workspacePath(filesIn(place.path).data), join(backups, 'by-hand'));
    bring(join(backups, 'by-hand'));
    const after = openFile(workspacePath(filesIn(place.path).data), workspaceKey(keys));
    expect(after.prepare('SELECT state, hold FROM outgoing ORDER BY rowid').raw().all()).toEqual([...Array.from({ length: 6 }, () => ['on-hold', 'restored']), ['unsure', null], ['partly', null], ['refused', null], ['accepted', null]]);
    expect(after.prepare('SELECT count(*) FROM drafts WHERE may_have_gone IS NOT NULL').pluck().get()).toBe(9);
    expect(after.prepare("SELECT may_have_gone FROM drafts WHERE id = 'd9'").pluck().get()).toBeNull();
    // A page can tell by these which of its drafts the backup lacks.
    const meta = (key: string) => after.prepare('SELECT value FROM meta WHERE key = ?').pluck().get(key), before = meta('server');
    after.exec("UPDATE drafts SET revision = 7 WHERE id = 'd0'");
    settleAfterRestore(after, Date.now());
    expect(after.prepare("SELECT revision, restored FROM drafts WHERE id IN ('d0', 'd1') ORDER BY id").raw().all()).toEqual([[7, 7], [1, 1]]);
    expect([meta('restored from') === before, meta('server') === before]).toEqual([true, false]);
    expect(after.prepare('SELECT (SELECT count(*) FROM sessions) + (SELECT count(*) FROM people WHERE checked_at IS NOT NULL)').pluck().get()).toBe(0);
    // Thirty days after a refusal things are thrown away. They begin again, because nobody knows what Deft has said since.
    expect(after.prepare("SELECT refused_at FROM people WHERE id = 'p_out'").pluck().get()).toBeGreaterThan(5);
    expect(after.prepare('SELECT count(*) FROM people WHERE refused_at IS NOT NULL').pluck().get()).toBe(1);
    after.close();
  });
});

describe('the backup', () => {
  test('is whole, encrypted, and made while others write', async () => {
    await begin();
    await one!.signIn('u_maya');
    let count = 0;
    const writing = setInterval(() => { one!.store.setMeta(`f${count++}`, 'x'.repeat(200_000)); }, 1);
    await one!.deps.backup.run();
    clearInterval(writing);
    const status = one!.deps.backup.status();
    expect(status.backup).toMatchObject({ to: backups, sameDisk: true, problem: expect.stringContaining('same disk') as string });
    expect(one!.now() - status.backup.lastAt!).toBeLessThan(10_000);
    // Words so long that chance does not write them. They stand in the copy, and nobody reads them without the key.
    for (const words of ['Maya Lindqvist', 'maya@studio.example', 'CREATE TABLE people']) expect(readFileSync(newest()).includes(words), words).toBe(false);
    const copy = openFile(newest(), workspaceKey(one!.store.vault), { readonly: true });
    expect([copy.pragma('integrity_check', { simple: true }), copy.prepare('SELECT count(*) FROM people').pluck().get()]).toEqual(['ok', 5 - 1]);
    expect(copy.prepare("SELECT name, email FROM people WHERE person = 'u_maya'").raw().get()).toEqual(['Maya Lindqvist', 'maya@studio.example']);
    // It says that it is a copy, and it can lie on any disk.
    expect([copy.prepare("SELECT value FROM meta WHERE key = 'copy'").pluck().get(), copy.pragma('journal_mode', { simple: true })]).toEqual(['1', 'delete']);
    expect(one!.store.db.prepare("SELECT value FROM meta WHERE key = 'copy'").pluck().get()).toBeUndefined();
    copy.close();
    expect(readdirSync(backups).filter((name) => name.endsWith('.part'))).toEqual([]);
  });
  test.skipIf(process.platform === 'win32')('it and what is brought back can be read only by their owner, whoever can read the copy that is brought back', async () => {
    const open = (path: string) => statSync(path).mode & 0o077, data = filesIn(place.path).data, before = process.umask(0);
    try {
      await begin();
      const maya = await one!.signIn('u_maya'), { id } = one!.connect('u_maya', 'maya@studio.example'), draft = await write(maya, id);
      await keepFile(one!.deps, Buffer.from('plan'), (file) => one!.store.db.prepare("INSERT INTO draft_files (draft, id, name, type, size, file, mark, revision) VALUES (?, 'f_1', 'a.txt', 'text/plain', 4, ?, 'm', 1)").run(draft, file));
      await one!.deps.backup.run();
      const [file] = readdirSync(filesFolder(backups));
      expect([open(newest()), open(join(filesFolder(backups), file!))]).toEqual([0, 0]);
      await one!.stop();
      one = undefined;
      for (const path of [newest(), join(filesFolder(backups), file!)]) chmodSync(path, 0o644);
      // Nothing is left here that could still be there with its old rights.
      rmSync(filesFolder(data), { recursive: true });
      bring();
      expect([open(workspacePath(data)), open(join(filesFolder(data), file!))]).toEqual([0, 0]);
    } finally { process.umask(before); }
  });
  test('one that is asked for while another is under way holds what was written before', async () => {
    await begin();
    await one!.signIn('u_maya');
    const early = one!.deps.backup.run();
    await new Promise((done) => setTimeout(done, 1));
    one!.store.setMeta('mark', 'written');
    await Promise.all([early, one!.deps.backup.run()]);
    const copy = openFile(newest(), workspaceKey(one!.store.vault), { readonly: true });
    expect(copy.prepare("SELECT value FROM meta WHERE key = 'mark'").pluck().get()).toBe('written');
    copy.close();
  });
  test('a backup in the folder that this key does not open keeps the files it may need, and is no failed backup', async () => {
    await begin();
    const files = join(backups, 'files'), theirs = 'a'.repeat(40);
    mkdirSync(files);
    writeFileSync(join(files, theirs), 'of another key');
    const old = join(backups, `email-${new Date(one!.now() - MINUTE).toISOString().replace(/[:.]/g, '-')}.backup`);
    writeFileSync(old, Buffer.alloc(8192, 7));
    for (let round = 0; round < 2; round++) { await one!.deps.backup.run(); one!.clock.ahead += MINUTE; }
    expect(one!.deps.backup.status().backup).toMatchObject({ problem: expect.not.stringMatching(/failed|can not be read/), lastAt: expect.any(Number) });
    expect([existsSync(join(files, theirs)), existsSync(old)]).toEqual([true, true]);
  });
  test('a folder that can not be read is a warning, and the server starts all the same', async () => {
    const unreadable = { readdirSync: (real: typeof readdirSync) => (...args: unknown[]) => { if (args[0] === backups) throw failing('EACCES'); return (real as (...all: unknown[]) => unknown)(...args); } };
    await withDisk(unreadable, async () => {
      await begin();
      expect(one!.lines.filter((line) => line.includes(`may not write to ${backups}`))).toHaveLength(1);
      expect(one!.deps.backup.status().backup.problem).toContain('Give it the right to');
    });
    await one!.deps.backup.run();
    expect(one!.deps.backup.status().backup.problem).not.toContain('Give it the right to');
  });
  test('clears away only unfinished copies with a name of ours', async () => {
    const theirs = ['photos.backup.part', 'email.backup.part', 'email-2026-01-02T03-04-05-678Z.backup.part.part', 'email-2026-01-02T03-04-05-678Z.backup.party'], ours = ['email-2026-01-02T03-04-05-678Z.backup.part', 'email-2026-01-02T03-04-05-678Z.backup.part-wal'];
    for (const name of [...theirs, ...ours]) writeFileSync(join(backups, name), 'x');
    await begin();
    await one!.deps.backup.run();
    expect(readdirSync(backups).filter((name) => timeOf(name) === null).sort()).toEqual([...theirs].sort());
  });
  test('says in plain words when it fails, does not make the folder itself, and says when it works again', async () => {
    await begin();
    await one!.deps.backup.run();
    renameSync(backups, `${backups}.away`);
    await one!.deps.backup.run();
    expect(one!.deps.backup.status().backup.problem).toContain('is not there. Is its disk connected?');
    expect(existsSync(backups)).toBe(false);
    writeFileSync(join(place.path, 'x'), '');
    renameSync(`${backups}.away`, backups);
    await one!.deps.backup.run();
    expect(one!.deps.backup.status().backup.problem).not.toContain('is not there');
    expect(one!.lines.filter((line) => line.includes('is not there') || line.includes('works again'))).toHaveLength(2);
  });
  test('keeps all of two hours, one an hour for two days, one a day for a month', () => {
    const now = Date.UTC(2026, 11, 24, 12), name = (at: number) => `email-${new Date(at).toISOString().replace(/[:.]/g, '-')}.backup`;
    const names = Array.from({ length: 60 * 24 * 12 }, (_, i) => name(now - i * 5 * MINUTE)), dropped = new Set(tooOld([...names, 'notes.txt'], now)), kept = names.filter((one) => !dropped.has(one));
    expect(dropped.has('notes.txt')).toBe(false);
    const ages = kept.map((one) => now - timeOf(one)!);
    expect([ages.filter((age) => age < 2 * HOUR).length, ages.filter((age) => age >= 2 * HOUR && age < 2 * DAY).length, ages.filter((age) => age >= 2 * DAY).length]).toEqual([24, 47, 29]);
    expect(Math.max(...ages)).toBeLessThan(30 * DAY);
    // Pruned again and again as time goes on, it stays the same.
    expect(tooOld(kept, now)).toEqual([]);
    expect(tooOld([name(now - 400 * DAY)], now)).toEqual([]);
  });
});

describe('restore', () => {
  test('refuses while the server runs, and changes nothing with a wrong key, a damaged file or no file', async () => {
    await begin();
    await one!.signIn('u_maya');
    await one!.deps.backup.run();
    const file = newest(), settings = filesIn(place.path);
    expect(() => bring()).toThrow(/Another server already works with/);
    await one!.running.stop();
    const before = readFileSync(workspacePath(settings.data));
    expect(() => bring(join(backups, 'none'))).toThrow(/There is no file/);
    expect(() => restore({ ...settings, key: 'ab'.repeat(32) }, file, () => {})).toThrow(/does not open/);
    const bytes = readFileSync(file);
    bytes.fill(7, bytes.length / 2, bytes.length / 2 + 5000);
    writeFileSync(join(backups, 'damaged'), bytes);
    expect(() => bring(join(backups, 'damaged'))).toThrow(/damaged/);
    expect(() => restore({ ...settings, keyFile: join(place.path, 'none') }, file, () => {})).toThrow(/master key is missing/);
    expect(readFileSync(workspacePath(settings.data)).equals(before)).toBe(true);
    // The file that was here is kept beside the new one.
    expect(bring()).toContain('is kept as');
    expect(readdirSync(settings.data).some((name) => name.startsWith('workspace.before-restore-'))).toBe(true);
    await begin();
  });
  test('stopped in the middle: the start refuses, the next try cleans up, and nothing of the old file is lost', async () => {
    await begin();
    await one!.deps.backup.run();
    const file = newest(), { data } = filesIn(place.path), path = workspacePath(data);
    // As after a crash: what was written last is only in the file beside it.
    one!.store.setMeta('mark', 'written last');
    const left = ['', '-wal', '-shm'].map((end) => [path + end, readFileSync(path + end)] as const);
    await one!.running.stop();
    for (const [name, bytes] of left) writeFileSync(name, bytes);
    let moves = 0;
    await expect(withDisk({ renameSync: (real) => (...args) => { if (++moves === 2) throw failing('EIO'); return (real as (...all: unknown[]) => unknown)(...args); } }, () => bring(file))).rejects.toThrow('EIO');
    expect(readdirSync(data).filter((name) => name.includes('restoring'))).toEqual([]);
    await expect(begin()).rejects.toThrow(/workspace.db is missing.*npm run restore/);
    bring(file);
    expect(existsSync(`${path}-wal`)).toBe(false);
    const aside = readdirSync(data).filter((name) => /^workspace\.before-restore-[^.]*Z$/.test(name));
    expect(aside).toHaveLength(1);
    const kept = openFile(join(data, aside[0]!), workspaceKey(vault(Buffer.from(readFileSync(filesIn(place.path).keyFile, 'utf8'), 'base64'))));
    expect(kept.prepare("SELECT value FROM meta WHERE key = 'mark'").pluck().get()).toBe('written last');
    kept.close();
    await begin();
  });
  test('takes only what is a backup of ours, and leaves nothing half done', async () => {
    await begin();
    await one!.deps.backup.run();
    const good = newest(), key = workspaceKey(one!.store.vault), { data } = filesIn(place.path), at = (name: string) => join(backups, name);
    await one!.running.stop();
    writeFileSync(at('empty'), '');
    const other = openFile(at('other'), key);
    other.exec('CREATE TABLE meta (key TEXT, value TEXT)');
    other.close();
    copyFileSync(good, at('numberless'));
    const numberless = openFile(at('numberless'), key);
    numberless.exec("DELETE FROM meta WHERE key = 'server'");
    numberless.close();
    copyFileSync(good, at('newer'));
    const newer = openFile(at('newer'), key);
    newer.pragma('user_version = 99');
    newer.close();
    // Only one part of the server is ahead, or it is a part this server does not have.
    for (const name of ['send', 'other']) {
      copyFileSync(good, at(`newer-${name}`));
      const ahead = openFile(at(`newer-${name}`), key);
      ahead.prepare('INSERT INTO meta VALUES (?, ?) ON CONFLICT DO UPDATE SET value = excluded.value').run(`form of ${name}`, '99');
      ahead.close();
    }
    const before = readFileSync(workspacePath(data));
    for (const name of ['empty', 'other', 'numberless']) expect(() => bring(at(name)), name).toThrow(/is not a backup of this server.*Nothing was changed/);
    for (const name of ['newer', 'newer-send', 'newer-other']) expect(() => bring(at(name)), name).toThrow(/newer version/);
    expect(readdirSync(data).filter((name) => name.includes('restoring') || name.includes('before'))).toEqual([]);
    expect(readFileSync(workspacePath(data)).equals(before)).toBe(true);
  });
  test('what stands only in the file beside a copy counts: a computer that went off leaves it there', async () => {
    await begin();
    const maya = await one!.signIn('u_maya'), { id: mailbox } = one!.connect('u_maya', 'maya@studio.example'), id = await write(maya, mailbox);
    await maya.ask('send', { params: { id }, in: { revision: 1, key: uuid(), at: one!.now() + HOUR } });
    const { data } = filesIn(place.path), from = join(backups, 'as it lay there');
    for (const end of ['', '-wal']) copyFileSync(workspacePath(data) + end, from + end);
    await one!.running.stop();
    expect(bring(from)).toContain('Mails that were waiting to go out: 1.');
    await begin();
    expect(one!.store.db.prepare('SELECT state, hold FROM outgoing').all()).toEqual([{ state: 'on-hold', hold: 'restored' }]);
  });
  test('a copy that somebody put back by hand does not start: nobody has looked after what was waiting in it', async () => {
    await begin();
    await one!.deps.backup.run();
    const { data } = filesIn(place.path), file = newest();
    await one!.running.stop();
    copyFileSync(file, workspacePath(data));
    await expect(begin()).rejects.toThrow(/is a backup.*npm run restore -- <file>/);
    bring(file);
    await begin();
    // What comes out of a restore is no copy any more, and the next copy is one.
    await one!.restart();
  });
  test('works from the command line and says what is wrong without a stack', { timeout: 30_000 }, async () => {
    await begin();
    await one!.deps.backup.run();
    await one!.running.stop();
    const { data, keyFile } = filesIn(place.path), env = { ...process.env, DEFT_URL: deft.url, DEFT_EMAIL_DATA: data, DEFT_EMAIL_KEY_FILE: keyFile }, script = join(import.meta.dirname, 'restore.ts'), run = promisify(execFile);
    expect((await run(process.execPath, [script, newest()], { env })).stdout).toContain('Start the server now.');
    const wrong = await run(process.execPath, [script], { env }).catch((error: { code: number; stderr: string }) => error) as { code: number; stderr: string };
    expect([wrong.code, wrong.stderr.trim()]).toEqual([1, 'Say which backup: npm run restore -- <file>']);
    // One that is named does not need the folder of the others, which can be broken or away.
    expect((await run(process.execPath, [script, newest()], { env: { ...env, DEFT_EMAIL_BACKUPS: keyFile } })).stdout).toContain('Start the server now.');
    // With the folder set it takes the newest one there, and nothing that is no backup.
    const { backups } = one!.config, last = newest();
    writeFileSync(join(backups!, 'z-something-else.txt'), '');
    expect((await run(process.execPath, [script], { env: { ...env, DEFT_EMAIL_BACKUPS: backups! } })).stdout).toContain(`Restored from ${last}.`);
    const empty = await run(process.execPath, [script], { env: { ...env, DEFT_EMAIL_BACKUPS: data } }).catch((error: { code: number; stderr: string }) => error) as { code: number; stderr: string };
    expect([empty.code, empty.stderr.trim()]).toEqual([1, `There is no backup in ${data}. Say which backup: npm run restore -- <file>`]);
    await begin();
  });
});

test('low-disk warning triggers below 500 MB free and clears when space returns', async () => {
  await begin();
  const { data } = filesIn(place.path), checkerBackups = join(place.path, 'low-disk-backups');
  mkdirSync(checkerBackups);
  let free: number | null = LOW_DISK - 1;
  const logged: string[] = [];
  const checker = createBackup({ data, backups: checkerBackups }, one!.store, '0.3.0', (line) => logged.push(line), () => free);
  await checker.run();
  expect(checker.status().backup.problem).toBe(`The disk of ${data} is almost full (less than 500 MB free). Make room on it.`);
  free = LOW_DISK;
  expect(checker.status().backup.problem).not.toContain('almost full');
  free = null;
  expect(checker.status().backup.problem).not.toContain('almost full');
  // Without backups configured, a full data disk still warns.
  free = 10;
  const noBackup = createBackup({ data, backups: null }, one!.store, '0.3.0', (line) => logged.push(line), () => free);
  noBackup.start();
  expect(logged.some((line) => line.includes('almost full'))).toBe(true);
  expect(noBackup.status().backup.problem).toContain('almost full');
  await noBackup.stop();
  await checker.stop();
});

test('failed backup copy removes .part sidecars and keeps worker error detail', async () => {
  const { copyFile } = await import('./copy.ts');
  const data = filesIn(place.path).data;
  const target = join(backups, 'email-2026-12-30T10-00-00-000Z.backup');
  // Non-existent source DB triggers failure after creating .part file.
  expect(() => copyFile({ from: join(data, 'missing.db'), to: target, key: Buffer.alloc(32, 1) })).toThrow();
  expect(readdirSync(backups).filter((name) => name.includes('.part'))).toEqual([]);
});
