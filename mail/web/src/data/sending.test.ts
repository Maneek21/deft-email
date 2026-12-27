/** Send: exactly what stood there when it was pressed goes, to exactly those people, once. And until it is known what became of it, the page says so. */
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Outgoing } from '../../../shared/types.ts';
import { Browser, FELIX, file, inside, settle, texts, until, write, type Tab } from './stand-in/browser.ts';
import { unsend } from './stopping.ts';
import { addFiles } from './upload.ts';
import type { Waiting } from './waiting.ts';

let it: Browser;
beforeEach(() => { it = new Browser(); });
afterEach(() => { it.close(); });
const saved = ({ mail }: Tab, id: string) => until(() => mail.drafts.all.get(id) && !mail.drafts.all.get(id)!.unsaved);
const plan = () => it.server.draftList().find((one) => one.subject === 'Plan');
const sent = () => it.asked(/\/send$/).map((one) => one.body as Record<string, unknown>);
const out = ({ mail }: Tab) => [...mail.outgoing.values()].filter((one) => one.subject === 'Plan');
const waits = ({ mail }: Tab, id: string) => mail.sending(id) as Waiting & { what: { is: 'send' } };
/** A saved draft, and no line any more. */
async function written(more = {}): Promise<{ one: Tab; id: string }> { const one = await it.open(), id = write(one, more); await saved(one, id); return { one, id }; }

test('a send that waits goes only as it was seen: other words, people, a subject, a sender, a file or a signature, and nothing goes', async () => {
  const box = { id: 'ines', at: { id: 'ines' } };
  const changes: [string, (tab: Tab, id: string) => unknown, RegExp][] = [
    ['words', ({ mail }, id) => mail.drafts.write(id, { html: '<div>Something else.</div>' }), /This draft was changed after you pressed Send/],
    ['people', ({ mail }, id) => mail.drafts.write(id, { cc: [{ name: '', email: 'wren@maplerownursery.example' }] }), /was changed after/],
    ['a name', ({ mail }, id) => mail.drafts.write(id, { bcc: [FELIX] }), /was changed after/],
    ['subject', ({ mail }, id) => mail.drafts.write(id, { subject: 'Plan', html: '<div>Here it is. </div>' }), /was changed after/],
    ['sender', ({ mail }, id) => mail.drafts.write(id, { from: 'hello@saltmarsh.example' }), /was changed after/],
    ['no signature', ({ mail }, id) => mail.drafts.write(id, { signature: false }), /was changed after/],
    ['one more file', ({ mail }, id) => addFiles(mail.uploads, id, [file('more.pdf')]), /was changed after/],
    ['a file less', ({ mail }, id) => mail.drafts.write(id, { files: [] }), /plan\.pdf is not in it any more/],
    ['another signature', ({ mail }) => mail.connected({ ...mail.mailbox(box.id)!, signature: '<p>Somebody else</p>' }), /signature of this mailbox was changed/],
  ];
  for (const [name, change, words] of changes) {
    it.close(); it = new Browser();
    const { one, id } = await written();
    addFiles(one.mail.uploads, id, [file('plan.pdf')]);
    await until(() => one.mail.drafts.all.get(id)!.body.files!.length === 1);
    await saved(one, id);
    // Something slow stands before it in the line.
    const slow = it.hold(/^POST \/api\/actions$/);
    one.mail.act(['po'], { do: 'star', star: true });
    await until(() => slow.held);
    const done = one.mail.send(id);
    await settle(10);
    change(one, id);
    slow.go();
    expect(await done, name).toBeNull();
    expect([sent(), one.said.at(-1)!.text], name).toEqual([[], expect.stringMatching(words)]);
    expect(texts(one).length, name).toBe(1);
  }
});

test('the page’s own work after the press is no difference: ids of files, a picture that is not in the text any more, revisions, the first save', async () => {
  const one = await it.open();
  it.server.slow = 15;
  const id = write(one), [up] = addFiles(one.mail.uploads, id, [file('look.png', 90, 'image/png'), file('gone.png', 91, 'image/png')], true);
  one.mail.drafts.write(id, { html: `<div>Look<img src="mail-file:${up}"></div>` });
  addFiles(one.mail.uploads, id, [file('plan.pdf')]);
  expect(((await one.mail.send(id)) as Outgoing).state).toBe('held');
  expect(sent()).toHaveLength(1);
  const mail = it.server.messageOf(out(one)[0]!.id)!;
  expect([mail.files.map((x) => x.name).sort(), /mail-file:file-/.test(mail.html)]).toEqual([['look.png', 'plan.pdf'], true]);
});

test('the same over a reload: the file goes up in the next page, and the mail goes as it was seen', async () => {
  const { one, id } = await written();
  await it.offline();
  const [up] = addFiles(one.mail.uploads, id, [file('look.png', 90, 'image/png')], true);
  one.mail.drafts.write(id, { html: `<div>Look<img src="mail-file:${up}"></div>` });
  void one.mail.send(id);
  await settle();
  it.kill(one);
  await it.offline(false);
  const two = await it.open();
  await until(() => out(two).length);
  expect([sent().length, two.said, it.server.messageOf(out(two)[0]!.id)!.files.map((x) => x.name)]).toEqual([1, [], ['look.png']]);
});

test('changed on another device while it waited: nothing goes, and the person is asked', async () => {
  const { one, id } = await written(), draft = plan()!.id;
  await it.offline();
  const done = one.mail.send(id);
  await settle();
  it.server.turn('changeDraft', draft, '<div>From my phone.</div>');
  await it.offline(false);
  expect(await done).toBeNull();
  expect([out(one), it.server.draftList().some((x) => x.id === draft)]).toEqual([[], true]);
});

test('a second version is asked about right before a send, whoever has saved it', async () => {
  const { one, id } = await written(), slow = it.hold(/^POST \/api\/actions$/);
  one.mail.act(['po'], { do: 'star', star: true });
  await until(() => slow.held);
  const done = one.mail.send(id);
  // Another device makes a second version of it, and this page hears of it.
  const draft = plan()!;
  one.mail.drafts.told({ ...draft, id: 'draft-two', key: 'made-two', revision: 1, versionOf: draft.id, html: '<div>The other.</div>' });
  slow.go();
  expect(await done).toBeNull();
  expect([sent(), one.said.at(-1)!.text]).toEqual([[], 'Not sent. This draft was also changed somewhere else.']);
});

test('before it leaves the whole request is written down, and only that one is asked again, never a save before it', async () => {
  const { one, id } = await written(), lost = it.lose(/\/send$/, 2);
  void one.mail.send(id, { goAt: it.clock + 90_000 });
  await until(() => lost.lost);
  await settle();
  it.kill(one);
  const [first] = sent(), before = it.server.heard.length;
  const two = await it.open();
  await until(() => out(two).length && !two.mail.waiting.length);
  await settle();
  for (const body of sent()) expect(body).toEqual(first);
  expect(first).toMatchObject({ revision: 1, at: it.clock + 90_000, zone: expect.any(String) as unknown, key: expect.any(String) as unknown });
  expect([out(two).length, it.server.heard.slice(before).filter((x) => /^(PUT|POST) \/api\/drafts(\/[^/]+)?$/.test(x.line)), texts(two), two.said]).toEqual([1, [], [], []]);
});

test('a mail nobody took for hours is asked about: when it was pressed is added once that is long ago', async () => {
  const { one, id } = await written(), real = it.server.fetch;
  let away = true;
  // The request leaves, and never arrives.
  it.server.fetch = async (url, init) => { if (away && /\/send$/.test(String(url))) throw new TypeError('cut'); return real(url, init); };
  const pressed = it.clock;
  void one.mail.send(id);
  await until(() => waits(one, id).left);
  expect(waits(one, id).what.request!.in.pressedAt).toBeUndefined();
  it.clock += 3 * 3_600_000;
  away = false;
  await until(() => out(one).length);
  expect([sent().at(-1)!.pressedAt, out(one)[0]!.state, out(one)[0]!.hold]).toEqual([pressed, 'on-hold', 'late']);
});

test('five answers of 5xx in a row: it is not known, that is said, the rest goes on, and it is asked until there is an answer', async () => {
  const { one, id } = await written(), real = it.server.fetch;
  let broken = true, tries = 0;
  // The server has taken it and cannot say so.
  it.server.fetch = async (url, init) => { const answer = await real(url, init); if (broken && /\/send$/.test(String(url))) { tries++; return Response.json({ error: { code: 'broken', text: 'Something went wrong on the server.', fix: null } }, { status: 500 }); } return answer; };
  const done = one.mail.send(id);
  await until(() => tries >= 7);
  expect([one.said, one.mail.inDoubt(waits(one, id)), await unsend(one.mail, id)]).toEqual([[], true, false]);
  one.mail.act(['po'], { do: 'star', star: true });
  await until(() => it.asked(/actions$/).length);
  broken = false;
  expect(((await done) as Outgoing).subject).toBe('Plan');
  expect([out(one).length, new Set(sent().map((x) => x.key)).size, one.said]).toEqual([1, 1, []]);
});

test('another tab has done the same send: this one asks what became of it and says nothing that is not true', async () => {
  const { one, id } = await written();
  await it.offline();
  const done = one.mail.send(id);
  await settle();
  const two = it.page();
  void two.mail.enter();
  await until(() => two.mail.waiting.length === 1);
  await it.offline(false);
  const got = await done;
  await until(() => !two.mail.waiting.length && !one.mail.waiting.length);
  await settle();
  expect([(got as Outgoing).subject, sent().length, one.said, two.said, texts(one), texts(two), out(two).length]).toEqual(['Plan', 1, [], [], [], [], 1]);
});
test('a send that another tab took out of the line is asked for, also in a browser that can not say which tabs are open', async () => {
  it.mute = true;
  const { one, id } = await written(), { copy } = inside(one.mail), claim = copy!.claim.bind(copy);
  await it.offline();
  let go = () => {};
  const wait = new Promise<void>((done) => { go = done; });
  copy!.claim = async (...all) => { await wait; return claim(...all); };
  const done = one.mail.send(id);
  await settle();
  const two = it.page();
  void two.mail.enter();
  await until(() => two.mail.waiting.length === 1);
  await it.offline(false);
  await until(() => !two.mail.waiting.length && sent().length === 1);
  go();
  expect([((await done) as Outgoing).subject, one.said, sent().length]).toEqual(['Plan', [], 1]);
});
test('a draft that is gone because it went out with another press is not called unsent', async () => {
  const { one, id } = await written(), slow = it.hold(/^POST \/api\/actions$/);
  one.mail.act(['po'], { do: 'star', star: true });
  await until(() => slow.held);
  const done = one.mail.send(id);
  await settle();
  // Another device asks the same server.
  const { mail } = one, there = it.server.fetch, key = crypto.randomUUID();
  const answer = await there(`/api/drafts/${plan()!.id}/send`, { method: 'POST', headers: { authorization: 'Bearer stand-in', 'x-email-server': mail.me!.server }, body: JSON.stringify({ revision: plan()!.revision, key }) });
  expect(answer.status).toBe(200);
  await until(() => !mail.drafts.all.get(id));
  slow.go();
  expect(((await done) as Outgoing).id).toBe(out(one)[0]!.id);
  expect([one.said, sent().map((x) => x.key)]).toEqual([[], [key]]);
});
test('Send pressed in two tabs is one mail, and both hear of it', async () => {
  const { one, id } = await written(), slow = it.hold(/^POST \/api\/actions$/);
  one.mail.act(['po'], { do: 'star', star: true });
  await until(() => slow.held);
  const done = one.mail.send(id), two = await it.open(), also = two.mail.send(plan()!.id);
  slow.go();
  expect(((await done) as Outgoing).id).toBe(((await also) as Outgoing).id);
  expect([one.said, two.said, sent().length, out(two).length]).toEqual([[], [], 1, 1]);
});
test('a draft that was deleted elsewhere did not go, and that is said', async () => {
  const { one, id } = await written(), slow = it.hold(/^POST \/api\/actions$/);
  one.mail.act(['po'], { do: 'star', star: true });
  await until(() => slow.held);
  const done = one.mail.send(id);
  await it.server.fetch(`/api/drafts/${plan()!.id}`, { method: 'DELETE', headers: { authorization: 'Bearer stand-in', 'x-email-server': '1' } });
  await settle();
  slow.go();
  expect(await done).toBeNull();
  expect(one.said.map((x) => x.text)).toEqual(['Not sent. The draft was deleted.']);
});

test('Send without a line can be taken back until a request really left: the line is asked first', async () => {
  const { one, id } = await written(), real = it.server.fetch;
  // The line is dead, and nobody has noticed.
  it.clock += 20_000;
  it.server.fetch = async (url, init) => { if (/events/.test(String(url))) return real(url, init); throw new TypeError('no line'); };
  expect(one.mail.line.up).toBe(true);
  const done = one.mail.send(id);
  await until(() => !one.mail.line.up);
  await settle();
  expect([waits(one, id).left, await unsend(one.mail, id), await done]).toEqual([undefined, true, null]);
  it.server.fetch = real;
  await until(() => one.mail.line.up);
  await settle();
  expect([sent(), texts(one)]).toEqual([[], ['Here it is.']]);
});

test('an answer to a send that comes after newer news of the same mail does not go back', async () => {
  const { one, id } = await written(), late = it.hold(/\/send$/), done = one.mail.send(id);
  await until(() => out(one).length === 1 && late.held);
  // Taken back in another tab before this one hears its answer.
  const two = await it.open(), { draft } = await two.mail.call('takeBack', { at: { id: out(one)[0]!.id } });
  await until(() => !out(one).length && texts(one).length === 1);
  late.go();
  expect(await done).toBeUndefined();
  await settle();
  expect([out(one), texts(one), draft!.subject]).toEqual([[], ['Here it is.'], 'Plan']);
});
test('the same when it has gone out by then', async () => {
  const { one, id } = await written(), late = it.hold(/\/send$/), done = one.mail.send(id);
  await until(() => out(one).length === 1 && late.held);
  const mail = out(one)[0]!;
  (it.server as unknown as { tell: (event: object) => void }).tell({ is: 'outgoing', outgoing: { ...mail, state: 'accepted' } });
  await until(() => out(one)[0]!.state === 'accepted');
  late.go();
  expect(((await done) as Outgoing).state).toBe('accepted');
  expect([out(one)[0]!.state, texts(one)]).toEqual(['accepted', []]);
});

test('an action whose answer was lost is taken back at the server, also after a reload and long after', async () => {
  let one = await it.open();
  const { fetch } = it.server, lost = it.lose(/^POST \/api\/actions$/, 99);
  await until(() => one.mail.book.row('po'));
  one.mail.act(['po'], { do: 'move', to: 'bin' });
  // The page is closed before it hears that its answer is lost.
  await until(() => lost.lost);
  it.server.offline = true; it.server.fetch = fetch;
  it.kill(one);
  it.clock += 120_000;
  one = it.page();
  void one.mail.enter();
  await until(() => one.mail.waiting.length === 1);
  const [act] = one.mail.waiting;
  (one.mail as unknown as { takeBack: (id: string) => void }).takeBack((act!.what as { id: string }).id);
  await until(() => one.mail.waiting.some((x) => x.what.is === 'undo'));
  it.server.offline = false;
  await until(() => !one.mail.waiting.length);
  expect(it.asked(/undo$/)).toHaveLength(1);
  expect(one.mail.book.base.get('po')!.places).toContain('inbox');
});

test('two tabs never make the same number for two actions, and both are done', async () => {
  const one = await it.open(), two = await it.open(), real = Math.random;
  await until(() => one.mail.book.row('po') && two.mail.book.row('ravi'));
  await it.offline();
  Math.random = () => 0.5;
  one.mail.act(['po'], { do: 'star', star: true });
  two.mail.act(['ravi'], { do: 'star', star: true });
  Math.random = real;
  await settle();
  expect(new Set([...one.mail.waiting, ...two.mail.waiting].map((x) => x.n)).size).toBe(2);
  await it.offline(false);
  await until(() => !one.mail.waiting.length && !two.mail.waiting.length);
  expect(it.asked(/actions$/).map((x) => (x.body as { threads: { id: string }[] }).threads[0]!.id).sort()).toEqual(['po', 'ravi']);
});

test('a send never goes without a file it should have: one that this browser did not keep is missed after a reload', async () => {
  const { one, id } = await written(), { copy } = inside(one.mail);
  await it.offline();
  // The store has room for words and not for a file.
  copy!.keepFile = async () => false;
  addFiles(one.mail.uploads, id, [file('large.pdf')]);
  await settle();
  void one.mail.send(id);
  await settle();
  it.kill(one);
  await it.offline(false);
  const two = await it.open();
  await until(() => two.said.length && !two.mail.waiting.length);
  expect([sent(), two.said[0]!.text, texts(two)]).toEqual([[], 'Not sent. large.pdf is not in it any more.', ['Here it is.']]);
});

test('a mail that left stays in sight as long as nobody knows what became of it, also in the next tab, and goes when that is known', async () => {
  const { one, id } = await written(), real = it.server.fetch, other = await it.open();
  // The server says that the draft is gone. Then the line is cut, before it says why, and before the answer comes.
  it.server.fetch = async (url, init) => {
    if (!/\/send$/.test(String(url))) return real(url, init);
    const tell = it.server.tell.bind(it.server);
    it.server.tell = (event) => { if (event.is === 'draft-gone') tell(event); };
    await real(url, init); it.server.tell = tell;
    await settle();
    it.server.offline = true; throw new TypeError('cut');
  };
  void one.mail.send(id);
  await until(() => !one.mail.line.up);
  await settle();
  expect([texts(one), one.mail.inDoubt(waits(one, id)), one.said]).toEqual([['Here it is.'], true, []]);
  it.kill(one);
  const two = it.page();
  void two.mail.enter();
  await until(() => two.mail.phase === 'in');
  expect([texts(two), two.mail.inDoubt(two.mail.waiting[0]!)]).toEqual([['Here it is.'], true]);
  it.server.fetch = real; it.server.offline = false;
  await until(() => !two.mail.waiting.length);
  await settle();
  expect([texts(two), out(two).length, texts(other), (await it.store(two)).writing.filter((x) => x.body.subject === 'Plan').length, sent().length]).toEqual([[], 1, [], 0, 2]);
});

test('the answer is lost and the mailbox is taken away: nobody says that the mail was not sent', async () => {
  const { one, id } = await written(), real = it.server.fetch;
  let tries = 0;
  it.server.fetch = async (url, init) => {
    if (!/\/send$/.test(String(url))) return real(url, init);
    if (++tries > 1) return Response.json({ error: { code: 'not-found', text: 'This is not here.', fix: null } }, { status: 404 });
    // It goes, and with the mailbox every word of it goes too.
    await real(url, init);
    await one.mail.call('removeMailbox', { at: { id: 'ines' }, in: { sure: 'yes' } });
    throw new TypeError('cut');
  };
  expect(await one.mail.send(id)).toBeNull();
  expect(one.said.map((x) => x.text)).toEqual(['Nobody can say here whether your mail was sent. The mailbox was taken away meanwhile.']);
});

// ── Sent from another device meanwhile ──────────────────────────
/** Another device of this person sends the draft as the server has it. */
async function fromPhone() {
  const draft = plan()!, answer = await it.server.fetch(`/api/drafts/${draft.id}/send`, { method: 'POST', headers: { authorization: 'Bearer stand-in', 'x-email-server': '1' }, body: JSON.stringify({ revision: draft.revision, key: 'a5b2f3f0-0000-4000-8000-000000000001' }) });
  expect(answer.status).toBe(200);
}
const GONE = 'Not sent. This has gone out already, from another place. Look in Sent before you send it.';
/** What was pressed here has not gone, its words are here and warn, and they go once the person has read that. */
async function askedFirst(one: Tab, id: string, done: Promise<Outgoing | null | undefined>, words: string) {
  expect(await done).toBeNull();
  await settle();
  expect([it.asked(/\/send$/).length, one.said.map((x) => x.text), texts(one), out(one).length]).toEqual([1, [GONE], [words], 1]);
  expect(one.mail.drafts.all.get(id)!.mayHaveGone).toBe('This has gone out already, from another place. Look in Sent before you send it.');
  expect(((await one.mail.send(id, { sure: true })) as Outgoing).state).toBe('held');
  expect(out(one)).toHaveLength(2);
}
test('changed and sent without a line, and sent from the phone meanwhile: the warning comes first, and the person decides', async () => {
  const { one, id } = await written();
  await it.offline();
  one.mail.drafts.write(id, { html: '<div>Here it is, with a word more.</div>' });
  const done = one.mail.send(id);
  await settle();
  it.server.offline = false;
  await fromPhone();
  await askedFirst(one, id, done, 'Here it is, with a word more.');
});
test('the same when the answer to the very first save was lost', async () => {
  const one = await it.open(), lost = it.lose(/^POST \/api\/drafts$/), id = write(one);
  await until(() => lost.lost);
  it.server.offline = true;
  one.mail.drafts.write(id, { html: '<div>Here it is, with a word more.</div>' });
  const done = one.mail.send(id);
  await settle();
  it.server.offline = false;
  await fromPhone();
  await askedFirst(one, id, done, 'Here it is, with a word more.');
});
test('the same when only a file was added, and the file is in what the person sends then', async () => {
  const { one, id } = await written();
  await it.offline();
  addFiles(one.mail.uploads, id, [file('plan.pdf')]);
  const done = one.mail.send(id);
  await settle();
  it.server.offline = false;
  await fromPhone();
  await askedFirst(one, id, done, 'Here it is.');
  expect(it.server.messageOf(out(one).at(-1)!.id)!.files.map((x) => x.name)).toEqual(['plan.pdf']);
});
test('a warning that was read before Send was pressed holds nothing back, and another one than that does', async () => {
  const { one, id } = await written(), { drafts } = one.mail, warn = (words: string) => void drafts.put({ ...drafts.all.get(id)!, mayHaveGone: words });
  warn('This may have gone out already.');
  const slow = it.hold(/^POST \/api\/actions$/);
  one.mail.act(['po'], { do: 'star', star: true });
  await until(() => slow.held);
  const done = one.mail.send(id, { sure: true });
  await settle(10);
  warn('This has gone out already: it lies in Sent.');
  slow.go();
  expect([await done, sent(), one.said.at(-1)!.text]).toEqual([null, [], 'Not sent. This has gone out already: it lies in Sent.']);
  expect(((await one.mail.send(id, { sure: true })) as Outgoing).state).toBe('held');
});

test('a send names the signature that was seen: with another one by then nothing goes, also when the same request comes again after its first try never arrived', async () => {
  const { one, id } = await written(), seen = one.mail.mailbox('ines')!.signature, real = it.server.fetch, change = (signature: string) => real('/api/mailboxes/ines', { method: 'PATCH', headers: { authorization: 'Bearer stand-in', 'x-email-server': '1' }, body: JSON.stringify({ signature }) });
  let tries = 0;
  // The first try leaves and never arrives. Meanwhile somebody else who manages the mailbox writes another signature.
  it.server.fetch = async (url, init) => { if (/\/send$/.test(String(url)) && !tries++) { await change('<p>Somebody else</p>'); throw new TypeError('cut'); } return real(url, init); };
  expect(await one.mail.send(id)).toBeNull();
  expect([tries, sent().map((x) => x.signature), one.said.map((x) => [x.text, x.fix]), out(one), texts(one)]).toEqual([2, [seen], [['Not sent. The signature of this mailbox was changed after you pressed Send.', 'Look at it, then send it.']], [], ['Here it is.']]);
  it.server.fetch = real;
  expect(((await one.mail.send(id)) as Outgoing).state).toBe('held');
  expect(sent().at(-1)!.signature).toBe('<p>Somebody else</p>');
  // Where none goes along, none is named.
  const bare = write(one, { subject: 'Plan', signature: false });
  await one.mail.send(bare);
  expect(sent().at(-1)).not.toHaveProperty('signature');
});

test('a mail that nobody took comes back as a draft while its send is asked for again: the draft stays, here and after a reload', async () => {
  for (const reload of [false, true]) {
    it.close(); it = new Browser();
    let { one, id } = await written();
    const draft = plan()!, real = it.server.fetch, back = { ...draft, revision: draft.revision + 1 };
    let tries = 0, open = false;
    it.server.fetch = async (url, init) => {
      if (!/\/send$/.test(String(url))) return real(url, init);
      if (!tries++) { it.server.tell({ is: 'draft-gone', id: draft.id }); throw new TypeError('the answer was lost'); }
      if (!open) throw new TypeError('cut');
      return Response.json({ id: 'out-9', draft: draft.id, thread: null, mailbox: 'ines', state: 'refused', hold: null, kind: 'mail', to: draft.to, subject: 'Plan', goesAt: it.clock, startedAt: null, settledAt: it.clock, people: [], copy: 'waiting', text: 'Nobody took it.', fix: null, closed: false, words: null });
    };
    const done = one.mail.send(id);
    await until(() => tries > 1);
    if (reload) { it.kill(one); one = it.page(); void one.mail.enter(); id = draft.id; }
    // The server tells that the draft is back, and only then a try gets through.
    one.mail.drafts.told(back);
    await settle();
    open = true;
    if (!reload) expect(((await done) as Outgoing).state).toBe('refused');
    await until(() => !one.mail.waiting.length);
    await settle();
    expect([reload, texts(one), (await it.store(one)).writing.filter((x) => x.id === draft.id).length]).toEqual([reload, ['Here it is.'], 1]);
  }
});

test('a send that waited since the last visit goes out only after the first list of drafts is here', async () => {
  const { one, id } = await written();
  await it.offline();
  void one.mail.send(id);
  await settle();
  it.kill(one);
  it.server.offline = false;
  const list = it.hold(/^GET \/api\/drafts$/), two = it.page();
  void two.mail.enter();
  await until(() => list.held);
  await settle(80);
  expect([sent(), two.mail.waiting.length]).toEqual([[], 1]);
  list.go();
  await until(() => out(two).length === 1);
  expect(sent()).toHaveLength(1);
  // The same in a page that was open all the time, once its line is back.
  it.close(); it = new Browser();
  const open = await written();
  await it.offline();
  void open.one.mail.send(open.id);
  await settle();
  const again = it.hold(/^GET \/api\/drafts$/);
  await it.offline(false);
  await until(() => again.held);
  await settle(80);
  expect(sent()).toEqual([]);
  again.go();
  await until(() => out(open.one).length === 1);
  // A list that was asked for before the line was cut says nothing about what came since.
  it.close(); it = new Browser();
  const slow = await written(), plain = it.server.fetch, answers: (() => void)[] = [];
  it.server.fetch = async (url, init) => { const answer = await plain(url, init); if (/drafts$/.test(String(url)) && (init?.method ?? 'GET') === 'GET') await new Promise<void>((go) => { answers.push(go); }); return answer; };
  void (slow.one.mail as unknown as { readDrafts: () => Promise<void> }).readDrafts();
  await until(() => answers.length === 1);
  await it.offline();
  void slow.one.mail.send(slow.id);
  await settle();
  await it.offline(false);
  await until(() => answers.length === 2);
  answers[0]!();
  await settle(80);
  expect(sent()).toEqual([]);
  answers[1]!();
  await until(() => { answers.forEach((go) => go()); return out(slow.one).length === 1; });
  // Also for a mail that waits for that very list already.
  it.close(); it = new Browser();
  const before = await written();
  await it.offline();
  void before.one.mail.send(before.id);
  await settle();
  it.kill(before.one);
  it.server.offline = false;
  const all = it.server.fetch, lists: (() => void)[] = [];
  it.server.fetch = async (url, init) => { const answer = await all(url, init); if (/drafts$/.test(String(url)) && (init?.method ?? 'GET') === 'GET') await new Promise<void>((go) => { lists.push(go); }); return answer; };
  const there = it.page();
  void there.mail.enter();
  await until(() => lists.length === 1 && there.mail.line.up);
  await settle();
  await it.offline();
  await it.offline(false);
  lists[0]!();
  await until(() => lists.length > 1);
  await settle(80);
  expect(sent()).toEqual([]);
  await until(() => { lists.forEach((go) => go()); return out(there).length === 1; });
  // When that list can not be had it is asked for again, and the mail goes then.
  it.close(); it = new Browser();
  const next = await written();
  await it.offline();
  void next.one.mail.send(next.id);
  await settle();
  it.kill(next.one);
  it.server.offline = false;
  const real = it.server.fetch;
  let no = 2;
  it.server.fetch = async (url, init) => (/\/api\/drafts$/.test(String(url)) && init?.method === 'GET' && no-- > 0 ? new Response('{}', { status: 500 }) : real(url, init));
  const three = it.page();
  void three.mail.enter();
  await until(() => out(three).length === 1);
});

test('the hour that was chosen is there again when the sending is refused on a page that was loaded anew since', async () => {
  const { one, id } = await written(), hour = it.clock + 90_000;
  await it.offline();
  void one.mail.send(id, { goAt: hour });
  await settle();
  it.kill(one);
  const two = it.page();
  void two.mail.enter();
  await until(() => two.mail.phase === 'in' && two.mail.waiting.length === 1);
  it.server.refuseNext = { text: 'Not sent. The signature of this mailbox was changed.', fix: 'Look at it, then send it.', of: 'send' };
  await it.offline(false);
  await until(() => two.said.length);
  expect([two.mail.hours.get(two.mail.drafts.all.get(id)!.key), two.mail.waiting.length]).toEqual([hour, 0]);
});
