/** Drafts in several tabs and on several devices: one record for each, nothing written over, never three versions out of two. */
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Draft } from '../../../shared/types.ts';
import { addFiles, cancelFile } from './upload.ts';
import { same } from './versions.ts';
import { Browser, file, inside, settle, texts, until, write, type Tab } from './stand-in/browser.ts';
import { addFiles, cancelFile } from './upload.ts';

let it: Browser;
beforeEach(() => { it = new Browser(); });
afterEach(() => { it.close(); });
const saved = ({ mail }: Tab, id: string) => until(() => mail.drafts.all.get(id) && !mail.drafts.all.get(id)!.unsaved);
const plans = () => it.server.draftList().filter((one) => one.subject === 'Plan');
const plain = () => plans().map((one) => one.html.replace(/<[^>]+>/g, '')).sort();
const change = (id: string, words: string) => it.server.turn('changeDraft', id, `<div>${words}</div>`);

test('a draft that one tab begins is one record in every tab and in the store, also after a reload, and throwing it away in one is enough', async () => {
  const one = await it.open(), two = await it.open(), id = write(one);
  await saved(one, id);
  await until(() => texts(two).length === 1);
  await settle();
  const kept = (await it.store(one)).writing.filter((x) => x.body.subject === 'Plan'), [there] = plans();
  expect(kept.map((x) => [x.id, x.key])).toEqual([[there!.id, id]]);
  const next = await it.reload(two);
  await settle();
  expect([texts(next), next.mail.drafts.twins(there!.id)]).toEqual([['Here it is.'], []]);
  // Whoever still holds the name it had before is led to it.
  expect([next.mail.drafts.all.get(id)!.id, one.mail.drafts.all.get(id)!.id]).toEqual([there!.id, there!.id]);
  one.mail.drafts.drop(id);
  await until(() => !plans().length && !texts(next).length);
});

test('a draft that another tab hears of before the first one has its answer is one record, also when that one is closed then', async () => {
  const one = await it.open(), two = await it.open(), late = it.hold(/^POST \/api\/drafts$/), id = write(one);
  await until(() => texts(two).length === 1);
  await settle();
  addFiles(one.mail.uploads, id, [file('plan.pdf')]);
  void one.mail.send(id);
  const draft = plans()[0]!.id, kept = (await it.store(two)).writing.filter((x) => x.body.subject === 'Plan');
  expect(kept.map((x) => [x.id, x.key])).toEqual([[draft, id]]);
  // It hears of it once more. What was added and pressed under the first name goes along.
  await until(async () => (await it.waits(two)).length === 1 && (await it.store(two)).files.length === 1);
  it.server.turn('changeDraft', draft, '<div>Here it is.</div>');
  await until(async () => (await it.waits(two)).every((x) => x.what.is === 'send' && x.what.draft === draft) && (await it.store(two)).files.every((x) => x.draft === draft));
  it.kill(one); late.go(); await inside(two.mail).copy!.dropWaiting(...(await it.waits(two)).map((x) => x.n));
  await it.reload(two);
  expect(texts(it.tabs[0]!)).toEqual(['Here it is.']);
});

test('the step from the first name to the id of the server takes everything along that names it, in one go', async () => {
  const one = await it.open(), { copy } = inside(one.mail), key = crypto.randomUUID(), body = { mode: 'new', mailbox: 'ines', subject: 'Plan', html: '<div>Here it is.</div>' } as const;
  // A tab that is closed now had written it, and never heard the answer to its first save.
  const mine = { id: key, key, asked: true, draft: null, body, unsaved: true, server: '1', at: it.clock, mayHaveGone: null, by: 'closed', mark: 'closed 1' };
  await copy!.in(['writing', 'waiting', 'files'], 'readwrite', (store) => {
    store('writing').put(mine); store('writing').put({ ...mine, id: 'other', key: 'other', of: key });
    store('waiting').put({ n: 1, server: '1', at: it.clock, offline: true, what: { is: 'send', draft: key, key: 'k', goAt: null, sure: false, seen: null } });
    store('files').put({ id: 'up-1', draft: key, name: 'plan.pdf', type: '', size: 1, inline: false, bytes: new Blob(['x']), state: 'waiting', sent: 0, problem: null });
  });
  const draft = { ...body, id: 'draft-9', key, from: 'ines@saltmarsh.example', thread: null, answers: null, to: [], cc: [], bcc: [], files: [], signature: true, quote: true, revision: 1, savedAt: it.clock, startedAt: it.clock, writtenBy: null, edited: true, mayHaveGone: null, askedToSend: null, versionOf: null, lacks: [] } as Draft;
  await copy!.hearWriting(draft, '1');
  const { writing, files } = await it.store(one), [wait] = await it.waits(one);
  expect(writing.filter((x) => x.body.subject === 'Plan').map((x) => [x.id, x.key, x.of])).toEqual([['draft-9', key, undefined], ['other', 'other', 'draft-9']]);
  expect([files.map((x) => x.draft), (wait!.what as { draft: string }).draft]).toEqual([['draft-9'], 'draft-9']);
});

test('what waits under the first name goes along when the server gives the draft its id', async () => {
  const one = await it.open(), late = it.hold(/^POST \/api\/drafts$/), id = write(one);
  await until(() => late.held);
  addFiles(one.mail.uploads, id, [file('plan.pdf')]);
  void one.mail.send(id);
  await settle();
  // The tab dies before it hears the answer, and another one is open that has only heard of the draft from the server.
  it.kill(one);
  late.go();
  const two = await it.open();
  await until(() => !two.mail.waiting.length && !two.mail.uploads.all.size);
  const [out] = [...two.mail.outgoing.values()].filter((x) => x.subject === 'Plan');
  expect([it.asked(/\/send$/).length, it.server.messageOf(out!.id)!.files.map((x) => x.name), texts(two)]).toEqual([1, ['plan.pdf'], []]);
  expect(it.asked(/^POST \/api\/drafts$/).every((x) => (x.body as { key: string }).key === id)).toBe(true);
});

test('what was only heard is not written over what somebody wrote', async () => {
  const one = await it.open(), id = write(one);
  await saved(one, id);
  const two = await it.open(), draft = plans()[0]!.id;
  await until(() => texts(two).length === 1);
  await it.offline();
  one.mail.drafts.write(id, { html: '<div>From the train.</div>' });
  await settle();
  // The other tab hears of an older state again.
  two.mail.drafts.told({ ...plans()[0]!, revision: 2, html: '<div>Heard.</div>' });
  await settle();
  const [there] = (await it.store(one)).writing.filter((x) => x.id === draft);
  expect([there!.unsaved, there!.body.html]).toEqual([true, '<div>From the train.</div>']);
});

test('two tabs without a line write different words in one draft: both are kept, with a key and files of their own, and it stays a question', async () => {
  const one = await it.open(), id = write(one);
  await saved(one, id);
  let two = await it.open();
  await until(() => texts(two).length === 1);
  const parted: string[][] = [], draft = plans()[0]!.id;
  two.mail.onParted = (...names) => parted.push(names);
  await it.offline();
  one.mail.drafts.write(id, { html: '<div>First.</div>' });
  await settle();
  addFiles(one.mail.uploads, id, [file('one.pdf')]);
  addFiles(two.mail.uploads, draft, [file('two.pdf')]);
  two.mail.drafts.write(draft, { html: '<div>Second.</div>' });
  await until(() => parted.length);
  // What is typed on in the second tab goes into the second version.
  two.mail.drafts.write(parted[0]![1]!, { html: '<div>Second, and more.</div>' });
  await settle();
  const { writing, files } = await it.store(one), [first, second] = [writing.find((x) => x.id === draft)!, writing.find((x) => x.id === parted[0]![1])!];
  expect([first.body.html, second.body.html, second.key === second.id, second.draft]).toEqual(['<div>First.</div>', '<div>Second, and more.</div>', true, null]);
  expect(files.map((x) => [x.name, x.draft]).sort()).toEqual([['one.pdf', draft], ['two.pdf', second.id]]);
  // Nothing goes as long as nobody has chosen, whoever has saved.
  expect(two.mail.drafts.twins(second.id).map((x) => x.id)).toEqual([draft]);
  await it.offline(false);
  await until(() => plans().length === 2 && !one.mail.drafts.unsent() && !two.mail.drafts.unsent());
  await settle();
  expect(plain()).toEqual(['First.', 'Second, and more.']);
  expect(plans().map((x) => [x.files.map((f) => f.name).join(), x.versionOf]).sort()).toEqual([['one.pdf', null], ['two.pdf', draft]]);
  two = await it.reload(two);
  await until(() => texts(two).length === 2);
  for (const tab of [one, two]) for (const x of tab.mail.drafts.list().filter((y) => y.body.subject === 'Plan')) {
    expect(tab.mail.drafts.twins(x.id)).toHaveLength(1);
    expect(await tab.mail.send(x.id)).toBeNull();
  }
  expect(it.asked(/\/send$/)).toEqual([]);
});

test('different people, another subject, another sender or another file are different versions, the same words are not', async () => {
  for (const more of [{ to: [] }, { subject: 'Plan B' }, { from: 'hello@saltmarsh.example' }, { signature: false }]) {
    it.close(); it = new Browser();
    const one = await it.open(), id = write(one);
    await saved(one, id);
    const two = await it.open(), draft = plans()[0]!.id;
    await until(() => texts(two).length === 1);
    await it.offline();
    one.mail.drafts.write(id, { html: '<div>The same.</div>' });
    await settle();
    two.mail.drafts.write(draft, { html: '<div>The same.</div>', ...more });
    await settle();
    expect((await it.store(one)).writing.filter((x) => /^Plan/.test(x.body.subject!)).length, JSON.stringify(more)).toBe(2);
  }
  it.close(); it = new Browser();
  const one = await it.open(), id = write(one);
  await saved(one, id);
  const two = await it.open();
  await until(() => texts(two).length === 1);
  await it.offline();
  for (const tab of [one, two]) { tab.mail.drafts.write(tab.mail.drafts.all.now(id), { html: '<div>The same.</div>' }); await settle(); }
  expect((await it.store(one)).writing.filter((x) => x.body.subject === 'Plan')).toHaveLength(1);
});

test('an answer to another mail of the thread is another version, whatever words stand in it', () => {
  const body = { mode: 'reply', mailbox: 'ines', html: '<div>Yes.</div>', answers: 'lead-1' } as const;
  expect([same(body, { ...body }), same(body, { ...body, answers: 'lead-2' }), same(body, { ...body, answers: null }), same({ mode: 'new', mailbox: 'ines' }, { mode: 'new', mailbox: 'ines', answers: null })]).toEqual([true, false, false, true]);
});

test('a tab never disagrees with itself, however fast it writes, and goes on from what a closed one left', async () => {
  let one = await it.open();
  const id = write(one);
  for (let i = 0; i < 40; i++) { one.mail.drafts.write(id, { html: `<div>${'x'.repeat(i)}</div>` }); if (i % 7 === 0) await settle(5); }
  await saved(one, id);
  await it.offline();
  one.mail.drafts.write(id, { html: '<div>Left behind.</div>' });
  await settle();
  it.kill(one);
  one = await it.open().catch(() => null) ?? it.tabs.at(-1)!;
  await until(() => texts(one).length === 1);
  one.mail.drafts.write(id, { html: '<div>Left behind, and gone on.</div>' });
  await it.offline(false);
  await until(() => !one.mail.drafts.unsent());
  await settle();
  expect([plain(), texts(one)]).toEqual([['Left behind, and gone on.'], ['Left behind, and gone on.']]);
});

test('what another open tab wrote is saved by that tab; when it is closed, by this one', async () => {
  const one = await it.open(), id = write(one);
  await saved(one, id);
  await it.offline();
  one.mail.drafts.write(id, { html: '<div>Only here.</div>' });
  await settle();
  const two = it.page();
  void two.mail.enter();
  await until(() => two.mail.drafts.unsent() === 1);
  it.kill(one);
  await it.offline(false);
  await until(() => !two.mail.drafts.unsent());
  expect(plain()).toEqual(['Only here.']);
});

test('the same draft written on two devices at once: two versions and never three, also when both go on writing', async () => {
  const one = await it.open(), id = write(one);
  await saved(one, id);
  // The other device has a store of its own.
  const { indexedDB } = it;
  it.indexedDB = new (indexedDB!.constructor as new () => IDBFactory)() as never;
  const phone = await it.open();
  const draft = plans()[0]!.id;
  await until(() => texts(phone).length === 1);
  await it.offline();
  one.mail.drafts.write(id, { html: '<div>Desk 1.</div>' });
  phone.mail.drafts.write(draft, { html: '<div>Phone 1.</div>' });
  await settle();
  await it.offline(false);
  await until(() => plans().length === 2 && !one.mail.drafts.unsent() && !phone.mail.drafts.unsent());
  for (let i = 2; i < 6; i++) {
    for (const [tab, name] of [[one, 'Desk'], [phone, 'Phone']] as const) { const [mine] = tab.mail.drafts.list().filter((x) => x.body.html?.includes(name)); if (mine) tab.mail.drafts.write(mine.id, { html: `<div>${name} ${i}.</div>` }); }
    await settle(20);
  }
  await until(() => !one.mail.drafts.unsent() && !phone.mail.drafts.unsent());
  await settle(80);
  expect(plain()).toEqual(['Desk 5.', 'Phone 5.']);
  for (const tab of [one, phone]) expect(tab.mail.drafts.list().filter((x) => x.body.subject === 'Plan').length).toBe(2);
});

test('throwing one version away never deletes the draft of the server that somebody still writes in', async () => {
  const one = await it.open(), id = write(one);
  await saved(one, id);
  const two = await it.open(), draft = plans()[0]!.id;
  await until(() => texts(two).length === 1);
  one.mail.drafts.drop(id, 150);
  // In the other tab somebody goes on with it, before the time to undo is over.
  await settle();
  two.mail.drafts.write(draft, { html: '<div>I still need it.</div>' });
  await until(() => !two.mail.drafts.unsent());
  await settle(200);
  expect([it.asked(/^DELETE/), plain(), texts(two), texts(one)]).toEqual([[], ['I still need it.'], ['I still need it.'], ['I still need it.']]);
});

test('the store itself says no to a delete while another record names the same draft of the server', async () => {
  const one = await it.open(), { copy } = inside(one.mail), id = write(one);
  await saved(one, id);
  const draft = plans()[0]!.id;
  await until(async () => (await it.store(one)).writing.some((x) => x.id === draft && !x.unsaved));
  const mine = (await it.store(one)).writing.find((x) => x.id === draft)!;
  await copy!.in(['writing'], 'readwrite', (store) => { store('writing').put({ ...mine, thrown: it.clock }); store('writing').put({ ...mine, id: 'older', key: 'older' }); });
  expect([await copy!.endWriting(draft, draft), await copy!.endWriting('older', draft)]).toEqual([false, false]);
  await copy!.in(['writing'], 'readwrite', (store) => { store('writing').put({ ...mine, thrown: it.clock }); store('writing').delete('older'); });
  expect(await copy!.endWriting(draft, draft)).toBe(true);
});
test('a second version that has files of the first one lives on when the first is thrown away', async () => {
  const one = await it.open(), id = write(one);
  addFiles(one.mail.uploads, id, [file('plan.pdf')]);
  await until(() => one.mail.drafts.all.get(id)!.body.files!.length === 1);
  await saved(one, id);
  const two = await it.open(), draft = plans()[0]!.id;
  await until(() => texts(two).length === 1);
  await it.offline();
  one.mail.drafts.write(id, { html: '<div>First.</div>' });
  await until(async () => (await it.store(one)).writing.some((x) => x.body.html === '<div>First.</div>'));
  two.mail.drafts.write(draft, { html: '<div>Second.</div>' });
  await until(() => two.mail.drafts.all.get(draft)?.body.html === '<div>First.</div>' && two.mail.drafts.twins(draft).length === 1);
  two.mail.drafts.drop(draft);
  await settle();
  // Nobody saves the first one in the same moment: what is written in a tab that is open is kept, also when its draft goes.
  it.kill(one);
  await it.offline(false);
  two.mail.drafts.drop(draft);
  await until(() => plans().length === 1 && !two.mail.drafts.unsent());
  expect(plans().map((x) => [x.html, x.files.map((f) => f.name)])).toEqual([['<div>Second.</div>', ['plan.pdf']]]);
});

test('the answer to the first save is lost and somebody changes the draft elsewhere: both are kept', async () => {
  const one = await it.open(), lost = it.lose(/^POST \/api\/drafts$/);
  // Its events are not heard here either.
  inside(one.mail).stream!.stop();
  const id = write(one, { html: '<div>Mine.</div>' });
  await until(() => lost.lost);
  change(plans()[0]!.id, 'From my phone.');
  await until(() => plans().length === 2 && !one.mail.drafts.unsent());
  await settle();
  expect([plain(), texts(one), one.mail.drafts.twins(id).length]).toEqual([['From my phone.', 'Mine.'], ['From my phone.', 'Mine.'], 1]);
});
test('the answer to a save is lost while somebody types on: it is the same draft, and no version of itself', async () => {
  const one = await it.open(), id = write(one);
  await saved(one, id);
  inside(one.mail).stream!.stop();
  const lost = it.lose(/^PUT \/api\/drafts/);
  one.mail.drafts.write(id, { html: '<div>Once.</div>' });
  await until(() => lost.lost);
  one.mail.drafts.write(id, { html: '<div>Once, and more.</div>' });
  await until(() => !one.mail.drafts.unsent());
  await settle();
  expect([plain(), texts(one)]).toEqual([['Once, and more.'], ['Once, and more.']]);
  // The one that had no answer came again word for word.
  expect(it.asked(/^PUT \/api\/drafts/).slice(0, 2).map((x) => (x.body as { html: string }).html)).toEqual(['<div>Once.</div>', '<div>Once.</div>']);
});
test('the same after a reload', async () => {
  let one = await it.open();
  const id = write(one);
  await saved(one, id);
  const lost = it.lose(/^PUT \/api\/drafts/, 99);
  one.mail.drafts.write(id, { html: '<div>Once.</div>' });
  await until(() => lost.lost);
  one.mail.drafts.write(id, { html: '<div>Once, and more.</div>' });
  await settle();
  it.kill(one);
  (lost as { lost: number }).lost = 99;
  one = await it.open();
  await until(() => !one.mail.drafts.unsent());
  await settle();
  expect([plain(), texts(one)]).toEqual([['Once, and more.'], ['Once, and more.']]);
});

test('a file that was taken out elsewhere stays out, and one that was added here stays in', async () => {
  const one = await it.open(), id = write(one);
  addFiles(one.mail.uploads, id, [file('old.pdf'), file('stays.pdf')]);
  await until(() => one.mail.drafts.all.get(id)!.body.files!.length === 2);
  await saved(one, id);
  await it.offline();
  const draft = one.mail.drafts.all.get(id)!.draft!, mine = { id: 'file-new', name: 'new.pdf', type: 'application/pdf', size: 1, inline: false };
  one.mail.drafts.write(id, { html: '<div>Typed.</div>', files: [...draft.files, mine] });
  one.mail.drafts.told({ ...draft, revision: draft.revision + 1, files: draft.files.filter((x) => x.name !== 'old.pdf') });
  expect(one.mail.drafts.all.get(id)!.body.files!.map((x) => x.name)).toEqual(['stays.pdf', 'new.pdf']);
  expect(one.mail.drafts.all.get(id)!.body.html).toBe('<div>Typed.</div>');
});

test('thrown away, a draft keeps its files until it is too late to undo, also those that still go up', async () => {
  const one = await it.open(), id = write(one);
  await saved(one, id);
  it.server.slow = 30;
  addFiles(one.mail.uploads, id, [file('plan.pdf')]);
  await until(() => one.mail.uploads.of(id)[0]?.state === 'going');
  const back = one.mail.drafts.drop(id, 5000);
  await settle(80);
  // Nothing goes up meanwhile, and nothing is lost.
  expect([texts(one), one.mail.uploads.of(id).length, (await it.store(one)).files.map((x) => x.name), plans()[0]!.files]).toEqual([[], 0, ['plan.pdf'], []]);
  expect(back()).toBe(true);
  await until(() => one.mail.drafts.all.get(id)!.body.files!.length === 1 && !one.mail.drafts.unsent());
  expect(plans()[0]!.files.map((x) => x.name)).toEqual(['plan.pdf']);
  addFiles(one.mail.uploads, id, [file('more.pdf')]);
  one.mail.drafts.drop(id, 30);
  await until(() => !plans().length);
  await settle();
  expect((await it.store(one)).files).toEqual([]);
});

test('a save under way when a draft is thrown away deletes nothing before its time, and what is brought back knows its draft', async () => {
  const one = await it.open(), late = it.hold(/^POST \/api\/drafts$/), id = write(one);
  await until(() => late.held);
  const back = one.mail.drafts.drop(id, 300);
  late.go();
  await settle();
  expect([it.asked(/^DELETE/), texts(one), plans().length]).toEqual([[], [], 1]);
  expect(back()).toBe(true);
  one.mail.drafts.write(id, { html: '<div>Here again.</div>' });
  await until(() => !one.mail.drafts.unsent());
  await settle();
  expect(plain()).toEqual(['Here again.']);
  one.mail.drafts.drop(id, 20);
  await until(() => !plans().length);
});

test('what was thrown away in a page that is closed is deleted by the next one, and does not come back', async () => {
  const one = await it.open(), id = write(one);
  await saved(one, id);
  one.mail.drafts.drop(id, 8000);
  await settle();
  it.kill(one);
  it.clock += 9000;
  const two = await it.open();
  expect(texts(two)).toEqual([]);
  await until(() => !plans().length);
  expect(texts(two)).toEqual([]);
});

test('a delete that fails after the person has signed out brings nothing back to life', async () => {
  const one = await it.open(), id = write(one);
  await saved(one, id);
  const real = it.server.fetch;
  let fail = () => {};
  it.server.fetch = async (url, init) => { if (init?.method === 'DELETE') { await new Promise<void>((go) => { fail = go; }); throw new TypeError('no line'); } return real(url, init); };
  one.mail.drafts.drop(id);
  await settle();
  it.server.turn('signOutAll', 'ended');
  await until(() => one.mail.phase === 'signed-out');
  fail();
  await settle();
  expect([one.mail.drafts.list(), one.said]).toEqual([[], []]);
});
test('signing out deletes first what was thrown away', async () => {
  const one = await it.open(), id = write(one);
  await saved(one, id);
  one.mail.drafts.drop(id, 5000);
  await one.mail.signOut();
  expect(plans()).toEqual([]);
  const lines = it.server.heard.map((x) => x.line);
  expect(lines.findIndex((x) => x.startsWith('DELETE'))).toBeLessThan(lines.indexOf('POST /api/auth/out'));
});
test('the answer to a save that comes when somebody else is signed in deletes nothing and shows nothing', async () => {
  const one = await it.open(), late = it.hold(/^POST \/api\/drafts$/);
  write(one);
  await until(() => late.held);
  it.server.turn('signOutAll', 'ended');
  await until(() => one.mail.phase === 'signed-out');
  it.server.turn('signInAs', 'tomas');
  const url = new URL(await one.mail.signIn());
  await one.mail.finish(url.searchParams.get('code')!, url.searchParams.get('state')!);
  void one.mail.enter();
  await until(() => one.mail.phase === 'in');
  late.go();
  await settle();
  expect([it.asked(/^DELETE/), plans().length, one.mail.drafts.list().filter((x) => x.body.subject === 'Plan' && x.unsaved)]).toEqual([[], 1, []]);
});
test('a draft that has gone out from another place is not saved over, and what is written here on warns', async () => {
  const one = await it.open(), id = write(one);
  await saved(one, id);
  await it.offline();
  one.mail.drafts.write(id, { html: '<div>Written on.</div>' });
  // Sent from the phone meanwhile.
  it.server.turn('offline', false);
  const draft = plans()[0]!;
  await it.server.fetch(`/api/drafts/${draft.id}/send`, { method: 'POST', headers: { authorization: 'Bearer stand-in', 'x-email-server': '1' }, body: JSON.stringify({ revision: draft.revision, key: crypto.randomUUID() }) });
  await until(() => one.mail.line.up && !one.mail.drafts.unsent());
  const [kept] = one.mail.drafts.list().filter((x) => x.body.subject === 'Plan');
  expect([kept!.body.html, kept!.mayHaveGone]).toEqual(['<div>Written on.</div>', 'This has gone out already, from another place. Look in Sent before you send it.']);
});

test('its sending is taken back afterwards: both are there, each for itself, and thrown away and undone each comes back', async () => {
  for (const first of ['the server', 'the other page']) {
    let cut = false;
    const one = await it.open({ fetch: async (url, init) => { if (cut) throw new TypeError('no line'); return it.server.fetch(url, init); } }), id = write(one), had = plans().map((x) => x.id);
    await saved(one, id);
    await it.offline();
    one.mail.drafts.write(id, { html: '<div>Written on.</div>' });
    it.server.turn('offline', false);
    const draft = plans().find((x) => !had.includes(x.id))!, ask = { method: 'POST', headers: { authorization: 'Bearer stand-in', 'x-email-server': '1' } };
    const { id: mail } = await (await it.server.fetch(`/api/drafts/${draft.id}/send`, { ...ask, body: JSON.stringify({ revision: draft.revision, key: crypto.randomUUID() }) })).json() as { id: string };
    await until(() => one.mail.line.up && !one.mail.drafts.unsent());
    const anew = one.mail.drafts.list().find((x) => x.body.html === '<div>Written on.</div>')!.id, two = await it.open();
    await settle();
    if (first === 'the other page') { cut = true; it.server.turn('offline', true); await settle(); it.server.turn('offline', false); await until(() => two.mail.line.up); }
    await two.mail.call('takeBack', { at: { id: mail } });
    await until(() => two.mail.drafts.byDraft(draft.id));
    await settle(60);
    await one.mail.catchUp();
    expect([first, one.mail.drafts.byDraft(anew)?.body.html, one.mail.drafts.byDraft(draft.id)?.body.html, one.mail.drafts.seat(anew) === one.mail.drafts.seat(draft.id)]).toEqual([first, '<div>Written on.</div>', '<div>Here it is.</div>', false]);
    cut = false;
    await until(() => one.mail.line.up);
    for (const which of [draft.id, anew]) {
      expect(one.mail.drafts.drop(which, 1000)()).toBe(true);
      await settle();
      expect([first, texts(one).sort()]).toEqual([first, ['Here it is.', 'Written on.']]);
    }
    // One is sent, and the server tells of it before it answers: the other one stays.
    const late = it.hold(/\/send$/), done = one.mail.send(draft.id);
    await until(() => late.held && !one.mail.drafts.byDraft(draft.id));
    late.go();
    await done;
    await settle();
    expect([first, texts(one), texts(two)]).toEqual([first, ['Written on.'], ['Written on.']]);
    for (const tab of [one, two]) it.kill(tab);
    await it.server.fetch(`/api/drafts/${anew}`, { ...ask, method: 'DELETE' });
  }
});

test('it comes back while the one that was begun anew is thrown away: undone, that one is there under its own name, and each has a seat of its own', async () => {
  for (const first of ['the server', 'the other page']) {
    let cut = false;
    const one = await it.open({ fetch: async (url, init) => { if (cut) throw new TypeError('no line'); return it.server.fetch(url, init); } }), id = write(one), had = plans().map((x) => x.id);
    await saved(one, id);
    await it.offline();
    one.mail.drafts.write(id, { html: '<div>Written on.</div>' });
    it.server.turn('offline', false);
    const draft = plans().find((x) => !had.includes(x.id))!, ask = { method: 'POST', headers: { authorization: 'Bearer stand-in', 'x-email-server': '1' } };
    const { id: mail } = await (await it.server.fetch(`/api/drafts/${draft.id}/send`, { ...ask, body: JSON.stringify({ revision: draft.revision, key: crypto.randomUUID() }) })).json() as { id: string };
    await until(() => one.mail.line.up && !one.mail.drafts.unsent());
    // The editor still knows it by the name it had when it was opened.
    const anew = one.mail.drafts.all.get(id)!, seat = one.mail.drafts.seat(id), two = await it.open(), back = one.mail.drafts.drop(id, 60_000);
    expect(anew.body.html).toBe('<div>Written on.</div>');
    await settle();
    if (first === 'the other page') { cut = true; it.server.turn('offline', true); await settle(); it.server.turn('offline', false); await until(() => two.mail.line.up); }
    await two.mail.call('takeBack', { at: { id: mail } });
    await until(() => two.mail.drafts.byDraft(draft.id));
    await settle(60);
    await one.mail.catchUp();
    await until(() => one.mail.drafts.byDraft(draft.id));
    expect(back()).toBe(true);
    expect([first, one.mail.drafts.all.get(id)?.body.html, one.mail.drafts.all.get(anew.id)?.body.html]).toEqual([first, '<div>Here it is.</div>', '<div>Written on.</div>']);
    expect([one.mail.drafts.seat(anew.id), one.mail.drafts.seat(draft.id) === seat]).toEqual([seat, false]);
    for (const tab of [one, two]) it.kill(tab);
    for (const x of [draft.id, anew.id]) await it.server.fetch(`/api/drafts/${x}`, { ...ask, method: 'DELETE' });
  }
});

test('a list that was asked for before the line was cut comes last or first: what the newer one says stands', async () => {
  for (const order of [[0, 1], [1, 0]]) {
    const one = await it.open(), id = write(one);
    await saved(one, id);
    const real = it.server.fetch, answers: (() => void)[] = [];
    it.server.fetch = async (url, init) => { const answer = await real(url, init); if (/drafts$/.test(String(url)) && (init?.method ?? 'GET') === 'GET') await new Promise<void>((go) => { answers.push(go); }); return answer; };
    void (one.mail as unknown as { readDrafts: () => Promise<void> }).readDrafts();
    await until(() => answers.length === 1);
    await it.offline();
    // On another device, and the news of it is lost.
    Object.assign(plans()[0]!, { html: '<div>Changed elsewhere.</div>', revision: plans()[0]!.revision + 1 });
    await it.offline(false);
    await until(() => answers.length === 2);
    for (const at of order) { answers[at]!(); await settle(); }
    await until(() => texts(one)[0] === 'Changed elsewhere.');
    it.close(); it = new Browser();
  }
});
test('a draft that has gone is kept for a file that was added in this tab, and not for one of another tab', async () => {
  const one = await it.open(), id = write(one);
  await saved(one, id);
  const two = await it.open(), draft = plans()[0]!.id, slow = it.hold(/\/files$/);
  addFiles(one.mail.uploads, id, [file('one.pdf')]);
  await until(() => slow.held);
  await two.mail.catchUp();
  expect(two.mail.uploads.of(draft)).toHaveLength(1);
  for (const { mail } of [one, two]) mail.drafts.gone(draft);
  await until(() => texts(two).length === 0);
  expect(texts(one).length).toBe(1);
  slow.go();
});
test('a draft that has gone is kept for a file of a tab that is closed: nobody else brings it up', async () => {
  const one = await it.open(), id = write(one);
  await saved(one, id);
  const two = await it.open(), draft = plans()[0]!.id;
  await until(() => texts(two).length === 1);
  await it.offline();
  addFiles(one.mail.uploads, id, [file('one.pdf')]);
  await until(async () => (await it.store(two)).files.length === 1);
  await two.mail.catchUp();
  it.kill(one);
  two.mail.drafts.gone(draft);
  await settle();
  expect([texts(two), (await it.store(two)).files.map((x) => x.name)]).toEqual([['Here it is.'], ['one.pdf']]);
});

test('a file that waits belongs to the tab it was added in: the other one brings it up only when that tab is closed, and never again', async () => {
  const one = await it.open(), id = write(one);
  await saved(one, id);
  const two = await it.open(), draft = plans()[0]!.id;
  await until(() => texts(two).length === 1);
  await it.offline();
  addFiles(one.mail.uploads, id, [file('one.pdf'), file('out.pdf')]);
  await until(async () => (await it.store(two)).files.length === 2);
  // An older look at the store, from before the file went up.
  const then = await it.store(two);
  await two.mail.catchUp();
  expect(two.mail.uploads.of(draft).map((x) => x.name).sort()).toEqual(['one.pdf', 'out.pdf']);
  // Taken out here, it does not go up there either.
  cancelFile(two.mail.uploads, two.mail.uploads.of(draft).find((x) => x.name === 'out.pdf')!.id);
  await until(async () => (await it.store(two)).files.length === 1);
  await one.mail.catchUp();
  expect(one.mail.uploads.of(id).map((x) => x.name)).toEqual(['one.pdf']);
  it.kill(one);
  await it.offline(false);
  await until(() => plans()[0]!.files.length === 1 && !two.mail.drafts.unsent());
  two.mail.uploads.look(then.files, new Set());
  await settle();
  expect([two.mail.uploads.of(draft).length, it.asked(/\/files$/).length, plans()[0]!.files.map((x) => x.name)]).toEqual([0, 1, ['one.pdf']]);
  // Nor is one of its own taken up again.
  const late = it.hold(/\/files$/);
  addFiles(two.mail.uploads, draft, [file('own.pdf')]);
  await until(() => late.held);
  const before = await it.store(two);
  expect(before.files).toHaveLength(1);
  late.go();
  await until(() => plans()[0]!.files.length === 2 && !two.mail.drafts.unsent());
  two.mail.uploads.look(before.files, new Set());
  await settle();
  expect([two.mail.uploads.of(draft).length, it.asked(/\/files$/).length]).toEqual([0, 2]);
});
