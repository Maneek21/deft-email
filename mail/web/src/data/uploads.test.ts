/** Files and sending, against the stand-in: what the person sees while something goes up, waits or fails, and what reaches the server. */
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Outgoing } from '../../../shared/types.ts';
import { Mail, type Say } from './mail.ts';
import { StandIn } from './stand-in/server.ts';
import { unsend } from './stopping.ts';
import { addFiles, cancelFile, fileAgain } from './upload.ts';

const store = () => { const all = new Map<string, string>(); return { getItem: (key: string) => all.get(key) ?? null, setItem: (key: string, value: string) => void all.set(key, value), removeItem: (key: string) => void all.delete(key), clear: () => all.clear(), key: () => null, get length() { return all.size; } } as Storage; };
let server: StandIn, storage: Storage, indexedDB: IDBFactory | null, clock: number, open: Mail[], said: Say[];
const until = (what: () => unknown) => vi.waitFor(() => { if (!what()) throw new Error(`not yet: ${what}`); }, { timeout: 3000, interval: 2 });
const settle = () => new Promise((go) => setTimeout(go, 40));
async function start(): Promise<Mail> {
  const mail = new Mail({ fetch: (...args) => server.fetch(...args), storage, indexedDB, now: () => clock, online: () => true, hurry: true });
  mail.onSay = (one) => said.push(one);
  open.push(mail);
  if (!mail.kept()) mail.keeper.keep({ session: 'stand-in', until: clock + 90 * 86_400_000, who: null, name: '' });
  void mail.enter();
  await until(() => mail.phase === 'in' && mail.me);
  return mail;
}
const stop = (mail: Mail) => { const inside = mail as unknown as { life: number; stream: { stop: () => void } | null }; inside.life++; inside.stream?.stop(); mail.phase = 'signed-out'; };
const reload = async (mail: Mail) => { await settle(); open = open.filter((one) => one !== mail); stop(mail); return start(); };
const asked = (what: RegExp) => server.heard.filter((one) => what.test(one.line));
const FELIX = { name: 'Felix Brandt', email: 'felix@northgatecycles.example' };
const write = (mail: Mail, more = {}) => mail.drafts.write(null, { mode: 'new', mailbox: 'ines', to: [FELIX], subject: 'Plan', html: '<div>Here it is.</div>', files: [], ...more });
const file = (name: string, size = 2000, type = 'application/pdf') => new File([new Uint8Array(size)], name, { type });

beforeEach(() => { clock = new Date(2026, 11, 8, 10, 24).getTime(); storage = store(); indexedDB = new IDBFactory(); open = []; said = []; server = new StandIn({ now: () => clock }); });
afterEach(() => { open.forEach(stop); });

test('a file goes up by itself and then belongs to the draft', async () => {
  const mail = await start(), id = write(mail);
  addFiles(mail.uploads, id, [file('plan.pdf'), file('prices.pdf')]);
  expect(mail.uploads.of(id).map((one) => one.name)).toEqual(['plan.pdf', 'prices.pdf']);
  await until(() => mail.uploads.of(id).length === 0);
  expect(mail.drafts.all.get(id)!.body.files!.map((one) => [one.name, one.size])).toEqual([['plan.pdf', 2000], ['prices.pdf', 2000]]);
  await until(() => !mail.drafts.all.get(id)!.unsaved);
  expect(asked(/\/files$/)).toHaveLength(2);
  expect(mail.drafts.list().filter((one) => one.body.subject === 'Plan')).toHaveLength(1);
});
test('a picture in the text is named by its place first, and by its file once it is there', async () => {
  const mail = await start(), id = write(mail), [up] = addFiles(mail.uploads, id, [file('sketch.png', 90, 'image/png')], true);
  mail.drafts.write(id, { html: `<div>Look<img src="mail-file:${up}"></div>` });
  await until(() => mail.uploads.of(id).length === 0);
  const { html, files } = mail.drafts.all.get(id)!.body;
  expect(files![0]!.inline).toBe(true);
  expect(html).toBe(`<div>Look<img src="mail-file:${files![0]!.id}"></div>`);
  expect(mail.uploads.named(`<img src="mail-file:${up}">`)).toBe(`<img src="mail-file:${files![0]!.id}">`);
});
test('taking it back stops it, and nothing of it stays', async () => {
  const mail = await start(), id = write(mail);
  server.slow = 60;
  const [up] = addFiles(mail.uploads, id, [file('plan.pdf')]);
  await until(() => mail.uploads.of(id)[0]?.state === 'going');
  cancelFile(mail.uploads, up!);
  expect(mail.uploads.of(id)).toEqual([]);
  await new Promise((go) => setTimeout(go, 200));
  expect(mail.drafts.all.get(id)!.body.files).toEqual([]);
});
test('a file the server does not take says why, waits for a word, and holds the mail back', async () => {
  const mail = await start(), id = write(mail);
  await until(() => !mail.drafts.all.get(id)!.unsaved);
  server.refuseFile = { text: 'plan.exe can not be sent.', fix: 'Most mail servers do not take programs.' };
  const [up] = addFiles(mail.uploads, id, [file('plan.exe')]);
  await until(() => mail.uploads.of(id)[0]?.state === 'failed');
  expect(mail.uploads.of(id)[0]!.problem).toBe('plan.exe can not be sent. Most mail servers do not take programs.');
  expect(await mail.send(id)).toBeNull();
  expect(asked(/\/send$/)).toHaveLength(0);
  server.refuseFile = null;
  fileAgain(mail.uploads, up!);
  await until(() => mail.uploads.of(id).length === 0);
  expect((await mail.send(id))?.state).toBe('held');
});
test('too big is said at once, without sending it anywhere', async () => {
  const mail = await start(), id = write(mail);
  addFiles(mail.uploads, id, [{ name: 'film.mov', type: 'video/quicktime', size: 47 * 1024 * 1024 } as File]);
  expect(mail.uploads.of(id)[0]).toMatchObject({ state: 'failed', problem: 'film.mov is 47 MB. One file can have 25 MB. Put it online and send a link.' });
  await settle();
  expect(asked(/\/files$/)).toHaveLength(0);
});
test('sent while a file still goes up: the mail waits for it, and goes with it', async () => {
  const mail = await start(), id = write(mail);
  await until(() => !mail.drafts.all.get(id)!.unsaved);
  server.slow = 40;
  addFiles(mail.uploads, id, [file('plan.pdf')]);
  const out = await mail.send(id) as Outgoing;
  expect(out.state).toBe('held');
  const lines = server.heard.map((one) => one.line);
  expect(lines.findIndex((line) => line.endsWith('/files'))).toBeLessThan(lines.findIndex((line) => line.endsWith('/send')));
  expect(server.messageOf(out.id)!.files.map((one) => one.name)).toEqual(['plan.pdf']);
});
test('offline: files and the pressed send wait, survive a reload, and go once', async () => {
  let mail = await start();
  const id = write(mail);
  await until(() => !mail.drafts.all.get(id)!.unsaved);
  server.turn('offline', true);
  await until(() => !mail.line.up);
  addFiles(mail.uploads, id, [file('plan.pdf')]);
  mail.drafts.write(id, { html: '<div>Here it is, with the plan.</div>' });
  expect(mail.drafts.state(id)).toBe('here');
  void mail.send(id);
  const pressed = mail.sending(id)!.what as { key: string };
  mail = await reload(mail);
  expect(mail.uploads.of(id).map((one) => [one.name, one.state])).toEqual([['plan.pdf', 'waiting']]);
  expect(mail.sending(id)?.what).toMatchObject({ is: 'send', key: pressed.key });
  server.turn('offline', false);
  await until(() => mail.outgoing.size > 1 && !mail.sending(id));
  const sent = asked(/\/send$/);
  expect(sent).toHaveLength(1);
  expect(sent[0]!.body).toMatchObject({ key: pressed.key, pressedAt: clock });
  const out = [...mail.outgoing.values()].find((one) => one.subject === 'Plan')!;
  expect(server.messageOf(out.id)!.files.map((one) => one.name)).toEqual(['plan.pdf']);
  expect(server.messageOf(out.id)!.html).toContain('with the plan');
  mail = await reload(mail);
  expect(mail.uploads.of(id)).toEqual([]);
});
test('a send that waits can be stopped, and then nothing goes', async () => {
  const mail = await start(), id = write(mail);
  await until(() => !mail.drafts.all.get(id)!.unsaved);
  server.turn('offline', true);
  await until(() => !mail.line.up);
  const done = mail.send(id);
  expect(await unsend(mail, id)).toBe(true);
  expect(await done).toBeNull();
  expect(mail.sending(id)).toBeUndefined();
  server.turn('offline', false);
  await until(() => mail.line.up);
  await settle();
  expect(asked(/\/send$/)).toHaveLength(0);
  expect(mail.drafts.all.has(id)).toBe(true);
  expect(said).toEqual([]);
});
test('how the writing is kept is said as it is', async () => {
  const mail = await start(), id = write(mail);
  expect(mail.drafts.state(id)).toBe('saving');
  await until(() => mail.drafts.state(id) === 'saved');
  // The server answers but does not take it.
  server.refuseNext = { text: 'This mailbox is read only for you.', fix: null };
  mail.drafts.write(id, { html: '<div>More.</div>' });
  await until(() => mail.drafts.state(id) === 'not');
  mail.drafts.write(id, { html: '<div>More of it.</div>' });
  await until(() => mail.drafts.state(id) === 'saved');
  server.turn('offline', true);
  await until(() => !mail.line.up);
  mail.drafts.write(id, { html: '<div>On the train.</div>' });
  expect(mail.drafts.state(id)).toBe('here');
});
test('a browser that keeps nothing: offline nothing is saved, and it says so', async () => {
  indexedDB = null;
  const mail = await start(), id = write(mail);
  await until(() => mail.drafts.state(id) === 'saved');
  server.turn('offline', true);
  await until(() => !mail.line.up);
  mail.drafts.write(id, { html: '<div>On the train.</div>' });
  await until(() => mail.drafts.state(id) === 'not');
});
test('a file that raises the number of the draft is no second version of it', async () => {
  const mail = await start(), id = write(mail);
  await until(() => !mail.drafts.all.get(id)!.unsaved);
  addFiles(mail.uploads, id, [file('plan.pdf')]);
  mail.drafts.write(id, { html: '<div>Typed meanwhile.</div>' });
  await until(() => mail.uploads.of(id).length === 0 && !mail.drafts.all.get(id)!.unsaved);
  await settle();
  expect(mail.drafts.list().filter((one) => one.body.subject === 'Plan').map((one) => one.body.html)).toEqual(['<div>Typed meanwhile.</div>']);
  expect(mail.drafts.twins(id)).toEqual([]);
  expect(mail.drafts.all.get(id)!.body.files!.map((one) => one.name)).toEqual(['plan.pdf']);
  expect(server.draftList().filter((one) => one.subject === 'Plan')).toHaveLength(1);
});
test('two versions of one draft know each other, also after a reload; the one that is kept is alone again', async () => {
  let mail = await start();
  const id = write(mail);
  await until(() => !mail.drafts.all.get(id)!.unsaved);
  clock += 1000;
  mail.drafts.write(id, { html: '<div>Mine</div>' });
  server.turn('changeDraft', mail.drafts.all.get(id)!.draft!.id, '<div>From my phone</div>');
  await until(() => mail.drafts.twins(id).length === 1);
  expect(mail.drafts.twins(id)[0]!.body.html).toBe('<div>From my phone</div>');
  mail = await reload(mail);
  await until(() => mail.drafts.list().filter((one) => one.body.subject === 'Plan').length === 2);
  const [one, two] = mail.drafts.list().filter((x) => x.body.subject === 'Plan');
  expect(mail.drafts.twins(one!.id)).toEqual([two]);
  mail.drafts.drop(two!.id);
  expect(mail.drafts.twins(one!.id)).toEqual([]);
});
test('our own save coming back does not write over what stands here', async () => {
  const mail = await start(), id = write(mail);
  await until(() => !mail.drafts.all.get(id)!.unsaved);
  const { draft } = mail.drafts.all.get(id)!;
  mail.drafts.told({ ...draft!, html: '<div>Here it is.</div><!-- tidied -->' });
  expect(mail.drafts.all.get(id)!.body.html).toBe('<div>Here it is.</div>');
});
