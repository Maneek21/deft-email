/** What people write is never lost: revisions, files, the answers of the server that got lost, and what an agent may do. */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, onTestFinished, test } from 'vitest';
import { until } from '../../test/help/server.ts';
import { filesIn, folder } from '../../test/help/store.ts';
import { readMail } from '../content/read.ts';
import { filesFolder } from '../store/files.ts';
import { restore } from '../store/restore.ts';
import { askToSend } from './index.ts';
import { newest, start, type It } from './test/start.ts';

let it: It;
afterEach(async () => { await it.one.stop(); });
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const lies = () => (existsSync(filesFolder(it.one.config.data)) ? readdirSync(filesFolder(it.one.config.data)) : []);

describe('a save', () => {
  test('whose answer was lost comes again and makes no second version', async () => {
    it = await start();
    const draft = await it.draft(), first = (await it.save(draft, { html: '<p>Once.</p>' })).body, again = (await it.save(draft, { html: '<p>Once.</p>' })).body;
    expect(again).toEqual({ draft: first.draft, also: null });
    expect((await it.drafts()).length).toBe(1);
    // Other words over a revision that is not the newest: both are kept, each with its files.
    await it.addFile(first.draft, 'plan.pdf', '%PDF-1.4 the plan');
    const [newest] = await it.drafts(), saved = (await it.save(newest, { html: '<p>From the phone.</p>' })).body.draft, { draft: mine, also } = (await it.save(newest, { html: '<p>From the desk.</p>', files: [] })).body;
    expect([saved.revision, mine.revision, mine.html, mine.files, also.html, also.files.map((one: { name: string }) => one.name)]).toEqual([4, 5, '<p>From the desk.</p>', [], '<p>From the phone.</p>', ['plan.pdf']]);
    expect((await (await fetch(it.maya.base + (await it.maya.ask('draftFile', { params: { id: also.id, file: also.files[0].id } })).body.save)).text())).toBe('%PDF-1.4 the plan');
  });
  test('is on the disk when it is answered', async () => {
    it = await start();
    const draft = await it.draft();
    const { body } = await it.save(draft, { html: '<p>The last words.</p>' });
    // No goodbye: the file is read as it lies there.
    const { openFile } = await import('../store/file.ts'), { workspaceKey, workspacePath } = await import('../store/index.ts');
    const other = openFile(workspacePath(it.one.config.data), workspaceKey(it.one.store.vault), { readonly: true });
    expect(JSON.parse(other.prepare('SELECT body FROM drafts WHERE id = ?').pluck().get(draft.id) as string).html).toBe(body.draft.html);
    other.close();
  });
  test('of a draft that was sent or thrown away finds nothing', async () => {
    it = await start();
    const draft = await it.draft(), sent = (await it.send(draft)).body;
    expect((await it.save(draft, { html: '' })).status).toBe(404);
    await it.takeBack(sent.id);
    expect((await it.save(draft, { html: 'again' })).status).toBe(200);
    expect((await it.maya.ask('dropDraft', { params: { id: draft.id } })).body).toEqual({ ok: true });
    expect((await it.save(draft, { html: '' })).status).toBe(404);
    expect(await it.drafts()).toEqual([]);
  });
});

describe('a new draft', () => {
  test('that is asked for again with its key is given as it is now, with that key, and a save of the first words keeps both', async () => {
    it = await start();
    const key = crypto.randomUUID(), first = await it.draft({ key, html: '<p>Mine.</p>' });
    expect(first).toMatchObject({ key, revision: 1, versionOf: null });
    await it.save(first, { html: '<p>From the phone.</p>' });
    const again = await it.draft({ key, html: '<p>Mine.</p>' });
    expect(again).toMatchObject({ id: first.id, revision: 2, html: '<p>From the phone.</p>' });
    const { draft, also } = (await it.save(first, { html: '<p>Mine.</p>' })).body;
    expect([draft.html, also.html, also.versionOf]).toEqual(['<p>Mine.</p>', '<p>From the phone.</p>', first.id]);
  });
  test('that has gone out is not given back as something to write on', async () => {
    it = await start();
    const key = crypto.randomUUID(), draft = await it.draft({ key }), { id } = (await it.send(draft)).body;
    expect((await it.draft({ key })).error).toMatchObject({ code: 'gone-out', text: 'This has gone out already.' });
    await it.takeBack(id);
    expect((await it.draft({ key })).id).toBe(draft.id);
  });
  test('from another tab is the other version of the first one, with files of its own, also when the first is thrown away', async () => {
    it = await start();
    const first = await it.draft(), file = (await it.addFile(first, 'plan.pdf', '%PDF-1.4 the plan')).body;
    const other = await it.draft({ versionOf: first.id, html: '<p>From the other tab.</p>', files: [file] }), third = await it.draft({ versionOf: other.id });
    expect([other.versionOf, other.files, third.versionOf]).toEqual([first.id, [file], first.id]);
    // The server's own second version of a version names the first one too.
    await it.save(other, { html: '<p>One.</p>' });
    expect((await it.save(other, { html: '<p>Two.</p>' })).body.also.versionOf).toBe(first.id);
    await it.maya.ask('dropDraft', { params: { id: first.id } });
    const { save } = (await it.maya.ask('draftFile', { params: { id: other.id, file: file.id } })).body;
    expect(await (await fetch(it.maya.base + save)).text()).toBe('%PDF-1.4 the plan');
    // One that is not there, or is somebody else's, is left out of account.
    const jonas = await it.one.signIn('u_jonas');
    it.one.share(it.mailbox, 'u_jonas', 'reply');
    expect([(await it.draft({ versionOf: 'd_none' })).versionOf, (await it.draft({ versionOf: other.id }, jonas)).versionOf]).toEqual([null, null]);
  });
});

describe('files', () => {
  test('are a part of the draft, travel with the mail, and go when nobody needs them', async () => {
    it = await start();
    const draft = await it.draft(), big = randomBytes(3_000_000);
    const added = await it.addFile(draft, 'रिपोर्ट 100%.pdf', '%PDF-1.4 report', 'application/pdf'), picture = (await it.addFile(draft, 'photo.txt', png, 'text/plain')).body, film = (await it.addFile(draft, 'film.bin', big)).body;
    expect([added.status, added.body]).toMatchObject([200, { name: 'रिपोर्ट 100%.pdf', type: 'application/pdf', size: 15, inline: false }]);
    // What a file is, its bytes say.
    expect(picture.type).toBe('image/png');
    const [now] = await it.drafts();
    expect([now.revision, now.files]).toEqual([4, [added.body, picture, film]]);
    const signed = (await it.maya.ask('draftFile', { params: { id: draft.id, file: picture.id } })).body;
    expect(Buffer.from(await (await fetch(it.maya.base + signed.show)).arrayBuffer()).equals(png)).toBe(true);
    expect((await it.maya.ask('draftFile', { params: { id: draft.id, file: film.id } })).body.show).toBeNull();
    expect((await it.maya.ask('draftFile', { params: { id: draft.id, file: 'none' } })).body.error.code).toBe('no-file');
    // The picture stands in the words, and one file is taken out again.
    const saved = (await it.save(now, { html: `<p>See</p><img src="mail-file:${picture.id}">`, files: [picture, film] })).body.draft;
    expect(saved.files.map((one: { id: string }) => one.id)).toEqual([picture.id, film.id]);
    const { id } = (await it.send(saved)).body;
    it.go();
    await it.state(id, 'accepted');
    const read = readMail(it.box.went[0]!.wire);
    expect(read.files.map(({ name, size, inline }) => [name, size, inline])).toEqual([[picture.name, png.length, true], ['film.bin', big.length, false]]);
    expect(Buffer.from(it.box.went[0]!.wire).toString('latin1')).not.toContain('report');
    // Its copy lies in Sent and is here too. Now neither the finished mail nor the files are needed.
    await until(() => it.one.store.mail(it.mailbox).list({ list: 'sent', limit: 1 }).length === 1);
    await it.one.restart();
    expect([lies(), it.row(id).mail, it.one.store.db.prepare('SELECT count(*) FROM files').pluck().get()]).toEqual([[], null, 0]);
  });

  test('one that was added meanwhile is no other version, and is never lost by a save that did not know of it', async () => {
    it = await start();
    const draft = await it.draft(), [first, second] = [(await it.addFile(draft, 'a.txt', 'a')).body, (await it.addFile(draft, 'b.txt', 'b')).body];
    const { body } = await it.save(draft, { html: '<p>Typed while they went up.</p>', files: [first] });
    expect([body.also, body.draft.files.map((one: { id: string }) => one.id), body.draft.revision]).toEqual([null, [first.id, second.id], 4]);
    // But the mail that goes is the one the person saw.
    expect((await it.send(draft)).body.error.code).toBe('newer-draft');
    // From now on this save is one that counts.
    expect((await it.save(draft, { html: '<p>From an old tab.</p>', files: [] })).body.also).toMatchObject({ files: [{ id: first.id }, { id: second.id }] });
  });

  test('the same file once more, because the answer was lost, is one file; and what is too big or empty is refused in words', async () => {
    it = await start();
    const draft = await it.draft(), all = await Promise.all([it.addFile(draft, 'a.txt', 'a'), it.addFile(draft, 'a.txt', 'a')]), twin = (await it.addFile(draft, 'a.txt', 'a')).body;
    expect(new Set([...all.map((one) => one.body.id), twin.id]).size).toBe(1);
    expect((await it.drafts())[0].files.length).toBe(1);
    expect((await it.addFile(draft, 'none.txt', '')).body.error).toMatchObject({ code: 'file-empty' });
    expect((await it.addFile(draft, 'film.mov', new Uint8Array(27_000_000))).body.error).toMatchObject({ code: 'file-too-big', text: expect.stringContaining('25 MB') });
    expect((await it.addFile(draft, 'one.bin', new Uint8Array(15_000_000).fill(1))).status).toBe(200);
    expect((await it.addFile(draft, 'two.bin', new Uint8Array(15_000_000).fill(2))).body.error).toMatchObject({ code: 'files-too-big', fix: 'Take another file out, or send two mails.' });
    // The large one again: its answer was lost, and it is there already.
    expect([(await it.addFile(draft, 'one.bin', new Uint8Array(15_000_000).fill(1))).status, (await it.drafts())[0].files.length]).toEqual([200, 2]);
    // Nothing of the refused ones stays.
    expect(it.one.store.db.prepare('SELECT count(*) FROM draft_files').pluck().get()).toBe(2);
    expect((await it.addFile({ id: 'd_none' }, 'a.txt', 'a')).status).toBe(404);
  });

  test('come along when the page writes a draft anew, and only for the one who added them', async () => {
    it = await start();
    const draft = await it.draft(), file = (await it.addFile(draft, 'a.txt', 'a')).body, again = await it.draft({ files: [file] });
    expect((await it.send(again)).status).toBe(200);
    const jonas = await it.one.signIn('u_jonas');
    it.one.share(it.mailbox, 'u_jonas', 'reply');
    const his = await it.draft({ files: [file] }, jonas), refused = await it.send(his, {}, jonas);
    expect(refused.body.error).toMatchObject({ code: 'file-gone', text: 'The file a.txt is no longer here.' });
    expect((await jonas.ask('draftFile', { params: { id: his.id, file: file.id } })).status).toBe(404);
  });

  test('one that is missing after a restore: the draft says so and does not go without it', async () => {
    const place = folder(), backups = join(place.path, 'backups');
    onTestFinished(place.remove);
    mkdirSync(backups);
    it = await start('folders', { rig: { path: place.path, config: { backups } } });
    const draft = await it.draft();
    await it.addFile(draft, 'plan.pdf', '%PDF-1.4');
    await it.one.deps.backup.run();
    await it.one.restart(() => {
      rmSync(filesFolder(backups), { recursive: true }); rmSync(filesFolder(filesIn(place.path).data), { recursive: true });
      restore(filesIn(place.path), newest(backups), () => {});
    });
    const maya = await it.one.signIn('u_maya', it.one.page()), [back] = await it.drafts(maya);
    expect(back.mayHaveGone).toContain('The file plan.pdf is missing');
    expect((await it.send(back, { sureItDidNotGo: true }, maya)).body.error).toMatchObject({ code: 'file-gone', fix: 'Take it out of the mail and add it again.' });
  });
});

describe('an answer that the page did not fill in', () => {
  const list = { from: { name: 'Bea', email: 'bea@lanternbooks.example' }, to: [{ name: '', email: 'hello@studio.example' }, { name: '', email: 'ines@northwind.example' }], cc: [{ name: '', email: 'maya@studio.example' }], subject: 'AW: Samples' };
  test('goes to the right people, from the address the mail came to, in its thread', async () => {
    it = await start('labels', { mail: list, sendAs: [{ name: 'Maya', email: 'maya@studio.example' }, { name: 'Studio', email: 'hello@studio.example' }] });
    const answer = (mode: string) => it.maya.ask('newDraft', { in: { mode, mailbox: it.mailbox, answers: it.message, key: crypto.randomUUID() } });
    expect((await answer('reply')).body).toMatchObject({ from: 'hello@studio.example', to: [{ email: 'bea@lanternbooks.example' }], cc: [], subject: 'Re: Samples', thread: it.thread });
    const all = (await answer('all')).body;
    expect(all).toMatchObject({ from: 'hello@studio.example', to: [{ email: 'bea@lanternbooks.example' }], cc: [{ email: 'ines@northwind.example' }] });
    const { id } = (await it.send(all)).body;
    it.go();
    await it.state(id, 'accepted');
    expect(readMail(it.box.went[0]!.wire).from).toEqual({ name: 'Studio', email: 'hello@studio.example' });
    // A new message has nobody yet and comes from the main address.
    expect((await it.maya.ask('newDraft', { in: { mode: 'new', mailbox: it.mailbox, key: crypto.randomUUID() } })).body).toMatchObject({ from: 'maya@studio.example', to: [], thread: null });
  });
  test('a forwarded mail takes its files along, and the person can take one out', async () => {
    const raw = Buffer.from(['Message-ID: <f@x.example>', 'From: ines@northwind.example', 'To: maya@studio.example', 'Subject: Two files', 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary=b', '', '--b', 'Content-Type: text/plain', '', 'See both.', '--b',
      'Content-Type: text/plain', 'Content-Disposition: attachment; filename=one.txt', '', 'one', '--b', 'Content-Type: text/plain', 'Content-Disposition: attachment; filename=two.txt', '', 'two', '--b--', ''].join('\r\n'));
    it = await start('folders', { mail: { raw } });
    const draft = (await it.maya.ask('newDraft', { in: { mode: 'forward', mailbox: it.mailbox, answers: it.message, key: crypto.randomUUID() } })).body;
    expect([draft.to, draft.subject, draft.files.map((one: { name: string }) => one.name)]).toEqual([[], 'Fwd: Two files', ['one.txt', 'two.txt']]);
    const { save } = (await it.maya.ask('draftFile', { params: { id: draft.id, file: draft.files[1].id } })).body;
    expect((await (await fetch(it.maya.base + save)).text()).trim()).toBe('two');
    const own = (await it.addFile(draft, 'three.txt', 'three')).body, [now] = await it.drafts();
    const ready = (await it.save(now, { to: [it.ines], files: [draft.files[1], own] })).body.draft, { id } = (await it.send(ready)).body;
    it.go();
    await it.state(id, 'accepted');
    const read = readMail(it.box.went[0]!.wire);
    expect([read.files.map((one) => one.name), read.html + read.quoted]).toEqual([['two.txt', 'three.txt'], expect.stringContaining('See both.')]);
  });
});

describe('an agent', () => {
  test('changes only its own drafts, only until the person has touched them, and sends nothing', async () => {
    it = await start();
    const { id: agentId, key } = it.one.agent('u_maya', ['read', 'draft'], [it.mailbox]), helper = it.one.page(key);
    helper.server = it.maya.server;
    const mine = await it.draft(), secret = (await it.maya.ask('newDraft', { in: { mode: 'new', mailbox: it.mailbox, key: '3f0a2f0e-2f3a-4a52-9d6f-0b1a7f3f1c11', html: 'Mine alone.' } })).body;
    expect((await it.save(mine, { html: 'x' }, helper)).status).toBe(404);
    // Not even with the key of a draft of the person does it get to see one.
    expect((await it.draft({ key: '3f0a2f0e-2f3a-4a52-9d6f-0b1a7f3f1c11' }, helper)).error.code).toBe('not-found');
    expect(secret.html).toBe('Mine alone.');
    const draft = await it.draft({ mode: 'reply', answers: it.message, thread: it.thread }, helper);
    expect([draft.writtenBy, draft.edited]).toEqual(['Helper', false]);
    const better = (await it.save(draft, { html: '<p>Better.</p>' }, helper)).body.draft;
    const who = { is: 'agent' as const, agent: agentId, name: 'Helper', may: ['read' as const, 'draft' as const], person: it.one.deps.auth.person(it.one.person('u_maya'))! };
    expect(askToSend(it.one.deps, who, draft.id, 'The person waits for it.').askedToSend).toMatchObject({ by: 'Helper', note: 'The person waits for it.' });
    it.go();
    await quietly();
    expect(it.box.went).toEqual([]);
    expect((await it.send(better, {}, helper)).status).toBe(403);
    expect((await it.addFile(better, 'a.txt', 'a', 'text/plain', helper)).status).toBe(403);
    // A file is a touch of the person like any other.
    await it.addFile(better, 'a.txt', 'a');
    expect((await it.save(better, { html: 'mine again' }, helper)).body.error.code).toBe('person-has-it');
    expect(() => askToSend(it.one.deps, who, draft.id, '')).toThrow('person-has-it');
    const [now] = (await it.drafts()).filter((one: { id: string }) => one.id === draft.id);
    expect([now.edited, now.html, now.askedToSend.by]).toEqual([true, '<p>Better.</p>', 'Helper']);
    // Only the person sends it. Then the question is answered.
    const out = (await it.send(now)).body;
    expect((await it.takeBack(out.id)).body.draft.askedToSend).toBeNull();
  });
});
const quietly = () => new Promise((done) => setTimeout(done, 80));

test('a draft with 20 MB does not make the copy of every five minutes larger', async () => {
  const place = folder(), backups = join(place.path, 'backups'), size = () => statSync(newest(backups)).size;
  onTestFinished(place.remove);
  mkdirSync(backups);
  it = await start('folders', { rig: { path: place.path, config: { backups } } });
  const draft = await it.draft();
  await it.one.deps.backup.run();
  const before = size();
  for (const n of [1, 2]) expect((await it.addFile(draft, `film ${n}.mov`, randomBytes(10_000_000))).status).toBe(200);
  it.one.clock.ahead += 5 * 60_000;
  await it.one.deps.backup.run();
  expect(size() - before).toBeLessThan(40_000);
  const files = readdirSync(filesFolder(backups));
  expect([files.length, files.every((name) => statSync(join(filesFolder(backups), name)).size > 10_000_000)]).toEqual([2, true]);
  // Pressed Send: the finished mail lies beside it too, and the copy still does not grow.
  await it.send((await it.drafts())[0]);
  it.one.clock.ahead += 1000;
  await it.one.deps.backup.run();
  expect([size() - before < 60_000, readdirSync(filesFolder(backups)).length]).toEqual([true, 3]);
  await it.one.running.stop();
});
