/** The copy of a draft in the provider's own Drafts: it follows what is written, brings back what was changed there, and never stands in the way. */
import { afterEach, beforeEach, expect, test } from 'vitest';
import { until } from '../../test/help/server.ts';
import { mime } from '../providers/fake/index.ts';
import { readMail } from '../content/read.ts';
import { QUIET, SENT_ELSEWHERE } from './copies.ts';
import { quiet, start, type It } from './test/start.ts';

let it: It;
beforeEach(() => { QUIET.ms = 60; });
afterEach(async () => { QUIET.ms = 4000; QUIET.bytesPerMs = 250; await it.one.stop(); });
const copies = () => [...it.box.drafts.values()].map((raw) => readMail(raw));
const text = () => copies().map((one) => one.text);
/** Somebody opens the draft in another mail program and changes it. Its place stays the same, as at Gmail. */
const elsewhere = (change: Parameters<typeof mime>[0]) => { const [ref] = it.box.drafts.keys(); it.box.drafts.set(ref!, mime(change)); it.one.deps.inside.emit('check', it.mailbox); };
const me = { name: 'Maya', email: 'maya@studio.example' };
/** The copy is there, and the server knows how it looks. */
const settled = (words: string) => until(() => text()[0]?.includes(words) && it.one.store.db.prepare('SELECT mark FROM draft_copies').pluck().get(), `no copy with ${words}`);

test('it goes there when typing has stopped, once, and as a whole mail with its Bcc people, its files and the older mail', async () => {
  it = await start();
  let draft = await it.draft({ mode: 'reply', answers: it.message, thread: it.thread, bcc: [{ name: '', email: 'bea@lanternbooks.example' }], html: '' });
  // Nothing was written yet.
  await quiet(120);
  expect(it.box.drafts.size).toBe(0);
  for (const words of ['The', 'The grey', 'The grey one.']) { draft = (await it.save(draft, { html: `<p>${words}</p>` })).body.draft; await quiet(20); }
  await it.addFile(draft, 'plan.pdf', '%PDF-1.4');
  await until(() => copies()[0]?.files.length === 1);
  expect(copies()).toMatchObject([{ text: 'The grey one.', to: [it.ines], bcc: [{ email: 'bea@lanternbooks.example' }], subject: 'Samples', files: [{ name: 'plan.pdf' }], operation: null, draft: draft.id }]);
  expect([copies()[0]!.quoted, it.box.calls.saveDraft! < 3]).toEqual([expect.stringContaining('Which paper?'), true]);
  // Sent: the copy goes when the mail has gone, and not before, because it can still be taken back.
  const { id } = (await it.send((await it.drafts())[0])).body;
  await quiet(120);
  expect(it.box.drafts.size).toBe(1);
  it.go();
  await it.state(id, 'accepted');
  await until(() => it.box.drafts.size === 0);
});

test('a draft to nobody, or to half an address, has a copy too; one that is thrown away has none', async () => {
  it = await start();
  const draft = await it.draft({ to: [], subject: 'Nobody yet' });
  await settled('The grey one.');
  expect([copies()[0]!.to, copies()[0]!.subject]).toEqual([[], 'Nobody yet']);
  const saved = (await it.save(draft, { to: [{ name: '', email: 'ines@' }, it.ines], html: '<p>Half.</p>' })).body.draft;
  await settled('Half.');
  expect(copies()[0]!.to).toEqual([it.ines]);
  await it.maya.ask('dropDraft', { params: { id: saved.id } });
  await until(() => it.box.drafts.size === 0);
});

test('what was changed there comes back as a revision, with its files, and is not sent back and forth', async () => {
  it = await start();
  it.one.store.changeMailbox(it.mailbox, { signature: 'Maya, Studio' });
  const draft = await it.draft({ mode: 'reply', answers: it.message, thread: it.thread });
  const file = (await it.addFile(draft, 'plan.pdf', '%PDF-1.4')).body;
  await settled('The grey one.');
  await until(() => copies()[0]!.files.length === 1);
  await until(() => it.one.store.db.prepare('SELECT mark IS NOT NULL AND revision = 2 FROM draft_copies').pluck().get());
  const before = it.box.calls.saveDraft;
  // In the other program one file was added, and the words are other ones.
  const raw = Buffer.from([...it.box.drafts.values()][0]!).toString('latin1').replaceAll('grey', 'blue'), boundary = /boundary="([^"]+)"/.exec(raw)![1]!;
  const changed = raw.replace(`--${boundary}--`, `--${boundary}\r\nContent-Type: text/plain; name=more.txt\r\nContent-Disposition: attachment; filename=more.txt\r\n\r\nmore\r\n--${boundary}--`);
  const [ref] = it.box.drafts.keys();
  it.box.drafts.set(ref!, Buffer.from(changed, 'latin1'));
  it.one.deps.inside.emit('check', it.mailbox);
  const now = await until(async () => { const [one] = await it.drafts(); return one.files.length === 2 && one.html.includes('blue') && one; }, 'the change did not come back');
  expect([now.id, now.files[0].id, now.files[1].name, now.signature]).toEqual([draft.id, file.id, 'more.txt', false]);
  await quiet(200);
  expect([it.box.calls.saveDraft, (await it.drafts()).length]).toEqual([before, 1]);
  // It goes out with one signature and one older mail under it.
  const { id } = (await it.send((await it.drafts())[0])).body;
  it.go();
  await it.state(id, 'accepted');
  const wire = readMail(it.box.went[0]!.wire), words = `${wire.html}${wire.quoted}`;
  expect([words.split('Which paper?').length, words.split('Maya, Studio').length, words.includes('blue'), wire.files.map((one) => one.name)]).toEqual([2, 2, true, ['plan.pdf', 'more.txt']]);
});

test('changed here and there at once: ours is the true one, theirs stands beside it, and nothing is lost', async () => {
  it = await start('labels');
  const draft = await it.draft();
  await settled('The grey one.');
  QUIET.ms = 60_000;
  await it.save(draft, { html: '<p>Changed here.</p>' });
  elsewhere({ messageId: 'x@x.example', from: me, to: [it.ines], subject: 'Samples', text: 'Changed there.', at: Date.now() });
  const both = await until(async () => { const all = await it.drafts(); return all.length === 2 && all; }, 'there are not two');
  expect(both.map((one: { id: string; html: string }) => [one.id === draft.id, one.html.replace(/<[^>]*>/g, '').trim()]).sort()).toEqual([[false, 'Changed there.'], [true, 'Changed here.']]);
  QUIET.ms = 60;
  it.go(0);
  const each = () => it.box.drafts.size === 2 && text().sort().join() === 'Changed here.,Changed there.';
  await until(each);
  await quiet(400);
  expect([each(), (await it.drafts()).length]).toEqual([true, 2]);
});

test('the provider can not take it: our draft is the true one, sending works, and it is tried again', async () => {
  it = await start();
  const provider = it.one.deps.providers.of(it.mailbox), real = provider.saveDraft!.bind(provider);
  let asked = 0;
  provider.saveDraft = async () => { asked++; throw new Error('no room'); };
  const draft = await it.draft();
  await until(() => asked === 1);
  expect((await it.drafts())[0].html).toBe('<p>The grey one.</p>');
  await quiet(100);
  expect(asked).toBe(1);
  provider.saveDraft = real;
  it.one.clock.ahead += 20_000;
  it.go(0);
  await settled('The grey one.');
  expect((await it.send(draft)).status).toBe(200);
});

test('sent from the other program: ours says so before it goes a second time. Deleted there: ours stays, and comes back there only with new words', async () => {
  it = await start('labels');
  const draft = await it.draft();
  await settled('The grey one.');
  const raw = [...it.box.drafts.values()][0]!;
  it.box.drafts.clear();
  it.box.deliver({ raw, place: 'sent' });
  it.one.deps.inside.emit('check', it.mailbox);
  await until(async () => (await it.drafts())[0].mayHaveGone);
  expect((await it.send(draft)).body.error).toMatchObject({ code: 'may-have-gone', text: SENT_ELSEWHERE });
  const other = await it.draft({ subject: 'Another' });
  await until(() => it.box.drafts.size === 1 && it.one.store.db.prepare('SELECT mark FROM draft_copies WHERE draft = ?').pluck().get(other.id));
  it.box.drafts.clear();
  it.one.deps.inside.emit('check', it.mailbox);
  await until(() => it.one.store.db.prepare('SELECT ref IS NULL FROM draft_copies WHERE draft = ?').pluck().get(other.id) === 1);
  await quiet(150);
  expect([it.box.drafts.size, (await it.drafts()).find((one: { id: string }) => one.id === other.id).mayHaveGone]).toEqual([0, null]);
  await it.save(other, { html: '<p>More.</p>' });
  await until(() => text().join() === 'More.');
});

test('what somebody writes in a mailbox of a colleague is seen by nobody else; and a draft that may have gone lies nowhere without its warning', async () => {
  it = await start();
  it.one.share(it.mailbox, 'u_jonas', 'reply');
  const jonas = await it.one.signIn('u_jonas');
  await it.draft({ html: '<p>Between us.</p>' }, jonas);
  await quiet(200);
  expect(it.box.calls.saveDraft).toBeUndefined();
  const draft = await it.draft();
  it.one.store.db.prepare("UPDATE drafts SET may_have_gone = 'Look first.' WHERE id = ?").run(draft.id);
  await quiet(200);
  expect(it.box.drafts.size).toBe(0);
});

test('a heavy draft waits longer than a light one', async () => {
  it = await start();
  QUIET.bytesPerMs = 1000;
  const draft = await it.draft();
  await it.addFile(draft, 'film.bin', new Uint8Array(400_000).fill(3));
  await quiet(200);
  expect(copies().filter((one) => one.files.length)).toEqual([]);
  await until(() => copies()[0]?.files.length === 1);
});
