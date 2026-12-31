/** Parts of the page that come late, or not at all: nothing that a person pressed gets lost by it, and nothing is said that is not so. */
import { afterEach, expect, test, vi } from 'vitest';
import { answer } from './copy.ts';
import type { Browser, Tab } from './stand-in/browser.ts';

/** The parts that can not be had now, and what one of them waits for that comes. */
const away = vi.hoisted(() => new Set<string>());
const slow = vi.hoisted(() => ({ until: null as Promise<void> | null }));
const hooks = vi.hoisted(() => ({ load: null as ((part: string) => void) | null }));
/** The pauses of the copy are real ones: 1, 2 and 4 seconds. */
const PAUSES = 12_000;
vi.mock('./client.ts', async (original) => {
  const real = await original<typeof import('./client.ts')>();
  return {
    ...real,
    load: (part: () => Promise<unknown>) => {
      const text = String(part);
      hooks.load?.(text);
      return [...away].some((name) => text.includes(`/${name}.ts`))
        ? Promise.reject(new real.Trouble('not-loaded', 'A part of Email could not be loaded.', 'It tries again by itself.', 503))
        : slow.until && text.includes('/mail-more.ts') ? slow.until.then(() => real.load(part)) : real.load(part);
    },
  };
});
const all: Browser[] = [];
/** A browser that has loaded nothing yet. `like`: the same one, after a new start. */
async function browser(like?: Browser) {
  vi.resetModules();
  const how = await import('./stand-in/browser.ts'), it = new how.Browser();
  if (like) Object.assign(it, { server: like.server, indexedDB: like.indexedDB, kept: like.kept });
  all.push(it);
  return { ...how, it };
}
afterEach(() => { away.clear(); slow.until = null; hooks.load = null; all.splice(0).forEach((one) => one.close()); });
const kept = async ({ mail }: Tab, store: 'rows' | 'about', key: string) => mail.copy!.in([store], 'readonly', (all) => answer(all(store).get(key)) as Promise<unknown>);
const first = ({ mail }: Tab) => [...mail.book.base.values()].find((row) => row.places.includes('inbox'))!.id;

test('a mail that waits and is stopped in a page that lacks these parts does not go out later', async () => {
  const one = await browser(), tab = await one.it.open();
  await one.it.offline();
  const id = one.write(tab);
  void tab.mail.send(id);
  await one.until(async () => (await one.it.waits(tab)).length === 1);
  await one.settle();
  one.it.kill(tab);
  away.add('copy-more').add('mail-more');
  const two = await browser(one.it), other = await two.it.open(), { stop } = await import('./stopping.ts');
  expect(other.mail.waiting).toHaveLength(1);
  expect(await stop(other.mail, other.mail.waiting[0])).toBe(true);
  expect(await two.it.waits(other)).toEqual([]);
  two.it.kill(other);
  away.clear();
  two.it.server.turn('offline', false);
  const last = await two.it.open();
  await two.settle(100);
  expect([last.mail.waiting, two.it.asked(/\/send$/)]).toEqual([[], []]);
});
test('what is pressed before they are here is written down', async () => {
  away.add('copy-more').add('mail-more');
  const { it, until } = await browser(), tab = await it.open();
  await it.offline();
  tab.mail.act([first(tab)], { do: 'move', to: 'archive' });
  await until(async () => (await it.waits(tab)).length === 1);
  expect(tab.mail.atRisk()).toBe(0);
});
test('a mail waits for as long as a part does not come, and goes once when it is here', async () => {
  away.add('mail-more');
  const one = await browser(), tab = await one.it.open();
  void tab.mail.send(one.write(tab));
  await one.until(async () => (await one.it.waits(tab)).length === 1);
  // Far more than the few tries that a server gets which can not do it.
  await one.settle(400);
  expect([tab.mail.waiting.length, tab.mail.waiting[0]?.tried, tab.said, one.it.asked(/\/send$/)]).toEqual([1, undefined, [], []]);
  // Something else in the same line goes on meanwhile.
  tab.mail.act([first(tab)], { do: 'star', star: true });
  await one.until(() => one.it.asked(/\/actions$/).length === 1);
  away.clear();
  await one.until(() => !tab.mail.waiting.length);
  await one.settle(100);
  expect(one.it.asked(/\/send$/)).toHaveLength(1);
});
test('a mail with a file waits for as long as the part that saves drafts does not come, and goes once and with its file when it is here', async () => {
  away.add('saving');
  const one = await browser(), tab = await one.it.open(), id = one.write(tab), { uploads } = tab.mail, { addFiles } = await import('./upload.ts'), [up] = addFiles(uploads, id, [one.file('plan.pdf')]);
  void tab.mail.send(id);
  // Far more tries than a file gets that the server can not take.
  await one.settle(400);
  expect([uploads.of(id).map((x) => x.state === 'failed'), tab.mail.waiting.length, tab.said, one.it.asked(/\/send$/)]).toEqual([[false], 1, [], []]);
  expect(uploads.cuts.get(up!)).toBeGreaterThan(3);
  // Something else in the same line goes on meanwhile.
  tab.mail.act([first(tab)], { do: 'star', star: true });
  await one.until(() => one.it.asked(/\/actions$/).length === 1);
  away.clear();
  await one.until(() => !tab.mail.waiting.length);
  await one.settle(100);
  expect(one.it.asked(/\/send$/)).toHaveLength(1);
  expect(one.it.server.messageOf([...tab.mail.outgoing.values()].at(-1)!.id)!.files.map((x) => x.name)).toEqual(['plan.pdf']);
});
test('a file that was taken out, and pictures that were switched off, are written down at once', async () => {
  away.add('copy-more');
  const { it, settle, file } = await browser(), tab = await it.open(), copy = tab.mail.copy!, shows = () => kept(tab, 'about', 'shows');
  expect(await copy.keepFile({ id: 'f1', draft: 'd1', name: 'plan.pdf', type: 'application/pdf', size: 3, inline: false, bytes: file('plan.pdf', 3), state: 'waiting', sent: 0, problem: null })).toBe(true);
  await copy.show('ana@paper.example', true);
  expect([(await it.store(tab)).files.length, await shows()]).toEqual([1, ['ana@paper.example']]);
  void copy.dropFiles(['f1']); void copy.show('ana@paper.example', false);
  await settle();
  // The page is closed here, and that part never came.
  expect([(await it.store(tab)).files, await shows()]).toEqual([[], []]);
});
test('what waited to be written down goes in its order, also when something else brings that part, and never after the mail was thrown away', { timeout: 20_000 }, async () => {
  away.add('copy-more');
  const { it, until, settle } = await browser(), tab = await it.open(), id = first(tab), copy = tab.mail.copy!, last = tab.mail.event! + 5, now = it.clock;
  await settle();
  away.clear();
  // Whoever reads asks for it at once, while those who write still pause.
  expect(await copy.replies()).toBe(null);
  void copy.save({ event: last }, now);
  await settle();
  expect([await kept(tab, 'about', 'event'), await kept(tab, 'rows', id)]).toEqual([undefined, undefined]);
  await until(async () => await kept(tab, 'about', 'event') === last, PAUSES);
  expect(await kept(tab, 'rows', id)).toBeTruthy();
  // Asked for before, and it comes to its turn after.
  const old = copy.save({ event: last + 1 }, now), gone = copy.forgetMail();
  await Promise.all([old, gone]);
  expect([await kept(tab, 'about', 'event'), await kept(tab, 'rows', id)]).toEqual([undefined, undefined]);
});
test('a setting saves at once without mail-more and a late answer or check never leaks to who signs in next', async () => {
  away.add('mail-more');
  const { it, until, settle } = await browser(), tab = await it.open(), { mail } = tab;
  const firstSession = mail.session!.session;
  let go = () => {}, release = () => {};
  slow.until = new Promise((done) => { go = done; });
  away.clear();
  const real = it.server.fetch, wait = new Promise<void>((done) => { release = done; });
  const settingsCalls: { keepalive?: boolean; auth: string | null }[] = [];
  it.server.fetch = async (url, init) => {
    if (init?.method === 'PATCH' && String(url).endsWith('/settings')) {
      settingsCalls.push({ keepalive: init.keepalive, auth: new Headers(init.headers).get('authorization') });
      await wait;
      return new Response('{}', { status: 500 });
    }
    return real(url, init);
  };
  void mail.setting({ theme: 'dark' });
  // Counts synchronously locally and starts saving immediately with keepalive in the originating session.
  expect(mail.me!.settings.theme).toBe('dark');
  expect(settingsCalls).toEqual([{ keepalive: true, auth: `Bearer ${firstSession}` }]);
  void mail.check(mail.me!.mailboxes);
  const checks = () => it.asked(/\/check$/).length;
  expect(checks()).toBe(0);
  await mail.signOut();
  it.server.turn('signInAs', 'tomas');
  const { searchParams } = new URL(await mail.signIn());
  await mail.finish(searchParams.get('code')!, searchParams.get('state')!);
  void mail.enter();
  await until(() => mail.phase === 'in' && mail.me?.person.id === 'tomas');
  const theirs = mail.me!.settings.theme;
  it.server.fetch = real;
  release();
  go();
  await settle(100);
  expect([settingsCalls.length + it.asked(/^PATCH \/api\/me\/settings$/).length, checks(), mail.me!.settings.theme, tab.said]).toEqual([1, 0, theirs, []]);
});
test('a setting is not lost when mail-more is unavailable and the tab closes, and reports unsaved when offline', async () => {
  away.add('mail-more');
  const { it, settle } = await browser(), tab = await it.open();
  void tab.mail.setting({ theme: 'dark' });
  expect(tab.mail.me!.settings.theme).toBe('dark');
  it.kill(tab);
  await settle();
  expect(it.asked(/^PATCH \/api\/me\/settings$/)).toHaveLength(1);
  const next = await it.open();
  expect(next.mail.me!.settings.theme).toBe('dark');
  await it.offline();
  await next.mail.setting({ theme: 'light' });
  expect(next.mail.me!.settings.theme).toBe('dark');
  expect(next.said.at(-1)?.text).toMatch(/This setting was not saved\./);
});
test('what the server said meanwhile is written down as soon as they are here, and the number of an event never without it', { timeout: 20_000 }, async () => {
  away.add('copy-more');
  const { it, until, settle } = await browser(), tab = await it.open(), id = first(tab);
  await settle();
  expect([await kept(tab, 'rows', id), await kept(tab, 'about', 'event')]).toEqual([undefined, undefined]);
  away.clear();
  await until(async () => await kept(tab, 'rows', id) && await kept(tab, 'about', 'event') === tab.mail.event, PAUSES);
});
test('the drafts, what is on its way and what Deft has are asked for once more, and so is everything when the server has lost the thread', async () => {
  away.add('mail-more');
  const { it, until, settle } = await browser(), { mail } = await it.open(), lists = () => it.asked(/\/api\/drafts$/).length;
  await settle();
  // Drafts and Scheduled say so instead of loading for ever.
  expect([mail.written, mail.drafted, mail.deft, mail.lacks]).toEqual([false, false, null, true]);
  away.clear();
  await until(() => mail.written && mail.drafted && mail.deft);
  expect(mail.lacks).toBe(false);
  // The part is here now. In a page where it never came, it is asked for anew.
  Object.assign(mail, { more_: null });
  away.add('mail-more');
  const before = lists();
  mail.hear({ n: mail.event! + 1, event: { is: 'start-again' } });
  await settle();
  expect(lists()).toBe(before);
  away.clear();
  await until(() => lists() > before && mail.drafted);
});
test('a thread that can not be opened says so, and opens by itself when it can', async () => {
  away.add('reading');
  const { it, until } = await browser(), tab = await it.open(), { mail } = tab, id = first(tab);
  void mail.open(id);
  await until(() => mail.missing.get(id)?.code === 'not-loaded');
  away.clear();
  await until(() => mail.threads.get(id)?.messages.length);
  expect(mail.missing.has(id)).toBe(false);
  // What stands beside it was asked for in vain too.
  await until(() => mail.links.has(id));
});
test('an unsaved send whose part returns on the third try goes once and never reopens', async () => {
  away.add('written').add('saving');
  let tries = 0;
  hooks.load = (part) => { if (part.includes('/saving.ts') && ++tries === 3) away.clear(); };
  const one = await browser(), tab = await one.it.open(), id = one.write(tab);
  tab.mail.drafts.notSoon(id);
  await one.until(() => tab.mail.drafts.atRisk().includes(id));
  const out = await tab.mail.send(id);
  expect([out?.state, tries, tab.said, one.it.asked(/\/send$/).length]).toEqual(['held', 3, [], 1]);
});
test('an unsaved send gives up after five retries, keeps its words across reload, does not auto-send, and repeated sends never duplicate', async () => {
  away.add('written').add('saving');
  let tries = 0;
  hooks.load = (part) => { if (part.includes('/saving.ts')) tries++; };
  const one = await browser(), tab = await one.it.open(), id = one.write(tab);
  tab.mail.drafts.notSoon(id);
  await one.until(() => tab.mail.drafts.atRisk().includes(id));
  // Online state() still reports 'saving' even though the draft is not kept locally.
  expect([tab.mail.drafts.state(id), tab.mail.drafts.pending().map((x) => x.id)]).toEqual(['saving', [id]]);
  const sent = tab.mail.send(id);
  tab.mail.act([first(tab)], { do: 'star', star: true });
  expect(await sent).toBeNull();
  await one.until(() => one.it.asked(/\/actions$/).length === 1);
  await one.until(async () => !(await one.it.waits(tab)).length);
  expect([tries, tab.mail.waiting, one.it.asked(/\/send$/), one.texts(tab)]).toEqual([6, [], [], ['Here it is.']]);
  expect(tab.said).toHaveLength(1);
  expect(tab.said[0]!.text).toMatch(/^Not sent yet\./);
  // Once reopened, leaving the page persists the unkept draft; when the part returns nothing sends by itself.
  tab.mail.leaveWords();
  one.it.kill(tab);
  hooks.load = null;
  away.clear();
  const two = await browser(one.it), next = await two.it.open();
  await two.until(() => two.texts(next).includes('Here it is.'));
  await two.until(() => next.mail.drafts.list().some((x) => x.body.subject === 'Plan' && x.draft && !x.unsaved));
  expect([next.mail.waiting, two.it.asked(/\/send$/)]).toEqual([[], []]);
  const again = next.mail.drafts.list().find((x) => x.body.subject === 'Plan')!.id;
  const [a, b] = await Promise.all([next.mail.send(again), next.mail.send(again)]);
  expect([a?.state, b?.id, two.it.asked(/\/send$/).length]).toEqual(['held', a?.id, 1]);
});
test('an unsaved send that fails to load can be stopped while retrying, and a sent mail can still be taken back', async () => {
  away.add('written').add('saving');
  let tries = 0, hit = () => {};
  const second = new Promise<void>((done) => { hit = done; });
  hooks.load = (part) => { if (part.includes('/saving.ts') && ++tries === 2) hit(); };
  const one = await browser(), tab = await one.it.open(), { unsend } = await import('./stopping.ts'), id = one.write(tab);
  tab.mail.drafts.notSoon(id);
  await one.until(() => tab.mail.drafts.atRisk().includes(id));
  const sent = tab.mail.send(id);
  await second;
  // Local not-loaded never marks the send as tried or left, so stopping succeeds cleanly.
  expect(tab.mail.sending(id)?.tried).toBeUndefined();
  expect(await unsend(tab.mail, id)).toBe(true);
  expect(await sent).toBeNull();
  hooks.load = null;
  away.clear();
  await one.settle(80);
  expect([tab.mail.waiting, one.it.asked(/\/send$/), one.texts(tab), tab.said]).toEqual([[], [], ['Here it is.'], []]);
  const out = await tab.mail.send(id);
  expect(out?.state).toBe('held');
  const back = await tab.mail.call('takeBack', { at: { id: out!.id } });
  expect([back.draft?.subject, one.it.asked(/\/send$/).length]).toEqual(['Plan', 1]);
});
test('an unsaved Send later gives up after five retries, preserves its scheduled time, and sends once when retried', async () => {
  away.add('written').add('saving');
  const one = await browser(), tab = await one.it.open(), id = one.write(tab), goAt = one.it.clock + 3_600_000;
  tab.mail.drafts.notSoon(id);
  await one.until(() => tab.mail.drafts.atRisk().includes(id));
  const key = tab.mail.drafts.all.get(id)!.key;
  expect(await tab.mail.send(id, { goAt })).toBeNull();
  expect([tab.mail.hours.get(key), tab.said.length, one.texts(tab), one.it.asked(/\/send$/)]).toEqual([goAt, 1, ['Here it is.'], []]);
  away.clear();
  await one.settle(80);
  expect(one.it.asked(/\/send$/)).toEqual([]);
  const out = await tab.mail.send(id, { goAt });
  expect([out?.state, out?.goesAt, one.it.asked(/\/send$/).length]).toEqual(['scheduled', goAt, 1]);
});
test('an unsaved thread reply gives up after five retries, keeps its thread and words, and sends once when retried', async () => {
  away.add('written').add('saving');
  const one = await browser(), tab = await one.it.open(), id = one.write(tab, { mode: 'reply', thread: 'proof', answers: 'proof-3', subject: "Re: Annual report: printer's proof for sign-off", html: '<div>Looks good to print.</div>' });
  tab.mail.drafts.notSoon(id);
  await one.until(() => tab.mail.drafts.atRisk().includes(id));
  expect(await tab.mail.send(id)).toBeNull();
  expect([tab.mail.drafts.ofThread('proof')?.body.html, tab.said.length, one.it.asked(/\/send$/)]).toEqual(['<div>Looks good to print.</div>', 1, []]);
  away.clear();
  await one.settle(80);
  expect(one.it.asked(/\/send$/)).toEqual([]);
  const out = await tab.mail.send(id);
  expect([out?.state, out?.thread, one.it.asked(/\/send$/).length]).toEqual(['held', 'proof', 1]);
});
