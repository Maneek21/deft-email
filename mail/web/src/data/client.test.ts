import { expect, test, vi } from 'vitest';
import { call, Trouble, type Wire } from './client.ts';

function wire(answer: () => Response | Promise<Response>) {
  const asked: { url: string; init: RequestInit }[] = [], heard: (string | null)[] = [];
  const one: Wire = { fetch: async (url, init) => { asked.push({ url: String(url), init: init! }); return answer(); }, session: () => 'abc', heard: (trouble) => heard.push(trouble && trouble.code) };
  return { one, asked, heard };
}
const headers = (init: RequestInit) => init.headers as Record<string, string>;

test('fills in the path, the query, the session and the server number', async () => {
  const { one, asked, heard } = wire(() => Response.json({}));
  await call(one, 'threads', { in: { where: 'inbox', group: 'needs', limit: 50, cursor: undefined }, server: '7' });
  await call(one, 'dropSendAs', { at: { id: 'a/b', email: 'x@y.example' }, server: '7' });
  await call(one, 'act', { in: { id: '4f9c1a5e-2f0e-4d3e-9a3e-0e6f6f1d2c3b', threads: [{ id: 't', seen: 1 }], do: 'star', star: true }, server: '7' });
  await call(one, 'settings', { in: { theme: 'dark' }, server: '7' });
  expect(asked.map((x) => `${x.init.method} ${x.url}`)).toEqual(['GET /api/threads?where=inbox&group=needs&limit=50', 'DELETE /api/mailboxes/a%2Fb/send-as/x%40y.example', 'POST /api/actions', 'PATCH /api/me/settings']);
  expect(headers(asked[0]!.init)).toEqual({ authorization: 'Bearer abc' });
  expect(headers(asked[2]!.init)['x-email-server']).toBe('7');
  // A press on a thread or a setting goes on when the page is closed.
  expect(asked.map((x) => x.init.keepalive)).toEqual([undefined, undefined, true, true]);
  expect(heard).toEqual([null, null, null, null]);
});

test('a problem keeps its words', async () => {
  const { one, heard } = wire(() => Response.json({ error: { code: 'full', text: 'The folder is full.', fix: 'Empty it.' } }, { status: 409 }));
  const trouble = await call(one, 'me').catch((error: unknown) => error) as Trouble;
  expect(trouble).toMatchObject({ code: 'full', text: 'The folder is full.', fix: 'Empty it.', status: 409, passing: false });
  expect(heard).toEqual(['full']);
});

test('no line and a server that cannot answer now both pass', async () => {
  const cut = await call(wire(() => { throw new TypeError('Failed to fetch'); }).one, 'me').catch((error: unknown) => error) as Trouble;
  expect(cut).toMatchObject({ code: 'offline', passing: true });
  const busy = await call(wire(() => new Response('<html>bad gateway', { status: 502 })).one, 'me').catch((error: unknown) => error) as Trouble;
  expect(busy).toMatchObject({ code: 'later', passing: true, silent: true });
});

test('when our server says that Deft is away, the line is fine', async () => {
  const away = await call(wire(() => Response.json({ error: { code: 'deft-away', text: 'Deft does not answer.', fix: null } }, { status: 502 })).one, 'me').catch((error: unknown) => error) as Trouble;
  expect(away).toMatchObject({ code: 'deft-away', passing: true, silent: false });
  const missing = await call(wire(() => Response.json({ error: { code: 'not-built', text: 'This is not built yet.', fix: null } }, { status: 501 })).one, 'me').catch((error: unknown) => error) as Trouble;
  expect(missing).toMatchObject({ code: 'not-built', passing: false });
});

test('Defty writes for up to a minute, so its answer is waited for longer than any other, and a no says when a new day begins', async () => {
  const waits = vi.spyOn(AbortSignal, 'timeout'), { one } = wire(() => Response.json({ error: { code: 'defty-day', text: 'You have asked often.', fix: null, at: 1_800_000_000_000 } }, { status: 409 })), stop = new AbortController();
  const trouble = await call(one, 'askDefty', { at: { id: 't' }, signal: stop.signal, in: { key: '4f9c1a5e-2f0e-4d3e-9a3e-0e6f6f1d2c3b', messages: ['m'], want: 'agreed', answers: null, text: '', to: 'x', begun: false } }).catch((error: unknown) => error);
  await call(one, 'me').catch(() => {});
  expect([waits.mock.calls.flat(), trouble]).toMatchObject([[65_000, 30_000], { code: 'defty-day', at: 1_800_000_000_000 }]);
  waits.mockRestore();
});
