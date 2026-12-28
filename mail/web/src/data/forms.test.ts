/** What stood in forms when a sign-in ran out: it is there for the one who typed it and for nobody else, for one page at a time, and goes when it was seen to. */
import { afterEach, beforeEach, expect, test } from 'vitest';
import { Browser, inside, settle, until } from './stand-in/browser.ts';
import { Copy, whoIs } from './copy.ts';
import { dropForms, leaveForms, lyingForms, openForms, takeForms, type Left } from './forms.ts';

let it: Browser;
beforeEach(() => { it = new Browser(); });
afterEach(() => { it.close(); });
const left = (id: string, tab: string, ...names: string[]): Left => ({ id, tab, at: it.clock, forms: Object.fromEntries(names.map((name) => [name, `words of ${name}`])) });
const always = () => true, never = () => false;

test('each page takes its own first, and then what a closed one has left, one after the other', async () => {
  const { mail } = await it.open(), copy = mail.copy!;
  await leaveForms(copy, [left('a', 'one', 'task')]); await leaveForms(copy, [left('b', 'two', 'event')]); await leaveForms(copy, [left('c', 'three', 'save')]);
  // The page of `two` was loaded anew, and has another name.
  expect(await takeForms(copy, 'two again', 'two', always)).toMatchObject({ own: true, next: { id: 'b', tab: 'two again', forms: { event: 'words of event' } } });
  // Loaded anew once more before anything was seen to it is still its own.
  expect(await takeForms(copy, 'two at last', 'two again', never)).toMatchObject({ own: true, next: { id: 'b' } });
  await dropForms(copy, 'b', ['event']);
  expect(await takeForms(copy, 'two at last', 'two again', never)).toEqual({ own: false, next: null });
  expect(await takeForms(copy, 'two at last', 'two again', ({ tab }) => tab !== 'one')).toMatchObject({ own: false, next: { id: 'c' } });
});
test('two pages that look in the same moment never get the same', async () => {
  const [{ mail: one }, { mail: two }] = [await it.open(), await it.open()];
  await leaveForms(one.copy!, [left('a', 'closed', 'task')]);
  const got = await Promise.all([one, two].map(({ copy, name }) => takeForms(copy!, name, null, ({ tab }) => tab === 'closed')));
  expect(got.map(({ next }) => next?.id).filter(Boolean)).toEqual(['a']);
});
test('each form is seen to by itself, and what stands in no form is counted before a sign-out', async () => {
  const { mail } = await it.open(), copy = mail.copy!, forms = async () => (await mail.unsentAll()).forms;
  await leaveForms(copy, [left('a', mail.name, 'name ines', 'signature ines', 'agent')]);
  expect(await forms()).toBe(3);
  await openForms(copy, 'a', ['name ines', 'signature ines']);
  expect(await forms()).toBe(1);
  // That page was closed since: they stand nowhere any more.
  expect(await lyingForms(copy, new Set())).toBe(3);
  await dropForms(copy, 'a', ['name ines', 'agent']);
  expect((await takeForms(copy, mail.name, null, never)).next).toMatchObject({ forms: { 'signature ines': 'words of signature ines' } });
  await dropForms(copy, 'a', ['signature ines']);
  expect(await forms()).toBe(0);
});
test('what is left again takes the place of what was left before, and the press goes back into its card in the same step', async () => {
  const tab = await it.open(), { mail } = tab, copy = mail.copy!;
  await it.offline();
  void mail.make({ name: 'makeTask', at: { id: 'proof' }, in: { key: crypto.randomUUID(), title: 'Ask', text: '', project: 'p', who: null, due: null } }, 'proof');
  await until(async () => (await it.waits(tab)).length === 1);
  await leaveForms(copy, [left('a', mail.name, 'task')]);
  await leaveForms(copy, [left('a', mail.name, 'save'), left('b', mail.name, 'task')], (await it.waits(tab))[0]!.n);
  expect(await it.waits(tab)).toEqual([]);
  // The press is a form now, and is counted once.
  expect(await copy.unsent()).toMatchObject({ presses: [], forms: ['a save', 'b task'] });
  await leaveForms(copy, [left('b', mail.name, 'connect', 'servers ines@own.example')]);
  expect((await copy.unsent())!.forms).toEqual(['a save', 'b connect']);
  expect((await takeForms(copy, mail.name, null, never)).next).toMatchObject({ id: 'a', forms: { save: 'words of save' } });
});
test('it outlives thirty days without the server, and goes with a sign-out by hand', async () => {
  const { mail } = await it.open(), who = whoIs(mail.me!);
  await leaveForms(mail.copy!, [left('a', 'closed', 'task')]);
  mail.showFrom('lena@quist.example', true);
  await settle();
  await mail.copy!.forgetMail();
  expect((await mail.copy!.read(it.clock)).shows).toEqual(['lena@quist.example']);
  expect(await lyingForms(mail.copy!, null)).toBe(1);
  await mail.signOut();
  const after = await Copy.open(who, it.indexedDB);
  expect(await lyingForms(after, null)).toBe(0);
  after.close();
});
test('fields are asked for their words also when the mail is put away after thirty days without the server', async () => {
  const { mail } = await it.open(), taken: string[] = [];
  mail.field(() => { taken.push(mail.phase); });
  await it.offline();
  it.clock += 31 * 86_400_000;
  mail.checkAge();
  expect(taken).toEqual(['in']);
  expect(mail.phase).toBe('asking');
});
test('a browser that keeps nothing says so', async () => {
  it.indexedDB = null;
  const { mail } = await it.open();
  expect(await leaveForms(mail.copy!, [left('a', mail.name, 'task')])).toBe(false);
  expect(await takeForms(mail.copy!, mail.name, mail.name, always)).toEqual({ own: false, next: null });
  expect(inside(mail).copy).not.toBeNull();
});
