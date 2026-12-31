/** What is Gmail's own way: labels, one ref for life, history, drafts with an id of their own, and one answer for a whole mail. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { frozen } from '../../../test/provider-suite.ts';
import { dice } from '../imap/test/dice.ts';
import { Mirror, sorted, type Line } from '../imap/test/other.ts';
import { isNothingPut, NotNow, SignedOut, SlowDown, type FrozenMail } from '../provider.ts';
import { headers } from './heads.ts';
import { decimal } from './mails.ts';
import { clock, Meter } from './meter.ts';
import { never, quick, type Desk } from './test/world.ts';

let one: Desk;
beforeEach(async () => { one = await quick(); });
afterEach(async () => { await one.close(); });
const MINUTE = 60_000, DAY = 86_400_000, GOOD = 'ines@northwind.example';
const truth = () => new Map(one.box.mails().map((mail): [string, Line] => [`<${mail.messageId}>`, { place: mail.place, labels: mail.labels.join(), unread: mail.unread, starred: mail.starred }]));
const labelsOf = (id: string) => one.box.mails().find((mail) => mail.ref === id)!.all.filter((label) => !label.startsWith('CATEGORY')).sort();
const spent = async (work: () => Promise<unknown>) => { const before = one.box.units(); await work(); return one.box.units() - before; };

describe('places and labels', () => {
  it('are those of Gmail over IMAP', async () => {
    const work = one.box.makeLabel('Work'), at = Date.now(), put = (name: string, all: string[]) => { const id = one.box.deliver({ messageId: name, at: at - one.box.mails().length * MINUTE, place: 'archive', unread: false, labels: all }); return id; };
    put('a', ['INBOX', 'IMPORTANT', 'CATEGORY_SOCIAL', 'YELLOW_STAR', work]); put('b', ['SENT', 'INBOX']); put('c', ['SENT']); put('d', [work]); put('e', ['SPAM', 'UNREAD']); put('f', ['TRASH', 'SENT', 'STARRED', work]); put('chat', ['CHAT']);
    one.box.deliver({ draft: true });
    const { messages } = await one.provider.page(null, 50, never);
    expect(messages.map(({ place, labels, unread, starred }) => [place, labels, unread, starred])).toEqual([['inbox', [work], false, false], ['inbox', [], false, false], ['sent', [], false, false], ['archive', [work], false, false], ['spam', [], true, false], ['bin', [work], false, true]]);
    expect(messages[0]!.threadRef).toBe(decimal(one.box.mails()[0]!.threadRef));
    const all = []; for await (const some of one.provider.all(never)) all.push(...some);
    expect(all.map((mail) => [mail.ref, mail.place, mail.labels, mail.unread, mail.starred])).toEqual(messages.map((mail) => [mail.ref, mail.place, mail.labels, mail.unread, mail.starred]));
  });
  it('change only on the mails that are named, and a mail keeps its ref', async () => {
    const work = one.box.makeLabel('Work'), first = one.box.deliver({ messageId: 'x1' }), second = one.box.deliver({ messageId: 'x2', answers: ['x1'] }), at = one.box.mails().find((mail) => mail.ref === second)!.threadRef;
    expect(at).toBe(first);
    expect(await one.provider.apply([second], { place: 'bin', starred: true, addLabels: [work] }, never)).toEqual([{ ref: second, newRef: null, ok: true, text: null }]);
    expect([labelsOf(first), labelsOf(second)]).toEqual([['INBOX', 'UNREAD'], [work, 'STARRED', 'TRASH', 'UNREAD'].sort()]);
    for (const place of ['spam', 'archive', 'inbox', 'bin', 'archive'] as const) {
      expect((await one.provider.apply([second], { place }, never))[0]!.ok).toBe(true);
      expect((await one.provider.get([second], never))[0]).toMatchObject({ ref: second, place });
    }
    expect(labelsOf(first)).toEqual(['INBOX', 'UNREAD']);
  });
  it('many at once cost little, and what is gone or not possible has its own answer', async () => {
    const ids = Array.from({ length: 120 }, (_, i) => one.box.deliver({ messageId: `m${i}`, place: i === 7 ? 'bin' : 'inbox' }));
    one.box.removeElsewhere(ids[3]!);
    let answers: Awaited<ReturnType<typeof one.provider.apply>> = [];
    expect(await spent(async () => { answers = await one.provider.apply([...ids, 'no such ref', '../../../x'], { place: 'archive', unread: false }, never); })).toBeLessThan(100);
    expect(answers.filter((answer) => !answer.ok).map((answer) => [answer.ref, answer.text])).toEqual([ids[3], 'no such ref', '../../../x'].map((ref) => [ref, 'This message is no longer there.']));
    expect(new Set(one.box.mails().map((mail) => `${mail.place} ${mail.unread}`))).toEqual(new Set(['archive false']));
    // A label that is not there any more is a no for each of them, in words.
    const no = await one.provider.apply(ids.slice(10, 40), { addLabels: ['Label_gone'] }, never);
    expect(no.every((answer) => !answer.ok && answer.text!.includes('Invalid label'))).toBe(true);
    expect((await one.provider.apply(ids.slice(10, 40), { place: 'bin' }, never)).every((answer) => answer.ok)).toBe(true);
    expect(one.box.mails('bin')).toHaveLength(30);
    expect(one.google.most.refused).toBe(0);
  });
  it.each([['each by itself', 3], ['many in one call', 40]])('our own mail that leaves the inbox lies in Sent, and the answer says so: %s', async (_, count) => {
    const both = (labels: string[]) => { const ref = one.box.deliver({ place: 'archive', unread: false }); one.box.relabel(one.box.find(ref)!, labels, []); return ref; };
    const own = Array.from({ length: count }, (_, i) => both(i === 1 ? ['SENT', 'TRASH'] : ['SENT', 'INBOX'])), theirs = both(['INBOX']), all = [...own, theirs];
    for (const [to, lies] of [['archive', 'sent'], ['inbox', undefined], ['spam', undefined], ['sent', undefined], ['bin', undefined], ['archive', 'sent']] as const) {
      const answers = await one.provider.apply(all, { place: to }, never), there = new Map((await one.provider.get(all, never, new Set())).map((mail) => [mail.ref, mail.place]));
      expect([to, new Set(answers.slice(0, count).map((answer) => answer.place)), answers.at(-1)!.place]).toEqual([to, new Set([lies]), to === 'sent' ? 'archive' : undefined]);
      for (const answer of answers) expect([to, answer.ok, answer.place ?? to]).toEqual([to, true, there.get(answer.ref)]);
    }
  });
  it('of several calls in one batch only those are asked again that Google was too busy for', async () => {
    const ids = Array.from({ length: 6 }, () => one.box.deliver()), calls = () => one.box.calls.filter((call) => call.name === 'messages.trash').length;
    one.google.behaviour.say.push({ status: 429, reason: 'rateLimitExceeded', on: /trash/ }, { status: 403, reason: 'userRateLimitExceeded', on: /trash/ }, { status: 500, on: /trash/ });
    expect((await one.provider.apply(ids, { place: 'bin' }, never)).map((answer) => answer.ok)).toEqual(ids.map(() => true));
    expect([calls(), one.box.mails('bin').length]).toEqual([6, 6]);
    expect(one.google.heard.filter((it) => it.path === '/batch')).toHaveLength(2);
    // Busy again and again: it could not be asked, and the same call comes later.
    for (let i = 0; i < 40; i++) one.google.behaviour.say.push({ status: 429, reason: 'rateLimitExceeded', on: /untrash/ });
    one.google.behaviour.cut.push({ how: 'middle' });
    await expect(one.provider.apply(ids.slice(0, 2), { place: 'inbox' }, never)).rejects.toBeInstanceOf(SlowDown);
    one.google.behaviour.say.splice(0);
    // With a count of its own, as when the pause is over.
    expect((await one.more().apply(ids.slice(0, 2), { place: 'inbox' }, never)).every((answer) => answer.ok)).toBe(true);
    expect(one.box.mails('inbox')).toHaveLength(2);
  });
  it('are made, renamed with those inside, and dropped without the mail', async () => {
    const made = await one.provider.makeLabel('Work', never), plans = await one.provider.makeLabel('Work/Plans', never), id = one.box.deliver({ labels: [made.ref, plans.ref] });
    one.box.makeLabel('Money', { backgroundColor: '#16a766', textColor: '#ffffff' });
    expect(await one.provider.renameLabel(made.ref, 'Office', never)).toEqual({ ref: made.ref, name: 'Office' });
    expect((await one.provider.check(never)).labels).toEqual([{ ref: made.ref, name: 'Office', color: null }, { ref: plans.ref, name: 'Office/Plans', color: null }, { ref: expect.any(String), name: 'Money', color: '#16a766' }]);
    await expect(one.provider.makeLabel('office', never)).rejects.toMatchObject({ code: 'taken', text: expect.stringContaining('already') });
    await expect(one.provider.makeLabel('Inbox', never)).rejects.toMatchObject({ code: 'taken' });
    await expect(one.provider.renameLabel(made.ref, 'Money', never)).rejects.toMatchObject({ code: 'taken' });
    await expect(one.provider.renameLabel('Label_gone', 'X', never)).rejects.toMatchObject({ code: 'no-folder' });
    expect(await one.provider.dropLabel(made.ref, never)).toEqual({ ok: true });
    expect(await one.provider.dropLabel(made.ref, never)).toEqual({ ok: true });
    expect(await one.provider.dropLabel('INBOX', never)).toMatchObject({ ok: false, text: expect.stringMatching(/\w/) });
    expect((await one.provider.get([id], never))[0]).toMatchObject({ place: 'inbox', labels: [plans.ref] });
  });
  it('a new name that was only half done is carried on by the next try', async () => {
    const work = await one.provider.makeLabel('Work', never), inside = await Promise.all(['Work/Plans', 'Work/Money', 'Work/Money/Old'].map((name) => one.provider.makeLabel(name, never))), names = () => one.box.labels.map((label) => label.name).sort();
    let patched = 0;
    one.google.behaviour.meanwhile = (name) => { if (name === 'labels.patch' && ++patched === 3) for (let i = 0; i < 4; i++) one.google.behaviour.say.push({ status: 503, on: /labels.patch/ }); };
    await expect(one.provider.renameLabel(work.ref, 'Office', never)).rejects.toMatchObject({ code: 'google-away' });
    one.google.behaviour.meanwhile = null;
    expect(names()).not.toEqual(['Office', 'Office/Money', 'Office/Money/Old', 'Office/Plans']);
    expect(await one.provider.renameLabel(work.ref, 'Office', never)).toEqual({ ref: work.ref, name: 'Office' });
    expect(names()).toEqual(['Office', 'Office/Money', 'Office/Money/Old', 'Office/Plans']);
    expect(inside).toHaveLength(3);
    // A name that is taken by another label stops it before anything has changed, also the name of one inside.
    one.box.makeLabel('Desk/Plans');
    await expect(one.provider.renameLabel(work.ref, 'Desk', never)).rejects.toMatchObject({ code: 'taken', text: expect.stringContaining('Desk/Plans') });
    expect(names()).toEqual(['Desk/Plans', 'Office', 'Office/Money', 'Office/Money/Old', 'Office/Plans']);
  });
  it('names only the addresses that are confirmed, the main one first', async () => {
    one.box.sendAs.unshift({ sendAsEmail: 'hello@studio.example', displayName: 'Studio', isDefault: true, verificationStatus: 'accepted' }, { sendAsEmail: 'wait@studio.example', displayName: '', verificationStatus: 'pending' });
    one.box.sendAs.push({ sendAsEmail: 'shop@studio.example', displayName: '', verificationStatus: 'accepted' });
    expect((await one.provider.check(never)).sendAs).toEqual([{ name: 'Maya Lindqvist', email: one.email }, { name: 'Studio', email: 'hello@studio.example' }, { name: 'Maya Lindqvist', email: 'shop@studio.example' }]);
  });
});

describe('filling', () => {
  it('goes on behind the last mail, whatever comes and goes in between, and a mail that can not be given stops nothing', async () => {
    const at = Date.now(), ids = Array.from({ length: 60 }, (_, i) => one.box.deliver({ messageId: `m${i}`, at: at - i * MINUTE }));
    one.google.behaviour.sick.set(ids[2]!, 'raw').set(ids[4]!, 'all');
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const first = await one.provider.page(null, 10, never).finally(() => random.mockRestore());
    // Of one Google says no more than its labels. Nobody could say which mail that is, so it waits.
    expect(first.messages.map((mail) => mail.ref)).toEqual(ids.slice(0, 10).filter((_, i) => i !== 4));
    expect(first.later).toEqual([ids[4]]);
    expect(first.total).toBe(60);
    expect(first.messages[2]).toMatchObject({ raw: null, headers: expect.any(Uint8Array) });
    expect(Buffer.from(first.messages[2]!.headers!).toString()).toContain('Message-ID: <m2@made-up.example>'.replace('@made-up.example', ''));
    // The last ones that were given are deleted, two later ones too, and new mail comes on top.
    for (const i of [9, 8, 12, 30]) one.box.removeElsewhere(ids[i]!);
    for (let i = 0; i < 15; i++) one.box.deliver({ messageId: `new${i}` });
    const seen = [...first.messages.map((mail) => mail.ref), ...first.later!], other = one.more();
    let { cursor } = first, pages = 0;
    // After every second page the server starts anew and knows only the cursor.
    while (cursor) { const page: typeof first = await (pages++ % 2 ? other : one.more()).page(cursor, 7, never); seen.push(...page.messages.map((mail) => mail.ref)); cursor = page.cursor; }
    expect(new Set(seen).size).toBe(seen.length);
    expect(new Set(seen)).toEqual(new Set(ids.filter((_, i) => ![12, 30].includes(i))));
  });
  it('ends a page early when slower retries exceed its time budget and picks up cleanly after restart', async () => {
    const at = Date.now(), ids = Array.from({ length: 12 }, (_, i) => one.box.deliver({ messageId: `slow${i}`, at: at - i * MINUTE }));
    one.google.behaviour.sick.set(ids[2]!, 'raw').set(ids[4]!, 'all');
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.99);
    const first = await one.provider.page(null, 10, never).finally(() => random.mockRestore());
    expect(first.messages.map((mail) => mail.ref)).toEqual([ids[0], ids[1], ids[2], ids[3], ids[5]]);
    expect(first.later).toEqual([ids[4]]);
    expect(first.messages[2]).toMatchObject({ raw: null, headers: expect.any(Uint8Array) });
    expect(first.cursor).not.toBeNull();
    const seen = [...first.messages.map((mail) => mail.ref), ...first.later!];
    for (let { cursor } = first; cursor;) {
      const next = await one.more().page(cursor, 10, never);
      seen.push(...next.messages.map((mail) => mail.ref));
      cursor = next.cursor;
    }
    expect(new Set(seen).size).toBe(seen.length);
    expect(new Set(seen)).toEqual(new Set(ids));
  });
  it('gives a page of large mails in parts, and one that is too large with its head', async () => {
    const ids = Array.from({ length: 12 }, (_, i) => one.box.deliver({ at: Date.now() - i * MINUTE, raw: new TextEncoder().encode(`Subject: Large ${i}\r\n\r\n${'x'.repeat((i === 1 ? 9 : 4) * 1024 * 1024)}`) }));
    const { messages, cursor } = await one.provider.page(null, 50, never);
    expect(messages.length).toBeLessThan(12);
    expect(messages[1]).toMatchObject({ ref: ids[1], raw: null });
    expect(messages[1]!.size).toBeGreaterThan(9 * 1024 * 1024);
    expect((await one.provider.page(cursor, 50, never)).messages.length + messages.length).toBe(12);
    // Somebody opens it: then it comes whole.
    expect((await one.provider.get([ids[1]!], never))[0]!.raw!.length).toBeGreaterThan(9 * 1024 * 1024);
  }, 30_000);
  it('heads that are too large together come in smaller parts, and one that is too large alone keeps none of the others', async () => {
    const put = (i: number, head: number, text: number) => one.box.deliver({ at: Date.now() - i * MINUTE, raw: new TextEncoder().encode(`Subject: Large ${i}\r\nX-Long: ${'x'.repeat(head)}\r\n\r\n${'x'.repeat(text)}`) }), MB = 1024 * 1024;
    // These use up all the room, so that only the heads of the others are asked for, and all of those at once.
    const first = Array.from({ length: 12 }, (_, i) => put(i, 10, 4 * MB)), others = Array.from({ length: 30 }, (_, i) => put(20 + i, 0.8 * MB, 10)), later = new Set<string>();
    const got = await one.provider.get([...first, ...others], never, later);
    expect(got.map((mail) => mail.ref)).toEqual([...first, ...others]);
    expect(got.slice(12).every((mail) => mail.raw === null && mail.headers!.length > 0.8 * MB)).toBe(true);
    expect(later.size).toBe(0);
    const over = put(60, 17 * MB, 10), all = [...first, ...others.slice(0, 5), over];
    expect((await one.provider.get(all, never, later)).map((mail) => mail.ref)).toEqual(all.slice(0, -1));
    expect([...later]).toEqual([over]);
  }, 60_000);
  it('never loses a mail that slips between two pages of the list', async () => {
    for (let i = 0; i < 1100; i++) one.box.deliver({ messageId: `m${i}`, at: Date.now() - i * MINUTE });
    await one.provider.check(never);
    one.google.behaviour.slowMs = 5;
    // While the list is made, some of its first part go: everything behind them moves up.
    const gone = one.box.mails().slice(0, 20).map((mail) => mail.ref), all = new Set<string>();
    const deleting = (async () => { while (one.google.heard.filter((it) => it.path.endsWith('/messages')).length < 2) await new Promise((done) => setTimeout(done, 1)); for (const ref of gone) one.box.removeElsewhere(ref); })();
    for await (const some of one.provider.all(never)) for (const { ref } of some) all.add(ref);
    await deleting;
    expect(one.box.mails().filter((mail) => !all.has(mail.ref))).toEqual([]);
  });
  it('names nothing that was deleted while the lists were made, however much that is', async () => {
    for (let i = 0; i < 1300; i++) one.box.deliver({ messageId: `m${i}`, at: Date.now() - i * MINUTE });
    const gone = one.box.mails().slice(0, 700).map((mail) => mail.ref);
    // Between the second page and the third.
    one.google.behaviour.meanwhile = (name, query) => { if (name === 'messages.list' && query.get('pageToken') === '1000') for (const ref of gone.splice(0)) one.box.removeElsewhere(ref); };
    const all: string[] = [];
    for await (const some of one.provider.all(never)) all.push(...some.map(({ ref }) => ref));
    expect(all.sort()).toEqual(one.box.mails().map((mail) => mail.ref).sort());
  });
  it.each([['taken out of the inbox', (id: string) => { one.box.elsewhere(id, { place: 'archive' }); }], ['deleted', (id: string) => { one.box.removeElsewhere(id); }]])('a mail that nobody touched keeps its place and its marks when one before it is %s between two pages of a list', async (_, change) => {
    for (let i = 0; i < 1100; i++) one.box.deliver({ messageId: `m${i}`, at: Date.now() - i * MINUTE, starred: true });
    const first = one.box.mails().slice(0, 28).map((mail) => mail.ref), all: { ref: string; place: string; unread: boolean; starred: boolean }[] = [];
    // Everything behind it moves up while the second page of the inbox is asked for, and again each time it is listed again.
    let times = 0;
    one.google.behaviour.meanwhile = (name, query) => { if (name === 'messages.list' && query.getAll('labelIds')[0] === 'INBOX' && query.get('pageToken') === '500' && times++ < 4) for (const id of first.splice(0, 7)) change(id); };
    for await (const some of one.provider.all(never)) all.push(...some);
    const truth = one.box.mails();
    expect([times, all.filter((it) => { const mail = truth.find((other) => other.ref === it.ref); return mail && (mail.place !== it.place || mail.unread !== it.unread || mail.starred !== it.starred); })]).toEqual([4, []]);
  });
  it('says how a mail stands also when its labels change while the lists are made', async () => {
    const [work, plans] = ['Work', 'Plans'].map((name) => one.box.makeLabel(name)) as [string, string], ids = Array.from({ length: 8 }, (_, i) => one.box.deliver({ messageId: `m${i}`, place: 'archive', unread: false, labels: [i % 2 ? work : plans] }));
    // One goes from a list that is still to come into one that was read, and one the other way.
    one.google.behaviour.meanwhile = (name, query) => {
      if (name !== 'messages.list' || query.getAll('labelIds')[0] !== plans) return;
      one.google.behaviour.meanwhile = null;
      one.box.elsewhere(ids[0]!, { addLabels: [work], removeLabels: [plans] }); one.box.elsewhere(ids[2]!, { place: 'inbox', removeLabels: [plans] });
    };
    const all: { ref: string; place: string; labels: string[] }[] = [];
    for await (const some of one.provider.all(never)) all.push(...some);
    for (const mail of one.box.mails()) expect(all.find((it) => it.ref === mail.ref), mail.messageId!).toMatchObject({ place: mail.place, labels: mail.labels });
  });
});

describe('a mail that Google says nothing about', () => {
  const all = async (state: string) => { const { changes, ...rest } = await one.provider.changes(state, never); return { ...rest, news: changes.flatMap((change) => (change.is === 'new' ? [change.message.ref] : [])), gone: changes.flatMap((change) => (change.is === 'gone' ? [change.ref] : [])) }; };
  it('is not gone, and neither are two of them: the others are told, and these are named', async () => {
    one.box.deliver({ messageId: 'old' });
    const { state } = await one.provider.changes(null, never), ids = Array.from({ length: 9 }, () => one.box.deliver()), sick = [ids[1]!, ids[7]!];
    one.google.behaviour.sick.set(sick[0]!, 'always').set(sick[1]!, 'all');
    const told = await all(state);
    expect(told).toMatchObject({ news: ids.filter((id) => !sick.includes(id)), gone: [], later: sick, more: false });
    // Both of them alone: another mail shows that it is they and not Google.
    const later = new Set<string>();
    expect(await one.provider.get(sick, never, later)).toEqual([]);
    expect([...later]).toEqual(sick);
    await expect(one.provider.get(sick, never)).rejects.toBeInstanceOf(NotNow);
    await expect(one.provider.get([sick[0]!], never)).rejects.toMatchObject({ code: 'not-now', text: 'Google has trouble with this mail right now.' });
    await expect(one.provider.raw(sick[0]!, never)).rejects.toBeInstanceOf(NotNow);
    // Gone is what Google calls gone, and what its labels hide.
    one.box.removeElsewhere(sick[0]!);
    one.google.behaviour.sick.clear();
    expect(await one.provider.get([sick[0]!], never)).toEqual([]);
    await expect(one.provider.raw(sick[0]!, never)).rejects.toMatchObject({ code: 'gone' });
  });
  it('when only the texts and the heads of all mail are away, that is Google too, and no mail is put aside for it', async () => {
    for (let i = 0; i < 12; i++) one.google.behaviour.sick.set(one.box.deliver(), 'all');
    await expect(one.provider.page(null, 4, never)).rejects.toMatchObject({ code: 'google-away' });
    await expect(one.provider.get(one.box.mails().slice(0, 3).map((mail) => mail.ref), never, new Set())).rejects.toMatchObject({ code: 'google-away' });
  });
  it('its head can come without its text: then it is said that this passes, and a mail that is too large says nothing of the kind', async () => {
    const [sick, well] = [one.box.deliver(), one.box.deliver()];
    one.google.behaviour.sick.set(sick, 'raw');
    expect((await one.provider.get([sick], never))[0]).toMatchObject({ raw: null, headers: expect.any(Uint8Array), notNow: { text: 'Google has trouble with this mail right now.', fix: 'It is still there. Open it again in a few minutes.' } });
    expect((await one.provider.get([well], never))[0]).not.toHaveProperty('notNow');
    const large = one.box.deliver({ raw: new TextEncoder().encode(`Subject: Large\r\n\r\n${'x'.repeat(14 * 1024 * 1024)}`) }), some = await one.provider.get([large, well], never);
    expect([some[0]!.raw, 'notNow' in some[0]!]).toEqual([null, false]);
  });
  it('when it says nothing about any mail, nobody gets any further: not what is new, not what fills', async () => {
    for (let i = 0; i < 12; i++) one.box.deliver({ at: Date.now() - (i + 5) * MINUTE });
    const { state } = await one.provider.changes(null, never), { cursor } = await one.provider.page(null, 4, never);
    one.box.deliver(); one.box.elsewhere(one.box.mails().at(-1)!.ref, { starred: true });
    one.google.behaviour.mailsAway = true;
    for (const work of [() => one.provider.changes(state, never), () => one.provider.page(null, 4, never), () => one.provider.page(cursor, 4, never), () => one.provider.get(one.box.mails().slice(0, 2).map((mail) => mail.ref), never, new Set())]) await expect(work()).rejects.toMatchObject({ code: 'google-away' });
    // It goes away in the middle: what came counts, and the rest is told the next time.
    const ids = Array.from({ length: 20 }, () => one.box.deliver());
    let asked = 0;
    one.google.behaviour.mailsAway = () => ++asked > 9;
    const half = await all(state);
    expect(half).toMatchObject({ more: true, gone: [] });
    one.google.behaviour.mailsAway = false;
    const rest = await all(half.state);
    expect(ids.every((id) => half.news.includes(id) || half.later!.includes(id) || rest.news.includes(id))).toBe(true);
  });
  it('one that was only marked is named too, and does not stop the others', async () => {
    const ids = Array.from({ length: 4 }, () => one.box.deliver()), { state } = await one.provider.changes(null, never);
    for (const id of ids) one.box.elsewhere(id, { starred: true });
    one.google.behaviour.sick.set(ids[2]!, 'always');
    const { changes, later } = await one.provider.changes(state, never);
    expect(changes.map((change) => change.is === 'changed' && change.ref)).toEqual(ids.filter((_, i) => i !== 2));
    expect(later).toEqual([ids[2]]);
  });
});

describe('changes', () => {
  it('are told once, over all pages of the history, also when there is more new mail than fits into one answer', async () => {
    const { state } = await one.provider.changes(null, never), work = one.box.makeLabel('Work');
    const ids = Array.from({ length: 230 }, (_, i) => one.box.deliver({ messageId: `m${i}` }));
    for (let round = 0; round < 3; round++) for (const id of ids) one.box.elsewhere(id, round % 2 ? { removeLabels: [work] } : { addLabels: [work] });
    for (const id of ids.slice(50, 60)) one.box.removeElsewhere(id);
    const news: string[] = [];
    let at = state, rounds = 0, more = true;
    while (more) { const next = await one.provider.changes(at, never); expect(next.lost).toBe(false); for (const change of next.changes) if (change.is === 'new') { news.push(change.message.ref); expect(change.message.labels).toEqual([work]); } ({ state: at, more } = next); rounds++; }
    expect(rounds).toBe(3);
    expect(news.sort()).toEqual(ids.filter((_, i) => i < 50 || i >= 60).sort());
    expect(await one.provider.changes(at, never)).toMatchObject({ changes: [], more: false, lost: false });
  });
  it('go entry by entry: what a label of now hides or shows moves nothing', async () => {
    one.google.behaviour.labelsInHistory = true;
    const { state } = await one.provider.changes(null, never), drafts = Array.from({ length: 10 }, () => one.box.deliver({ draft: true })), ids = Array.from({ length: 150 }, (_, i) => one.box.deliver({ messageId: `m${i}` })), told = new Set<string>();
    const first = await one.provider.changes(state, never);
    for (const change of first.changes) if (change.is === 'new') told.add(change.message.ref);
    expect([told.size, first.more, /^\d+$/.test(first.state)]).toEqual([100, true, true]);
    // The drafts of before are sent. The old entries show them as what they are now.
    for (const id of drafts) one.box.relabel(one.box.find(id)!, ['SENT'], ['DRAFT']);
    for (let at = first.state, more = true; more;) { const next = await one.provider.changes(at, never); for (const change of next.changes) if (change.is === 'new') told.add(change.message.ref); ({ state: at, more } = next); }
    expect([...ids, ...drafts].filter((id) => !told.has(id))).toEqual([]);
  });
  it('what comes while the history is read is told the next time, and an older state with a count is read as its number', async () => {
    const { state } = await one.provider.changes(null, never), ids = Array.from({ length: 30 }, () => one.box.deliver()), told = new Set<string>();
    for (let round = 0; round < 12; round++) for (const id of ids) one.box.elsewhere(id, { starred: round % 2 === 0 }), one.box.elsewhere(id, { unread: round % 2 === 0 });
    let late = '';
    one.google.behaviour.meanwhile = (name, query) => { if (name === 'history.list' && query.get('pageToken')) { one.google.behaviour.meanwhile = null; late = one.box.deliver({ messageId: 'late' }); } };
    let at = `${state}/20`;
    for (let round = 0; round < 3; round++) { const next = await one.provider.changes(at, never); expect(next.lost).toBe(false); for (const change of next.changes) if (change.is === 'new') told.add(change.message.ref); at = next.state; }
    expect([...ids, late].filter((id) => !told.has(id))).toEqual([]);
    expect(await one.provider.changes(at, never)).toMatchObject({ changes: [], state: at, more: false });
  });
  it('an entry that is larger than one answer is worked off whole', async () => {
    const big = (i: number) => new TextEncoder().encode(`Message-ID: <big${i}@far.example>\r\nSubject: Large ${i}\r\n\r\n${'x'.repeat(3 * 1024 * 1024)}`), { state } = await one.provider.changes(null, never), ids = Array.from({ length: 16 }, (_, i) => one.box.deliver({ raw: big(i) })), told: string[] = [];
    let rounds = 0;
    for (let at = state, more = true; more && rounds < 10; rounds++) { const next = await one.provider.changes(at, never); expect(next.state).not.toBe(at); for (const change of next.changes) if (change.is === 'new') told.push(change.message.ref); ({ state: at, more } = next); }
    expect(told.sort()).toEqual(ids.sort());
    expect(rounds).toBeGreaterThan(1);
  }, 30_000);
  it('a point that is too old, or one that is none, is lost', async () => {
    const { state } = await one.provider.changes(null, never);
    one.box.loseState();
    for (const old of [state, '1{"INBOX":{}}', '', '12/x']) { const next = await one.provider.changes(old, never); expect(next).toMatchObject({ lost: true, changes: [] }); expect((await one.provider.changes(next.state, never)).lost).toBe(false); }
  });
  it('drafts, categories and marks of importance are none', async () => {
    const id = one.box.deliver({ messageId: 'x' }), { state } = await one.provider.changes(null, never);
    one.box.elsewhere(id, { addLabels: ['IMPORTANT', 'CATEGORY_UPDATES'], removeLabels: ['CATEGORY_PERSONAL'] });
    for (const said of [true, false]) {
      one.google.behaviour.labelsInHistory = said;
      const draft = one.box.newDraft(new TextEncoder().encode('Subject: Writing\r\n\r\nHello'), Date.now());
      one.box.editDraft(draft, (text) => `${text} again`);
      expect((await one.provider.changes(state, never)).changes.filter((change) => change.is !== 'gone')).toEqual([]);
    }
  });
  it('when very much was changed, all of it is told for the price of a list', async () => {
    const ids = Array.from({ length: 600 }, (_, i) => one.box.deliver({ messageId: `m${i}` })), { state } = await one.provider.changes(null, never);
    for (const [i, id] of ids.entries()) one.box.elsewhere(id, i % 2 ? { unread: false } : { place: 'archive', unread: false });
    let told: Awaited<ReturnType<typeof one.provider.changes>> | undefined;
    // Those in the archive have no label at all any more, so they are asked for one by one.
    expect(await spent(async () => { told = await one.provider.changes(state, never); })).toBeLessThan(ids.length / 2 * 20 + 200);
    expect(told!.changes).toHaveLength(600);
    expect(told!.changes.every((change) => change.is === 'changed' && !change.unread)).toBe(true);
  });
  it('while the mailbox fills, from both sides and with cut lines: nothing is missing and nothing is there twice', async () => {
    const chance = dice(7), labels = ['Work', 'Plans'].map((name) => one.box.makeLabel(name)), fresh = () => one.box.deliver({ place: chance.one(['inbox', 'archive', 'sent', 'spam'] as const), unread: chance.chance(0.5), at: Date.now() - chance.below(500) * MINUTE });
    for (let i = 0; i < 400; i++) fresh();
    const mirror = new Mirror(one.provider), some = () => chance.one(one.box.mails()).ref;
    await mirror.begin();
    const again = async (work: () => Promise<unknown>) => { for (let tries = 0; ; tries++) { try { await work(); return; } catch (error) { if (tries > 20 || error instanceof SignedOut) throw error; } } };
    for (let round = 0; !mirror.filled || round < 60; round++) {
      for (let i = 0; i < 6; i++) { const what = chance.below(10); if (what < 3) fresh(); else if (what < 5) one.box.removeElsewhere(some()); else one.box.elsewhere(some(), chance.one([{ place: 'archive' }, { place: 'bin' }, { place: 'inbox' }, { place: 'spam' }, { unread: false }, { starred: true }, { addLabels: [labels[0]!] }, { removeLabels: [labels[0]!], addLabels: [labels[1]!] }])); }
      if (round % 3 === 0) one.google.behaviour.cut.push({ how: chance.one(['before', 'middle', 'after']) });
      if (round % 20 === 19) for (let i = 0; i < 4; i++) one.google.behaviour.cut.push({ how: 'middle' });
      if (round === 40) one.box.loseState();
      if (!mirror.filled) await again(() => mirror.fill(9));
      if (round % 2) await again(() => mirror.follow());
    }
    one.google.behaviour.cut.splice(0);
    await mirror.follow();
    expect(sorted(mirror.view())).toEqual(sorted(truth()));
    expect(mirror.lost).toBe(1);
  }, 60_000);
});

describe('sending', () => {
  const send = (more: Partial<FrozenMail> & { subject?: string } = {}, to = [GOOD]) => one.provider.send(frozen(one, to, more), never);
  it('goes with all our headers into the thread it belongs to', async () => {
    const asked = one.box.deliver({ messageId: 'question', subject: 'Paper?' }), mail = frozen(one, [GOOD, 'hidden@northwind.example'], { thread: { threadRef: decimal(asked), answers: asked } }), result = await one.provider.send(mail, never);
    const copy = one.box.mails('sent')[0]!;
    expect(result).toMatchObject({ is: 'answered', ref: copy.ref });
    expect(copy.threadRef).toBe(asked);
    expect(headers(copy.raw)).toEqual(new Map([...headers(mail.copy)]));
    // The thread was deleted there: it goes all the same, once.
    expect(await send({ thread: { threadRef: decimal('19b0000000fff000'), answers: null } })).toMatchObject({ is: 'answered', people: [{ is: 'accepted' }] });
    expect(one.box.went).toHaveLength(2);
  });
  it('a large mail goes as it is, with its thread beside it', async () => {
    const asked = one.box.deliver({ messageId: 'q' }), mail = frozen(one, [GOOD], { thread: { threadRef: decimal(asked), answers: null } }), body = Buffer.from(`\r\n${'\u00e4 long line, --deft\r\n'.repeat(200_000)}`);
    mail.copy = Buffer.concat([mail.copy, body]);
    expect(await one.provider.send(mail, never)).toMatchObject({ is: 'answered', people: [{ is: 'accepted' }] });
    expect(one.google.heard.some((it) => it.path === '/upload/gmail/v1/users/me/messages/send')).toBe(true);
    expect(Buffer.from(one.box.mails('sent')[0]!.raw).equals(Buffer.from(mail.copy))).toBe(true);
    expect(one.box.mails('sent')[0]!.threadRef).toBe(asked);
  });
  it.each([
    ['a bad header', { status: 400, reason: 'invalidArgument', message: 'Invalid To header' }, { code: 'bad-address', later: false }],
    ['another 400', { status: 400, reason: 'failedPrecondition', message: 'Precondition check failed.' }, { code: 'refused', later: false }],
    ['a company that forbids it', { status: 403, reason: 'domainPolicy', message: 'no' }, { code: 'not-allowed', later: false }],
    ['a mail that is too large', { status: 413, reason: 'uploadTooLarge', message: 'Request Entity Too Large' }, { code: 'too-big', later: false }],
  ])('a complete no is certain: %s', async (_, say, wanted) => {
    one.google.behaviour.say.push({ ...say, on: /send$/ });
    expect(await send()).toMatchObject({ is: 'nothing-went', text: expect.stringMatching(/\w/), fix: expect.stringMatching(/\w/), ...wanted });
    expect(one.box.went).toEqual([]);
  });
  it('a mail that is larger than Google ever takes does not leave', async () => {
    const mail = frozen(one, [GOOD]);
    mail.copy = Buffer.concat([mail.copy, Buffer.alloc(36_700_160)]);
    expect(await one.provider.send(mail, never)).toMatchObject({ is: 'nothing-went', code: 'too-big' });
    expect(one.google.heard.some((it) => it.path.includes('send'))).toBe(false);
  });
  it('too many for now, or for today, is said with its time, and it is not tried again by itself', async () => {
    one.google.behaviour.say.push({ status: 429, reason: 'rateLimitExceeded', message: `User-rate limit exceeded (Mail sending).  Retry after ${new Date(Date.now() + 5 * 3_600_000).toISOString()}`, on: /send$/ });
    const long = await send().catch((error: unknown) => error);
    expect(long).toBeInstanceOf(SlowDown);
    expect((long as SlowDown).waitMs / 3_600_000).toBeCloseTo(5, 1);
    one.google.behaviour.say.push({ status: 403, reason: 'userRateLimitExceeded', on: /send$/ });
    expect(await send().catch((error: unknown) => error)).toBeInstanceOf(SlowDown);
    expect([one.box.went, one.box.calls.filter((call) => call.name === 'messages.send')]).toEqual([[], []]);
  });
  it.each([['a lost answer', () => { one.google.behaviour.loseSendAnswer = true; }, 1], ['a cut line', () => { one.google.behaviour.cut.push({ how: 'before', on: /send$/ }); }, 0], ['half an answer', () => { one.google.behaviour.cut.push({ how: 'middle', on: /send$/ }); }, 1], ['a 503', () => { one.google.behaviour.say.push({ status: 503, on: /send$/ }); }, 0]] as const)('%s after the mail began to leave is unsure, and is never sent again', async (_, spoil, went) => {
    spoil();
    const mail = frozen(one, [GOOD, 'ben@northwind.example']);
    expect(await one.provider.send(mail, never)).toEqual({ is: 'answered', ref: null, people: [GOOD, 'ben@northwind.example'].map((email) => ({ email, is: 'unsure', text: null })) });
    expect(one.google.heard.filter((it) => it.path.endsWith('/send'))).toHaveLength(went ? 1 : 1 - Number(_ === 'a cut line'));
    expect(one.box.went).toHaveLength(went);
    expect((await one.provider.findSent(mail, Date.now() - MINUTE, never)).is).toBe(went ? 'found' : 'absent');
  });
  it.each([['a yes without an id', 'no-id'], ['an answer that is too long', 'too-long'], ['a 408', 408]] as const)('%s after the mail left is no yes and no no: it is looked for in Sent', async (_, odd) => {
    one.google.behaviour.oddSendAnswer = odd;
    const mail = frozen(one, [GOOD]);
    expect(await one.provider.send(mail, never)).toEqual({ is: 'answered', ref: null, people: [{ email: GOOD, is: 'unsure', text: null }] });
    expect(one.box.went).toHaveLength(1);
    expect((await one.provider.findSent(mail, Date.now() - MINUTE, never)).is).toBe('found');
  });
  it('a line that breaks while the sign-in is renewed means that nothing went', async () => {
    await one.provider.check(never);
    // It has run out right between the look at the addresses and the mail.
    one.google.behaviour.meanwhile = (name) => { if (name === 'sendAs.list') one.google.old(); };
    one.google.behaviour.renew.push('cut');
    expect(await send()).toMatchObject({ is: 'nothing-went', later: true, code: 'line' });
    expect(one.box.went).toEqual([]);
    one.google.behaviour.meanwhile = null;
    expect(await send()).toMatchObject({ is: 'answered', people: [{ is: 'accepted' }] });
    expect(one.box.went).toHaveLength(1);
  });
  it('told to stop: before it left nothing went, after it nobody knows', async () => {
    await one.provider.check(never);
    const stopped = AbortSignal.abort(new Error('stopped'));
    expect(await one.provider.send(frozen(one, [GOOD]), stopped)).toMatchObject({ is: 'nothing-went', later: true });
    one.google.behaviour.slowMs = 100;
    const stop = new AbortController(), going = one.provider.send(frozen(one, [GOOD]), stop.signal);
    while (!one.google.heard.some((it) => it.path.endsWith('/send'))) await new Promise((done) => setTimeout(done, 5));
    stop.abort(new Error('stopped'));
    expect(await going).toMatchObject({ is: 'answered', people: [{ is: 'unsure' }] });
  });
  it('nobody answers: nothing went, and it is tried later', async () => {
    await one.provider.check(never);
    await one.google.stop();
    expect(await send()).toMatchObject({ is: 'nothing-went', later: true, text: 'Google does not answer.' });
  });
  it('an address that Google does not know as ours is refused before anything leaves', async () => {
    one.box.sendAs.push({ sendAsEmail: 'wait@studio.example', displayName: '', verificationStatus: 'pending' });
    for (const email of ['boss@elsewhere.example', 'wait@studio.example']) expect(await send({ from: { name: '', email } })).toMatchObject({ is: 'nothing-went', code: 'not-ours', later: false, text: expect.stringContaining(email) });
    expect(one.google.heard.some((it) => it.path.includes('send') && !it.path.includes('sendAs'))).toBe(false);
  });
  it('a mail that names somebody it is not meant for does not leave: Google would send it to them too', async () => {
    const mail = frozen(one, [GOOD, 'ben@northwind.example', 'hidden@northwind.example']);
    for (const to of [['hidden@northwind.example'], [GOOD], [GOOD, 'ben@northwind.example']]) expect(await one.provider.send({ ...mail, to }, never)).toMatchObject({ is: 'nothing-went', code: 'names-others', later: false });
    expect(one.box.went).toEqual([]);
    expect(one.google.heard.some((it) => it.path.endsWith('/send'))).toBe(false);
    // The same people in capitals are the same people.
    expect(await one.provider.send({ ...mail, to: mail.to.map((email) => email.toUpperCase()) }, never)).toMatchObject({ is: 'answered' });
    expect(one.box.went).toHaveLength(1);
  });
  it('an impossible address among the hidden ones is taken out, and the others get the mail', async () => {
    for (const odd of ['"a > b"@northwind.example', `${'x'.repeat(65)}@northwind.example`]) {
      const mail = frozen(one, [GOOD, 'hidden@northwind.example', odd]);
      mail.copy = Buffer.from(Buffer.from(mail.copy).toString('utf8').replace(/^Bcc:.*\r\n/m, `Bcc: "Doe, Pat" <${odd.replace('> ', '>\r\n ')}>,\r\n "Studio 12\\"" <hidden@northwind.example>\r\n`));
      expect(await one.provider.send(mail, never)).toMatchObject({ is: 'answered', people: [{ is: 'accepted' }, { is: 'accepted' }, { email: odd, is: 'refused' }] });
      expect(one.box.went.at(-1)!.to).toEqual([GOOD, 'hidden@northwind.example']);
    }
  });
  it('whoever is in the envelope and in no line of the mail gets it too, for Google knows nobody else', async () => {
    const mail = frozen(one, [GOOD, 'ben@northwind.example', 'hidden@northwind.example']);
    for (const copy of [mail.wire, Buffer.from(Buffer.from(mail.copy).toString('utf8').replace(/^Bcc: .*, /m, 'Bcc: '))]) {
      expect(await one.provider.send({ ...mail, copy }, never)).toMatchObject({ is: 'answered', people: [{ is: 'accepted' }, { is: 'accepted' }, { is: 'accepted' }] });
      expect(one.box.went.at(-1)!.to).toEqual(mail.to);
    }
  });
  it('a token that has run out is renewed first, and the mail goes once', async () => {
    await one.provider.check(never);
    one.google.old();
    expect(await send()).toMatchObject({ is: 'answered', people: [{ is: 'accepted' }] });
    expect(one.box.went).toHaveLength(1);
    one.google.takeAway(one.email);
    await expect(send()).rejects.toBeInstanceOf(SignedOut);
  });
});

describe('our own mail in Sent', () => {
  it.each([false, true])('is found also when Google writes a Message-ID of its own: %s', async (own) => {
    one.google.behaviour.ownMessageIds = own;
    const mail = frozen(one, [GOOD]), since = Date.now() - MINUTE;
    for (let i = 0; i < 30; i++) one.box.deliver({ place: 'sent', messageId: `other${i}` });
    const { ref } = await one.provider.send(mail, never) as { ref: string };
    expect(headers(one.box.mails().find((it) => it.ref === ref)!.raw).get('message-id') === mail.messageId).toBe(!own);
    expect(await one.provider.findSent(mail, since, never)).toEqual({ is: 'found', ref });
    expect(await one.provider.findSent({ operation: 'another', messageId: mail.messageId }, since, never)).toEqual({ is: 'found', ref });
    expect(await one.provider.findSent({ draft: mail.draft }, since, never)).toEqual({ is: 'found', ref });
    expect(await one.provider.findSent({ operation: 'another', messageId: '<nobody@made-up.example>' }, since, never)).toEqual({ is: 'absent' });
    // What was looked at once is not asked for again.
    expect(await spent(() => one.provider.findSent({ draft: 'another' }, since, never))).toBeLessThan(10);
  });
  it('one that another program sent out of the copy in Drafts is told from our own, which has the same name', async () => {
    const since = Date.now() - MINUTE, mail = frozen(one, [GOOD]), { ref } = await one.provider.send(mail, never) as { ref: string }, { draft } = mail;
    expect([await one.provider.findSent({ draft }, since, never), await one.provider.findSent({ draft, elsewhere: true }, since, never)]).toEqual([{ is: 'found', ref }, { is: 'absent' }]);
    const theirs = one.box.deliver({ place: 'sent', at: since + 1, headers: { 'X-Deft-Mail-Draft': draft } });
    expect(await one.provider.findSent({ draft, elsewhere: true }, since, never)).toEqual({ is: 'found', ref: theirs });
  });
  it('is found beside a mail that Google says nothing about. When it is not, nobody can tell', async () => {
    const mail = frozen(one, [GOOD]), since = Date.now() - MINUTE;
    for (let i = 0; i < 30; i++) one.box.deliver({ place: 'sent', messageId: `other${i}` });
    one.google.behaviour.sick.set(one.box.deliver({ place: 'sent', messageId: 'sick' }), 'all');
    expect(await one.provider.findSent(mail, since, never)).toEqual({ is: 'cannot-tell' });
    const { ref } = await one.provider.send(mail, never) as { ref: string };
    for (const what of [mail, { draft: mail.draft }]) expect(await one.provider.findSent(what, since, never)).toEqual({ is: 'found', ref });
    // When it says nothing about any mail, that is no answer.
    one.google.behaviour.mailsAway = true;
    one.box.deliver({ place: 'sent' });
    await expect(one.provider.findSent({ draft: 'another' }, since, never)).rejects.toMatchObject({ code: 'google-away' });
  });
  it('says that it can not tell when there is too much to look through, unless what it looked at reaches back to the time from which it could be sent', async () => {
    one.google.behaviour.counts = false;
    const now = Date.now();
    for (let i = 0; i < 205; i++) one.box.deliver({ place: 'sent', at: now - i * MINUTE });
    for (const [ago, is] of [[24 * 60, 'cannot-tell'], [3 * 60, 'cannot-tell'], [2 * 60, 'absent'], [0, 'absent']] as const) expect([ago, await one.provider.findSent({ draft: 'd' }, now - ago * MINUTE, never)]).toEqual([ago, { is }]);
  });
});

describe('drafts', () => {
  const write = (subject: string, draft = 'd-1') => new TextEncoder().encode(`Message-ID: <${draft}@studio.example>\r\nSubject: ${subject}\r\nX-Deft-Mail-Draft: ${draft}\r\n\r\nHello`), subject = (raw: Uint8Array) => headers(raw).get('subject');
  const there = () => [...one.box.drafts.values()].map((id) => subject(one.box.find(id)!.raw)).sort();
  const read = async (ref: string) => { const now = await one.provider.readDraft(ref, never); return [now?.ref, now && subject(now.raw)]; };
  it('stay one draft at Google, however often they are saved', async () => {
    let ref: string | null = null;
    for (const name of ['one', 'two', 'three']) ref = await one.provider.saveDraft(ref, write(name), never);
    expect(there()).toEqual(['three']);
    expect(await read(ref!)).toEqual([ref, 'three']);
    expect(await one.provider.findDraft('d-1', never)).toBe(ref);
    expect(await one.provider.findDraft('d-2', never)).toBeNull();
    expect([await one.provider.dropDraft(ref!, never), await one.provider.dropDraft(ref!, never)]).toEqual(['dropped', 'gone']);
    expect(there()).toEqual([]);
    expect(await one.provider.readDraft(ref!, never)).toBeNull();
    // It was deleted or sent there: whoever writes over it hears so, and nothing is made in its place.
    await expect(one.provider.saveDraft(ref, write('four'), never)).rejects.toMatchObject({ code: 'gone' });
    expect(there()).toEqual([]);
  });
  it('one that was changed in Gmail is found as changed, and written over only by somebody who names that version', async () => {
    const ref = await one.provider.saveDraft(null, write('mine'), never), [draft] = [...one.box.drafts.keys()];
    one.box.editDraft(draft!, (text) => text.replace('Subject: mine', 'Subject: theirs'));
    // Whoever names the one before has not seen it, also when it was read here since: it stays, and nothing is put beside it.
    const [now, words] = await read(ref);
    expect([now === ref, words]).toEqual([false, 'theirs']);
    await expect(one.provider.saveDraft(ref, write('mine too'), never)).rejects.toMatchObject({ code: 'gone' });
    expect([there(), await one.provider.dropDraft(ref, never)]).toEqual([['theirs'], 'changed']);
    const both = await one.provider.saveDraft(now!, write('both'), never);
    expect(there()).toEqual(['both']);
    // Gmail has left our mark out. Then it is the person's own, and is not deleted.
    one.box.editDraft(draft!, (text) => text.replace(/X-Deft-Mail-Draft: .*\r\n/, ''));
    await one.provider.dropDraft(both, never);
    expect(there()).toEqual(['both']);
  });
  it('one of which nobody heard that it was made is found, beside another one of the same name that is known, and nothing is written over that nobody has named', async () => {
    const known = await one.provider.saveDraft(null, write('split off'), never);
    one.google.behaviour.cut.push({ how: 'after', on: /^POST .*\/drafts$/ });
    await expect(one.provider.saveDraft(null, write('one'), never)).rejects.toMatchObject({ code: 'line' });
    expect(there()).toEqual(['one', 'split off']);
    const lost = await one.provider.findDraft('d-1', never, ['<d-1@studio.example>'], [known]);
    expect(await read(lost!)).toEqual([lost, 'one']);
    await one.provider.dropDraft(lost!, never);
    expect(await one.provider.findDraft('d-1', never, ['<d-1@studio.example>'], [known])).toBeNull();
    await one.provider.saveDraft(null, write('two'), never);
    expect(there()).toEqual(['split off', 'two']);
  });
  it('is found among thousands, by the names it can have, and else in the newest of them, for a small price', async () => {
    const raw = (id: string, of: string) => new TextEncoder().encode(`Message-ID: <${id}>\r\nSubject: ${of}\r\nX-Deft-Mail-Draft: ${of}\r\n\r\nHello`);
    const place = one.box.newDraft(raw('d-7@second.example', 'd-7'), Date.now());
    one.box.newDraft(raw('d-8@studio.example', 'd-8'), Date.now());
    for (let i = 0; i < 1500; i++) one.box.newDraft(new TextEncoder().encode(`Message-ID: <own${i}@far.example>\r\nSubject: Mine\r\n\r\nx`), Date.now());
    const late = one.box.newDraft(raw('new-name@far.example', 'd-9'), Date.now()), find = (draft: string, ids: string[] = []) => one.provider.findDraft(draft, never, ids);
    expect(await spent(async () => { expect(await find('d-7', ['<d-7@studio.example>', '<d-7@second.example>'])).toContain(place); })).toBeLessThan(60);
    // Another program has given it another name. It is one of the newest.
    expect(await find('d-9', ['<d-9@studio.example>'])).toContain(late);
    // What was read is not read again, also by a sign-in that is tried anew.
    expect(await spent(async () => { expect(await one.more().findDraft('d-8', never, [])).toBeNull(); })).toBeLessThan(10);
    expect(one.google.most.refused).toBe(0);
  });
  it('lies in the conversation it answers, also after a change, and all the same when that one is gone', async () => {
    const asked = one.box.deliver({ messageId: 'question' }), at = () => one.box.find([...one.box.drafts.values()][0]!)!.threadId, save = (before: string | null, thread: string | null) => one.provider.saveDraft(before, write('one'), never, thread);
    let ref = await save(null, decimal(asked));
    expect(at()).toBe(asked);
    ref = await save(ref, decimal(asked));
    expect([at(), one.box.drafts.size]).toEqual([asked, 1]);
    await save(ref, decimal('19b0000000fff000'));
    await one.provider.dropDraft(`draft:${[...one.box.drafts.keys()][0]}:${[...one.box.drafts.values()][0]}`, never);
    expect(one.box.drafts.size).toBe(0);
    await save(null, decimal('19b0000000fff000'));
    expect(one.box.drafts.size).toBe(1);
  });
  it('is taken away only when it is the version that is named, also after another one was read', async () => {
    const ref = await one.provider.saveDraft(null, write('mine'), never), [draft] = [...one.box.drafts.keys()];
    one.box.editDraft(draft!, (text) => text.replace('mine', 'theirs'));
    const [now] = await read(ref);
    expect([await one.provider.dropDraft(ref, never), there()]).toEqual(['changed', ['theirs']]);
    expect([await one.provider.dropDraft(now!, never), await one.provider.dropDraft(now!, never)]).toEqual(['dropped', 'gone']);
  });
  it.each(['after', 'middle'] as const)('is taken away also when the first answer to that is lost (%s): then it is gone, and nobody says that it was us', async (how) => {
    const ref = await one.provider.saveDraft(null, write('mine'), never);
    one.google.behaviour.cut.push({ how, on: /^DELETE / });
    expect([await one.provider.dropDraft(ref, never), there()]).toEqual(['gone', []]);
  });
  it('one that somebody sends in the moment in which it is taken away is gone, and not dropped by us', async () => {
    const ref = await one.provider.saveDraft(null, write('mine'), never);
    one.google.behaviour.meanwhile = (name) => { if (name === 'drafts.delete') for (const id of [...one.box.drafts.values()]) one.box.removeElsewhere(id); };
    expect([await one.provider.dropDraft(ref, never), there()]).toEqual(['gone', []]);
  });
  it('is neither written over nor taken away later by itself when Google is busy: somebody can have gone on with it by then', async () => {
    const ref = await one.provider.saveDraft(null, write('mine'), never), [draft] = [...one.box.drafts.keys()], busy = (on: RegExp) => { one.google.behaviour.say.push({ status: 429, reason: 'rateLimitExceeded', on }); };
    busy(/drafts\.update/);
    await expect(one.provider.saveDraft(ref, write('mine too'), never)).rejects.toBeInstanceOf(SlowDown);
    one.box.editDraft(draft!, (text) => text.replace('mine', 'theirs'));
    await expect(one.provider.saveDraft(ref, write('mine too'), never)).rejects.toMatchObject({ code: 'gone' });
    // To be taken away it is looked at again first, each time.
    const [now] = await read(ref);
    busy(/drafts\.delete/);
    one.google.behaviour.meanwhile = (name) => { if (name !== 'drafts.delete') return; one.google.behaviour.meanwhile = null; one.box.editDraft(draft!, (text) => text.replace('theirs', 'theirs too')); };
    expect([await one.provider.dropDraft(now!, never), there()]).toEqual(['changed', ['theirs too']]);
    const [last] = await read(ref);
    busy(/drafts\.delete/);
    expect([await one.provider.dropDraft(last!, never), there()]).toEqual(['dropped', []]);
  });
  it('is not taken away after a new sign-in when somebody has gone on with it in that time', async () => {
    const ref = await one.provider.saveDraft(null, write('mine'), never), [draft] = [...one.box.drafts.keys()];
    one.google.behaviour.slowRenewMs = 80;
    one.google.behaviour.meanwhile = (name) => { if (name !== 'drafts.get') return; one.google.behaviour.meanwhile = null; one.google.old(); setTimeout(() => { one.box.editDraft(draft!, (text) => text.replace('mine', 'theirs')); }, 30); };
    expect([await one.provider.dropDraft(ref, never), there()]).toEqual(['changed', ['theirs']]);
  });
  it('that Google does not take is surely not there. After a lost answer, or when Google was not well, nobody knows', async () => {
    const put = () => one.provider.saveDraft(null, write('one'), never).then(() => 'put', isNothingPut), said: unknown[] = [];
    for (const status of [400, 408, 503]) { one.google.behaviour.say.push({ status, on: /drafts\.create/ }); said.push(await put()); }
    expect([said, there()]).toEqual([[true, false, false], []]);
    one.google.behaviour.cut.push({ how: 'after', on: /^POST .*\/drafts$/ });
    expect([await put(), there()]).toEqual([false, ['one']]);
  });
  it('is found beside others that Google says nothing about. When it is the one itself, nobody says that there is none', async () => {
    const ref = await one.provider.saveDraft(null, write('mine', 'd-1'), never), sick = one.box.drafts.get(one.box.newDraft(write('sick', 'd-2'), Date.now()))!;
    one.google.behaviour.sick.set(sick, 'all');
    expect([await one.more().findDraft('d-1', never, []), await one.more().findDraft('d-3', never, ['<d-3@studio.example>'])]).toEqual([ref, null]);
    await expect(one.more().findDraft('d-2', never, ['<d-2@studio.example>'])).rejects.toBeInstanceOf(NotNow);
    // Google says nothing about any mail: that is no answer about one of them.
    one.box.newDraft(write('new', 'd-4'), Date.now());
    one.google.behaviour.mailsAway = true;
    await expect(one.provider.findDraft('d-4', never, [])).rejects.toMatchObject({ code: 'google-away' });
  });
  it('the newest of two is found', async () => {
    one.box.newDraft(write('new'), Date.now()); one.box.newDraft(write('old'), Date.now() - DAY);
    expect((await read((await one.provider.findDraft('d-1', never))!))[1]).toBe('new');
  });
});

describe('search', () => {
  it('understands every word that the help of the page names, in the words of Gmail', async () => {
    const clients = one.box.makeLabel('Good clients'), nested = one.box.makeLabel('Work/Plans'), at = (day: string) => Date.parse(`${day}T12:00:00Z`), low = new Map<string, string>();
    const put = (name: string, mail: Parameters<typeof one.box.deliver>[0]) => low.set(one.box.deliver({ unread: false, at: at('2026-06-01'), ...mail }), name);
    put('amara', { from: { name: 'Amara Osei', email: 'amara@northwind.example' }, subject: 'Hello', text: 'the spring plan is here' });
    put('felix', { to: [{ name: 'Felix', email: 'felix@northwind.example' }], subject: 'Invoice 12', unread: true, at: at('2026-12-20') });
    put('file', { subject: 'A file', raw: new TextEncoder().encode('Subject: A file\r\nContent-Disposition: attachment; filename=a.pdf\r\n\r\nx'), starred: true });
    put('archive', { subject: 'Old draft plan of spring', place: 'archive', labels: [clients] });
    put('bin', { subject: 'Thrown away', place: 'bin', labels: [nested] });
    one.box.deliver({ draft: true, subject: 'Invoice of mine' });
    const find = async (query: string) => (await one.provider.search(query, 50, never)).map((ref) => low.get(ref)).sort();
    for (const [query, found] of Object.entries({
      'from:amara': ['amara'], 'to:felix': ['felix'], 'subject:invoice': ['felix'], 'has:file': ['file'], 'is:unread': ['felix'], 'is:starred': ['file'], 'in:archive': ['archive'], 'in:bin': ['bin'], 'before:2026-12-01': ['amara', 'archive', 'bin', 'file'], 'after:2026-12-01': ['felix'],
      '"spring plan"': ['amara'], 'spring -draft': ['amara'], 'spring plan': ['amara', 'archive'], 'label:"good clients"': ['archive'], 'in:plans': ['bin'], '-label:"Good clients" plan': ['amara'], 'label:nothing plan': [], '-is:unread subject:invoice': [], '   ': [],
    })) expect(await find(query), query).toEqual(found);
    const now = Date.parse('2026-12-25T00:00:00Z');
    expect(await one.more({ meter: new Meter({ ...clock, now: () => now }) }).search('newer_than:2w', 50, never)).toHaveLength(1);
    expect(await one.provider.search('plan', 1, never)).toHaveLength(1);
  });
});
