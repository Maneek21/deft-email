/** Sending: what is certain and what is not, one copy in Sent, large files, and who sees whom. */
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { buildMail } from '../../content/build.ts';
import { frozen } from '../../../test/provider-suite.ts';
import type { FrozenMail, SendResult } from '../provider.ts';
import { SignedOut, SlowDown } from '../provider.ts';
import { desk, never, quick, REFUSED, type Desk } from './test/world.ts';

const INES = 'ines@northwind.example', JONAS = 'jonas@northwind.example', HIDDEN = 'hidden@northwind.example', MB = 1024 * 1024, HOUR = 3_600_000;
let it: Desk;
beforeEach(async () => { it = await desk(); });
afterEach(async () => { await it.close(); });

/** A mail as the server makes it. */
async function made(more: { bcc?: string[]; files?: { name: string; size: number; picture?: boolean }[]; answers?: Uint8Array; calendar?: string; from?: string; operation?: string; at?: number } = {}): Promise<FrozenMail> {
  const operation = more.operation ?? crypto.randomUUID(), files = (more.files ?? []).map((one, i) => ({ id: `f${i}`, name: one.name, type: one.picture ? 'image/png' : 'application/pdf', bytes: Buffer.alloc(one.size, i + 1), picture: one.picture })), from = { name: 'Maya Lindqvist', email: more.from ?? it.email };
  const built = await buildMail({
    draft: { mode: more.answers ? 'reply' : 'new', to: [{ name: 'Inés Duarte, Paper', email: INES }], cc: [{ name: '', email: JONAS }], bcc: (more.bcc ?? []).map((email) => ({ name: '', email })), subject: 'Größe & “paper” 紙', html: `<p>The grey one – <b>please</b> 紙.</p>${files.filter((one) => one.picture).map((one) => `<img src="mail-file:${one.id}">`).join('')}`, files: files.map(({ id, name, type, bytes, picture }) => ({ id, name, type, size: bytes.length, inline: picture ?? false })), signature: false },
    from, messageId: `<${operation}@studio.example>`, operation, draftId: `d-${operation}`, date: more.at ?? Date.now(), files, answers: more.answers ?? null, ...(more.calendar ? { calendar: more.calendar } : {}),
  });
  return { operation, draft: `d-${operation}`, messageId: built.messageId, from, to: built.to, wire: built.wire, copy: built.copy, utf8: built.utf8, thread: { threadRef: null, answers: null } };
}
const text = (index = 0) => Buffer.from(it.box.went[index]!.wire).toString('utf8');
const nothingWent = (result: SendResult, later: boolean) => { expect(result).toMatchObject({ is: 'nothing-went', later }); expect(it.box.went).toEqual([]); expect(it.box.drafts(), 'something lies in Drafts still').toEqual([]); };
const unsure = { is: 'answered', people: [{ is: 'unsure' }, { is: 'unsure' }] };

describe('what goes out', () => {
  test('the words, the people with their names, the subject and our own marks', async () => {
    const mail = await made({ bcc: [HIDDEN] }), result = await it.provider.send(mail, never), [went] = it.box.went;
    expect(result).toMatchObject({ is: 'answered', people: [{ email: INES, is: 'accepted' }, { email: JONAS, is: 'accepted' }, { email: HIDDEN, is: 'accepted' }] });
    expect(went).toMatchObject({ to: [INES, JONAS, HIDDEN], operation: mail.operation, draft: mail.draft, messageId: mail.messageId });
    expect(text()).not.toContain('hidden@');
    const { words } = it.box.must(went!.id);
    expect(words).toMatchObject({ subject: 'Größe & “paper” 紙', body: { contentType: 'html', content: expect.stringContaining('The grey one – <b>please</b> 紙.') }, to: [{ emailAddress: { name: 'Inés Duarte, Paper', address: INES } }], cc: [{ emailAddress: { address: JONAS } }], bcc: [{ emailAddress: { address: HIDDEN } }], from: { emailAddress: { name: 'Maya Lindqvist', address: it.email } } });
    expect(words!.headers.map((one) => one.name.toLowerCase()).sort()).toEqual(['x-deft-mail-draft', 'x-deft-mail-operation']);
  });
  test('its place in Sent is known, there is one copy, and nothing is left in Drafts', async () => {
    const mail = await made(), result = await it.provider.send(mail, never), sent = it.box.mails('sent');
    expect(sent.map((one) => one.ref)).toEqual([(result as { ref: string }).ref]);
    expect(it.box.drafts()).toEqual([]);
    expect(await it.provider.findSent({ operation: mail.operation, messageId: mail.messageId }, Date.now() - HOUR, never)).toEqual({ is: 'found', ref: sent[0]!.ref });
  });
  test('an answer says what it answers', async () => {
    const old = Buffer.from(`Message-ID: <first@northwind.example>\r\nReferences: <root@northwind.example>\r\nFrom: ${INES}\r\nTo: ${it.email}\r\nSubject: Paper\r\nDate: Fri, 25 Dec 2026 10:00:00 +0000\r\n\r\nWhich one?\r\n`);
    await it.provider.send(await made({ answers: old }), never);
    expect(text()).toMatch(/^In-Reply-To: <first@northwind\.example>\r$/m);
    expect(text().replace(/\r\n[ \t]+/g, ' ')).toMatch(/^References: <root@northwind\.example> <first@northwind\.example>\r$/m);
  });
  test('an answer to an invitation goes as it is, with the part that calendars read, and is ours all the same', async () => {
    it.microsoft.behaviour.losesLines = true;
    const calendar = 'BEGIN:VCALENDAR\r\nMETHOD:REPLY\r\nBEGIN:VEVENT\r\nUID:1\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n', mail = await made({ calendar });
    expect(await it.provider.send(mail, never)).toMatchObject({ is: 'answered', people: [{ is: 'accepted' }, { is: 'accepted' }] });
    expect(text()).toMatch(/content-type: text\/calendar;[^\r]*method=REPLY/i);
    expect(it.box.went[0]!.operation).toBe(mail.operation);
  });
  test('large files go piece by piece, small ones with the words, and each arrives as it was', async () => {
    const mail = await made({ files: [{ name: 'Muster größe.pdf', size: 9 * MB + 5 }, { name: 'small.pdf', size: 1000 }, { name: 'middle.pdf', size: 2_900_000 }, { name: 'view.png', size: 2000, picture: true }] });
    expect(await it.provider.send(mail, never)).toMatchObject({ is: 'answered', people: [{ is: 'accepted' }, { is: 'accepted' }] });
    const files = Object.fromEntries(it.box.went[0]!.files.map((file) => [file.name, file]));
    expect(Object.keys(files).sort()).toEqual(['Muster größe.pdf', 'middle.pdf', 'small.pdf', 'view.png']);
    expect(files['Muster größe.pdf']!.bytes.equals(Buffer.alloc(9 * MB + 5, 1))).toBe(true);
    expect(files['middle.pdf']!.bytes.length).toBe(2_900_000);
    expect(files['view.png']).toMatchObject({ inline: true });
    expect(it.box.must(it.box.went[0]!.id).words!.body.content).toContain(`src="cid:${files['view.png']!.cid}"`);
    expect(it.box.calls.filter((one) => one.name === 'attachments.session')).toHaveLength(1);
    expect(it.box.mails('sent')).toHaveLength(1);
  });
  test('another address of the mailbox can be the sender, and no other', async () => {
    it.box.aliases = ['hello@studio.example', `maya@studio.onmicrosoft.com`];
    expect((await it.provider.check(never)).sendAs.map((one) => one.email)).toEqual([it.email, 'hello@studio.example']);
    expect(await it.provider.send(await made({ from: 'hello@studio.example' }), never)).toMatchObject({ is: 'answered' });
    expect(await it.provider.send(await made({ from: 'other@studio.example' }), never)).toMatchObject({ is: 'nothing-went', code: 'not-ours', later: false });
    expect(it.box.went).toHaveLength(1);
  });
});

describe('a no is certain', () => {
  test('too large: the limit is known before, and said', async () => {
    it.box.largest = 5 * MB;
    await it.provider.check(never);
    expect(it.provider.largest).toBe(5 * MB);
    const result = await it.provider.send(await made({ files: [{ name: 'a.pdf', size: 5 * MB }] }), never);
    nothingWent(result, false);
    expect(result).toMatchObject({ code: 'too-big', certain: true, text: expect.stringContaining('5 MB at the most') });
  });
  test('too large, and Microsoft says so only when the file comes', async () => {
    it.box.saysLargest = false; it.box.largest = 5 * MB;
    await it.provider.check(never);
    expect(it.provider.largest).toBeNull();
    const result = await it.provider.send(await made({ files: [{ name: 'a.pdf', size: 5 * MB }] }), never);
    nothingWent(result, false);
    expect(result).toMatchObject({ code: 'too-big', certain: true, text: expect.stringContaining('35 MB') });
  });
  test('an address that can not be: To and Cc are for the person to correct, a hidden one is left out and said', async () => {
    const mail = await made(), wrong = { ...mail, to: [REFUSED], copy: Buffer.from(Buffer.from(mail.copy).toString('latin1').replace(/^To: .*$/m, `To: ${REFUSED}`).replace(/^Cc: .*\r\n/m, ''), 'latin1') };
    nothingWent(await it.provider.send(wrong, never), false);
    expect(await it.provider.send(frozen({ email: it.email }, [INES, REFUSED]), never)).toMatchObject({ is: 'answered', people: [{ is: 'accepted' }, { is: 'refused' }] });
  });
  test('a mail that names others too is not sent to them again', async () => { nothingWent(await it.provider.send({ ...await made(), to: [JONAS] }, never), false); });
  test.each([['a no in words', { status: 400, code: 'ErrorInvalidRecipients' }, 'bad-address'], ['the limit of the day', { status: 403, code: 'ErrorSubmissionQuotaExceeded' }, 'limit'], ['not from this address', { status: 403, code: 'ErrorSendAsDenied' }, 'not-ours']])('%s', async (_, say, code) => {
    it.microsoft.behaviour.say.push({ ...say, on: /messages\.send/ });
    const result = await it.provider.send(await made(), never);
    nothingWent(result, false);
    expect(result).toMatchObject({ code });
  });
  test('asked to wait, with its time', async () => {
    it.microsoft.behaviour.say.push({ status: 429, code: 'ApplicationThrottled', headers: { 'Retry-After': '90' }, on: /messages\.send/ });
    const error = await it.provider.send(await made(), never).catch((one: unknown) => one);
    expect(error).toBeInstanceOf(SlowDown);
    expect((error as SlowDown).waitMs).toBe(90_000);
    expect(it.box.went).toEqual([]);
  });
  test.each(['the same server', 'the server after a new start'])('what could not be taken out of Drafts while it had to wait goes away with the next try, by %s', async (who) => {
    await it.close();
    const other = await quick(); it = other;
    it.microsoft.behaviour.say.push({ status: 429, code: 'ApplicationThrottled', headers: { 'Retry-After': '90' }, on: /messages\.send/ });
    const mail = await made({ at: Date.now() + 5000 });
    await it.provider.send(mail, never).catch(() => {});
    expect(it.box.drafts()).toHaveLength(1);
    other.time.at += 100_000;
    // One that has just started knows of no try before it.
    expect(await (who === 'the same server' ? it.provider : it.more()).send(mail, never)).toMatchObject({ is: 'answered' });
    expect(it.box.went).toHaveLength(1);
    expect(it.box.drafts(), 'somebody could send it from there').toEqual([]);
  });
  test.each([['', false, false], [' when they have put it into the archive since', true, false], [' when they have put it into the archive since, and the server has begun anew', true, true]])('one that a person sends out of Drafts while it has to wait does not go once more%s', async (_, archived, anew) => {
    await it.close();
    const other = await quick(); it = other;
    it.microsoft.behaviour.say.push({ status: 429, code: 'ApplicationThrottled', headers: { 'Retry-After': '90' }, on: /messages\.send/ });
    const mail = await made({ at: Date.now() + 5000 });
    await it.provider.send(mail, never).catch(() => {});
    const { id } = it.box.drafts()[0]!;
    await it.box.sendElsewhere(id);
    if (archived) it.box.move(it.box.must(id), it.box.known('archive'));
    other.time.at += 100_000;
    expect(await (anew ? it.more() : it.provider).send(mail, never), 'to whom it went, only the person knows').toEqual({ is: 'answered', ref: id, people: [] });
    expect(it.box.went).toHaveLength(1);
    if (!archived) expect(await it.provider.findSent({ operation: mail.operation, messageId: mail.messageId }, Date.now() - HOUR, never)).toEqual({ is: 'found', ref: id });
  });
  test.each([['while we look for it', false, false, false], ['while we look for it, and the server has begun anew', false, false, true], ['right before we put it into the bin, because they had written in it', true, true, false], ['right before we put it into the bin, and the server has begun anew', true, false, true]])('one that a person sends out of Drafts after it had to wait, %s, does not go once more', async (_, bin, written, anew) => {
    await it.close();
    const other = await quick(); it = other;
    it.microsoft.behaviour.say.push({ status: 429, code: 'ApplicationThrottled', headers: { 'Retry-After': '90' }, on: /messages\.send/ });
    const mail = await made({ at: Date.now() + 5000 });
    await it.provider.send(mail, never).catch(() => {});
    const { id } = it.box.drafts()[0]!;
    if (written) it.box.editDraft(id, (words) => { words.body.content = '<p>Theirs</p>'; });
    other.time.at += 100_000;
    it.microsoft.behaviour.meanwhile = async (name, query) => {
      if (bin ? name !== 'messages.move' : !query.get('$expand')?.includes('DeftMailLeaves')) return;
      it.microsoft.behaviour.meanwhile = null;
      await it.box.sendElsewhere(id);
    };
    expect(await (anew ? it.more() : it.provider).send(mail, never)).toEqual({ is: 'answered', ref: id, people: [] });
    expect([it.box.went.length, it.box.drafts(), it.box.mails('sent').map((one) => one.ref), it.box.mails('bin')]).toEqual([1, [], [id], []]);
  });
  test.each([['the same server', false], ['the server after a new start', true]])('one that a person sends out of Drafts while it has to wait does not go once more, also when Microsoft does not say then what lies in Drafts: %s', async (_, anew) => {
    await it.close();
    const other = await quick(); it = other;
    it.microsoft.behaviour.say.push({ status: 429, code: 'ApplicationThrottled', headers: { 'Retry-After': '90' }, on: /messages\.send/ });
    const mail = await made({ at: Date.now() + 5000 });
    await it.provider.send(mail, never).catch(() => {});
    const { id } = it.box.drafts()[0]!;
    await it.box.sendElsewhere(id);
    other.time.at += 100_000;
    it.microsoft.behaviour.say.push({ status: 400, code: 'ErrorInvalidRequest', on: /messages\.list/ });
    expect(await (anew ? it.more() : it.provider).send(mail, never)).toEqual({ is: 'answered', ref: id, people: [] });
    expect(it.box.went).toHaveLength(1);
  });
  test.each([['a mail', undefined], ['an answer to an invitation', 'BEGIN:VCALENDAR\r\nMETHOD:REPLY\r\nEND:VCALENDAR\r\n']])('%s that a person sends out of Drafts right after it was put there has gone, also when we never heard that it was there', async (_, calendar) => {
    it.microsoft.behaviour.cut.push({ how: 'after', on: /POST .*\/messages$/ });
    it.microsoft.behaviour.meanwhile = async (name, query) => { if (!query.get('$expand')?.includes('DeftMailLeaves')) return; it.microsoft.behaviour.meanwhile = null; await it.box.sendElsewhere(it.box.drafts()[0]!.id); };
    const result = await it.provider.send(await made({ at: Date.now() + 5000, ...(calendar ? { calendar } : {}) }), never);
    expect(it.box.went).toHaveLength(1);
    expect(result).toEqual({ is: 'answered', ref: it.box.mails('sent')[0]!.ref, people: [] });
  });
  test.each([['it gets its last mark, and that fails', /messages\.update/, /messages\.update/], ['the file is put there, and Microsoft does not take it then', /attachments\.create/, /messages\.send/], ['the file is put there, and the answer to that is lost', /attachments\.create/, null]])('one with a large file in which a person writes while %s, lies in the bin with their words', async (_, during, on) => {
    let id = '';
    it.microsoft.behaviour.meanwhile = (name) => { if (!during.test(name)) return; it.microsoft.behaviour.meanwhile = null; ({ id } = it.box.drafts()[0]!); it.box.editDraft(id, (words) => { words.body.content = '<p>Theirs</p>'; }); };
    if (on) it.microsoft.behaviour.say.push({ status: 400, code: 'ErrorInvalidRequest', on }); else it.microsoft.behaviour.cut.push({ how: 'after', on: /POST .*\/attachments$/ });
    nothingWent(await it.provider.send(await made({ files: [{ name: 'a.pdf', size: 2_900_000 }] }), never), !on);
    expect([it.box.drafts(), it.box.must(id).folder, it.box.must(id).words!.body.content]).toEqual([[], it.box.known('deleteditems'), '<p>Theirs</p>']);
  });
  test('one with a large file to which a person adds a file of their own meanwhile, lies in the bin with it', async () => {
    let id = '';
    it.microsoft.behaviour.meanwhile = (name) => { if (name !== 'attachments.create') return; it.microsoft.behaviour.meanwhile = null; ({ id } = it.box.drafts()[0]!); it.box.editDraft(id, (words) => { words.files.push({ name: 'theirs.pdf', type: 'application/pdf', cid: null, inline: false, bytes: Buffer.from('theirs') }); }); };
    it.microsoft.behaviour.say.push({ status: 400, code: 'ErrorInvalidRequest', on: /messages\.send/ });
    nothingWent(await it.provider.send(await made({ files: [{ name: 'a.pdf', size: 2_900_000 }] }), never), false);
    expect([it.box.drafts(), it.box.must(id).folder, it.box.must(id).words!.files.map((one) => one.name).sort()]).toEqual([[], it.box.known('deleteditems'), ['a.pdf', 'theirs.pdf']]);
  });
  test('one with a large file, from which a person takes somebody out in Drafts meanwhile, goes to the others, and nobody is said to have it', async () => {
    it.microsoft.behaviour.meanwhile = (name) => { if (name !== 'attachments.create') return; it.microsoft.behaviour.meanwhile = null; it.box.editDraft(it.box.drafts()[0]!.id, (words) => { words.cc = []; }); };
    expect(await it.provider.send(await made({ files: [{ name: 'a.pdf', size: 2_900_000 }] }), never)).toEqual({ is: 'answered', ref: it.box.mails('sent')[0]!.ref, people: [], others: true });
    expect(it.box.went.map((one) => one.to)).toEqual([[INES]]);
  });
  test.each([['the answer is lost', () => { it.microsoft.behaviour.loseSendAnswer = true; }], ['Microsoft answers with a 504', () => { it.microsoft.behaviour.say.push({ status: 504, on: /messages\.send/, done: true }); }], ['it is not in Sent yet', () => { it.microsoft.behaviour.slowSendMs = 400; }]])('nor when %s after that', async (_, then) => {
    it.microsoft.behaviour.meanwhile = (name) => { if (name !== 'attachments.create') return; it.microsoft.behaviour.meanwhile = null; it.box.editDraft(it.box.drafts()[0]!.id, (words) => { words.cc = []; }); };
    then();
    expect(await it.provider.send(await made({ files: [{ name: 'a.pdf', size: 2_900_000 }] }), never)).toEqual({ is: 'answered', ref: null, people: [], others: true });
    await expect.poll(() => it.box.went.map((one) => one.to), { timeout: 5000 }).toEqual([[INES]]);
  });
  test('nor when the person then sends it from there, right before us', async () => {
    it.microsoft.behaviour.meanwhile = async (name) => {
      const { id } = it.box.drafts()[0] ?? {};
      if (name === 'attachments.create') it.box.editDraft(id!, (words) => { words.cc = []; });
      if (name === 'messages.send') { it.microsoft.behaviour.meanwhile = null; await it.box.sendElsewhere(id!); }
    };
    it.microsoft.behaviour.say.push({ status: 400, code: 'ErrorInvalidRequest', on: /messages\.send/ });
    expect(await it.provider.send(await made({ files: [{ name: 'a.pdf', size: 2_900_000 }] }), never)).toEqual({ is: 'answered', ref: null, people: [], others: true });
    expect(it.box.went.map((one) => one.to)).toEqual([[INES]]);
  });
  test('the files are counted to the last page before a copy is taken for ours', async () => {
    let id = '';
    it.microsoft.behaviour.page = 2;
    it.microsoft.behaviour.meanwhile = (name) => { if (name !== 'messages.update') return; it.microsoft.behaviour.meanwhile = null; ({ id } = it.box.drafts()[0]!); it.box.editDraft(id, (words) => { words.files.push({ name: 'theirs.pdf', type: 'application/pdf', cid: null, inline: false, bytes: Buffer.from('theirs') }); }); };
    it.microsoft.behaviour.say.push({ status: 400, code: 'ErrorInvalidRequest', on: /messages\.send/ });
    nothingWent(await it.provider.send(await made({ files: [{ name: 'a.pdf', size: 2_900_000 }, { name: 'b.pdf', size: 1000 }] }), never), false);
    expect(it.box.must(id).folder).toBe(it.box.known('deleteditems'));
  });
  test('one with a large file that nobody has touched leaves nothing in the bin, however often Microsoft wants a pause', async () => {
    await it.close();
    const other = await quick(); it = other;
    const mail = await made({ at: Date.now() + 5000, files: [{ name: 'a.pdf', size: 2_900_000 }] });
    for (const wait of ['1', '90', '90']) {
      it.microsoft.behaviour.say.push({ status: 429, code: 'ApplicationThrottled', headers: { 'Retry-After': wait }, on: /messages\.send/ });
      await it.provider.send(mail, never).catch(() => {});
      other.time.at += 100_000;
    }
    expect(await it.provider.send(mail, never)).toMatchObject({ is: 'answered', people: [{ is: 'accepted' }, { is: 'accepted' }] });
    expect([it.box.went.length, it.box.newest().filter((one) => one.folder !== it.box.known('sentitems') && it.box.folders.has(one.folder))]).toEqual([1, []]);
  });
  test('one that a person sends out of Drafts right before we do has gone, whatever Microsoft says to us then', async () => {
    it.microsoft.behaviour.meanwhile = (name) => { if (name !== 'messages.send') return; it.microsoft.behaviour.meanwhile = null; void it.box.sendElsewhere(it.box.drafts()[0]!.id); };
    // The look at it waits for a second, so that it has gone by then.
    it.microsoft.behaviour.say.push({ status: 400, code: 'ErrorInvalidRequest', on: /messages\.send/ }, { status: 429, code: 'ApplicationThrottled', headers: { 'Retry-After': '1' }, on: /messages\.get/ });
    const result = await it.provider.send(await made(), never);
    expect(it.box.went).toHaveLength(1);
    expect(result).toEqual({ is: 'answered', ref: it.box.mails('sent')[0]!.ref, people: [] });
  });
  test.each([['', false, /messages\.send/], [', also when the server has begun anew', true, /messages\.send/], [', also when it had not got its last mark', false, /messages\.update/], [', also when it had not got its last mark and the server has begun anew', true, /messages\.update/]])('one in which a person writes in Drafts while it has to wait lies in the bin with their words, and what they pressed Send on goes once%s', async (_, anew, on) => {
    await it.close();
    const other = await quick(); it = other;
    it.microsoft.behaviour.say.push({ status: 429, code: 'ApplicationThrottled', headers: { 'Retry-After': '90' }, on });
    const mail = await made({ at: Date.now() + 5000 });
    await it.provider.send(mail, never).catch(() => {});
    const { id } = it.box.drafts()[0]!;
    it.box.editDraft(id, (words) => { words.body.content = '<p>Theirs</p>'; });
    other.time.at += 100_000;
    expect(await (anew ? it.more() : it.provider).send(mail, never)).toMatchObject({ is: 'answered', people: [{ is: 'accepted' }, { is: 'accepted' }] });
    expect([it.box.went.length, it.box.drafts()]).toEqual([1, []]);
    expect(text()).not.toContain('Theirs');
    expect([it.box.must(id).draft, it.box.must(id).folder, it.box.must(id).words!.body.content]).toEqual([true, it.box.known('deleteditems'), '<p>Theirs</p>']);
  });
  test.each([['', /messages\.send/], [', also when it had not got its last mark', /messages\.update/]])('one that waited in Drafts and that nobody has touched leaves nothing in the bin%s', async (_, on) => {
    await it.close();
    const other = await quick(); it = other;
    it.microsoft.behaviour.say.push({ status: 429, code: 'ApplicationThrottled', headers: { 'Retry-After': '90' }, on });
    const mail = await made({ at: Date.now() + 5000 });
    await it.provider.send(mail, never).catch(() => {});
    const { id } = it.box.drafts()[0]!;
    other.time.at += 100_000;
    await it.provider.send(mail, never);
    expect(it.box.went).toHaveLength(1);
    expect(it.box.must(id).folder, 'Microsoft keeps what is deleted for some weeks, but not in the bin').not.toBe(it.box.known('deleteditems'));
  });
  test.each([['', ['messages.send']], [', also when it was about to be taken away', ['messages.send', 'messages.delete']]])('one that a person sends out of Drafts in a pause of a second stays in Sent and does not go once more%s', async (_, busy) => {
    for (const name of busy) it.microsoft.behaviour.say.push({ status: 429, code: 'ApplicationThrottled', headers: { 'Retry-After': '1' }, on: new RegExp(name.replace('.', '\\.')) });
    const mail = await made({ at: Date.now() + 5000 }), first = it.provider.send(mail, never).catch((error: unknown) => error);
    await expect.poll(() => it.box.calls.at(-1)?.name, { timeout: 5000 }).toBe(busy.at(-1));
    const { id } = it.box.drafts()[0]!;
    await it.box.sendElsewhere(id);
    expect(await first).toEqual({ is: 'answered', ref: id, people: [] });
    expect(it.box.went).toHaveLength(1);
    expect(it.box.mails('sent').map((one) => one.ref)).toEqual([id]);
  });
  test.each([['a file', /attachments\.create/], ['the mail itself', /messages\.create/]])('Microsoft has %s and says that it is busy: nothing goes twice', async (_, on) => {
    await it.close();
    const other = await quick(); it = other;
    it.microsoft.behaviour.say.push({ status: 503, code: 'ServiceUnavailable', headers: { 'Retry-After': '1' }, on, done: true });
    const mail = await made({ files: [{ name: 'a.pdf', size: 2_900_000 }] });
    for (let tries = 0; tries < 3 && !it.box.went.length; tries++) { await it.provider.send(mail, never).catch(() => {}); other.time.at += 10_000; }
    expect(it.box.went.map((one) => one.files.map((file) => file.name))).toEqual([['a.pdf']]);
    expect(it.box.drafts(), 'something lies in Drafts still').toEqual([]);
  });
  test('it says that it has all of a file, or the mail does not go', async () => {
    it.microsoft.behaviour.neverWhole = true;
    nothingWent(await it.provider.send(await made({ files: [{ name: 'a.pdf', size: 4 * MB }] }), never), true);
  });
  test('the answer to an invitation is not there twice when Microsoft does not say that it has it', async () => {
    it.microsoft.behaviour.losesLines = true;
    it.microsoft.behaviour.cut.push({ how: 'after', on: /POST .*\/messages$/ });
    const mail = await made({ calendar: 'BEGIN:VCALENDAR\r\nMETHOD:REPLY\r\nEND:VCALENDAR\r\n' });
    nothingWent(await it.provider.send(mail, never), true);
    expect(await it.provider.send(mail, never)).toMatchObject({ is: 'answered' });
    expect([it.box.went.length, it.box.drafts().length]).toEqual([1, 0]);
  });
  test('a right that was taken away: it says so, and nobody finds the mail in Drafts', async () => {
    it.microsoft.behaviour.say.push({ status: 403, code: 'ErrorAccessDenied', on: /messages\.send/ });
    await expect(it.provider.send(await made(), never)).rejects.toBeInstanceOf(SignedOut);
    expect([it.box.went.length, it.box.drafts().length]).toEqual([0, 0]);
  });
  test('a sign-in that is not taken, though it is new, says nothing about the mail', async () => {
    for (let i = 0; i < 2; i++) it.microsoft.behaviour.say.push({ status: 401, code: 'InvalidAuthenticationToken', on: /messages\.send/ });
    nothingWent(await it.provider.send(await made(), never), true);
  });
  test.each([['the first question', /POST .*\/messages$/, 'before'], ['the answer to it', /POST .*\/messages$/, 'after'], ['a piece of a file', /AttachmentSessions/, 'before'], ['the answer to a piece', /AttachmentSessions/, 'after']] as const)('the line breaks at %s: nothing went, nothing is left, and the next try goes', async (_, on, how) => {
    const mail = await made({ files: [{ name: 'a.pdf', size: 4 * MB }] });
    // The first two are tried again by themselves when nothing had left.
    for (let i = 0; i < 3; i++) it.microsoft.behaviour.cut.push({ how, on });
    nothingWent(await it.provider.send(mail, never), true);
    it.microsoft.behaviour.cut.length = 0;
    expect(await it.provider.send(mail, never)).toMatchObject({ is: 'answered' });
    expect(it.box.went).toHaveLength(1);
    expect(it.box.drafts()).toEqual([]);
  });
  test('signed out before it went', async () => {
    const mail = await made();
    it.microsoft.takeAway(it.email);
    await expect(it.provider.send(mail, never)).rejects.toBeInstanceOf(SignedOut);
    expect(it.box.went).toEqual([]);
  });
});

describe('nobody knows', () => {
  test('the answer is lost: unsure, never sent again, and found', async () => {
    it.microsoft.behaviour.loseSendAnswer = true;
    const mail = await made(), result = await it.provider.send(mail, never);
    expect(result).toMatchObject(unsure);
    expect(it.box.calls.filter((one) => one.name === 'messages.send')).toHaveLength(1);
    expect(await it.provider.findSent({ operation: mail.operation, messageId: mail.messageId }, Date.now() - HOUR, never)).toEqual({ is: 'found', ref: it.box.went[0]!.id });
  });
  test.each([[504, true], [500, false], [503, true]])('a %i after the question, whether it was done or not', async (status, done) => {
    it.microsoft.behaviour.say.push({ status, on: /messages\.send/, done, headers: { 'Retry-After': '5' } });
    const mail = await made(), result = await it.provider.send(mail, never);
    expect(result).toMatchObject(unsure);
    expect(it.box.calls.filter((one) => one.name === 'messages.send')).toHaveLength(1);
    expect((await it.provider.findSent({ operation: mail.operation, messageId: mail.messageId }, Date.now() - HOUR, never)).is).toBe(done ? 'found' : 'absent');
    // What was told to go is never taken away: it may still be on its way.
    expect(it.box.drafts()).toHaveLength(done ? 0 : 1);
  });
  test('an answer that can not be read says nothing: it went, and is not sent again', async () => {
    it.microsoft.behaviour.say.push({ status: 504, message: 'x'.repeat(5 * MB), on: /messages\.send/, done: true });
    expect(await it.provider.send(await made(), never)).toMatchObject(unsure);
    expect(it.box.went).toHaveLength(1);
  });
  test('a 503 that asks to wait: nobody asks before that is over', async () => {
    it.microsoft.behaviour.say.push({ status: 503, on: /messages\.send/, headers: { 'Retry-After': '90' } });
    expect(await it.provider.send(await made(), never)).toMatchObject(unsure);
    expect(it.provider.rests).toBeGreaterThan(80_000);
  });
  test('a person says that it did not go and sends the draft again: the first one goes out of Drafts when the second has gone', async () => {
    it.microsoft.behaviour.say.push({ status: 500, on: /messages\.send/ });
    const first = await made();
    expect(await it.provider.send(first, never)).toMatchObject(unsure);
    expect(it.box.drafts()).toHaveLength(1);
    expect(await it.provider.send({ ...await made(), over: [first.operation] }, never)).toMatchObject({ is: 'answered', people: [{ is: 'accepted' }, { is: 'accepted' }] });
    expect([it.box.went.length, it.box.drafts().length]).toEqual([1, 0]);
  });
  test('Microsoft says yes and takes its time: it is accepted, its place comes later, and nobody takes it out of Drafts meanwhile', async () => {
    it.microsoft.behaviour.slowSendMs = 400;
    const mail = await made(), what = { operation: mail.operation, messageId: mail.messageId };
    expect(await it.provider.send(mail, never)).toMatchObject({ is: 'answered', ref: null, people: [{ is: 'accepted' }, { is: 'accepted' }] });
    expect(await it.provider.findSent(what, Date.now() - HOUR, never)).toEqual({ is: 'absent' });
    await new Promise((over) => setTimeout(over, 500));
    expect(await it.provider.findSent(what, Date.now() - HOUR, never)).toMatchObject({ is: 'found' });
    expect(it.box.went).toHaveLength(1);
  });
  test.each(['put', 'sent'] as const)('another Message-ID, given when it is %s: ours is found by its mark', async (when) => {
    it.microsoft.behaviour.ownMessageIds = when;
    const mail = await made();
    await it.provider.send(mail, never);
    if (when === 'sent') expect(it.box.went[0]!.messageId).not.toBe(mail.messageId); else expect(it.box.went[0]!.messageId).toBe(mail.messageId);
    const found = { is: 'found', ref: it.box.went[0]!.id };
    expect(await it.provider.findSent({ operation: mail.operation, messageId: mail.messageId }, Date.now() - HOUR, never)).toEqual(found);
    expect(await it.provider.findSent({ draft: mail.draft }, Date.now() - HOUR, never)).toEqual(found);
    expect(await it.provider.findSent({ draft: mail.draft, elsewhere: true }, Date.now() - HOUR, never)).toEqual({ is: 'absent' });
  });
  test('the server ended before it was told to go: it lies in Drafts, and goes away when it is looked for', async () => {
    const operation = crypto.randomUUID(), id = it.box.put({ folder: it.box.known('drafts'), draft: true, read: true, words: { subject: 'x', body: { contentType: 'text', content: '' }, to: [], cc: [], bcc: [], from: null, replyTo: [], headers: [], files: [] } });
    it.box.must(id).marks.set('String {5f1c1c0e-6a0f-4b7e-9d3b-2e8f0c9a7d41} Name DeftMailOperation', operation);
    expect(await it.provider.findSent({ operation, messageId: `<${operation}@studio.example>` }, Date.now() - HOUR, never)).toEqual({ is: 'absent' });
    expect(it.box.drafts()).toEqual([]);
  });
  test.each([['while we look for it', false], ['right before we put it into the bin', true]])('the server ended before it was told to go, and a person sends it out of Drafts %s: it is found', async (_, bin) => {
    const mail = await made(), id = it.box.put({ raw: mail.copy, folder: it.box.known('drafts'), read: true, draft: true });
    it.microsoft.behaviour.meanwhile = async (name, query) => { if (bin ? name !== 'messages.move' : !query.get('$expand')?.includes('DeftMailLeaves')) return; it.microsoft.behaviour.meanwhile = null; await it.box.sendElsewhere(id); };
    expect(await it.provider.findSent({ operation: mail.operation, messageId: mail.messageId }, Date.now() - HOUR, never)).toEqual({ is: 'found', ref: id });
    expect(it.box.mails('sent').map((one) => one.ref)).toEqual([id]);
  });
  test('the server ended before an invitation had our marks: it goes away too', async () => {
    const mail = await made({ calendar: 'BEGIN:VCALENDAR\r\nMETHOD:REPLY\r\nEND:VCALENDAR\r\n' });
    it.box.put({ raw: mail.copy, folder: it.box.known('drafts'), read: true, draft: true });
    expect(await it.provider.findSent({ operation: mail.operation, messageId: mail.messageId }, Date.now() - HOUR, never)).toEqual({ is: 'absent' });
    expect(it.box.drafts(), 'somebody could send it from there').toEqual([]);
  });
  test('Microsoft says nothing about a mail in Sent that could be the one', async () => {
    const other = it.box.deliver({ place: 'sent', subject: 'Another program' });
    it.microsoft.behaviour.sick.set(other, 'raw');
    expect(await it.provider.findSent({ operation: 'op', messageId: '<op@studio.example>' }, Date.now() - HOUR, never)).toEqual({ is: 'cannot-tell' });
  });
});
