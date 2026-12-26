/** Mail without thread ids of the provider: what hangs together is judged by pairs, and the order in which mail comes makes no difference. */
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { addMailbox, addPerson, folder, newMail, storeIn } from '../../test/help/store.ts';
import type { FakeMail } from '../providers/fake/index.ts';
import type { Store } from '../store/index.ts';
import type { MailFile } from '../store/mailbox.ts';
import { topicOf } from './hang.ts';

let place: ReturnType<typeof folder>, store: Store, person: string;
beforeEach(() => { place = folder(); store = storeIn(place.path); person = addPerson(store); });
afterEach(() => { store.close(); place.remove(); });

const who = (name: string, host = 'northwind.example') => ({ name, email: `${name}@${host}` }), maya = { name: 'Maya', email: 'maya@studio.example' };
const [ines, bob, bea, zoe, eve] = [who('ines'), who('bob'), who('bea', 'lanternbooks.example'), who('zoe', 'far.example'), who('eve', 'nobody.example')] as const;
type Talk = Record<string, FakeMail & { names?: string[]; reply?: string }>;
const DAY = 86_400_000;
/** Eight small talks. The letters are the Message-IDs; what hangs together stands together behind them. */
const talks: [string, Talk, string][] = [
  ['an answer and the answer to it', { a: { from: ines, subject: 'Plan' }, b: { place: 'sent', to: [ines], subject: 'Re: Plan', names: ['a'] }, c: { from: ines, subject: 'Re: Plan', names: ['a', 'b'] }, d: { from: ines, subject: 'Another', cc: [bea] } }, 'abc d'],
  ['a stranger who names mails of two threads', { a: { from: ines, subject: 'Plan' }, b: { from: bea, subject: 'Prices' }, c: { from: bea, subject: 'Re: Prices', names: ['b'] }, s: { from: eve, cc: [ines, bea], subject: 'Urgent', names: ['b', 'a', 'c'] }, t: { from: eve, subject: 'Still urgent', names: ['a', 's'] } }, 'a bc st'],
  ['our own answer with a new subject to new people', { a: { from: ines, subject: 'Plan' }, b: { place: 'sent', to: [zoe], subject: 'Can you do this', names: ['a'] }, c: { from: zoe, subject: 'Of course', names: ['a', 'b'] }, d: { from: zoe, subject: 'By the way', names: ['a'] } }, 'abc d'],
  ['a colleague of the other side who answers', { a: { place: 'sent', to: [ines], subject: 'Samples' }, b: { from: bob, cc: [ines], subject: 'Re: Samples', names: ['a'] }, c: { from: bob, subject: 'The address', names: ['a', 'b'] }, d: { place: 'sent', to: [bob], subject: 'Re: The address', names: ['a', 'b', 'c'] }, e: { from: bob, subject: 'Holidays', names: ['a'] } }, 'abcd e'],
  ['a ticket system with a number in the subject and another address', { a: { place: 'sent', to: [who('help', 'shop.example')], subject: 'Broken door' }, b: { from: who('ticket+12', 'desk.example'), subject: '[#12] Broken door', names: ['a'] }, c: { from: who('agent', 'desk.example'), subject: 'Re: [#12] Broken door', names: ['b'] }, d: { place: 'sent', to: [who('agent', 'desk.example')], subject: 'Re: [#12] Broken door', names: ['a', 'b', 'c'] } }, 'abcd'],
  ['an empty subject', { a: { from: ines, subject: '' }, b: { from: eve, subject: 'Re: ', names: ['a'] }, c: { place: 'sent', to: [ines], subject: 'Re: ', names: ['a'] }, d: { from: ines, subject: '', names: ['a', 'c'] } }, 'acd b'],
  ['a mail that was missing in the middle, and one that only names the last', { a: { from: ines, subject: 'Plan' }, b: { from: ines, to: [bob], subject: 'For Bob', reply: 'a' }, c: { from: bob, subject: 'What Bob says', reply: 'b' }, d: { from: ines, subject: 'And I', reply: 'c' }, x: { from: zoe, subject: 'Mine', reply: 'gone' } }, 'abc d x'],
  ['answers that name nothing', { a: { from: ines, subject: 'Printing' }, b: { from: ines, subject: 'Re: Printing' }, c: { from: zoe, subject: 'AW: Printing' }, d: { place: 'sent', to: [ines], subject: 'Re: Printing' }, e: { from: ines, subject: 'Fwd: Printing' } }, 'abd c e'],
];
const orders = <T>(some: T[]): T[][] => (some.length < 2 ? [some] : some.flatMap((one, i) => orders(some.toSpliced(i, 1)).map((rest) => [one, ...rest])));
const mailsOf = (talk: Talk) => Object.entries(talk).map(([id, { names, reply, ...mail }], i) => newMail({
  ref: id, messageId: `${id}@x.example`, at: 1_700_000_000_000 + i * DAY, to: [maya], ...(mail.place === 'sent' ? { from: maya } : {}), ...mail, text: id, ...(names ? { answers: names.map((one) => `${one}@x.example`) } : {}), ...(reply ? { headers: { 'In-Reply-To': `<${reply}@x.example>` } } : {}),
}));
const groups = (file: MailFile) => file.list({ list: 'all', limit: 50 }).map((row) => file.messages(row.id).map((mail) => mail.ref).sort().join('')).sort().join(' ');
const ids = (file: MailFile) => Object.fromEntries(file.refs().sort().map((ref) => [ref, file.byRef(ref)!.thread]));

describe.each(talks)('%s', (_name, talk, together) => {
  test('is the same in every order, one by one and all at once', () => {
    const mails = mailsOf(talk), mailbox = addMailbox(store, person), file = () => store.mail(mailbox);
    let first: object | null = null;
    for (const order of orders(mails)) {
      for (const pieces of [order.map((one) => [one]), [order]]) {
        file().drop(file().refs());
        for (const some of pieces) file().put(some, { filling: true });
        const how = order.map((one) => one.remote.ref).join('');
        expect(groups(file()), how).toBe(together);
        first ??= ids(file());
        expect(ids(file()), how).toEqual(first);
        expect(new Set(Object.values(ids(file()))).size, how).toBe(together.split(' ').length);
      }
    }
  });
  test('and when it is fetched again: every thread keeps its name and what people did with it', () => {
    const mails = mailsOf(talk), mailbox = addMailbox(store, person), file = () => store.mail(mailbox);
    file().put(mails);
    const before = ids(file()), notes = () => Object.fromEntries(Object.values(before).map((thread) => [thread, file().row(thread)?.notes]));
    for (const thread of new Set(Object.values(before))) store.db.prepare("INSERT INTO notes (id, mailbox, thread, person, key, text, at) VALUES (?, ?, ?, ?, ?, 'x', 1)").run(thread, mailbox, thread, person, thread);
    file().refresh(Object.values(before));
    for (const order of orders(mails).filter((_, i, all) => i % Math.ceil(all.length / 24) === 0)) {
      store.emptyMailbox(mailbox);
      for (const one of order) file().put([one], { filling: true });
      expect([groups(file()), ids(file()), Object.values(notes()).every((n) => n?.[''] === 1)]).toEqual([together, before, true]);
    }
  });
});

test('spam goes with nothing, and is judged when it leaves spam', () => {
  const mailbox = addMailbox(store, person), file = store.mail(mailbox);
  const [a, s] = mailsOf({ a: { from: ines, subject: 'Plan' }, s: { from: zoe, subject: 'Re: Plan', names: ['a'], place: 'spam' } });
  file.put([a!, s!]);
  expect(file.byRef('s')!.thread).not.toBe(file.byRef('a')!.thread);
  // Nor does anything go with it.
  file.put(mailsOf({ t: { from: zoe, subject: 'Hello', names: ['s'] } }));
  expect(new Set(Object.values(ids(file))).size).toBe(3);
  const changed = file.change([{ ref: 's', place: 'inbox' }]);
  expect([new Set(Object.values(ids(file))).size, changed.gone.length, file.row(file.byRef('a')!.thread)!.count]).toEqual([1, 2, 3]);
  // What a person puts there stays in its thread.
  file.change([{ ref: 's', place: 'spam' }]);
  expect(file.byRef('s')!.thread).toBe(file.byRef('a')!.thread);
});
test('the wait for a mail gives nobody a right to its name', () => {
  const mailbox = addMailbox(store, person), file = store.mail(mailbox), { a, s, b } = Object.fromEntries(mailsOf({ a: { from: ines, subject: 'Plan' }, s: { from: eve, subject: 'Urgent', names: ['a'] }, b: { from: ines, subject: 'Re: Plan', names: ['a'] } }).map((mail) => [mail.remote.ref, mail]));
  file.put([s!]);
  const waited = file.byRef('s')!.thread;
  store.db.prepare("INSERT INTO notes (id, mailbox, thread, person, key, text, at) VALUES ('n', ?, ?, ?, 'k', 'about the stranger', 1)").run(mailbox, waited, person);
  file.refresh([waited]);
  file.put([a!]);
  file.put([b!]);
  // The mail that was waited for has its own name, and the note went along with the one it is about.
  expect([file.byRef('a')!.thread, file.byRef('b')!.thread]).toEqual([waited, waited]);
  expect([file.row(waited)!.notes, file.row(file.byRef('s')!.thread)!.notes]).toEqual([{}, { '': 1 }]);
});
test('a mail with the Message-ID of another one takes nothing out of a thread', () => {
  const mailbox = addMailbox(store, person), file = store.mail(mailbox);
  file.put(mailsOf({ a: { from: ines, subject: 'Plan' }, b: { place: 'sent', to: [ines], subject: 'Re: Plan', names: ['a'] }, c: { from: ines, subject: 'Re: Plan', names: ['a', 'b'] } }));
  const thread = file.byRef('a')!.thread;
  for (const id of ['a', 'b']) file.put([newMail({ ref: `forged-${id}`, messageId: `${id}@x.example`, from: eve, to: [ines], subject: 'Look here', at: 1 })]);
  expect([...'abc'].map((ref) => file.byRef(ref)!.thread)).toEqual([thread, thread, thread]);
  expect(file.byRef('forged-a')!.thread).not.toBe(thread);
});
test('when a mail in the middle is deleted, the others are judged without it', () => {
  const mailbox = addMailbox(store, person), file = store.mail(mailbox);
  file.put(mailsOf({ a: { from: ines, subject: 'Plan' }, b: { from: ines, subject: 'Re: Plan', names: ['a'] }, c: { from: ines, subject: 'Re: Plan', names: ['a', 'b'] }, d: { from: bob, subject: 'No', names: ['b'] } }));
  expect(groups(file)).toBe('abc d');
  file.drop(['b']);
  expect(groups(file)).toBe('ac d');
  file.drop(['a']);
  expect(groups(file)).toBe('c d');
});
test('the numbers of ticket systems are no part of what two subjects have in common', () => {
  expect(['[#12] Broken door', 'Re: Broken door [ref:00D-1]', 'AW: [Case 7] Re: broken door'].map(topicOf)).toEqual(['broken door', 'broken door', 'broken door']);
  expect(['', 'Re:', '[#12]', '...'].map(topicOf)).toEqual([null, null, null, null]);
  expect(topicOf('[Paper] Broken door')).not.toBe(topicOf('Broken door'));
});

/** Always the same numbers, so that a fault can be looked at again. */
const dice = (seed: number) => { let state = seed * 7919 + 13; const next = () => { state = (state * 1103515245 + 12345) & 0x7fffffff; return state / 0x7fffffff; }, below = (n: number) => Math.floor(next() * n); return { below, one: <T>(all: readonly T[]): T => all[below(all.length)]! }; };
test('whatever comes, goes and changes: a mail is in one thread with the one it hangs on, a thread adds up to its mails, and the order made no difference', () => {
  for (let world = 0; world < 25; world++) {
    const { below, one } = dice(world), mailbox = addMailbox(store, person), other = addMailbox(store, person, 'Maya', 'maya@other.example'), file = store.mail(mailbox), count = 16;
    const mails = mailsOf(Object.fromEntries(Array.from({ length: count }, (_, i): [string, Talk[string]] => {
      const names = [...new Set(Array.from({ length: below(4) }, () => below(count)))].filter((n) => n !== i).map((n) => `m${n}`), sent = below(4) === 0, person = one([ines, bob, bea, eve]);
      return [`m${i}`, { subject: one(['Plan', 'Re: Plan', 'Prices', 'Re: Prices', '']), names, labels: below(4) ? [] : [one(['work', 'home'])], starred: !below(6), unread: !below(2), ...(sent ? { place: 'sent', to: [person] } : { from: person, cc: below(3) ? [] : [one([ines, bob])], place: one(['inbox', 'inbox', 'archive', 'spam'] as const) }) }];
    })));
    let away = [...mails];
    const all = (query: string) => file.db.prepare(query).all();
    for (let step = 0; step < 24; step++) {
      const what = below(10);
      if (what < 6 && away.length) file.put(Array.from({ length: 1 + below(Math.min(5, away.length)) }, () => away.splice(below(away.length), 1)[0]!), { filling: !below(2) });
      else if (what < 8) { const gone = file.refs().filter(() => !below(5)); file.drop(gone); away.push(...mails.filter((mail) => gone.includes(mail.remote.ref))); }
      else file.change(file.refs().filter((ref) => !below(4) && file.byRef(ref)!.remotePlace !== 'spam').map((ref) => ({ ref, place: one(['inbox', 'archive', 'bin'] as const), unread: !below(2), labels: below(3) ? [] : ['work'] })));
      const how = `world ${world}, step ${step}`;
      expect(all('SELECT m.ref FROM messages m JOIN messages h ON h.id = m.hangs WHERE h.thread <> m.thread'), how).toEqual([]);
      expect(all('SELECT thread, what, n, unread FROM sums WHERE n <> 0 OR unread <> 0 ORDER BY thread, what'), how).toEqual(all('SELECT thread, what, sum(n) AS n, sum(unread) AS unread FROM adds GROUP BY thread, what HAVING sum(n) > 0 ORDER BY thread, what'));
      for (const { id, count: mails_, unread } of file.list({ list: 'all', limit: 50 })) { const mine = file.messages(id); expect([mails_, unread], how).toEqual([mine.length, mine.some((mail) => mail.unread)]); }
    }
    file.put(away);
    const straight = store.mail(other);
    straight.put(mails);
    const talks = (it: MailFile) => [...Map.groupBy(it.refs(), (ref) => it.byRef(ref)!.thread).values()].map((refs) => refs.sort().join(' ')).sort();
    expect(talks(file), `world ${world}`).toEqual(talks(straight));
  }
});
