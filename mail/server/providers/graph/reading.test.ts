/** Reading: what comes first, what is large or sick, what has moved, and how much is asked for. */
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { RemoteChange, RemoteMessage } from '../provider.ts';
import { NotNow, SignedOut } from '../provider.ts';
import { AT_ONCE } from '../../../test/fake-microsoft/index.ts';
import type { GraphProvider } from './provider.ts';
import { PATIENCE } from './reading.ts';
import { Hours } from '../gmail/test/world.ts';
import { Meter } from './meter.ts';
import { desk, never, quick, type Desk } from './test/world.ts';

const MB = 1024 * 1024, MINUTE = 60_000, DAY = 86_400_000;
let it: Desk;
beforeEach(async () => { it = await desk(); });
afterEach(async () => { PATIENCE.ms = 1500; await it.close(); });

const subject = (one: RemoteMessage) => /^subject: *(.*)$/im.exec(Buffer.from(one.raw ?? one.headers!).toString('utf8'))?.[1]?.trim() ?? '';
async function all(provider: GraphProvider = it.provider, limit = 50) { const got: RemoteMessage[] = [], later: string[] = []; let cursor: string | null = null, pages = 0; do { const page = await provider.page(cursor, limit, never); got.push(...page.messages); later.push(...page.later); cursor = page.cursor; pages++; } while (cursor); return { got, later, pages }; }
async function since(state: string, provider: GraphProvider = it.provider) { const changes: RemoteChange[] = [], later: string[] = []; let lost = false, labels: true | undefined; for (let more = true; more;) { const next = await provider.changes(state, never); labels = next.labels; changes.push(...next.changes); later.push(...next.later); lost ||= next.lost; ({ state, more } = next); } return { changes, state, later, lost, labels }; }
const start = async (provider: GraphProvider = it.provider) => (await provider.changes(null, never)).state;
const about = (changes: RemoteChange[], ref: string) => changes.filter((one) => (one.is === 'new' ? one.message.ref : one.ref) === ref);
const count = (name: string) => it.box.calls.filter((one) => one.name === name).length;

describe('the mailbox', () => {
  test('from the newest backwards over all folders, each mail once, without drafts and what nobody sees', async () => {
    const work = it.box.makeFolder('Work'), deep = it.box.makeFolder('Deep', work), at = Date.now(), folders = [undefined, work, deep];
    for (let i = 0; i < 30; i++) it.box.deliver({ subject: `Mail ${i}`, at: at - i * MINUTE, ...(folders[i % 3] ? { folder: folders[i % 3]! } : {}) });
    it.box.deliver({ subject: 'Not finished', draft: true }); it.box.deliver({ subject: 'A chat', folder: it.box.known('conversationhistory') });
    it.box.removeElsewhere(it.box.deliver({ subject: 'Deleted' }));
    const { got } = await all(it.provider, 7);
    expect(got.map(subject)).toEqual(Array.from({ length: 30 }, (_, i) => `Mail ${i}`));
    expect(got.slice(0, 3).map(({ place, labels }) => ({ place, labels }))).toEqual([{ place: 'inbox', labels: [] }, { place: 'archive', labels: [work] }, { place: 'archive', labels: [deep] }]);
    expect((await it.provider.check(never)).labels).toEqual([{ ref: work, name: 'Work', color: null }, { ref: deep, name: 'Work/Deep', color: null }]);
  });
  test('what lies in a folder that was thrown away is in the bin', async () => {
    const work = it.box.makeFolder('Work'), deep = it.box.makeFolder('Deep', work);
    it.box.deliver({ subject: 'In it', folder: deep }); it.box.moveFolder(work, it.box.known('deleteditems'));
    expect((await all()).got).toMatchObject([{ place: 'bin', labels: [] }]);
    expect((await it.provider.check(never)).labels).toEqual([]);
  });
  test('a folder in the bin goes away while everything is listed: what lies beside it in the bin stays', async () => {
    const bin = it.box.known('deleteditems'), deep = it.box.makeFolder('Old', bin);
    it.box.deliver({ subject: 'Beside it', folder: bin }); it.box.deliver({ subject: 'In it', folder: deep });
    let lists = 0;
    // Its list comes last.
    it.microsoft.behaviour.meanwhile = (name) => { if (name === 'messages.delta' && ++lists === 6) it.box.dropFolder(deep); };
    expect((await all()).got.map(subject)).toEqual(['Beside it']);
    expect(lists).toBeGreaterThanOrEqual(6);
  });
  test('of a large mailbox the newest are there before the list of everything is, and new mail does not wait for it either', async () => {
    PATIENCE.ms = 0;
    it.microsoft.behaviour.page = 20;
    for (let i = 0; i < 60; i++) it.box.deliver({ subject: `Mail ${i}`, at: Date.now() - (i + 1) * MINUTE });
    const state = await start(), first = await it.provider.page(null, 20, never);
    expect(first.messages.map(subject)).toEqual(Array.from({ length: 20 }, (_, i) => `Mail ${i}`));
    expect(first.total).toBe(60);
    // Between two pages: one is read, one goes, one comes.
    const [read, gone] = [first.messages[3]!.ref, first.messages[4]!.ref];
    it.box.elsewhere(read, { unread: false }); it.box.destroy(gone); it.box.deliver({ subject: 'Just now' });
    const { changes, state: next } = await since(state);
    expect(changes.flatMap((one) => (one.is === 'new' ? [subject(one.message)] : []))).toEqual(['Just now']);
    expect(about(changes, read)).toMatchObject([{ is: 'changed', unread: false }]);
    expect(about(changes, gone)).toMatchObject([{ is: 'gone' }]);
    const rest: string[] = [];
    for (let { cursor } = first; cursor;) { const page = await it.provider.page(cursor, 20, never); rest.push(...page.messages.map(subject)); ({ cursor } = page); }
    expect(rest).toEqual(Array.from({ length: 40 }, (_, i) => `Mail ${i + 20}`));
    expect((await since(next)).changes).toEqual([]);
  });
  test('an answer that was not written down is given once more', async () => {
    for (let i = 0; i < 12; i++) it.box.deliver({ subject: `Mail ${i}`, at: Date.now() - (i + 1) * MINUTE });
    const state = await start(), first = await it.provider.page(null, 5, never), second = await it.provider.page(first.cursor, 5, never);
    expect((await it.provider.page(first.cursor, 5, never)).messages.map(subject)).toEqual(second.messages.map(subject));
    it.box.deliver({ subject: 'New' });
    for (let i = 0; i < 2; i++) expect((await it.provider.changes(state, never)).changes).toMatchObject([{ is: 'new', message: { raw: expect.anything() } }]);
  });
  test('another reader goes on where the first one was, whatever came and went meanwhile', async () => {
    const refs = Array.from({ length: 30 }, (_, i) => it.box.deliver({ subject: `Mail ${i}`, at: Date.now() - (i + 1) * MINUTE }));
    const state = await start(), first = await it.provider.page(null, 10, never), other = it.more(), got = [...first.messages.map(subject)];
    it.box.deliver({ subject: 'New' }); it.box.destroy(refs[5]!); it.box.elsewhere(refs[20]!, { place: 'archive' });
    for (let { cursor } = first; cursor;) { const page = await other.page(cursor, 10, never); got.push(...page.messages.map(subject)); ({ cursor } = page); }
    expect(got).toEqual(Array.from({ length: 30 }, (_, i) => `Mail ${i}`));
    const { changes, lost } = await since(state, other);
    expect(lost).toBe(false);
    expect(changes.flatMap((one) => (one.is === 'new' ? [subject(one.message)] : []))).toEqual(expect.arrayContaining(['New']));
    expect(about(changes, refs[5]!)).toMatchObject([{ is: 'gone' }]);
  });
});

describe('what is large, and what does not come', () => {
  beforeEach(async () => { await it.close(); it = await quick(); });
  const big = (name: string, size: number, at = Date.now()) => it.box.deliver({ raw: new Uint8Array(Buffer.concat([Buffer.from(`Message-ID: <${name}@x.example>\r\nFrom: ines@northwind.example\r\nTo: ${it.email}\r\nSubject: ${name}\r\nDate: Fri, 25 Dec 2026 10:00:00 +0000\r\n\r\n`), Buffer.alloc(size, 97)])), at });
  test('a large one comes with its head and its size, and whole when it is asked for alone', async () => {
    const ref = big('large', 7 * MB);
    const [one] = (await all()).got;
    expect(one).toMatchObject({ raw: null, size: expect.any(Number) });
    expect(one!.size).toBeGreaterThan(7 * MB);
    expect(subject(one!)).toBe('large');
    expect(one!.notNow).toBeUndefined();
    expect((await it.provider.get([ref], never))[0]!.raw!.length).toBeGreaterThan(7 * MB);
  });
  test('many of them do not fill the memory: a page ends before that', async () => {
    for (let i = 0; i < 9; i++) big(`five ${i}`, 5 * MB, Date.now() - i * MINUTE);
    const { got, pages } = await all();
    expect(got.map(subject)).toEqual(Array.from({ length: 9 }, (_, i) => `five ${i}`));
    expect(pages).toBeGreaterThan(1);
  });
  test('one that can not be fetched comes with its head and stops nobody; one of which nothing is said waits', async () => {
    const [text, silent] = ['No text', 'Silent'].map((name, i) => it.box.deliver({ subject: name, at: Date.now() - i * MINUTE }));
    it.box.deliver({ subject: 'Well', at: Date.now() - DAY });
    it.microsoft.behaviour.sick.set(text!, 'raw').set(silent!, 'all');
    const { got, later } = await all();
    expect(got.map((one) => [subject(one), one.raw !== null, one.notNow !== undefined])).toEqual([['No text', false, true], ['Well', true, false]]);
    expect(later).toEqual([silent]);
    const some = new Set<string>();
    expect(await it.provider.get([silent!, text!], never, some)).toHaveLength(1);
    expect([...some]).toEqual([silent]);
    await expect(it.provider.get([silent!], never)).rejects.toBeInstanceOf(NotNow);
    await expect(it.provider.raw(silent!, never)).rejects.toBeInstanceOf(NotNow);
  });
  test('when nothing is said about any mail nobody gets any further', async () => {
    for (let i = 0; i < 5; i++) it.box.deliver({ subject: `Mail ${i}` });
    it.microsoft.behaviour.mailsAway = true;
    await expect(it.provider.page(null, 5, never)).rejects.toThrow();
    it.microsoft.behaviour.mailsAway = false;
    expect((await all()).got).toHaveLength(5);
  });
});

describe('what has changed', () => {
  test('a mail that moves is told once, where it is now, whichever folder says so', async () => {
    const work = it.box.makeFolder('Work'), ref = it.box.deliver({ subject: 'Moves' }), state = await start();
    await all();
    it.box.elsewhere(ref, { addLabels: [work] });
    const one = await since(state);
    expect(one.changes).toMatchObject([{ is: 'changed', ref, place: 'archive', labels: [work] }]);
    it.box.elsewhere(ref, { place: 'spam' }); it.box.elsewhere(ref, { place: 'inbox', unread: false });
    expect((await since(one.state)).changes).toMatchObject([{ is: 'changed', ref, place: 'inbox', labels: [], unread: false }]);
  });
  test('it goes into a folder that is newer than anything we know, and that folder goes too', async () => {
    const ref = it.box.deliver({ subject: 'Moves' }), state = await start();
    await all();
    const fresh = it.box.makeFolder('Fresh');
    it.box.elsewhere(ref, { addLabels: [fresh] });
    const one = await since(state);
    expect(about(one.changes, ref)).toMatchObject([{ is: 'changed', labels: [fresh] }]);
    it.box.dropFolder(fresh);
    const two = await since(one.state);
    expect(two.lost, 'nobody says what was in it, so everything is compared').toBe(true);
    expect((await since(two.state)).lost).toBe(false);
  });
  test('a folder is thrown away with all that is in it, and comes back', async () => {
    const work = it.box.makeFolder('Work'), refs = Array.from({ length: 3 }, (_, i) => it.box.deliver({ subject: `Work ${i}`, folder: work, at: Date.now() - DAY })), state = await start();
    await all();
    it.box.moveFolder(work, it.box.known('deleteditems'));
    const one = await since(state);
    for (const ref of refs) expect(about(one.changes, ref)).toMatchObject([{ is: 'changed', place: 'bin', labels: [] }]);
    it.box.moveFolder(work, it.box.root); it.box.renameFolder(work, 'Works');
    const two = await since(one.state);
    for (const ref of refs) expect(about(two.changes, ref)).toMatchObject([{ is: 'changed', place: 'archive', labels: [work] }]);
    expect(await it.provider.labels(never)).toEqual([{ ref: work, name: 'Works', color: null }]);
  });
  test.each<[string, (work: string) => void]>([
    ['gets another name', (work) => it.box.renameFolder(work, 'Works')], ['goes into another one', (work) => it.box.moveFolder(work, it.box.makeFolder('Above'))],
    ['is new, and empty', () => { it.box.makeFolder('New'); }], ['goes for good, and nothing was in it', (work) => it.box.dropFolder(work)],
  ])('a folder %s: with the next look the folders are asked for again, once', async (_, change) => {
    const work = it.box.makeFolder('Work');
    await it.provider.labels(never);
    let { state } = await since(await start());
    const same = await since(state);
    expect(same.labels).toBeUndefined();
    change(work);
    const one = await since(same.state);
    // Until somebody has asked, it is said each time: the one who heard it may have ended before.
    const two = one.lost ? one : await since(one.state);
    expect([one.labels, two.labels]).toEqual([true, true]);
    ({ state } = two);
    await it.provider.labels(never);
    if (!two.lost) expect((await since(state)).labels).toBeUndefined();
  });
  test.each([['goes', true], ['one of its mails goes', false]])('a folder is thrown away, and %s for good before anybody has come to it: so does its mail', async (_, whole) => {
    const work = it.box.makeFolder('Work'), ref = it.box.deliver({ subject: 'Filed', folder: work, at: Date.now() - DAY }), began = await start();
    await all();
    const { state } = await since(began);
    // As much new mail as is worked off in one look, and the inbox goes first.
    for (let i = 0; i < 100; i++) it.box.deliver({ subject: `New ${i}` });
    it.box.moveFolder(work, it.box.known('deleteditems'));
    const one = await it.provider.changes(state, never);
    expect([one.lost, one.more, about(one.changes, ref)]).toEqual([false, true, []]);
    if (whole) it.box.dropFolder(work); else it.box.destroy(ref);
    const two = await since(one.state!);
    expect(two.lost || about(two.changes, ref).some((it) => it.is === 'gone')).toBe(true);
  });
  test('a folder is thrown away, and one of its mails goes for good before the next look: that one is gone, the other lies in the bin', async () => {
    const work = it.box.makeFolder('Work'), refs = ['One', 'Two'].map((name) => it.box.deliver({ subject: name, folder: work, at: Date.now() - DAY })), began = await start();
    await all();
    const { state } = await since(began);
    it.box.moveFolder(work, it.box.known('deleteditems'));
    it.box.destroy(refs[0]!);
    const next = await since(state);
    expect(next.lost ? 'compared' : [about(next.changes, refs[0]!), about(next.changes, refs[1]!)]).toMatchObject([[{ is: 'gone' }], [{ is: 'changed', place: 'bin' }]]);
  });
  test('a folder lies in the bin for the moment in which the folders are asked for, and is back before the next look', async () => {
    const work = it.box.makeFolder('Work');
    it.box.deliver({ folder: work });
    await it.provider.labels(never);
    const { state } = await since(await start());
    it.box.moveFolder(work, it.box.known('deleteditems'));
    expect(await it.provider.labels(never)).toEqual([]);
    it.box.moveFolder(work, it.box.root);
    expect((await since(state)).labels).toBe(true);
  });
  test('deleted for good and brought back: it comes as a mail again, with its head', async () => {
    const ref = it.box.deliver({ subject: 'Back again', at: Date.now() - 9 * DAY }), state = await start();
    await all();
    it.box.removeElsewhere(ref);
    const one = await since(state);
    expect(one.changes).toEqual([{ is: 'gone', ref }]);
    it.box.restore(ref);
    const [back] = (await since(one.state)).changes;
    expect(back).toMatchObject({ is: 'new', message: { ref, place: 'inbox' } });
    expect(subject((back as { message: RemoteMessage }).message)).toBe('Back again');
  });
  test('a draft is no mail until it is sent', async () => {
    const state = await start(), id = it.box.deliver({ subject: 'Not yet', draft: true });
    const one = await since(state);
    expect(one.changes.filter((change) => change.is !== 'gone')).toEqual([]);
    await it.box.sendElsewhere(id);
    expect((await since(one.state)).changes).toMatchObject([{ is: 'new', message: { ref: id, place: 'sent' } }]);
  });
  test('Microsoft says only what is different: the rest is asked for', async () => {
    it.microsoft.behaviour.tellsLittle = true;
    const ref = it.box.deliver({ subject: 'Read me', starred: true }), state = await start();
    await all();
    it.box.elsewhere(ref, { unread: false });
    expect((await since(state)).changes).toMatchObject([{ is: 'changed', ref, place: 'inbox', unread: false, starred: true }]);
  });
  test('one lost point, and everything is compared once; what comes after it is told as ever', async () => {
    const ref = it.box.deliver({ subject: 'Stays' }), state = await start();
    it.box.loseState();
    const one = await it.provider.changes(state, never);
    expect(one).toMatchObject({ lost: true, changes: [] });
    const there: string[] = [];
    for await (const some of it.provider.all(never)) there.push(...some.map((each) => each.ref));
    expect(there).toEqual([ref]);
    it.box.deliver({ subject: 'After' });
    const two = await since(one.state);
    expect(two.lost).toBe(false);
    expect(two.changes).toMatchObject([{ is: 'new' }]);
  });
  test('the next page of the changes fails: nothing was given, and all of it comes once more', async () => {
    const state = await start();
    for (let i = 0; i < 5; i++) it.box.deliver({ subject: `New ${i}` });
    it.microsoft.behaviour.away = true;
    await expect(it.provider.changes(state, never)).rejects.toThrow();
    it.microsoft.behaviour.away = false;
    expect((await since(state)).changes).toHaveLength(5);
  });
});

describe('how much is asked', () => {
  test('never more than four questions at the same time, and none is refused', async () => {
    it.microsoft.behaviour.slowMs = 3;
    for (let i = 0; i < 60; i++) it.box.deliver({ subject: `Mail ${i}`, at: Date.now() - i * MINUTE });
    const state = await start(), refs = it.box.mails().map((one) => one.ref);
    await Promise.all([all(), it.provider.get(refs.slice(0, 20), never, new Set()), it.provider.apply(refs.slice(0, 30), { unread: false, starred: true }, never), it.provider.changes(state, never)]);
    expect(it.microsoft.most).toEqual({ atOnce: AT_ONCE, refused: 0 });
  });
  test('a quiet look at a mailbox with few folders costs one question for each of them and one for the list', async () => {
    it.box.makeFolder('Work');
    const state = await start();
    it.box.calls.length = 0;
    expect((await since(state)).changes).toEqual([]);
    expect(count('folders.list')).toBe(1);
    expect(it.box.calls.length).toBeLessThanOrEqual(8);
  });
  test('with a hundred folders the one with new mail is asked at once, and in a few looks all of them were', async () => {
    const folders = Array.from({ length: 100 }, (_, i) => it.box.makeFolder(`Folder ${i}`));
    let state = await start();
    ({ state } = await since(state));
    it.box.calls.length = 0;
    const ref = it.box.deliver({ subject: 'Filed by a rule', folder: folders[77]! }), one = await since(state);
    expect(one.changes).toMatchObject([{ is: 'new', message: { ref } }]);
    expect(count('messages.delta')).toBeLessThanOrEqual(20);
    // Only the flag changes no number. It has its turn.
    await all();
    it.box.elsewhere(ref, { starred: true });
    ({ state } = one);
    let looks = 0;
    for (let found = false; !found && looks < 12; looks++) { const next = await since(state); ({ state } = next); found = about(next.changes, ref).length > 0; }
    expect(looks).toBeLessThan(12);
  });
  test('asked to slow down in the middle, it waits as long as it is told and goes on', async () => {
    await it.close();
    it = await quick();
    for (let i = 0; i < 10; i++) it.box.deliver({ subject: `Mail ${i}`, at: Date.now() - i * MINUTE });
    it.microsoft.behaviour.say.push({ status: 429, headers: { 'Retry-After': '7' }, on: /messages\.value/ }, { status: 503, headers: { 'Retry-After': '3' }, on: /messages\.value/ });
    expect((await all()).got).toHaveLength(10);
  });
  test('a day without a number to count from is counted from now', async () => {
    it.microsoft.behaviour.say.push({ status: 429, headers: { 'Retry-After': new Date(Date.now() + 10 * MINUTE).toUTCString(), Date: '' } });
    const { waitMs } = await it.provider.check(never).then(() => ({ waitMs: 0 }), (error: { waitMs: number }) => error);
    expect(waitMs).toBeGreaterThan(9 * MINUTE); expect(waitMs).toBeLessThanOrEqual(10 * MINUTE);
  });
  test('a mailbox that fills never stands still for long, and there is always room for a person', async () => {
    let running = 0;
    const time = new Hours(() => false), meter = new Meter(time), went: number[] = [], COUNT = 25_000;
    try {
      let left = COUNT, longest = 0;
      const fill = async () => { while (left-- > 0) { const asked = time.at; await meter.turn('fill', never, async () => { expect(++running).toBeLessThanOrEqual(3); longest = Math.max(longest, time.at - asked); went.push(time.at); await new Promise<void>((done) => { time.after(80, done); }); running--; }); } };
      await Promise.all([fill(), fill(), fill()]);
      expect(longest).toBeLessThan(10_000);
      for (let i = 9000; i < COUNT; i += 100) expect(went[i]! - went[i - 9000]!).toBeGreaterThanOrEqual(10 * MINUTE);
      // More than 11 in a second, where Microsoft lets nobody have more than 16.
      expect((went.at(-1)! - went[0]!) / 1000).toBeLessThan(COUNT / 11);
    } finally { time.stop(); }
  });
  test('when persons have used up what is left, filling does not wait in here for minutes: it hears how long it is, and a person still goes', async () => {
    const time = new Hours(() => false), meter = new Meter(time), now = async () => {};
    try {
      for (let i = 0; i < 9000; i++) await meter.turn('person', never, now);
      await expect(meter.turn('fill', never, now)).rejects.toMatchObject({ waitMs: expect.toSatisfy((ms: number) => ms > 9 * MINUTE && ms <= 10 * MINUTE + 1000) });
      await meter.turn('person', never, now);
    } finally { time.stop(); }
  });
  test('a long pause is said to whoever asks, and nobody asks again before it is over', async () => {
    it.microsoft.behaviour.say.push({ status: 429, headers: { 'Retry-After': '600' } });
    await expect(it.provider.check(never)).rejects.toMatchObject({ waitMs: 600_000 });
    expect(it.provider.rests).toBeGreaterThan(590_000);
    const asked = it.box.calls.length;
    await expect(it.provider.page(null, 5, never)).rejects.toThrow('wait');
    expect(it.box.calls.length).toBe(asked);
  });
  test('a pause of hours is as long as Microsoft says', async () => {
    it.microsoft.behaviour.say.push({ status: 429, headers: { 'Retry-After': '7200' } });
    await expect(it.provider.check(never)).rejects.toMatchObject({ waitMs: 7_200_000 });
  });
  test('whoever waits for a place hears of a pause too: nothing more is asked', async () => {
    const refs = Array.from({ length: 5 }, (_, i) => it.box.deliver({ subject: `Mail ${i}` }));
    await it.provider.check(never);
    const before = it.box.calls.length;
    Object.assign(it.microsoft.behaviour, { slowMs: 60, say: Array.from({ length: 4 }, () => ({ status: 429, headers: { 'Retry-After': '600' } })) });
    expect(await Promise.all(refs.map((ref) => it.provider.raw(ref, never).then(() => 'came', (error: { waitMs?: number }) => (error.waitMs ?? 0) > 590_000)))).toEqual([true, true, true, true, true]);
    expect(it.box.calls.length - before).toBe(AT_ONCE);
  });
  test('the page where one signs in asks to wait: it is not asked again before that is over', async () => {
    it.microsoft.behaviour.renew.push({ status: 429, error: 'temporarily_unavailable' });
    const asked = () => it.microsoft.heard.filter((one) => one.path.endsWith('/token')).length;
    await expect(it.provider.check(never)).rejects.toMatchObject({ waitMs: 60_000 });
    await expect(it.provider.check(never)).rejects.toThrow('wait');
    expect(asked()).toBe(1);
  });
  test('the sign-in is over: every question says so', async () => {
    const state = await start();
    it.microsoft.takeAway(it.email);
    await expect(it.provider.changes(state, never)).rejects.toBeInstanceOf(SignedOut);
  });
});

describe('what a person does', () => {
  test('mail in a folder is out of the inbox already; out of its folder it goes into the inbox', async () => {
    const work = it.box.makeFolder('Work'), ref = it.box.deliver({ folder: work }), now = () => it.box.mails()[0]!;
    expect(await it.provider.apply([ref], { place: 'archive' }, never)).toEqual([{ ref, newRef: null, ok: true, text: null, place: 'archive', labels: [work] }]);
    expect(await it.provider.apply([ref], { removeLabels: ['another folder='] }, never)).toEqual([{ ref, newRef: null, ok: true, text: null, place: 'archive', labels: [work] }]);
    expect(now()).toMatchObject({ labels: [work] });
    expect(await it.provider.apply([ref], { removeLabels: [work] }, never)).toEqual([{ ref, newRef: null, ok: true, text: null }]);
    expect(now()).toMatchObject({ place: 'inbox', labels: [] });
    await it.provider.apply([ref], { addLabels: [work], starred: true, unread: false }, never);
    expect(now()).toMatchObject({ place: 'archive', labels: [work], starred: true, unread: false });
    expect(await it.provider.apply([ref], { addLabels: ['no such folder='] }, never)).toMatchObject([{ ok: false, text: 'This folder is not there any more.' }]);
  });
  test('the answer to a move is lost: it is looked where the mail is, and it is moved once', async () => {
    const ref = it.box.deliver({ subject: 'Moves' });
    it.microsoft.behaviour.cut.push({ how: 'after', on: /\/move$/ });
    expect(await it.provider.apply([ref], { place: 'bin' }, never)).toMatchObject([{ ok: true }]);
    expect(count('messages.move')).toBe(1);
    expect(it.box.mails()).toMatchObject([{ place: 'bin' }]);
  });
  test('a mailbox without an archive gets one', async () => {
    await it.close();
    it = await desk({ archive: false });
    const ref = it.box.deliver({ subject: 'Away' });
    expect(await it.provider.apply([ref], { place: 'archive' }, never)).toMatchObject([{ ok: true }]);
    const [one] = (await all()).got;
    expect(one).toMatchObject({ place: 'archive', labels: [] });
    expect((await it.provider.check(never)).labels).toEqual([]);
  });
  test('folders: made in others, renamed, put into another place, and only deleted when nothing is in them', async () => {
    const work = await it.provider.makeLabel('Work/Clients/North', never), names = async () => (await it.provider.check(never)).labels.map((one) => one.name).sort();
    expect(work.name).toBe('Work/Clients/North');
    expect(await names()).toEqual(['Work', 'Work/Clients', 'Work/Clients/North']);
    await expect(it.provider.makeLabel('work/clients', never)).rejects.toMatchObject({ code: 'taken' });
    expect(await it.provider.renameLabel(work.ref, 'North/2026', never)).toEqual({ ref: work.ref, name: 'North/2026' });
    expect(await names()).toEqual(['North', 'North/2026', 'Work', 'Work/Clients']);
    const ref = it.box.deliver({ folder: work.ref });
    expect(await it.provider.dropLabel(work.ref, never)).toMatchObject({ ok: false, text: expect.stringContaining('a mail in this folder') });
    expect(await it.provider.dropLabel(it.box.mails().length ? (await it.provider.check(never)).labels.find((one) => one.name === 'North')!.ref : '', never)).toMatchObject({ ok: false, text: expect.stringContaining('other folders') });
    it.box.destroy(ref);
    expect(await it.provider.dropLabel(work.ref, never)).toEqual({ ok: true });
    expect(await names()).toEqual(['North', 'Work', 'Work/Clients']);
    // Once more with the same name, of which one lies in the bin by now.
    const again = await it.provider.makeLabel('North/2026', never);
    expect(await it.provider.dropLabel(again.ref, never)).toEqual({ ok: true });
    expect(await names()).toEqual(['North', 'Work', 'Work/Clients']);
  });
  test('a folder goes into another one where its old name is taken, under a new name', async () => {
    const work = await it.provider.makeLabel('Work', never);
    await it.provider.makeLabel('Clients/Work', never);
    expect(await it.provider.renameLabel(work.ref, 'Clients/Partners', never)).toEqual({ ref: work.ref, name: 'Clients/Partners' });
  });
  test.each([['', false], [', also when one of that name is in there already', true]])('a mail that comes into a folder in the moment in which that is deleted lies in the bin with it%s', async (_, other) => {
    const work = await it.provider.makeLabel('Work', never);
    if (other) it.box.makeFolder('Work', it.box.known('deleteditems'));
    let ref = '';
    it.microsoft.behaviour.meanwhile = (name) => { if (/^folders\.(move|delete)$/.test(name)) ref ||= it.box.deliver({ subject: 'Just now', folder: work.ref }); };
    expect(await it.provider.dropLabel(work.ref, never)).toEqual({ ok: true });
    expect(it.box.mails()).toMatchObject([{ ref, place: 'bin' }]);
  });
  test('a folder that was thrown away in Outlook takes no more mail', async () => {
    const work = await it.provider.makeLabel('Work', never), ref = it.box.deliver({ subject: 'Waits' });
    it.box.moveFolder(work.ref, it.box.known('deleteditems'));
    expect(await it.provider.apply([ref], { place: 'archive', addLabels: [work.ref] }, never)).toMatchObject([{ ok: false, text: 'This folder is not there any more.' }]);
    expect(it.box.mails()).toMatchObject([{ ref, place: 'inbox' }]);
  });
});

test('search: words, people, times, marks and places, the newest first', async () => {
  const work = it.box.makeFolder('Work'), at = Date.now(), put = (subject: string, more: object = {}) => it.box.deliver({ subject, text: 'plain', at: at - DAY, ...more });
  const paper = put('Which paper?', { text: 'The grey one', at: at - 3 * DAY, unread: false }), mine = put('Re: Which paper?', { place: 'sent', from: { name: 'Maya', email: it.email }, at: at - 2 * DAY }), filed = put('Papers of the year', { folder: work, starred: true }), old = put('Old paper', { at: at - 400 * DAY, place: 'bin' }), junk = put('Win', { from: { name: '', email: 'win@bad.example' }, place: 'spam' });
  it.box.deliver({ subject: 'paper not finished', draft: true });
  const find = (query: string, limit = 50) => it.provider.search(query, limit, never);
  expect(await find('paper')).toEqual([filed, mine, paper, old]);
  expect(await find('paper', 2)).toEqual([filed, mine]);
  expect(await find('"which paper"')).toEqual([mine, paper]);
  expect(await find('from:me paper')).toEqual([mine]);
  expect(await find('from:win@bad.example')).toEqual([junk]);
  expect(await find('paper -subject:which')).toEqual([filed, old]);
  expect(await find('paper is:read')).toEqual([mine, paper]);
  expect(await find('is:starred')).toEqual([filed]);
  expect(await find('is:unread in:spam')).toEqual([junk]);
  expect(await find('in:bin')).toEqual([old]);
  expect(await find('label:work')).toEqual([filed]);
  expect(await find('label:nowhere paper')).toEqual([]);
  expect(await find('paper newer_than:10d older_than:36h')).toEqual([mine, paper]);
  expect(await find('newer_than:36h -in:spam')).toEqual([filed]);
  expect(await find('in:anywhere')).toEqual([]);
  const both = put('Cash AND NOT cheque');
  expect(await find('"Cash AND NOT cheque"')).toEqual([both]);
});
