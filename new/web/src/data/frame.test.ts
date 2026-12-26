import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Now } from './frame.ts';
import { Mail } from './mail.ts';
import { StandIn } from './stand-in/server.ts';
import { startInFrame } from './start.ts';

const DEFT = 'https://deft.example', NEEDS = { where: 'inbox', group: 'needs' } as const;
const store = () => { const all = new Map<string, string>(); return { getItem: (key: string) => all.get(key) ?? null, setItem: (key: string, value: string) => void all.set(key, value), removeItem: (key: string) => void all.delete(key) } as Storage; };
const until = (what: () => unknown) => vi.waitFor(() => { if (!what()) throw new Error(`not yet: ${what}`); }, { timeout: 2000, interval: 2 });
const rest = () => new Promise((go) => setTimeout(go, 40));

let server: StandIn, storage: Storage, indexedDB: IDBFactory, mail: Mail;
/** Deft's own page around the frame. */
function deft(now: Now, { answers = true, codes = true, origin = DEFT } = {}) {
  const heard: { is: string; to: string }[] = [], listeners = new Set<(event: MessageEvent) => void>();
  const parent = { postMessage: (message: { is: string; url?: string }, to: string) => {
    heard.push({ is: message.is, to });
    if (!answers) return;
    if (message.is === 'who') say({ is: 'now', ...(now ?? { person: null }) });
    if (message.is === 'sign-in') { const url = new URL(message.url!); say(codes ? { is: 'code', code: url.searchParams.get('code'), state: url.searchParams.get('state') } : { is: 'no-code' }); }
  } };
  const say = (data: object, from = origin, source: unknown = parent) => queueMicrotask(() => listeners.forEach((one) => one({ origin: from, source, data: { app: 'deft-email', ...data } } as MessageEvent)));
  const self = { addEventListener: (_: string, one: (event: MessageEvent) => void) => void listeners.add(one), removeEventListener: (_: string, one: (event: MessageEvent) => void) => void listeners.delete(one) };
  return { heard, say, windows: { self, parent } as unknown as Parameters<typeof startInFrame>[2], turn: (next: Now) => { now = next; say({ is: 'now', ...(next ?? { person: null }) }); } };
}
const INES = { person: 'ines', workspace: 'saltmarsh' };

beforeEach(() => { server = new StandIn(); storage = store(); indexedDB = new IDBFactory(); mail = new Mail({ fetch: server.fetch, storage, indexedDB, now: Date.now, online: () => true, hurry: true }); mail.look([NEEDS]); });
afterEach(() => mail.hide());
const session = () => mail.keeper.keep({ session: 'stand-in', until: Date.now() + 1e9, who: null, name: '' });

test('without a session, Deft hands over a code and the mail opens', async () => {
  const page = deft(INES);
  await startInFrame(mail, DEFT, page.windows, 300);
  await until(() => mail.phase === 'in' && mail.me);
  expect([...new Set(page.heard.map((one) => `${one.is} ${one.to}`))]).toEqual([`who ${DEFT}`, `sign-in ${DEFT}`]);
});

test('a session for the same person opens without a code', async () => {
  session();
  const page = deft(INES);
  await startInFrame(mail, DEFT, page.windows, 300);
  await until(() => mail.phase === 'in');
  expect(page.heard.some((one) => one.is === 'sign-in')).toBe(false);
});

test('nothing is shown before Deft answers, and never when it does not', async () => {
  session();
  const phases = new Set<string>();
  mail.subscribe(() => phases.add(mail.phase));
  await startInFrame(mail, DEFT, deft(INES, { answers: false }).windows, 100);
  expect([...phases]).toEqual(['asking']);
  expect(mail.out.problem!.text).toBe('Deft does not answer.');
  expect(server.heard).toHaveLength(0);
});

test('another page around it is not listened to', async () => {
  session();
  const page = deft(INES, { origin: 'https://other.example' });
  await startInFrame(mail, DEFT, page.windows, 100);
  page.say({ is: 'now', ...INES }, DEFT, {});
  await rest();
  expect(mail.phase).toBe('asking');
  expect(page.heard.every((one) => one.to === DEFT)).toBe(true);
});

test('a session of someone else shows nothing, and is changed for the person in Deft', async () => {
  session();
  await startInFrame(mail, DEFT, deft(INES).windows, 300);
  await until(() => mail.phase === 'in');
  mail.hide();
  server.turn('signInAs', 'tomas');
  const seen = new Set<string>();
  mail.subscribe(() => { if (mail.phase === 'in' && mail.me) seen.add(mail.me.person.id); });
  await startInFrame(mail, DEFT, deft({ person: 'tomas', workspace: 'saltmarsh' }).windows, 300);
  await until(() => mail.phase === 'in');
  expect([...seen]).toEqual(['tomas']);
});

test('when the person in Deft changes, the mail goes at once', async () => {
  session();
  const page = deft(INES, { codes: false });
  await startInFrame(mail, DEFT, page.windows, 300);
  await until(() => mail.phase === 'in' && mail.book.base.size);
  page.turn({ person: 'tomas', workspace: 'saltmarsh' });
  await until(() => mail.phase !== 'in');
  expect(mail.book.base.size).toBe(0);
  await until(() => mail.phase === 'signed-out');
  page.turn(null);
  await until(() => mail.out.problem?.text === 'You are signed out of Deft.');
});

test('another workspace of the same person does not match either', async () => {
  session();
  await startInFrame(mail, DEFT, deft({ person: 'ines', workspace: 'other' }).windows, 300);
  await until(() => mail.phase === 'signed-out');
  expect(mail.out.problem!.text).toBe('Deft and Email do not name the same person.');
  expect(mail.book.base.size).toBe(0);
});

test('a session that ran out is renewed once without a word', async () => {
  session();
  const page = deft(INES);
  await startInFrame(mail, DEFT, page.windows, 300);
  await until(() => mail.phase === 'in');
  await rest();
  server.turn('signOutAll', 'ended');
  await until(() => mail.phase === 'in' && page.heard.some((one) => one.is === 'sign-in'));
});
