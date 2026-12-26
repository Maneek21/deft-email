/** The copies of our drafts in the person's own Drafts: saved, found, changed elsewhere, dropped. */
import { afterEach, beforeEach, expect, test } from 'vitest';
import { buildMail } from '../../content/build.ts';
import { isNothingPut } from '../provider.ts';
import { desk, never, type Desk } from './test/world.ts';

const MB = 1024 * 1024;
let it: Desk;
beforeEach(async () => { it = await desk(); });
afterEach(async () => { await it.close(); });
/** As send/copies.ts makes it: without the mark of a send. */
async function mime(words: string, draft = 'd1', size = 0): Promise<Uint8Array> {
  const files = size ? [{ id: 'f1', name: 'plan.pdf', type: 'application/pdf', bytes: Buffer.alloc(size, 7) }] : [];
  const { copy } = await buildMail({ draft: { mode: 'new', to: [{ name: '', email: 'ines@northwind.example' }], cc: [], bcc: [{ name: '', email: 'hidden@northwind.example' }], subject: 'Paper', html: `<p>${words}</p>`, files: files.map(({ bytes, ...one }) => ({ ...one, size: bytes.length, inline: false })), signature: false }, from: { name: 'Maya', email: it.email }, messageId: `<${draft}@studio.example>`, operation: 'none', draftId: draft, date: Date.now(), files });
  return Buffer.from(copy.toString('latin1').replace(/^X-Deft-Mail-Operation:.*\r\n/m, ''), 'latin1');
}
const text = async (ref: string) => Buffer.from((await it.provider.readDraft(ref, never))!.raw).toString('utf8');

test('saved whole, with who is hidden, and read back; written over by a newer one, of which there is only one', async () => {
  const first = await it.provider.saveDraft(null, await mime('One'), never);
  expect(await text(first)).toMatch(/One[^]*/);
  expect(await text(first)).toMatch(/^Bcc: hidden@northwind\.example\r$/m);
  const second = await it.provider.saveDraft(first, await mime('Two'), never);
  expect(second).not.toBe(first);
  expect(it.box.drafts()).toHaveLength(1);
  expect(await text(second)).toContain('Two');
  expect(await it.provider.readDraft(first, never)).toBeNull();
  expect(await it.provider.findDraft('d1', never)).toBe(second);
  expect(await it.provider.dropDraft(second, never)).toBe('dropped');
  expect(await it.provider.dropDraft(second, never)).toBe('gone');
  expect(it.box.drafts()).toEqual([]);
});
test('somebody goes on with it in Outlook: it is found as another version, not written over and not taken away', async () => {
  const ref = await it.provider.saveDraft(null, await mime('One'), never), id = it.box.drafts()[0]!.id;
  it.box.editDraft(id, (words) => { words.body.content = '<p>From Outlook</p>'; });
  const now = await it.provider.readDraft(ref, never);
  expect(now!.ref).not.toBe(ref);
  expect(Buffer.from(now!.raw).toString()).toContain('From Outlook');
  await expect(it.provider.saveDraft(ref, await mime('Two'), never)).rejects.toMatchObject({ code: 'gone' });
  expect(await it.provider.dropDraft(ref, never)).toBe('changed');
  expect(it.box.drafts().map((one) => one.id)).toEqual([id]);
  expect(await it.provider.findDraft('d1', never)).toBe(now!.ref);
  expect(await it.provider.findDraft('d1', never, [], [now!.ref])).toBeNull();
});
test('somebody goes on with it in the very moment in which ours is written: theirs stays, and ours goes away again', async () => {
  const ref = await it.provider.saveDraft(null, await mime('One'), never), id = it.box.drafts()[0]!.id;
  it.microsoft.behaviour.meanwhile = (name) => { if (name === 'messages.create') { it.microsoft.behaviour.meanwhile = null; it.box.editDraft(id, (words) => { words.body.content = 'Theirs'; }); } };
  await expect(it.provider.saveDraft(ref, await mime('Two'), never)).rejects.toMatchObject({ code: 'gone' });
  expect(it.box.drafts().map((one) => one.words!.body.content)).toEqual(['Theirs']);
});
test.each(['deleted', 'put into the bin', 'sent'])('it was %s in Outlook', async (how) => {
  const ref = await it.provider.saveDraft(null, await mime('One'), never), id = it.box.drafts()[0]!.id;
  if (how === 'sent') await it.box.sendElsewhere(id); else if (how === 'deleted') it.box.removeElsewhere(id); else it.box.move(it.box.must(id), it.box.known('deleteditems'));
  expect(await it.provider.readDraft(ref, never)).toBeNull();
  expect(await it.provider.dropDraft(ref, never)).toBe('gone');
  await expect(it.provider.saveDraft(ref, await mime('Two'), never)).rejects.toMatchObject({ code: 'gone' });
  expect(await it.provider.findDraft('d1', never)).toBeNull();
  expect(await it.provider.findSent({ draft: 'd1', elsewhere: true }, Date.now() - 60_000, never)).toEqual(how === 'sent' ? { is: 'found', ref: id } : { is: 'absent' });
});
test('another program writes it anew without our mark: it is known by its Message-ID, or by its head', async () => {
  await it.provider.saveDraft(null, await mime('One'), never);
  const [one] = it.box.drafts();
  it.box.editDraft(one!.id, () => {}, { forgets: true });
  expect(await it.provider.findDraft('d1', never, ['<d1@studio.example>'])).toContain(one!.id);
  it.box.change(one!, { messageId: '<other@outlook.example>' });
  expect(await it.provider.findDraft('d1', never, ['<d1@studio.example>'])).toContain(one!.id);
  expect(await it.provider.findDraft('d2', never, ['<d2@studio.example>'])).toBeNull();
});
test('one with a large file has its name only when all of it is there, and half of it does not stay', async () => {
  it.microsoft.behaviour.cut.push({ how: 'after', on: /AttachmentSessions/ });
  const error = await it.provider.saveDraft(null, await mime('One', 'd1', 4 * MB), never).catch((one: unknown) => one);
  expect(isNothingPut(error), 'surely nothing lies there').toBe(true);
  expect(it.box.drafts()).toEqual([]);
  let seen: string | null | undefined, half: string | undefined;
  const isHalf = () => [...it.box.drafts()[0]!.marks].find(([mark]) => mark.endsWith('DeftMailHalf'))?.[1];
  it.microsoft.behaviour.meanwhile = (name) => { if (name === 'attachments.session') { seen = [...it.box.drafts()[0]!.marks.keys()].find((mark) => mark.endsWith('DeftMailDraft')); half = isHalf(); } };
  const ref = await it.provider.saveDraft(null, await mime('One', 'd1', 4 * MB), never);
  expect([seen, half, isHalf()]).toEqual([undefined, '1', '0']);
  expect(await it.provider.findDraft('d1', never)).toBe(ref);
  expect(it.box.drafts()[0]!.words!.files[0]!.bytes.length).toBe(4 * MB);
});
test.each([['no other', false, '<d1@studio.example>'], ['the one from before', true, '<d1@studio.example>'], ['no other, also when Microsoft has given it another Message-ID', false, '<theirs@made-up.example>'], ['the one from before, also when Microsoft has given it another Message-ID', true, '<theirs@made-up.example>']])('the server ended before all of its files were there: nobody takes it for the draft, it goes away, and there is %s', async (_, before, messageId) => {
  const whole = before ? await it.provider.saveDraft(null, await mime('One'), never) : null;
  const words = { subject: 'Paper', body: { contentType: 'html' as const, content: '<p>Two</p>' }, to: [], cc: [], bcc: [], from: null, replyTo: [], headers: [{ name: 'X-Deft-Mail-Draft', value: 'd1' }], files: [] };
  const id = it.box.put({ folder: it.box.known('drafts'), draft: true, read: true, messageId, words });
  it.box.must(id).marks.set('String {5f1c1c0e-6a0f-4b7e-9d3b-2e8f0c9a7d41} Name DeftMailHalf', '1');
  expect(await it.provider.findDraft('d1', never, ['<d1@studio.example>'])).toBe(whole);
  expect(it.box.drafts().some((one) => one.id === id)).toBe(false);
});
test('the answer to a new one is lost: whoever keeps the copies finds it by its name', async () => {
  it.microsoft.behaviour.cut.push({ how: 'after', on: /POST .*\/messages$/ });
  const error = await it.provider.saveDraft(null, await mime('One'), never).catch((one: unknown) => one);
  expect(error).toBeInstanceOf(Error);
  expect(isNothingPut(error)).toBe(false);
  expect(await it.provider.findDraft('d1', never)).toContain(it.box.drafts()[0]!.id);
});
test('somebody writes in it while it is read: the words and the version belong together', async () => {
  const ref = await it.provider.saveDraft(null, await mime('One'), never), id = it.box.drafts()[0]!.id;
  let round = 0;
  it.microsoft.behaviour.meanwhile = (name) => { if (name === 'messages.value' && !round++) it.box.editDraft(id, (words) => { words.body.content = '<p>Theirs</p>'; }); };
  const now = await it.provider.readDraft(ref, never);
  expect(round).toBe(2);
  expect(Buffer.from(now!.raw).toString()).toContain('Theirs');
  expect(now!.ref).toBe(await it.provider.findDraft('d1', never));
});
test('somebody writes in it in the very moment in which it is taken away: it stays', async () => {
  const ref = await it.provider.saveDraft(null, await mime('One'), never), id = it.box.drafts()[0]!.id;
  it.microsoft.behaviour.meanwhile = (name) => { if (name === 'messages.delete') { it.microsoft.behaviour.meanwhile = null; it.box.editDraft(id, (words) => { words.body.content = 'Theirs'; }); } };
  expect(await it.provider.dropDraft(ref, never)).toBe('changed');
  expect(it.box.drafts().map((one) => one.words!.body.content)).toEqual(['Theirs']);
});
test('a mail that lies there to be sent is no copy of its draft', async () => {
  await it.provider.saveDraft(null, await mime('One'), never);
  const [one] = it.box.drafts();
  one!.marks.set([...one!.marks.keys()].find((mark) => mark.endsWith('DeftMailDraft'))!.replace('DeftMailDraft', 'DeftMailOperation'), 'o1');
  expect(await it.provider.findDraft('d1', never)).toBeNull();
});
