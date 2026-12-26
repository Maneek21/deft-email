/** What Email keeps for somebody Deft has refused, and for how long. */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { newMail } from '../../test/help/store.ts';
import { rig, until, type Rig } from '../../test/help/server.ts';
import { keepFile } from '../store/files.ts';
import { mailboxFolder } from '../store/index.ts';
import type { Refusal } from '../http.ts';
import { tidying } from './tidy.ts';

const MINUTE = 60_000, DAY = 24 * 60 * MINUTE;
let one: Rig, own: string, shared: string, theirs: string, thread: string;
const count = (what: string, ...values: unknown[]) => one.store.db.prepare(`SELECT count(*) FROM ${what}`).pluck().get(...values) as number;
const insert = (table: string, row: Record<string, unknown>) => one.store.db.prepare(`INSERT INTO ${table} (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`).run(...Object.values(row));
const stand = () => one.deps.auth.standing(one.person('u_maya'));
const send = (deftPerson: string) => one.deps.auth.check(one.person(deftPerson), 'send').then(() => 'fine', (error: Refusal) => error.code);

/** Maya has a mailbox of her own, one she shares with Jonas, and work in one that Jonas shares with her. */
beforeEach(async () => {
  one = await rig();
  await one.signIn('u_maya');
  await one.signIn('u_jonas');
  const maya = one.person('u_maya');
  own = one.connect('u_maya', 'maya@studio.example').id;
  shared = one.connect('u_maya', 'hello@studio.example').id;
  theirs = one.connect('u_jonas', 'print@studio.example').id;
  one.share(shared, 'u_jonas', 'read');
  one.share(theirs, 'u_maya', 'reply');
  for (const mailbox of [own, shared, theirs]) one.store.mail(mailbox).put([newMail({ ref: 'x' })]);
  one.agent('u_maya', ['read'], [own]);
  thread = one.store.mail(theirs).byRef('x')!.thread;
  insert('drafts', { id: 'd_maya', person: maya, mailbox: theirs, key: 'k', thread, body: '{}', revision: 1, saved_at: 1, started_at: 1 });
  insert('outgoing', { id: 'o_waits', person: maya, mailbox: theirs, key: 'k1', draft: 'd_1', revision: 1, kind: 'mail', state: 'scheduled', subject: 'Later', goes_at: 9e15, made_at: 1, message_id: 'x', sender: 'x' });
  insert('outgoing', { id: 'o_went', person: maya, mailbox: theirs, key: 'k2', draft: 'd_2', revision: 1, kind: 'mail', state: 'accepted', subject: 'Went', goes_at: 1, made_at: 1, message_id: 'y', sender: 'x' });
  insert('notes', { id: 'n', mailbox: theirs, thread, person: maya, key: 'k', text: 'Call them', at: 1 });
  one.store.mail(theirs).refresh([thread]);
});
afterEach(async () => { await one.stop(); });
/** The tidy runs at the start and once a day. */
const after = async (days: number) => { one.clock.ahead += days * DAY; await one.restart(); await new Promise((done) => setTimeout(done, 100)); };
const mailboxes = () => one.store.db.prepare('SELECT id FROM mailboxes ORDER BY rowid').pluck().all();
const nothingLost = () => { expect([mailboxes(), count('drafts'), count('outgoing'), count('notes'), count("people WHERE email = 'maya@studio.example'")]).toEqual([[own, shared, theirs], 1, 2, 1, 1]); };

test('thirty days after the refusal all of it goes, but not what others use too', async () => {
  insert('push_ended', { mark: 'hers', person: one.person('u_maya'), at: 1 });
  one.deft.remove('u_maya');
  expect(await send('u_maya')).toBe('refused');
  await after(29);
  nothingLost();
  await after(1.1);
  await until(() => !mailboxes().includes(own), 'the mailbox is still there');
  expect(existsSync(join(mailboxFolder(one.config.data), `${own}.db`))).toBe(false);
  expect(mailboxes()).toEqual([shared, theirs]);
  const maya = one.person('u_maya'), jonas = await one.signIn('u_jonas');
  expect((await jonas.ask('me')).body.mailboxes.map((box: { id: string }) => box.id).sort()).toEqual([shared, theirs].sort());
  // Her writing, keys and settings are gone. What the others see in their mailbox stays: the mail that went, and her note.
  for (const table of ['drafts', 'sessions', 'agents', 'actions', 'access', 'grants', 'push_ended']) expect(count(`${table} WHERE person = ?`, maya), table).toBe(0);
  expect(one.store.db.prepare('SELECT id FROM outgoing').pluck().all()).toEqual(['o_went']);
  expect(one.store.mail(theirs).row(thread)).toMatchObject({ drafts: [], notes: { '': 1 } });
  expect(one.store.db.prepare('SELECT name, email, settings FROM people WHERE id = ?').get(maya)).toEqual({ name: 'Maya Lindqvist', email: '', settings: '{}' });
  // The shared one goes when nobody is left who uses it.
  one.deft.remove('u_jonas');
  await one.signIn('u_hanne');
  await until(() => one.deps.auth.standing(one.person('u_jonas')) === 'refused' || send('u_jonas').then(() => false), 'he was not refused');
  await after(31);
  await until(() => mailboxes().length === 0, 'a mailbox is still there');
  await after(1);
  expect(one.store.db.prepare('SELECT name FROM people WHERE id = ?').pluck().get(maya)).toBe('Somebody');
});

test('what only the one who is gone could see goes too: their drives and projects in Deft, links nobody else knew of, links that were never made, and their files', async () => {
  const maya = one.person('u_maya'), jonas = one.person('u_jonas'), { db } = one.store, folder = join(one.config.data, 'files');
  insert('deft_drives', { person: maya, drive: 'dr_1' });
  insert('deft_projects', { person: maya, projects: '[]', at: 1 });
  insert('deft_projects', { person: jonas, projects: '[]', at: 1 });
  const link = (id: string, person: string, state: string, hidden: number) => {
    insert('links', { id, mailbox: theirs, thread, person, key: id, state, kind: 'task', ref: 'r', title: 'x', url: 'https://team.example/x', at: 1 });
    insert('link_state', { link: id, private: hidden, asked: '{}' });
  };
  link('l_seen', maya, 'made', 0); link('l_private', maya, 'made', 1); link('l_asked', maya, 'asked', 0); link('l_his', jonas, 'made', 1);
  // Deft has shown her his.
  insert('link_seen', { link: 'l_his', person: maya, may: 1, at: 1 });
  // A file in a draft, and the finished bytes of a mail that waits. One of a draft of his stays.
  await keepFile(one.deps, Buffer.from('plan'), (file) => insert('draft_files', { draft: 'd_maya', id: 'f_1', name: 'a.txt', type: 'text/plain', size: 4, file, mark: 'm', revision: 1 }));
  await keepFile(one.deps, Buffer.from('mail'), (file) => db.prepare("UPDATE outgoing SET mail = ? WHERE id = 'o_waits'").run(file));
  insert('drafts', { id: 'd_jonas', person: jonas, mailbox: theirs, key: 'k', body: '{}', revision: 1, saved_at: 1, started_at: 1 });
  const his = await keepFile(one.deps, Buffer.from('his'), (file) => { insert('draft_files', { draft: 'd_jonas', id: 'f_2', name: 'b.txt', type: 'text/plain', size: 3, file, mark: 'm', revision: 1 }); return file; });
  one.store.mail(theirs).refresh([thread]);
  expect([one.store.mail(theirs).row(thread)!.links, readdirSync(folder).length]).toEqual([{ [maya]: 3, [jonas]: 1 }, 3]);
  one.deft.remove('u_maya');
  expect(await send('u_maya')).toBe('refused');
  await after(31);
  await until(() => !mailboxes().includes(own), 'the mailbox is still there');
  expect(one.store.db.prepare('SELECT id FROM links ORDER BY id').pluck().all()).toEqual(['l_his', 'l_seen']);
  expect([count('deft_drives'), one.store.db.prepare('SELECT person FROM deft_projects').pluck().all()]).toEqual([0, [jonas]]);
  expect(one.store.mail(theirs).row(thread)!.links).toEqual({ [maya]: 1, [jonas]: 1 });
  expect([readdirSync(folder), count('files')]).toEqual([[his], 1]);
});

test('notes that only the one who is gone could read go too, and whom Deft showed them, also where others go on', async () => {
  const maya = one.person('u_maya'), jonas = one.person('u_jonas'), mine = one.store.mail(shared).byRef('x')!.thread;
  const note = (id: string, person: string, mailbox: string, at: string, own: number) => insert('notes', { id, mailbox, thread: at, person, key: id, text: id, at: 1, own });
  // One from before she shared her own mailbox, and one that came too late in the one of Jonas.
  note('n_own', maya, shared, mine, 1); note('n_all', maya, shared, mine, 0); note('n_late', maya, theirs, thread, 1); note('n_his', jonas, theirs, thread, 1);
  insert('deft_shown', { person: maya, people: '["u_jonas"]', at: 1 });
  insert('deft_shown', { person: jonas, people: '[]', at: 1 });
  for (const [mailbox, at] of [[shared, mine], [theirs, thread]] as const) one.store.mail(mailbox).refresh([at]);
  expect(one.store.mail(shared).row(mine)!.notes).toEqual({ [maya]: 1, '': 1 });
  one.deft.remove('u_maya');
  expect(await send('u_maya')).toBe('refused');
  await after(31);
  await until(() => !mailboxes().includes(own), 'the mailbox is still there');
  expect(one.store.db.prepare('SELECT id FROM notes ORDER BY id').pluck().all()).toEqual(['n', 'n_all', 'n_his']);
  expect([one.store.mail(shared).row(mine)!.notes, one.store.mail(theirs).row(thread)!.notes]).toEqual([{ '': 1 }, { '': 1, [jonas]: 1 }]);
  expect(one.store.db.prepare('SELECT person FROM deft_shown').pluck().all()).toEqual([jonas]);
});

test('somebody who is only signed out loses nothing', async () => {
  one.deft.disconnect('u_maya');
  expect(await send('u_maya')).toBe('sign-in-again');
  await after(90);
  nothingLost();
});

test('somebody who was let in again in time loses nothing, also before they have signed in here', async () => {
  one.deft.remove('u_maya');
  expect(await send('u_maya')).toBe('refused');
  one.clock.ahead += 20 * DAY;
  one.deft.letIn('u_maya');
  // Deft lists her again. That is a word of Deft, and it counts.
  await one.signIn('u_jonas');
  expect(stand()).toBe('signed-out');
  await after(20);
  nothingLost();
  // Taken out once more: the thirty days begin again.
  one.deft.remove('u_maya');
  await one.signIn('u_jonas');
  expect(stand()).toBe('refused');
  await after(20);
  nothingLost();
  one.deft.letIn('u_maya');
  await one.signIn('u_maya');
  await after(40);
  nothingLost();
});

test('before anything goes, a colleague is asked once more: a long list of members does not show everybody', async () => {
  one.deft.remove('u_maya');
  expect(await send('u_maya')).toBe('refused');
  one.deft.people.push(...Array.from({ length: 200 }, (_, i) => ({ id: `u_a${i}`, workspace: 'w_studio', name: `Aa ${i}`, email: `a${i}@studio.example`, role: 'member' as const, active: true })));
  one.deft.letIn('u_maya');
  one.clock.ahead += 25 * DAY;
  await one.signIn('u_jonas');
  expect(stand()).toBe('refused');
  // Without an answer it waits for the next day.
  one.deft.behaviour.meanwhile = (what) => { if (what === 'member_get') throw new Error('Deft is broken'); };
  await after(6);
  nothingLost();
  one.deft.behaviour.meanwhile = null;
  await one.signIn('u_jonas');
  await after(0);
  await until(() => stand() === 'signed-out', 'nobody was asked');
  nothingLost();
});

test('somebody who comes back while the next one is asked about loses nothing, also when they are refused once more after that', async () => {
  one.deft.remove('u_maya');
  expect(await send('u_maya')).toBe('refused');
  one.clock.ahead += 31 * DAY;
  await one.signIn('u_jonas');
  const maya = one.person('u_maya'), back = async () => { one.deft.letIn('u_maya'); await one.signIn('u_maya'); };
  /** She was asked about and Deft said no. Then it takes its time about somebody else. */
  const tidy = async (meanwhile: () => Promise<unknown>) => { let over = false; const end = tidying(one.deps, async () => { await meanwhile(); over = true; return [maya]; }); await until(() => over); await new Promise((done) => setTimeout(done, 50)); end(); };
  await tidy(back);
  expect(stand()).toBe('in');
  nothingLost();
  one.deft.remove('u_maya');
  expect(await send('u_maya')).toBe('refused');
  one.clock.ahead += 31 * DAY;
  await one.signIn('u_jonas');
  await tidy(async () => { await back(); one.deft.remove('u_maya'); expect(await send('u_maya')).toBe('refused'); });
  expect(stand()).toBe('refused');
  nothingLost();
  one.clock.ahead += 31 * DAY;
  await tidy(async () => {});
  expect(mailboxes()).not.toContain(own);
});

test('a shared mailbox stays until the thirty days of everybody who used it are over, with what they wrote in it', async () => {
  const jonas = one.person('u_jonas'), draft = () => count('drafts WHERE person = ?', jonas);
  one.share(shared, 'u_jonas', 'reply');
  insert('drafts', { id: 'd_jonas', person: jonas, mailbox: shared, key: 'k', body: '{}', revision: 1, saved_at: 1, started_at: 1 });
  one.deft.remove('u_maya');
  expect(await send('u_maya')).toBe('refused');
  one.clock.ahead += 29 * DAY;
  for (const person of ['u_jonas', 'u_hanne']) await one.signIn(person);
  one.deft.remove('u_jonas');
  expect(await send('u_jonas')).toBe('refused');
  await after(2);
  await until(() => !mailboxes().includes(own), 'the mailbox of her own is still there');
  expect([mailboxes(), draft()]).toEqual([[shared, theirs], 1]);
  await after(27);
  expect([mailboxes(), draft()]).toEqual([[shared, theirs], 1]);
  await after(2);
  await until(() => !draft(), 'his draft is still there');
  await after(1);
  await until(() => mailboxes().length === 0, 'a mailbox is still there');
});
