/** Each mail has one turn with the rules: also when the server stops in the middle, is set back, or is told of a mail twice. And whoever puts one back keeps it. */
import { randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { until } from '../../test/help/server.ts';
import { moveOver } from '../mailboxes/away.ts';
import type { MailProvider } from '../providers/provider.ts';
import { timeOf } from '../store/backup.ts';
import { mailboxFolder } from '../store/index.ts';
import { restore } from '../store/restore.ts';
import { PAUSE } from '../sync/keep.ts';
import { UNDO_MS } from '../threads/actions.ts';
import { allOf, keepRules, labelsMoved } from './kept.ts';
import { BEA, INES, world, type World } from './test/world.ts';

const soon = PAUSE.ms, DAY = 86_400_000;
let it: World, backups: string;
beforeEach(() => { PAUSE.ms = 20; backups = mkdtempSync(join(tmpdir(), 'email-backups-')); });
afterEach(async () => { await it.stop(); rmSync(backups, { recursive: true, force: true }); PAUSE.ms = soon; });
const OUT = { place: 'out' as const };
/** From now on the provider hears nothing of what is done here, until this is called. */
function deaf(): () => void {
  let on = true;
  const open = it.box.open.bind(it.box);
  it.box.open = () => { const real = open(); return { ...real, apply: (...all: Parameters<MailProvider['apply']>) => (on ? Promise.reject(new Error('the line was cut')) : real.apply(...all)) }; };
  return () => { on = false; };
}
const records = () => (it.one.store.db.prepare("SELECT count(*) FROM actions WHERE what ->> 'do' = 'rule'").pluck().get() as number);

describe.each(['labels', 'folders'] as const)('with %s', (style) => {
  beforeEach(async () => { it = await world(style, { config: { backups } }); });

  test('mail that fills a mailbox runs no rule, for the first time and anew, and what came while the server was off runs them', async () => {
    it.box.deliver({ from: BEA, subject: 'Old' });
    it.one.store.mail(it.id).setLabels(it.box.options.labels, style === 'labels' ? 'label' : 'folder');
    await it.make({ from: BEA }, OUT);
    await it.live();
    expect(it.stands('Old')).toBe('inbox');
    await it.restart(() => { it.box.deliver({ from: BEA, subject: 'Meanwhile' }); });
    await until(() => it.here('Meanwhile'), 'it did not come');
    expect([it.stands('Old'), it.stands('Meanwhile')]).toEqual(['inbox', 'archive']);
    await it.settled();
    // The file of the mailbox is thrown away. A mail that somebody has put into the inbox elsewhere meanwhile stays there.
    const ref = it.box.mails().find((one) => Buffer.from(one.raw).includes('Subject: Meanwhile'))!.ref;
    await it.restart(() => { rmSync(mailboxFolder(it.one.config.data), { recursive: true }); it.box.elsewhere(ref, { place: 'inbox' }); });
    await it.live(); await it.looked();
    expect([it.stands('Old'), it.stands('Meanwhile')]).toEqual(['inbox', 'inbox']);
  });

  test('a stop between storing and telling the provider: it is told after the start, once', async () => {
    await it.live();
    await it.make({ from: BEA }, { ...OUT, label: it.label('Studio').id, star: true });
    const hears = deaf();
    // The file of the mailbox as it was before the mail came: the power went off between the two files.
    const path = join(mailboxFolder(it.one.config.data), `${it.id}.db`), before = join(backups, 'before.db');
    await it.restart(() => { copyFileSync(path, before); });
    await it.live();
    await it.comes({ subject: 'Plan' });
    expect([it.stands('Plan'), it.there('Plan')]).toEqual(['archive Studio star', 'inbox']);
    await it.restart(() => { for (const end of ['-wal', '-shm']) if (existsSync(path + end)) rmSync(path + end); copyFileSync(before, path); });
    const events = await it.maya.listen(it.one.deps.events.newest());
    await until(() => it.here('Plan'), 'it did not come again');
    expect(it.stands('Plan')).toBe('archive Studio star');
    hears();
    await it.settled();
    expect([it.there('Plan'), it.stands('Plan'), records()]).toEqual(['archive Studio star', 'archive Studio star', 1]);
    // Nobody saw it in the inbox meanwhile, and nobody was told of it.
    expect(events.heard.flatMap(({ event }) => (event.is === 'threads' ? [...event.arrived, ...event.rows.filter((row) => row.places.includes('inbox'))] : []))).toEqual([]);
    await events.stop();
  });

  test('a mail that somebody puts back stays, whatever the provider tells after that', async () => {
    await it.live();
    await it.make({ from: BEA }, { ...OUT, star: true, read: true });
    for (const subject of ['By hand', 'By the line', 'Elsewhere']) await it.comes({ subject });
    await it.settled();
    await it.act('By hand', { do: 'move', to: 'inbox' });
    expect((await it.putBack('By the line')).body.rows).toMatchObject([{ places: ['inbox'], unread: true, starred: false }]);
    it.box.elsewhere(it.box.mails().find((one) => Buffer.from(one.raw).includes('Subject: Elsewhere'))!.ref, { place: 'inbox' });
    await until(() => it.stands('Elsewhere').startsWith('inbox'), 'it did not come back');
    await it.settled();
    const now = ['inbox read star', 'inbox', 'inbox read star'], all = () => ['By hand', 'By the line', 'Elsewhere'].map(it.stands);
    expect(all()).toEqual(now);
    // The folder gets new numbers.
    it.box.resetFolder('inbox'); await it.looked(); await it.looked();
    expect(all()).toEqual(now);
    // It is taken away and comes back, and the two are told apart from each other.
    for (const one of it.box.mails('inbox')) { it.box.removeElsewhere(one.ref); await it.looked(); it.box.deliver({ raw: one.raw, at: one.at, unread: one.unread, starred: one.starred, threadRef: one.threadRef }); await it.looked(); }
    expect([all(), records()]).toEqual([now, 3]);
  });

  test('set back to a backup: what was filed since stays where it is, and what was put back too', async () => {
    await it.live();
    await it.make({ from: BEA }, OUT);
    const hears = deaf();
    await it.comes({ subject: 'Before' });
    it.one.clock.ahead += 60_000;
    await it.one.deps.backup.run?.();
    const copy = await until(() => readdirSync(backups).filter((name) => timeOf(name) !== null).sort().at(-1), 'there is no backup');
    hears();
    await it.settled();
    await it.comes({ subject: 'After' });
    await it.settled();
    await it.act('Before', { do: 'move', to: 'inbox' });
    await it.settled();
    await it.one.restart(() => restore(it.one.config, join(backups, copy), () => {}));
    await it.signIn();
    await it.live(); await it.looked();
    expect([it.stands('Before'), it.stands('After')]).toEqual(['inbox', 'archive']);
    await it.comes({ subject: 'New' });
    expect(it.stands('New')).toBe('archive');
  });

  test('the same mail in two folders, and twice in the inbox', async () => {
    await it.live();
    await it.make({ from: BEA }, { ...OUT, star: true });
    // One copy lies in a folder already, another in the inbox. Only that one has its turn.
    const raw = (id: string) => ({ messageId: `${id}@x.example`, at: it.one.now() }), first = it.box.deliver({ from: BEA, subject: 'Two places', place: 'archive', labels: ['clients'], ...raw('a') });
    it.box.copy(first, 'inbox');
    const second = it.box.deliver({ from: BEA, subject: 'Twice', ...raw('b') });
    it.box.copy(second);
    await until(() => it.file().refs().length === 4, 'they did not come');
    await it.settled();
    const places = (id: string) => it.box.mails().filter((one) => one.messageId === `${id}@x.example`).map((one) => `${one.place} ${one.labels.join()} ${one.starred}`).sort();
    expect([places('a'), places('b')]).toEqual([['archive  true', 'archive clients false'], ['archive  true', 'archive  true']]);
    // A copy that somebody puts into the inbox later is theirs.
    it.box.copy(it.box.mails().find((one) => one.messageId === 'b@x.example')!.ref, 'inbox');
    await until(() => it.file().refs().length === 5, 'the copy did not come');
    await it.settled();
    expect(it.box.mails('inbox').length).toBe(1);
  });
});

test('a mail that the provider names and gives later has its turn when it comes, and one of which nothing but its marks is known has none', async () => {
  it = await world('labels'); await it.live();
  await it.make({ from: BEA }, OUT);
  let away = true;
  const open = it.box.open.bind(it.box);
  it.box.open = () => { const real = open(); return { ...real, changes: async (state, signal) => { const next = await real.changes(state, signal); if (!away) return next; const later = next.changes.flatMap((one) => (one.is === 'new' ? [one.message.ref] : [])); return { ...next, changes: next.changes.filter((one) => one.is !== 'new'), later }; }, get: (refs, signal, later) => { if (!away) return real.get(refs, signal, later); for (const ref of refs) later?.add(ref); return Promise.resolve([]); } }; };
  await it.restart(); await it.live();
  it.box.deliver({ from: BEA, subject: 'Late' });
  await until(() => it.file().db.prepare('SELECT 1 FROM core_later').get(), 'it was not noted');
  away = false;
  it.one.clock.ahead += 120_000;
  await until(() => { it.one.deps.inside.emit('check', it.id); return it.here('Late'); }, 'it did not come');
  expect(it.stands('Late')).toBe('archive');
  it.box.behaviour.keepsBack = { words: 'Nameless', marks: true };
  it.box.deliver({ from: BEA, subject: 'Nameless' });
  await until(() => it.file().refs().length === 2, 'it did not come');
  expect(it.box.mails('inbox').length).toBe(1);
});

describe('putting back', () => {
  beforeEach(async () => { it = await world('labels', { config: { backups } }); await it.live(); });

  test('one that was put back and then archived by hand is the work of a person, also after a month', async () => {
    await it.make({ from: BEA }, OUT);
    await it.comes({ subject: 'Plan' }); await it.putBack('Plan'); await it.act('Plan', { do: 'move', to: 'archive' }); await it.settled();
    expect([it.stands('Plan'), (await it.thread('Plan')).ruled]).toEqual(['archive', undefined]);
    it.one.clock.ahead += 40 * DAY; await it.restart(); await it.signIn();
    expect([it.stands('Plan'), (await it.thread('Plan')).ruled]).toEqual(['archive', undefined]);
  });
  test('the thread says what a rule did as long as it stands like that, and "Put it back" can be undone', async () => {
    const { rule } = await it.make({ from: BEA }, { ...OUT, label: it.label('Studio').id, star: true });
    await it.comes({ subject: 'Plan' }); await it.settled();
    const said = async () => (await it.thread('Plan')).ruled;
    expect(await said()).toEqual({ rules: [rule.id], did: { place: 'out', label: it.label('Studio').id, star: true } });
    const action = randomUUID(), done = await it.putBack('Plan', undefined, action);
    expect([done.body.rows[0].places, it.stands('Plan'), await said()]).toEqual([['inbox'], 'inbox', undefined]);
    // The same press once more does nothing, and there is nothing left for another one.
    expect([(await it.putBack('Plan', undefined, action)).status, (await it.putBack('Plan')).body.error.code]).toEqual([200, 'nothing-left']);
    expect((await it.undo(action)).body.rows[0].places).toEqual(['archive']);
    expect([it.stands('Plan'), await said()]).toMatchObject(['archive Studio star', { rules: [rule.id] }]);
    await it.settled();
    expect(it.there('Plan')).toBe('archive Studio star');
    // After the hour too: only the undo of a press runs out.
    it.one.clock.ahead += 25 * DAY;
    await it.act('Plan', { do: 'star', star: false });
    expect((await said())?.did).toEqual({ place: 'out', label: it.label('Studio').id });
    await it.maya.ask('dropRule', { params: { id: rule.id }, in: { seen: rule.version } });
    expect(await said()).toMatchObject({ rules: [] });
    await it.act('Plan', { do: 'move', to: 'inbox' }); await it.act('Plan', { do: 'move', to: 'archive' });
    expect((await said())?.did).toEqual({ label: it.label('Studio').id });
  });

  test('a rule does the same with what lies in the inbox now, as one action, and one undo takes all of it back', async () => {
    for (let n = 0; n < 230; n++) it.box.deliver({ from: n % 2 ? BEA : INES, subject: `Mail ${n}`, at: it.one.now() - n * 1000 });
    it.box.deliver({ from: BEA, subject: 'Long ago', at: it.one.now() - 200 * DAY });
    it.box.deliver({ from: BEA, subject: 'Filed', place: 'archive' });
    await until(() => it.file().refs().length === 232, 'they did not come');
    const when = { from: BEA }, then = { ...OUT, label: it.label('Studio').id }, tried = (await it.maya.ask('tryRule', { params: { id: it.id }, in: { when, then } })).body;
    expect(tried).toMatchObject({ count: 116, inbox: 116, more: false }); expect(tried.newest.map((one: { subject: string }) => one.subject)).toEqual(['Filed', 'Mail 1', 'Mail 3']);
    const action = randomUUID(), { rule, did } = await it.make(when, then, { now: action });
    expect(did).toMatchObject({ id: action }); expect(it.box.options.style).toBe('labels');
    const inInbox = () => it.file().db.prepare("SELECT count(*) FROM messages WHERE place = 'inbox'").pluck().get();
    expect([inInbox(), (await it.rules())[0]!.filed]).toEqual([115, 116]);
    await it.settled();
    expect(it.box.mails('inbox').length).toBe(115);
    expect((await it.undo(action)).body.undoUntil).toBe(null);
    expect([inInbox(), (await it.rules())[0]]).toMatchObject([231, { id: rule.id, filed: 0 }]);
    await it.settled();
    expect(it.box.mails().filter((one) => one.labels.length).length).toBe(0);
    // By then the hour is over.
    const again = await it.maya.ask('changeRule', { params: { id: rule.id }, in: { now: randomUUID() } });
    it.one.clock.ahead += UNDO_MS + 1;
    expect((await it.undo(again.body.did.id)).body.error.code).toBe('too-late');
  });

  test('one of many that one press has filed is put back, and the others stay what they were: with their line, in the count, and with the undo of that press', async () => {
    for (const n of [1, 2, 3]) await it.comes({ subject: `Mail ${n}` });
    const action = randomUUID(), { rule, did } = await it.make({ from: BEA }, { ...OUT, label: it.label('Studio').id }, { now: action });
    expect(did).toMatchObject({ id: action, filed: 3 });
    // The same press once more is the same.
    expect((await it.maya.ask('newRule', { params: { id: it.id }, in: { key: rule.key, when: rule.when, then: rule.then, now: action } })).body.did).toMatchObject({ id: action, filed: 3 });
    const put = randomUUID();
    await it.putBack('Mail 2', undefined, put);
    const lines = () => Promise.all([1, 2, 3].map(async (n) => Boolean((await it.thread(`Mail ${n}`)).ruled))), stands = () => [1, 2, 3].map((n) => it.stands(`Mail ${n}`)), filed = async () => (await it.rules())[0]!.filed;
    expect([await lines(), stands(), await filed()]).toEqual([[true, false, true], ['archive Studio', 'inbox', 'archive Studio'], 2]);
    await it.undo(put);
    expect([await lines(), await filed()]).toEqual([[true, true, true], 3]);
    // Somebody has starred one since and moved another one: that one stays, and it is named.
    await it.putBack('Mail 2'); await it.act('Mail 1', { do: 'move', to: 'bin' });
    const { body } = await it.undo(action);
    expect([stands(), body.threads.map((one: { id: string; ok: boolean }) => [one.id, one.ok])]).toEqual([[expect.stringContaining('bin'), 'inbox', 'inbox'], [[it.row('Mail 1')!.id, false], [it.row('Mail 3')!.id, true]]]);
    // Its answer was lost, and the press comes once more after all that: nothing is filed again.
    await it.maya.ask('newRule', { params: { id: it.id }, in: { key: rule.key, when: rule.when, then: rule.then, now: action } });
    expect(stands()).toEqual([expect.stringContaining('bin'), 'inbox', 'inbox']);
  });

  test('a press that comes once more files nothing by words that somebody has given the rule since', async () => {
    await it.comes({ subject: 'Hers' }); await it.comes({ subject: 'His', from: { name: 'Cem', email: 'cem@northwind.example' } });
    const press = { key: randomUUID(), when: { from: BEA }, then: OUT, now: randomUUID() }, once = () => it.maya.ask('newRule', { params: { id: it.id }, in: press }), { rule, did } = (await once()).body;
    expect([did.filed, it.stands('Hers'), it.stands('His')]).toEqual([1, 'archive', 'inbox']);
    expect((await it.maya.ask('changeRule', { params: { id: rule.id }, in: { seen: rule.version, when: { from: { domain: 'northwind.example' } } } })).status).toBe(200);
    // Its answer was lost. It still says what it did, and the wider words were nobody's press.
    expect((await once()).body.did).toMatchObject({ id: press.now, filed: 1 });
    expect([it.stands('Hers'), it.stands('His')]).toEqual(['archive', 'inbox']);
  });
  test('a press that comes once more leaves alone what came after it', async () => {
    await it.comes({ subject: 'One' });
    const press = { key: randomUUID(), when: { from: BEA }, then: OUT, now: randomUUID() }, once = () => it.maya.ask('newRule', { params: { id: it.id }, in: press });
    expect((await once()).body.did.filed).toBe(1);
    await it.comes({ subject: 'Two' }); await it.putBack('Two');
    expect((await once()).body.did).toMatchObject({ id: press.now, filed: 1 });
    expect([it.stands('One'), it.stands('Two')]).toEqual(['archive', 'inbox']);
  });
  test('a press that has come to its end does nothing more when it comes once more, and one that broke off goes on', async () => {
    const one = await it.comes({ subject: 'One' });
    const { rule } = await it.make({ from: BEA }, OUT), action = randomUUID(), { db } = it.one.store;
    await it.comes({ subject: 'Two' });
    const press = async () => (await it.maya.ask('changeRule', { params: { id: rule.id }, in: { now: action } })).body.did;
    expect([(await press()).filed, it.stands('One'), it.stands('Two')]).toEqual([1, 'archive', 'archive']);
    // Its answer was lost. Two is put into the inbox by hand before it comes again.
    await it.act('Two', { do: 'move', to: 'inbox' });
    expect([(await press()).filed, it.stands('One'), it.stands('Two')]).toEqual([1, 'archive', 'inbox']);
    // As if the server had stopped before the turn of One. Two has been moved by hand since the press.
    await it.settled(); it.box.elsewhere(one, { place: 'inbox' }); await it.looked();
    db.prepare('DELETE FROM action_messages WHERE action = ? AND message = ?').run(action, it.here('One')!.id);
    db.prepare("UPDATE actions SET what = json_remove(what, '$.ended') WHERE id = ?").run(action);
    expect([it.stands('One'), (await press()).filed, it.stands('One'), it.stands('Two')]).toEqual(['inbox', 1, 'archive', 'inbox']);
    expect((await it.undo(action)).status).toBe(200);
    expect([it.stands('One'), it.stands('Two')]).toEqual(['inbox', 'inbox']);
  });
  test('a press that found nothing to do any more finds nothing when it comes once more', async () => {
    await it.comes({ subject: 'One' });
    const moved = randomUUID(), press = { key: randomUUID(), when: { from: BEA }, then: OUT, now: randomUUID() }, once = async () => (await it.maya.ask('newRule', { params: { id: it.id }, in: press })).body.did;
    // The window of the rule still says that one lies in the inbox.
    await it.act('One', { id: moved, do: 'move', to: 'archive' });
    expect(await once()).toBe(null);
    await it.undo(moved);
    expect([await once(), it.stands('One')]).toEqual([null, 'inbox']);
  });

  test('one that somebody takes over while the others are filed stays with them', async () => {
    for (const n of [1, 2, 3]) await it.comes({ subject: `Mail ${n}` });
    const file = it.file(), real = file.message.bind(file), first = it.here('Mail 1')!, last = it.here('Mail 3')!;
    let taken = false;
    // It has been looked at already, and is not filed yet.
    file.message = (name) => { if (name === first.id && !taken) { taken = true; it.one.store.db.prepare('INSERT INTO owners VALUES (?, ?, ?, ?)').run(last.thread, it.id, it.one.person('u_maya'), it.one.now()); } return real(name); };
    const { did } = await it.make({ from: BEA }, OUT, { now: randomUUID() });
    file.message = real;
    expect([taken, did!.filed, it.stands('Mail 1'), it.stands('Mail 2'), it.stands('Mail 3')]).toEqual([true, 2, 'archive', 'archive', 'inbox']);
  });

  test('two mails of one thread that a rule has put under "Needs you" are put back with one press, and a label that somebody has touched since stays', async () => {
    await it.make({ from: BEA }, { place: 'needs', label: it.label('Studio').id });
    await it.comes({ subject: 'Plan', text: 'For your files.', messageId: 'plan@x.example' }); await it.comes({ subject: 'Re: Plan', text: 'Once more, for your files.', answers: ['plan@x.example'] });
    expect([it.row('Plan')!.id === it.row('Re: Plan')!.id, it.row('Plan')!.why]).toEqual([true, 'A rule moved it here']);
    await it.putBack('Plan');
    expect([it.row('Plan')!.why, (await it.thread('Plan')).ruled, it.stands('Plan'), it.stands('Re: Plan')]).toEqual([expect.not.stringContaining('rule'), undefined, 'inbox', 'inbox']);
    await it.comes({ subject: 'List' });
    for (const on of [false, true]) await it.act('List', { do: 'label', label: it.label('Studio').id, on });
    await it.putBack('List');
    expect(it.stands('List')).toBe('inbox Studio');
  });

  test('while many are filed the rule can go, and then the rest stays where it is', async () => {
    for (let n = 0; n < 130; n++) it.box.deliver({ from: BEA, subject: `Mail ${n}`, at: it.one.now() - n * 1000 });
    await until(() => it.file().refs().length === 130, 'they did not come');
    const { deps } = it.one, say = deps.events.say.bind(deps.events);
    let gone = false;
    // As soon as the first of them are told.
    deps.events.say = (...all) => { if (all[0].is === 'threads' && !gone) { gone = true; queueMicrotask(() => keepRules(deps, it.id, allOf(deps, it.id).map((one) => ({ ...one, dropped: it.one.now() })))); } return say(...all); };
    const { did } = await it.make({ from: BEA }, OUT, { now: randomUUID() });
    expect(did).toMatchObject({ filed: 100 });
    expect(it.file().db.prepare("SELECT count(*) FROM messages WHERE place = 'inbox'").pluck().get()).toBe(30);
  });

  test('a label that gets another id takes its rules along, also when its old name goes to another one, and with another way into the mailbox', async () => {
    const [studio, clients] = [it.label('Studio'), it.label('Clients')], { deps } = it.one;
    await it.make({ from: BEA }, { label: studio.id }); await it.make({ from: INES }, { label: clients.id });
    const all = async () => (await it.rules()).map((one) => [one.then.label, one.labelName, one.gone]);
    labelsMoved(deps, it.id, new Map([[studio.id, { id: clients.id, name: 'Clients' }], [clients.id, { id: studio.id, name: 'Studio' }]]));
    expect((allOf(deps, it.id)).map((one) => [one.when.from, one.then.label])).toEqual([[INES, studio.id], [BEA, clients.id]]);
    moveOver(deps, it.id, { kind: 'fake', point: '', refs: new Map(), labels: [{ ref: 'one', name: 'studio', color: null }, { ref: 'two', name: 'CLIENTS', color: null }] });
    expect(await all()).toEqual([[it.label('studio').id, 'studio', false], [it.label('CLIENTS').id, 'CLIENTS', false]]);
  });

  test('the counts of a month, and an undo of "remove" that brings the rule back with them', async () => {
    const key = randomUUID(), when = { from: BEA }, { rule } = await it.make(when, OUT, { key }), below = (await it.make({ from: INES }, OUT, { before: null })).rule;
    await it.comes({ subject: 'One' }); await it.comes({ subject: 'Two' }); await it.comes({ subject: 'Held', from: INES });
    const since = it.one.now() + 1, filed = async (from: number) => (await it.maya.ask('rules', { params: { id: it.id }, in: { since: from } })).body.rules.map((one: { filed: number }) => one.filed);
    expect([await filed(0), await filed(since + 60_000)]).toEqual([[2, 1], [0, 0]]);
    await it.maya.ask('dropRule', { params: { id: rule.id }, in: { seen: rule.version } });
    expect((await it.rules()).map((one) => one.id)).toEqual([below.id]);
    await it.comes({ subject: 'Three' });
    await it.make(when, OUT, { key });
    await it.comes({ subject: 'Four' });
    expect([(await it.rules()).map((one) => one.id), await filed(0), it.stands('Three'), it.stands('Four')]).toEqual([[rule.id, below.id], [3, 1], 'inbox', 'archive']);
  });

  test('a thread that a rule has only put under a heading, and that was put back, counts no more', async () => {
    await it.make({ from: BEA }, { place: 'rest' });
    await it.comes({ subject: 'One', messageId: 'one@x.example' }); await it.comes({ subject: 'Re: One', answers: ['one@x.example'] }); await it.comes({ subject: 'Two', messageId: 'two@x.example' });
    const filed = async () => (await it.rules())[0]!.filed, put = randomUUID();
    expect([await filed(), it.here('Re: One')!.thread]).toEqual([3, it.here('One')!.thread]);
    expect((await it.putBack('One', undefined, put)).status).toBe(200);
    expect(await filed()).toBe(1);
    await it.undo(put);
    expect(await filed()).toBe(3);
    // What another rule had put under a heading that was over by then stays in the count of that one.
    await it.make({ from: INES }, { place: 'needs' });
    await it.comes({ subject: 'Re: Two', from: INES, answers: ['two@x.example'] });
    const counts = async () => (await it.rules()).map((one) => one.filed).sort();
    expect(await counts()).toEqual([1, 3]);
    await it.putBack('Re: Two');
    expect(await counts()).toEqual([0, 3]);
  });
  test('two rules want a thread under the same heading: what is put back counts for neither', async () => {
    await it.make({ from: BEA }, { place: 'needs' }); await it.make({ from: INES }, { place: 'needs' });
    await it.comes({ subject: 'One', messageId: 'one@x.example' }); await it.comes({ subject: 'Re: One', from: INES, answers: ['one@x.example'] });
    const counts = async () => (await it.rules()).map((one) => one.filed);
    expect(await counts()).toEqual([1, 1]);
    await it.putBack('One');
    expect(await counts()).toEqual([0, 0]);
  });

  test('what the provider does not do stands in the inbox again, and the person hears that it was a rule', async () => {
    await it.make({ from: BEA }, OUT);
    const open = it.box.open.bind(it.box);
    it.box.open = () => { const real = open(); return { ...real, apply: async (refs) => refs.map((ref) => ({ ref, newRef: null, ok: false, text: 'There is no room.' })) }; };
    await it.restart(); await it.live();
    const events = await it.maya.listen(it.one.deps.events.newest());
    await it.comes({ subject: 'Plan' });
    const no = await until(() => events.heard.map((one) => one.event).find((event) => event.is === 'refused'), 'nobody heard of it');
    expect(no).toMatchObject({ text: 'Your mail provider did not do what a rule did with “Plan”. There is no room.' });
    expect([it.stands('Plan'), (await it.thread('Plan')).ruled]).toEqual(['inbox', undefined]);
    await events.stop();
  });

  test('when the provider does not put a mail back it stands where the rule put it, says so, and can be put back once more', async () => {
    let full = false;
    const open = it.box.open.bind(it.box);
    it.box.open = () => { const real = open(); return { ...real, apply: async (refs, ...all) => (full ? refs.map((ref) => ({ ref, newRef: null, ok: false, text: 'There is no room.' })) : real.apply(refs, ...all)) }; };
    await it.restart(); await it.live();
    await it.make({ from: BEA }, OUT); await it.comes({ subject: 'Plan' }); await it.settled();
    full = true;
    const events = await it.maya.listen(it.one.deps.events.newest()), { rules } = (await it.thread('Plan')).ruled!;
    await it.putBack('Plan');
    await until(() => events.heard.some(({ event }) => event.is === 'refused'), 'nobody heard of it');
    expect([it.stands('Plan'), (await it.thread('Plan')).ruled?.rules]).toEqual(['archive', rules]);
    full = false;
    await it.putBack('Plan'); await it.settled();
    expect([it.stands('Plan'), it.there('Plan'), (await it.thread('Plan')).ruled]).toEqual(['inbox', 'inbox', undefined]);
    await events.stop();
  });
});

describe('who may', () => {
  test('whoever manages a shared mailbox changes its rules, whoever reads it sees them, and an agent has no part in them', async () => {
    it = await world('labels'); await it.live();
    const people = { read: 'u_hanne', sort: 'u_jonas', manage: 'u_manager' } as const;
    it.one.deft.people.push({ id: 'u_manager', workspace: 'w_studio', name: 'Oscar', email: 'oscar@studio.example', role: 'member', active: true });
    const pages = Object.fromEntries(await Promise.all(Object.entries(people).map(async ([may, id]) => [may, await it.one.signIn(id)] as const))) as Record<keyof typeof people, World['maya']>;
    for (const [may, id] of Object.entries(people)) it.one.share(it.id, id, may as keyof typeof people);
    const { rule } = await it.make({ from: BEA }, OUT, {}, pages.manage);
    const events = await pages.read.listen(it.one.deps.events.newest());
    for (const may of ['read', 'sort'] as const) {
      expect((await it.rules(pages[may])).map((one) => one.id)).toEqual([rule.id]);
      const no = async (name: 'newRule' | 'changeRule' | 'dropRule' | 'tryRule', id: string, more: object = {}) => (await pages[may].ask(name, { params: { id }, in: { key: randomUUID(), when: { from: BEA }, then: OUT, ...more } })).status;
      expect([await no('newRule', it.id), await no('tryRule', it.id), await no('changeRule', rule.id, { on: false }), await no('dropRule', rule.id, { seen: rule.version })]).toEqual([404, 404, 404, 404]);
    }
    const agent = it.one.agent('u_maya', ['read', 'file', 'draft'], [it.id]), helper = it.one.inside(agent.key), outside = it.one.page(agent.key);
    helper.server = outside.server = it.maya.server;
    await it.comes({ subject: 'Plan' });
    for (const [name, id] of [['rules', it.id], ['newRule', it.id], ['tryRule', it.id], ['changeRule', rule.id], ['dropRule', rule.id], ['putBack', it.here('Plan')!.thread]] as const) {
      const given = { params: { id }, in: { key: randomUUID(), id: randomUUID(), when: { from: BEA }, then: OUT, since: 0, seen: rule.version } };
      // Neither from inside, where its tools ask, nor from outside, where its key opens nothing.
      expect([(await helper.ask(name, given)).status, (await outside.ask(name, given)).status]).toEqual([403, 401]);
    }
    // Whoever may sort puts a mail back, and takes that back. Whoever only reads does not.
    expect((await it.putBack('Plan', pages.read)).status).toBe(404);
    const action = randomUUID();
    expect((await it.putBack('Plan', pages.sort, action)).status).toBe(200);
    expect([it.stands('Plan'), (await it.undo(action, pages.manage)).status, (await it.undo(action, pages.sort)).status, it.stands('Plan')]).toEqual(['inbox', 404, 200, 'archive']);
    // Two who change the same rule: the second one hears of it.
    const words = (page: World['maya'], then: object, seen = rule.version) => page.ask('changeRule', { params: { id: rule.id }, in: { then, seen } });
    expect((await words(it.maya, { star: true })).status).toBe(200);
    // Its answer was lost, so it comes once more.
    expect((await words(it.maya, { star: true })).status).toBe(200);
    expect((await words(pages.manage, { read: true })).body.error.code).toBe('changed-since');
    expect((await pages.manage.ask('dropRule', { params: { id: rule.id }, in: { seen: rule.version } })).body.error.code).toBe('changed-since');
    expect(events.heard.filter(({ event }) => event.is === 'rules').length).toBeGreaterThanOrEqual(1);
    await events.stop();
  });
  test('two hundred are enough', async () => {
    it = await world('labels');
    for (let n = 0; n < 200; n++) await it.make({ subject: `Word${n}` }, OUT);
    await expect(it.make({ subject: 'One more' }, OUT)).rejects.toThrow('too-many');
    // Nor by way of one that was removed and comes back.
    const [first] = await it.rules();
    await it.maya.ask('dropRule', { params: { id: first!.id }, in: { seen: first!.version } }); await it.make({ subject: 'One more' }, OUT);
    await expect(it.make(first!.when, OUT, { key: first!.key })).rejects.toThrow('too-many');
  });
});

test('a rule is for mail that came after it was made, changed or switched on: an older mail that shows up in the inbox later stays there', async () => {
  it = await world('labels'); await it.live();
  const { rule } = await it.make({ from: BEA }, OUT);
  await it.comes({ subject: 'Old', at: it.one.now() - DAY }); await it.comes({ subject: 'New' });
  expect([it.stands('Old'), it.stands('New')]).toEqual(['inbox', 'archive']);
  const turn = async (on: boolean) => expect((await it.maya.ask('changeRule', { params: { id: rule.id }, in: { on } })).status).toBe(200);
  await turn(false); it.one.clock.ahead += DAY; await turn(true);
  await it.comes({ subject: 'Between', at: it.one.now() - DAY / 2 });
  expect(it.stands('Between')).toBe('inbox');
});
test('a store that was written before there were rules opens with everything in it, and rules begin there', async () => {
  it = await world('labels');
  for (const subject of ['First', 'Second', 'Third']) it.box.deliver({ from: BEA, subject });
  await it.live();
  await it.act('First', { do: 'move', to: 'archive' }); await it.act('Second', { do: 'snooze', until: it.one.now() + DAY });
  await it.maya.ask('newReply', { in: { key: randomUUID(), name: 'Thanks', html: '<p>Thanks</p>', mailbox: null } });
  await it.settled();
  const { db } = it.one.store, tables = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('events', 'meta', 'mailboxes')").pluck().all() as string[];
  const all = () => tables.map((name) => [name, it.one.store.db.prepare(`SELECT count(*) FROM "${name}"`).pluck().get()]), before = all();
  // As the version before has left it.
  db.exec("DROP INDEX actions_ruled; DROP INDEX actions_of; ALTER TABLE mailboxes DROP COLUMN rules; ALTER TABLE mailboxes DROP COLUMN rules_offered; DELETE FROM meta WHERE key = 'form of rules'");
  await it.restart();
  expect(all()).toEqual(before);
  expect([it.stands('First'), it.here('Second')!.place, it.stands('Third'), await it.rules()]).toEqual(['archive', 'snoozed', 'inbox', []]);
  await it.make({ from: BEA }, OUT);
  await it.comes({ subject: 'Fourth' });
  expect([it.stands('Third'), it.stands('Fourth')]).toEqual(['inbox', 'archive']);
});
