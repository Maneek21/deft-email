import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { addMailbox, addPerson, folder, newMail, storeIn } from '../../test/help/store.ts';
import { mime } from '../providers/fake/index.ts';
import type { Store } from './index.ts';
import { listPage, rowFor } from './lists.ts';
import type { NewMail } from './mailbox.ts';
import { headerPart, headersOf, marksOf } from './names.ts';

let place: ReturnType<typeof folder>, store: Store, person: string, mailbox: string;
beforeEach(() => { place = folder(); store = storeIn(place.path); person = addPerson(store); mailbox = addMailbox(store, person); });
afterEach(() => { store.close(); place.remove(); });
const list = (name: string) => listPage(store, { mailboxes: [mailbox], list: name, limit: 50 });

describe('the names of mail', () => {
  const at = Date.UTC(2026, 11, 1), from = { name: 'Ines Duarte', email: 'ines@northwind.example' }, to = [{ name: '', email: 'maya@studio.example' }];
  test('the same from the whole mail and from its headers alone, however they are folded', () => {
    const raw = mime({ from, to, at, subject: 'Samples', messageId: 'a@x.example', answers: ['r@x.example', 'q@x.example'] });
    const text = Buffer.from(raw).toString('latin1'), head = text.slice(0, text.indexOf('\r\n\r\n') + 2);
    const whole = marksOf({ raw, headers: null }), folded = marksOf({ raw: null, headers: Buffer.from(head.replace('References: <r@x.example> ', 'References: <r@x.example>\r\n\t')) });
    expect(folded).toEqual({ ...whole, body: null });
    expect(whole).toMatchObject({ messageId: 'a@x.example', answers: ['r@x.example', 'q@x.example'] });
  });
  test('headers end at the first empty line, with either kind of line end', () => {
    for (const end of ['\r\n', '\n']) expect([...headersOf(Buffer.from(`Subject: a${end} b${end}X: 1${end}`)).entries()]).toEqual([['subject', ['a b']], ['x', ['1']]]);
    expect(marksOf({ raw: Buffer.from('Subject: a\n\nSubject: b\n'), headers: null }).mark).toBe(marksOf({ raw: null, headers: Buffer.from('Subject: a\n') }).mark);
  });
  test('two mails with one Message-ID, mails with none, and true copies all get names of their own', () => {
    const file = store.mail(mailbox);
    file.put([
      newMail({ messageId: 'same@x.example', subject: 'One', at }), newMail({ messageId: 'same@x.example', subject: 'Another', at }),
      newMail({ messageId: null, subject: 'No id', at }), newMail({ messageId: null, subject: 'No id at all', at }),
    ]);
    const copy = newMail({ messageId: 'copy@x.example', subject: 'Copy', at });
    file.put([copy, { ...copy, remote: { ...copy.remote, ref: 'second' } }, { ...copy, remote: { ...copy.remote, ref: 'third' } }]);
    const copies = file.byMessageId('copy@x.example').map((one) => one.id);
    expect(copies).toEqual([copies[0], `${copies[0]}~2`, `${copies[0]}~3`]);
    expect(new Set(file.byMessageId('same@x.example').map((one) => one.id)).size).toBe(2);
    expect(list('inbox').total).toBe(4);
    expect(list('inbox').rows.find((row) => row.subject === 'Copy')!.count).toBe(3);
  });
  test('when one of several copies goes, the names stay without a gap', () => {
    const file = store.mail(mailbox), copy = newMail({ messageId: 'copy@x.example', ref: 'first' });
    file.put([copy, { ...copy, remote: { ...copy.remote, ref: 'second' } }]);
    const [first] = file.byMessageId('copy@x.example');
    file.drop(['first']);
    expect(file.byMessageId('copy@x.example').map((one) => [one.id, one.ref])).toEqual([[first!.id, 'second']]);
  });
});

describe('threads', () => {
  const chain = () => ['a', 'b', 'c', 'd'].map((id, i) => newMail({ ref: id, messageId: `${id}@x.example`, answers: ['a', 'b', 'c'].slice(0, i).map((one) => `${one}@x.example`), subject: i ? 'Re: Plan' : 'Plan', at: 1000 + i }));
  test('mail is put together by what it answers, in whatever order it comes', () => {
    for (const order of [[0, 1, 2, 3], [3, 2, 1, 0], [2, 0, 3, 1]]) {
      const box = addMailbox(store, person), mails = chain();
      store.mail(box).put(order.map((i) => mails[i]!));
      const page = listPage(store, { mailboxes: [box], list: 'inbox', limit: 10 });
      expect(page.rows).toMatchObject([{ count: 4, subject: 'Plan', at: 1003 }]);
      expect(store.mail(box).messages(page.rows[0]!.id).map((one) => one.ref)).toEqual(['a', 'b', 'c', 'd']);
    }
  });
  test('a mail that was missing between two threads makes them one, and what was noted on either stays', () => {
    const file = store.mail(mailbox);
    file.put([newMail({ messageId: 'left@x.example', ref: 'left' }), newMail({ messageId: 'right@x.example', answers: ['both@x.example'], ref: 'right' })]);
    const right = file.byRef('right')!.thread, left = file.byRef('left')!.thread;
    note(right, 'about the right one');
    const changed = file.put([newMail({ messageId: 'both@x.example', answers: ['left@x.example'], ref: 'both' })]);
    expect(changed).toEqual({ threads: [right], gone: [left], arrived: [right] });
    expect(file.row(right)).toMatchObject({ count: 3, notes: { '': 1 } });
    expect(list('inbox').total).toBe(1);
    // The other way round as well: the note moves with the thread that ends.
    file.put([newMail({ messageId: 'other@x.example', answers: ['all@x.example'], ref: 'other' })]);
    const other = file.byRef('other')!.thread;
    note(other, 'about the other one');
    file.put([newMail({ messageId: 'all@x.example', answers: ['left@x.example', 'both@x.example'], ref: 'all' })]);
    expect(list('inbox').rows).toMatchObject([{ count: 5, notes: { '': 2 } }]);
  });
  test('the thread id of the provider decides when there is one', () => {
    const file = store.mail(mailbox);
    file.put([newMail({ messageId: 'a@x.example', threadRef: 't1' }), newMail({ messageId: 'b@x.example', answers: ['a@x.example'], threadRef: 't2' }), newMail({ messageId: 'c@x.example', threadRef: 't1' })]);
    expect(list('inbox').rows.map((row) => row.count).sort()).toEqual([1, 2]);
  });
});

const note = (thread: string, text: string) => {
  store.db.prepare('INSERT INTO notes (id, mailbox, thread, person, key, text, at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(`n_${text}`, mailbox, thread, person, text, text, 1);
  store.mail(mailbox).refresh([thread]);
};

describe('lists and counts', () => {
  test('a thread stands in the list of every place of its mails, and leaves it with the last one', () => {
    const file = store.mail(mailbox);
    file.setLabels([{ ref: 'work', name: 'Work', color: '#123456' }], 'label');
    file.put([newMail({ ref: 'in', messageId: 'q@x.example' }), newMail({ ref: 'out', messageId: 'r@x.example', answers: ['q@x.example'], place: 'sent', unread: false, labels: ['work'] })]);
    const label = file.labels()[0]!;
    expect(label).toMatchObject({ name: 'Work', color: '#123456', unread: 0, mailbox });
    for (const name of ['inbox', 'sent', 'all', `label:${label.id}`]) expect(list(name).total, name).toBe(1);
    expect(list('inbox').groups.rest).toEqual({ count: 1, unread: 1 });
    file.change([{ ref: 'in', place: 'archive', labels: [], unread: false, starred: true }]);
    expect([list('inbox').total, list('archive').total, list('starred').total, list('inbox').groups.rest.unread]).toEqual([0, 1, 1, 0]);
    file.change([{ ref: 'in', place: 'bin', labels: [], unread: false, starred: false }, { ref: 'out', place: 'bin', labels: ['work'], unread: false, starred: false }]);
    expect([list('all').total, list(`label:${label.id}`).total, list('bin').total]).toEqual([0, 0, 1]);
    file.drop(['in', 'out']);
    expect(list('bin').total).toBe(0);
    expect(file.db.prepare('SELECT count(*) AS n FROM threads').get()).toEqual({ n: 0 });
  });
  test('the cursor goes through several mailboxes in one list, each thread once, also when times are equal', () => {
    const other = addMailbox(store, person, 'Shared', 'hello@studio.example');
    for (const [box, count] of [[mailbox, 23], [other, 17]] as const) store.mail(box).put(Array.from({ length: count }, (_, i) => newMail({ messageId: `${box}${i}@x.example`, at: 5000 + (i % 4) })));
    const seen: string[] = [];
    let cursor: string | undefined, pages = 0;
    do {
      const page = listPage(store, { mailboxes: [mailbox, other], list: 'inbox', limit: 7, cursor });
      expect(page.total).toBe(40);
      seen.push(...page.rows.map((row) => row.id));
      cursor = page.cursor ?? undefined;
      pages++;
    } while (cursor);
    expect([seen.length, new Set(seen).size, pages]).toEqual([40, 40, 6]);
    expect(listPage(store, { mailboxes: [mailbox], list: 'inbox', limit: 5, cursor: 'nonsense' }).rows.length).toBe(5);
  });
  test('a person sees their own draft in a row and nobody else’s', () => {
    const file = store.mail(mailbox), other = addPerson(store, { name: 'Jonas Weber' });
    file.put([newMail({ ref: 'x' })]);
    const thread = file.byRef('x')!.thread;
    store.db.prepare("INSERT INTO drafts (id, person, mailbox, key, thread, body, revision, saved_at, started_at) VALUES ('d_1', ?, ?, 'k', ?, '{}', 1, 1, 1)").run(other, mailbox, thread);
    file.refresh([thread]);
    const row = file.row(thread)!, team = new Set(['ines@northwind.example']);
    expect([rowFor(row, person, team).draft, rowFor(row, other, team).draft]).toEqual([null, 'd_1']);
    expect(rowFor(row, person, team)).not.toHaveProperty('drafts');
    expect(rowFor(row, person, team).people).toEqual([{ name: 'Ines Duarte', email: 'ines@northwind.example', me: false, team: true }]);
    expect([list(`drafts:${person}`).total, list(`drafts:${other}`).total]).toEqual([0, 1]);
  });
  test('the version always goes up, and mail knows since which version it is there', () => {
    const file = store.mail(mailbox);
    file.put([newMail({ ref: 'x', messageId: 'x@x.example' })]);
    const thread = file.byRef('x')!.thread, first = file.row(thread)!.version;
    file.put([newMail({ ref: 'y', messageId: 'y@x.example', answers: ['x@x.example'] })]);
    const second = file.row(thread)!.version;
    expect(second).toBeGreaterThan(first);
    expect(file.byRef('x')!.since).toBeLessThanOrEqual(first);
    expect(file.byRef('y')!.since).toBeGreaterThan(first);
    expect(file.byRef('y')!.since).toBeLessThanOrEqual(second);
  });
  test('words are found without their accents, and people by a piece of their name', () => {
    const file = store.mail(mailbox);
    file.put([newMail({ ref: 'x', subject: 'Größe der Muster', text: 'Die Crème ist da', from: { name: 'Zoë Ängström', email: 'zoe@northwind.example' } }), newMail({ ref: 'y', subject: 'Other' })]);
    for (const word of ['creme', 'grosse OR größe', 'angstrom', 'northwind']) expect(file.find(word, { limit: 5 }).some((one) => one.ref === 'x'), word).toBe(true);
    expect(file.addresses('zo', 5)).toMatchObject([{ email: 'zoe@northwind.example', count: 1 }]);
    file.drop(['x']);
    expect([file.find('creme', { limit: 5 }), file.addresses('zo', 5), file.withPerson('zoe@northwind.example', 5)]).toEqual([[], [], []]);
  });
});

describe('a mail that is read once more', () => {
  test('gets its head, its words and its parts anew; its name, its place and what was done with it stay', () => {
    const file = store.mail(mailbox), mail = newMail({ ref: 'r', subject: 'Old words', text: 'before', starred: true });
    file.put([mail]);
    const old = file.byRef('r')!, version = file.row(old.thread)!.version;
    const read = { ...mail.read, subject: 'New words', snippet: 'after', to: [{ name: 'Kim', email: 'kim@studio.example' }], text: 'after', parts: { read: { html: '<p>after</p>', text: 'after' } } };
    expect(file.renew(old.id, read).threads).toEqual([old.thread]);
    expect(file.row(old.thread)!.subject).toBe('New words');
    expect(file.message(old.id)).toMatchObject({ id: old.id, thread: old.thread, ref: 'r', subject: 'New words', snippet: 'after', to: [{ email: 'kim@studio.example' }], place: 'inbox', starred: true, unread: true, whole: true });
    expect([file.find('before', { limit: 5 }).length, file.find('after', { limit: 5 }).length]).toEqual([0, 1]);
    expect(file.part(old.id, 'read')).toEqual({ html: '<p>after</p>', text: 'after' });
    expect(file.row(old.thread)!.version).toBeGreaterThan(version);
    // Everybody it names is known by the address that was read now, and once, however often it is read.
    const pat = { ...read, from: { name: 'Pat Moreau', email: 'pat@northwind.example' } }, met = (email: string) => [file.withPerson(email, 5).length, ...file.addresses(email, 5).map((one) => one.count)];
    file.renew(old.id, pat);
    file.renew(old.id, pat);
    expect([met(mail.read.from.email), met('pat@northwind.example'), met('kim@studio.example')]).toEqual([[0], [1, 1], [1, 1]]);
    file.renew(old.id, { ...pat, to: [{ name: 'Kim Lee', email: 'kim@studio.example' }] });
    expect(file.addresses('kim@studio.example', 5)).toMatchObject([{ name: 'Kim Lee', count: 1 }]);
    // Whether it is from us is asked anew too.
    expect(file.message(old.id)!.mine).toBe(false);
    file.renew(old.id, { ...read, from: { name: 'Maya Lindqvist', email: store.mailbox(mailbox)!.email } });
    expect(file.message(old.id)!.mine).toBe(true);
    file.renew(old.id, pat);
    expect(file.message(old.id)!.mine).toBe(false);
    // One that is not here is passed over.
    expect(file.renew(`${old.id}x`, read)).toEqual({ threads: [], gone: [], arrived: [] });
  });
  test('a row says who a mail went to while only we wrote, and who answered after that', () => {
    const file = store.mail(mailbox), me = { name: 'Maya Lindqvist', email: 'maya@studio.example' }, ines = { name: 'Ines Duarte', email: 'ines@northwind.example' }, people = () => file.row(file.byRef('s')!.thread)!.people.map((one) => one.email);
    file.put([newMail({ ref: 's', subject: 'Plan', place: 'sent', from: me, to: [ines, me], messageId: 's@x.example', at: 1000 })]);
    expect(people()).toEqual([me.email, ines.email]);
    file.put([newMail({ ref: 'a', subject: 'Re: Plan', from: { name: 'Bea', email: 'bea@northwind.example' }, to: [me], messageId: 'a@x.example', answers: ['s@x.example'], at: 2000 })]);
    expect(people()).toEqual([me.email, 'bea@northwind.example']);
  });
});
describe('two copies of one mail', () => {
  const base = { messageId: 'copy@x.example', subject: 'To all of us', text: 'Hello', at: 7000 };
  const copy = (ref: string, place: 'inbox' | 'sent' | 'archive' | 'bin' = 'inbox', more: Parameters<typeof newMail>[0] = {}) => newMail({ ...base, ref, place, ...more });
  /** Only the headers, as a provider gives a large mail at first. */
  const head = ({ remote, read }: NewMail): NewMail => ({ remote: { ...remote, raw: null, headers: headerPart(remote.raw!) }, read: { ...read, text: '', snippet: '', parts: {} } });
  const file = () => store.mail(mailbox), name = (ref: string) => file().byRef(ref)?.id;
  const snooze = (ref: string) => { const { id, thread } = file().byRef(ref)!; store.db.prepare('INSERT INTO snoozes (message, mailbox, thread, person, until) VALUES (?, ?, ?, ?, 99)').run(id, mailbox, thread, person); file().refresh([thread]); };
  const pins = () => store.db.prepare('SELECT message, sent FROM pins ORDER BY length(message), message').raw().all();
  const again = (mails: NewMail[]) => { store.emptyMailbox(mailbox); for (const mail of mails) file().put([mail], { filling: true }); };

  test('moved in another program: new first, gone after that. It stays the same mail, whatever number it had', () => {
    file().put([copy('inbox/1')]);
    const first = name('inbox/1');
    snooze('inbox/1');
    file().put([copy('archive/1', 'archive')], { filling: true });
    file().drop(['inbox/1']);
    expect([name('archive/1'), file().byRef('archive/1')!.place, pins()]).toEqual([first, 'snoozed', [[first, 0]]]);
    // The same for a copy with a higher number, when a lower one has become free.
    const other = (ref: string, place: 'inbox' | 'archive' = 'inbox') => copy(ref, place, { messageId: 'other@x.example' });
    file().put([other('inbox/2'), other('inbox/3')]);
    const second = name('inbox/3');
    snooze('inbox/3');
    file().drop(['inbox/2']);
    expect(name('inbox/3')).toBe(second);
    file().put([other('archive/3', 'archive')], { filling: true });
    expect(name('archive/3')).not.toBe(second);
    file().drop(['inbox/3']);
    expect([name('archive/3'), file().byRef('archive/3')!.place]).toEqual([second, 'snoozed']);
  });
  test('the copy that stays keeps its own name when something of its own rests on it', () => {
    file().put([copy('1'), copy('2')]);
    const [first, second] = [name('1'), name('2')];
    snooze('1');
    store.db.prepare("INSERT INTO drafts (id, person, mailbox, key, thread, answers, body, revision, saved_at, started_at) VALUES ('d', ?, ?, 'k', ?, ?, '{}', 1, 1, 1)").run(person, mailbox, file().byRef('2')!.thread, second);
    file().drop(['1']);
    expect([name('2'), file().byRef('2')!.place]).toEqual([second, 'inbox']);
    expect(first).not.toBe(second);
  });
  test('our own mail in the inbox and in Sent: when the one in the inbox goes, the one in Sent is not taken for it', () => {
    file().put([copy('in'), copy('out', 'sent')]);
    const second = name('out');
    snooze('in');
    file().drop(['in']);
    expect([name('out'), file().byRef('out')!.place]).toEqual([second, 'sent']);
    // The other way round: it was moved out of Sent, and stays the same mail.
    const other = (ref: string, place: 'inbox' | 'sent' | 'bin') => copy(ref, place, { messageId: 'other@x.example' });
    file().put([other('in/2', 'inbox'), other('out/2', 'sent')]);
    const [mine, sent] = [name('in/2'), name('out/2')];
    snooze('out/2');
    file().put([other('bin/2', 'bin')], { filling: true });
    file().drop(['out/2']);
    expect([name('in/2'), name('bin/2')]).toEqual([mine, sent]);
  });
  test('after everything was fetched again each copy has its own name, whatever comes first and with or without its text', () => {
    file().put([copy('in'), copy('out', 'sent')]);
    snooze('in');
    const names = [name('in'), name('out')];
    expect(pins()).toEqual([[names[0], 0], [names[1], 1]]);
    for (const mails of [[copy('in'), copy('out', 'sent')], [copy('out', 'sent'), copy('in')], [head(copy('out', 'sent')), head(copy('in'))]]) {
      again(mails);
      expect([name('in'), name('out')]).toEqual(names);
      expect([file().byRef('in')!.place, file().byRef('out')!.place]).toEqual(['snoozed', 'sent']);
    }
    // Moved out of Sent meanwhile: it is still that mail.
    again([copy('in'), copy('binned', 'bin')]);
    expect([name('in'), name('binned')]).toEqual(names);
    // One that came to the inbox while the file was away does not keep the name of the one in Sent, which comes later.
    again([copy('new'), copy('more'), copy('out', 'sent')]);
    expect(name('out')).toBe(names[1]);
    expect(new Set([name('new'), name('more'), name('out')]).size).toBe(3);
  });
  test('two mails with the same headers whose text comes later: they change their names back', () => {
    const one = (ref: string) => copy(ref, 'inbox', { text: 'the first' }), two = (ref: string) => copy(ref, 'inbox', { text: 'the second' });
    file().put([one('1'), two('2')]);
    snooze('2');
    const names = [name('1'), name('2')];
    for (const later of [[one('1'), two('2')], [two('2'), one('1')]]) {
      again([head(two('2')), head(one('1'))]);
      expect([name('2'), name('1')]).toEqual(names);
      const changed = file().put([later[0]!], { filling: true });
      expect([name('1'), name('2')]).toEqual(names);
      expect(changed.threads).toEqual([file().byRef('2')!.thread]);
      file().put([later[1]!], { filling: true });
      expect([name('1'), name('2'), file().byRef('1')!.place, file().byRef('2')!.place]).toEqual([...names, 'inbox', 'snoozed']);
    }
    // Only one of them is left, and only its text shows which.
    again([head(one('1'))]);
    file().put([one('1')], { filling: true });
    expect([name('1'), file().byRef('1')!.place]).toEqual([names[0], 'inbox']);
  });
  test('two mails with the same headers, fetched again with their heads only and in the other order: what was done to each stays with it when their texts come after the filling', () => {
    const one = (ref: string) => copy(ref, 'inbox', { text: 'the first' }), two = (ref: string) => copy(ref, 'inbox', { text: 'the second one' }), at = store.now() - 1000;
    file().put([one('1'), two('2')]);
    const names = [name('1')!, name('2')!], act = (id: string, message: string, when: number, what = 'snooze') => {
      store.db.prepare("INSERT INTO actions (id, person, what, answer, at) VALUES (?, ?, ?, '{}', ?)").run(id, person, JSON.stringify({ do: what }), when);
      store.db.prepare("INSERT INTO action_messages (action, message, mailbox, thread, before) VALUES (?, ?, ?, ?, '{}')").run(id, message, mailbox, file().message(message)!.thread);
      store.db.prepare('INSERT INTO wishes (mailbox, message, change, action, at, next_at) VALUES (?, ?, ?, ?, ?, ?)').run(mailbox, message, `{"starred":true,"unread":${id === 'a2'}}`, id, when, when);
    };
    act('a1', names[0]!, at); act('a2', names[1]!, at);
    snooze('1');
    const done = () => ({ actions: store.db.prepare('SELECT action, message FROM action_messages ORDER BY action').raw().all(), wishes: store.db.prepare('SELECT action, message FROM wishes ORDER BY action').raw().all(), snoozes: store.db.prepare('SELECT message FROM snoozes').pluck().all() }), before = done();
    expect(before).toEqual({ actions: [['a1', names[0]], ['a2', names[1]]], wishes: [['a1', names[0]], ['a2', names[1]]], snoozes: [names[0]] });
    for (const order of [['2', '1'], ['1', '2']]) for (const texts of [[one('1'), two('2')], [two('2'), one('1')]]) {
      again(order.map((ref) => head(ref === '1' ? one('1') : two('2'))));
      file().setState('fill', { cursor: null, done: 2, over: true });
      for (const mail of texts) file().put([mail], { filling: true });
      expect([name('1'), name('2')]).toEqual(names);
      expect(done()).toEqual(before);
    }
    // What is done while a mail has the name of the other one goes with it.
    again([head(two('2')), head(one('1'))]);
    file().setState('fill', { cursor: null, done: 2, over: true });
    expect(name('2')).toBe(names[0]);
    act('a3', names[0]!, store.now(), 'star');
    file().put([two('2')], { filling: true });
    expect(done()).toEqual({ ...before, actions: [...before.actions, ['a3', names[1]]], wishes: [...before.wishes, ['a3', names[1]]] });
  });
  test('while no text is here, a mail that is gone leaves its name only to one with the same head and size', () => {
    file().put([head(copy('1')), head(copy('2', 'inbox', { text: 'Something else, and longer' }))]);
    const first = name('1'), second = name('2');
    snooze('1');
    file().drop(['1']);
    expect([name('2'), file().byRef('2')!.place, store.db.prepare('SELECT message FROM snoozes').pluck().all()]).toEqual([second, 'inbox', [first]]);
    // The same mail, which was moved.
    file().put([head(copy('3', 'archive'))], { filling: true });
    expect([name('3'), file().byRef('3')!.place]).toEqual([first, 'snoozed']);
    file().put([head(copy('4', 'bin'))], { filling: true });
    file().drop(['3']);
    expect([name('4'), file().byRef('4')!.place, name('2')]).toEqual([first, 'snoozed', second]);
  });
  test('four that differ in their text or in being in Sent, in every order and with any of their texts later', () => {
    const all = (['the first', 'the second'] as const).flatMap((text) => (['inbox', 'sent'] as const).map((place) => ({ ref: `${text}/${place}`, mail: copy(`${text}/${place}`, place, { text }) })));
    file().put(all.map((one) => one.mail));
    snooze('the first/inbox');
    const names = all.map((one) => name(one.ref));
    const orders = <T>(some: T[]): T[][] => (some.length < 2 ? [some] : some.flatMap((one, i) => orders(some.toSpliced(i, 1)).map((rest) => [one, ...rest])));
    for (const [turn, order] of orders(all).entries()) {
      const late = (i: number) => ((turn * 7 + 3) >> i) % 2 === 1;
      store.emptyMailbox(mailbox);
      file().put(order.map((one, i) => (late(i) ? head(one.mail) : one.mail)), { filling: true });
      for (const [i, one] of order.entries()) if (late(i)) file().put([one.mail], { filling: true });
      expect(all.map((one) => name(one.ref)), String(turn)).toEqual(names);
      expect(file().list({ list: 'snoozed', limit: 5 })).toMatchObject([{ count: 4 }]);
    }
  });
  test('mails without a Message-ID each have a thread of their own, and it goes with the name', () => {
    const mail = (ref: string, text: string, place: 'inbox' | 'archive' = 'inbox') => copy(ref, place, { messageId: null, text });
    file().put([mail('1', 'the first'), mail('2', 'the second')]);
    const threads = ['1', '2'].map((ref) => file().byRef(ref)!.thread);
    expect(threads[0]).not.toBe(threads[1]);
    note(threads[0]!, 'about the first');
    note(threads[1]!, 'about the second');
    again([head(mail('2', 'the second')), head(mail('1', 'the first'))]);
    file().put([mail('2', 'the second'), mail('1', 'the first')], { filling: true });
    expect(['1', '2'].map((ref) => file().byRef(ref)!.thread)).toEqual(threads);
    expect(threads.map((thread) => file().row(thread))).toMatchObject([{ count: 1, notes: { '': 1 } }, { count: 1, notes: { '': 1 } }]);
    // Moved in another program: the note stays with it.
    file().put([mail('archive/1', 'the first', 'archive')], { filling: true });
    const changed = file().drop(['1']);
    expect([file().byRef('archive/1')!.thread, file().row(threads[0]!)]).toMatchObject([threads[0], { count: 1, notes: { '': 1 }, places: ['archive'] }]);
    expect(changed).toMatchObject({ threads: [threads[0]], gone: [expect.any(String)] });
  });
  test('the same headers in two threads of the provider: they stay two, and each keeps its note', () => {
    const mail = (ref: string, text: string, threadRef: string) => copy(ref, 'inbox', { text, threadRef }), one = mail('1', 'the first', 't1'), two = mail('2', 'the second', 't2');
    file().put([one, two]);
    const names = [name('1'), name('2')], threads = ['1', '2'].map((ref) => file().byRef(ref)!.thread);
    note(threads[0]!, 'on the first');
    note(threads[1]!, 'on the second');
    for (const [texts, later] of [[[one, two], [two, one]], [[two, one], [one, two]]] as const) {
      again([head(later[0]!), head(later[1]!)]);
      for (const mail_ of texts) file().put([mail_], { filling: true });
      expect([name('1'), name('2')]).toEqual(names);
      expect(['1', '2'].map((ref) => file().byRef(ref)!.thread)).toEqual(threads);
      expect(threads.map((thread) => file().row(thread))).toMatchObject([{ count: 1, notes: { '': 1 } }, { count: 1, notes: { '': 1 } }]);
    }
  });
  test('a mail with a wish that waits, or with an action that can be undone, finds its name again', () => {
    file().put([copy('in'), copy('out', 'sent'), newMail({ ref: 'plain', messageId: 'plain@x.example' })]);
    const names = [name('in'), name('out')], thread = file().byRef('in')!.thread, { db } = store;
    const act = (id: string, undoUntil: number, wishes: boolean) => {
      db.prepare("INSERT INTO actions (id, person, what, answer, at, undo_until) VALUES (?, ?, '{}', '{}', 1, ?)").run(id, person, undoUntil);
      for (const [ref, was] of [['in', 'inbox'], ['out', 'sent']] as const) {
        db.prepare('INSERT INTO action_messages (action, message, mailbox, thread, before) VALUES (?, ?, ?, ?, ?)').run(id, name(ref), mailbox, thread, JSON.stringify({ place: was }));
        if (wishes) db.prepare('INSERT INTO wishes (mailbox, message, change, action, at, next_at) VALUES (?, ?, ?, ?, 1, 1)').run(mailbox, name(ref), '{"place":"bin"}', id);
      }
      file().change([{ ref: 'in', place: 'bin' }, { ref: 'out', place: 'bin' }]);
    };
    act('over', 1, false);
    expect(pins()).toEqual([]);
    file().change([{ ref: 'in', place: 'inbox' }, { ref: 'out', place: 'sent' }]);
    // The provider has not heard of it. So there one lies still in Sent, and that is what the pin says.
    act('fresh', store.now() + 1000, true);
    expect(pins()).toEqual([[names[0], 0], [names[1], 1]]);
    again([copy('out', 'sent'), copy('in')]);
    expect([name('in'), name('out')]).toEqual(names);
    db.exec('DELETE FROM pins; DELETE FROM wishes');
    file().db.exec('UPDATE messages SET pinned = 0');
    file().refresh([thread]);
    expect(pins()).toHaveLength(2);
  });
});

describe('what is written to two files', () => {
  /** Two threads, each with a note, and the mail that is missing between them. */
  const begin = () => {
    const file = store.mail(mailbox);
    file.put([newMail({ messageId: 'left@x.example', ref: 'left' }), newMail({ messageId: 'right@x.example', answers: ['both@x.example'], ref: 'right' })]);
    for (const ref of ['left', 'right']) note(file.byRef(ref)!.thread, `about ${ref}`);
    return { file, both: newMail({ messageId: 'both@x.example', answers: ['left@x.example'], ref: 'both' }) };
  };
  const ours = () => ({ notes: store.db.prepare('SELECT id, thread FROM notes ORDER BY id').all(), pins: store.db.prepare('SELECT * FROM pins ORDER BY message').all() });

  test('when a put fails, both stay as they were', () => {
    const { file, both } = begin(), before = ours(), rows = list('all').rows;
    const broken = newMail({ messageId: 'broken@x.example', ref: 'broken' });
    expect(() => file.put([both, { ...broken, read: { ...broken.read, parts: { bad: 1n } } }])).toThrow();
    expect([ours(), list('all').rows, file.byRef('both')]).toEqual([before, rows, null]);
    // Nothing of it is left in the memory either.
    expect(file.refresh([rows[0]!.id])).toEqual({ threads: [rows[0]!.id], gone: [], arrived: [] });
  });
  test('a stop after the workspace file and before the mailbox file heals when the same mail comes again', () => {
    const { file, both } = begin(), before = list('all').rows.length;
    // What was put is committed in the workspace file, and then the mailbox file goes back.
    expect(() => file.db.transaction(() => { file.put([both]); throw new Error('stopped'); })()).toThrow('stopped');
    expect([new Set(store.db.prepare('SELECT thread FROM notes').pluck().all()).size, list('all').rows.length]).toEqual([1, before]);
    store.close();
    store = storeIn(place.path);
    const changed = store.mail(mailbox).put([both]);
    expect(changed).toMatchObject({ threads: [expect.any(String)], gone: [expect.any(String)] });
    expect(list('all').rows).toMatchObject([{ count: 3, notes: { '': 2 } }]);
    expect(new Set(store.db.prepare('SELECT thread FROM pins').pluck().all())).toEqual(new Set(changed.threads));
  });
  test('a mail that has arrived is told, also when its thread was joined to another in the same put', () => {
    const file = store.mail(mailbox);
    file.put([newMail({ messageId: 'old@x.example', ref: 'old', unread: false })]);
    note(file.byRef('old')!.thread, 'about the old one');
    const changed = file.put([newMail({ messageId: 'new@x.example', answers: ['both@x.example'], ref: 'new' }), newMail({ messageId: 'both@x.example', answers: ['old@x.example'], ref: 'both', unread: false })]);
    expect(changed).toMatchObject({ threads: [file.byRef('old')!.thread], arrived: [file.byRef('old')!.thread] });
  });
});

test('when a thread goes to another one that goes on to a third in the same step, what people did with it ends where the mail is', () => {
  const file = store.mail(mailbox), mail = (ref: string, at: number, ...answers: string[]) => newMail({ ref, messageId: `${ref}@x.example`, subject: 'Plan', text: ref, at, answers: answers.map((one) => `${one}@x.example`) });
  // The older talk holds the last thread and the one in the middle, the newer one the middle and the first.
  const mails = [mail('c', 1000), mail('b1', 2000, 'c'), mail('b2', 3000), mail('a', 4000, 'b2')];
  file.put(mails);
  // As they were called once. Two mails of the thread in the middle are in two talks now.
  const names = Object.fromEntries(['a', 'b1', 'b2', 'c'].map((ref) => [ref, file.byRef(ref)!.id])), called = (letter: string) => `${mailbox}.t${letter.repeat(20)}`;
  store.db.prepare('DELETE FROM pins').run();
  for (const [ref, letter] of [['a', 'A'], ['b1', 'B'], ['b2', 'B'], ['c', 'C']] as const) store.db.prepare('INSERT INTO pins (mailbox, message, thread, body, sent) VALUES (?, ?, ?, NULL, 0)').run(mailbox, names[ref], called(letter));
  const rest = (letter: string) => {
    const thread = called(letter);
    store.db.prepare("INSERT INTO notes (id, mailbox, thread, person, key, text, at) VALUES (?, ?, ?, ?, ?, 'x', 1)").run(`n${letter}`, mailbox, thread, person, letter);
    store.db.prepare("INSERT INTO drafts (id, person, mailbox, key, thread, body, revision, saved_at, started_at) VALUES (?, ?, ?, ?, ?, '{}', 1, 1, 1)").run(`d${letter}`, person, mailbox, letter, thread);
    store.db.prepare("INSERT INTO links (id, mailbox, thread, person, key, state, kind, ref, title, url, at) VALUES (?, ?, ?, ?, ?, 'made', 'task', 'r', 'x', 'https://team.example/x', 1)").run(`l${letter}`, mailbox, thread, person, letter);
  };
  rest('C');
  store.emptyMailbox(mailbox);
  const now = store.mail(mailbox);
  now.put(mails, { filling: true });
  const thread = now.byRef('c')!.thread;
  expect(now.messages(thread).length).toBeGreaterThan(1);
  for (const table of ['notes', 'drafts', 'links', 'pins']) for (const at of store.db.prepare(`SELECT DISTINCT thread FROM ${table}`).pluck().all() as string[]) expect(now.hasThread(at), `${table} ${at}`).toBe(true);
  expect(store.db.prepare('SELECT thread FROM notes').pluck().get()).toBe(thread);
  expect(now.nowThread(called('C'))).toBe(thread);
});

describe('a mailbox file that is thrown away and filled again', () => {
  test('loses no snooze, note, link, draft, owner or group, also when the mail comes back in another order with new refs', () => {
    const base = { messageId: 'same@x.example', subject: 'Reminder', at: 7000 };
    // Equal headers, other text: only the text tells them apart.
    const mails = [
      newMail({ ...base, text: 'the first', ref: '1' }), newMail({ ...base, text: 'the second', ref: '2' }), newMail({ messageId: null, subject: 'No id', at: 7500, ref: '3' }),
      newMail({ messageId: 'root@x.example', at: 8000, ref: '4' }), newMail({ messageId: 'answer@x.example', answers: ['root@x.example'], at: 8001, ref: '5' }), newMail({ messageId: 'late@x.example', answers: ['answer@x.example'], at: 8002, ref: '6' }),
      newMail({ messageId: 'plain@x.example', at: 9000, ref: '7' }),
    ];
    const file = store.mail(mailbox), { db } = store;
    file.put(mails);
    const of = (ref: string) => file.byRef(ref)!;
    const second = of('2');
    db.prepare('INSERT INTO snoozes (message, mailbox, thread, person, until) VALUES (?, ?, ?, ?, 99)').run(second.id, mailbox, second.thread, person);
    db.prepare("INSERT INTO notes (id, mailbox, thread, person, key, text, at) VALUES ('n', ?, ?, ?, 'k', 'Call them', 1)").run(mailbox, of('4').thread, person);
    db.prepare("INSERT INTO links (id, mailbox, thread, person, key, state, kind, title, at) VALUES ('l', ?, ?, ?, 'k', 'made', 'task', 'Send samples', 1)").run(mailbox, of('4').thread, person);
    db.prepare("INSERT INTO drafts (id, person, mailbox, key, thread, answers, body, revision, saved_at, started_at) VALUES ('d', ?, ?, 'k', ?, ?, '{}', 1, 1, 1)").run(person, mailbox, of('5').thread, of('5').id);
    db.prepare('INSERT INTO owners VALUES (?, ?, ?, 1)').run(of('3').thread, mailbox, person);
    db.prepare("INSERT INTO groups (thread, mailbox, grp, why, at) VALUES (?, ?, 'needs', 'They asked', 1)").run(of('3').thread, mailbox);
    file.refresh([...new Set(['2', '3', '4'].map((ref) => of(ref).thread))]);
    const picture = () => listPage(store, { mailboxes: [mailbox], list: 'all', limit: 50 }).rows.map(({ version: _, ...row }) => row);
    const texts = (box = store.mail(mailbox)) => box.messages(second.thread).map((one) => [one.id, one.place, box.part<{ text: string }>(one.id, 'read')!.text]).sort();
    const before = picture(), copies = texts(), versions = file.row(second.thread)!.version;
    expect(before.find((row) => row.id === second.thread)).toMatchObject({ snoozedUntil: 99, places: expect.arrayContaining(['snoozed', 'inbox']) as string[] });
    expect(before.find((row) => row.id === of('4').thread)).toMatchObject({ notes: { '': 1 }, links: { [person]: 1 }, drafts: [{ id: 'd', person }] });
    expect(before.find((row) => row.id === of('3').thread)).toMatchObject({ group: 'needs', why: 'They asked' });

    store.emptyMailbox(mailbox);
    expect(list('all').total).toBe(0);
    for (const mail of mails.toReversed()) store.mail(mailbox).put([{ ...mail, remote: { ...mail.remote, ref: `new/${mail.remote.ref}` } }], { filling: true });

    expect(picture()).toEqual(before);
    expect(texts()).toEqual(copies);
    expect(store.mail(mailbox).row(second.thread)!.version).toBeGreaterThan(versions);
    expect(store.mail(mailbox).hasMessage(db.prepare("SELECT answers FROM drafts WHERE id = 'd'").pluck().get() as string)).toBe(true);
  });
  test('the headers come first and the text later: the name stays', () => {
    const file = store.mail(mailbox), mail = newMail({ ref: 'x', subject: 'Big', text: 'All of it' });
    const text = Buffer.from(mail.remote.raw!).toString('latin1');
    file.put([{ remote: { ...mail.remote, raw: null, headers: Buffer.from(text.slice(0, text.indexOf('\r\n\r\n') + 2), 'latin1') }, read: { ...mail.read, text: '', snippet: '', parts: {} } }]);
    const { id } = file.byRef('x')!;
    expect(file.byRef('x')!.whole).toBe(false);
    file.put([mail]);
    expect(file.byRef('x')).toMatchObject({ id, whole: true, snippet: 'All of it' });
    expect(file.part(id, 'read')).toEqual({ html: '<p>All of it</p>', text: 'All of it' });
    expect(file.find('all', { limit: 5 }).length).toBe(1);
  });
  test('a move that the provider also shows as a new mail does not make a copy', () => {
    const file = store.mail(mailbox), mail = newMail({ ref: 'inbox/1' });
    file.put([mail]);
    const { id } = file.byRef('inbox/1')!;
    file.put([{ ...mail, remote: { ...mail.remote, ref: 'archive/9', place: 'archive' } }]);
    const thread = file.byRef('inbox/1')!.thread, before = file.row(thread)!;
    expect(before.count).toBe(2);
    // The copy it takes away changes the row, so whoever moved it hears of it.
    expect(file.moved([{ ref: 'inbox/1', newRef: 'archive/9' }])).toEqual({ threads: [thread], gone: [], arrived: [] });
    expect(file.row(thread)).toMatchObject({ count: 1, places: ['inbox'] });
    expect(file.row(thread)!.version).toBeGreaterThan(before.version);
    expect(file.moved([{ ref: 'archive/9', newRef: 'archive/10' }])).toEqual({ threads: [], gone: [], arrived: [] });
    file.moved([{ ref: 'archive/10', newRef: 'archive/9' }]);
    expect(file.messages(file.byRef('archive/9')!.thread).map((one) => one.id)).toEqual([id]);
  });
});
