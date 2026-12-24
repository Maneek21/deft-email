import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { addMailbox, addPerson, folder, newMail, storeIn } from '../../test/help/store.ts';
import { mime } from '../providers/fake/index.ts';
import type { Store } from './index.ts';
import { listPage, rowFor } from './lists.ts';
import { headersOf, marksOf } from './names.ts';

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
  test('a mail that joins two threads makes them one, and what was noted on either stays', () => {
    const file = store.mail(mailbox);
    file.put([newMail({ messageId: 'left@x.example', ref: 'left' }), newMail({ messageId: 'right@x.example', ref: 'right' })]);
    const right = file.byRef('right')!.thread, left = file.byRef('left')!.thread;
    note(right, 'about the right one');
    const changed = file.put([newMail({ messageId: 'both@x.example', answers: ['left@x.example', 'right@x.example'], ref: 'both' })]);
    expect(changed).toEqual({ threads: [right], gone: [left], arrived: [right] });
    expect(file.row(right)).toMatchObject({ count: 3, notes: 1 });
    expect(list('inbox').total).toBe(1);
    // The other way round as well: the note moves with the thread that ends.
    file.put([newMail({ messageId: 'other@x.example', ref: 'other' })]);
    const other = file.byRef('other')!.thread;
    note(other, 'about the other one');
    file.put([newMail({ messageId: 'all@x.example', answers: ['other@x.example', 'both@x.example'], ref: 'all' })]);
    expect(list('inbox').rows).toMatchObject([{ count: 5, notes: 2 }]);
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
    expect(before.find((row) => row.id === of('4').thread)).toMatchObject({ notes: 1, links: 1, drafts: [{ id: 'd', person }] });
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
    file.moved([{ ref: 'inbox/1', newRef: 'archive/9' }]);
    expect(file.messages(file.byRef('archive/9')!.thread).map((one) => one.id)).toEqual([id]);
  });
});
