/** A whole server with a small Deft beside it, and a page that asks it things. */
import { randomBytes } from 'node:crypto';
import { api, type Api } from '../../shared/api.ts';
import type { Numbered } from '../../shared/events.ts';
import type { May } from '../../shared/types.ts';
import * as agents from '../../server/agents/index.ts';
import type { Ask } from '../../server/agents/mcp.ts';
import type { Config } from '../../server/config.ts';
import { start, type Options, type Running } from '../../server/main.ts';
import { FakeMailbox, fakeMailboxes, type FakeOptions } from '../../server/providers/fake/index.ts';
import { startFakeDeft, type FakeDeft } from '../fake-deft/index.ts';
import { filesIn, folder } from './store.ts';

/** Waits until something is so. The last answer is given back. */
export async function until<T>(look: () => T | Promise<T>, why = 'it did not happen', ms = 10_000): Promise<Exclude<T, false | 0 | '' | null | undefined>> {
  for (const end = Date.now() + ms; ;) { const found = await look(); if (found) return found as Exclude<T, false | 0 | '' | null | undefined>; if (Date.now() > end) throw new Error(why); await new Promise((done) => setTimeout(done, 10)); }
}
export type Answered = { status: number; body: any; headers: Headers };
export type Asking = { params?: Record<string, string>; in?: unknown; server?: string | null; session?: string | null; body?: string | Uint8Array<ArrayBuffer>; headers?: Record<string, string> };

export class Page {
  readonly base: string; session: string | null; server: string | null = null;
  readonly browser = randomBytes(24).toString('base64url');
  private readonly way: (request: Request) => Response | Promise<Response>;
  constructor(base: string, session: string | null = null, way: (request: Request) => Response | Promise<Response> = fetch) { this.base = base; this.session = session; this.way = way; }

  async request(name: keyof Api, asking: Asking = {}): Promise<Response> {
    const route = api[name] as { method: string; path: string };
    const path = route.path.replace(/:(\w+)/g, (_, param: string) => encodeURIComponent(asking.params?.[param] ?? 'none'));
    const reads = route.method === 'GET' || route.method === 'DELETE';
    const query = reads && asking.in ? `?${new URLSearchParams(Object.entries(asking.in).map(([key, value]): [string, string] => [key, String(value)]))}` : '';
    const session = asking.session === undefined ? this.session : asking.session, server = asking.server === undefined ? this.server : asking.server;
    return this.way(new Request(`${this.base}${path}${query}`, {
      method: route.method, body: reads ? undefined : asking.body ?? JSON.stringify(asking.in ?? {}),
      headers: { ...(session ? { Authorization: `Bearer ${session}` } : {}), ...(server ? { 'X-Email-Server': server } : {}), ...(reads ? {} : { 'Content-Type': 'application/json' }), ...asking.headers },
    }));
  }
  async ask(name: keyof Api, asking: Asking = {}): Promise<Answered> {
    const answer = await this.request(name, asking);
    return { status: answer.status, body: await answer.json(), headers: answer.headers };
  }
  /** Listens to the stream from `after` until it is stopped. `next` waits for the next event. */
  async listen(after: number) {
    const stop = new AbortController(), heard: Numbered[] = [], waiting: ((one: Numbered | null) => void)[] = [];
    let ended = false;
    const answer = await fetch(`${this.base}/api/events?after=${after}`, { headers: { Authorization: `Bearer ${this.session}` }, signal: stop.signal });
    const done = (async () => {
      let text = '';
      for await (const part of answer.body!.pipeThrough(new TextDecoderStream())) {
        text += part;
        for (let end = text.indexOf('\n\n'); end !== -1; end = text.indexOf('\n\n')) {
          const data = text.slice(0, end).split('\n').find((line) => line.startsWith('data: '));
          text = text.slice(end + 2);
          if (!data) continue;
          const one = JSON.parse(data.slice(6)) as Numbered, next = waiting.shift();
          if (next) next(one); else heard.push(one);
        }
      }
    })().catch(() => {}).finally(() => { ended = true; for (const next of waiting.splice(0)) next(null); });
    return {
      next: (): Promise<Numbered | null> => (heard.length ? Promise.resolve(heard.shift()!) : ended ? Promise.resolve(null) : new Promise((take) => { waiting.push(take); })),
      heard, done, stop: async () => { stop.abort(); await done; },
    };
  }
}

export type Rig = Awaited<ReturnType<typeof rig>>;
export async function rig(options: Options & { path?: string; deft?: FakeDeft; config?: Partial<Config> } = {}) {
  const place = options.path ? { path: options.path, remove: () => {} } : folder();
  /** Set `clock.ahead` to let time pass for the server and for Deft. */
  const clock = { ahead: 0 }, now = () => Date.now() + clock.ahead;
  const deft = options.deft ?? await startFakeDeft({ now });
  const config: Config = { url: 'http://localhost:8790', deft: { url: deft.url, api: deft.url }, workspace: null, host: '127.0.0.1', port: 0, ...filesIn(place.path), backups: null, google: null, microsoft: null, net: {}, gmailApiAgents: true, ...options.config };
  const lines: string[] = [];
  /** How `/mcp` puts a question to the routes. It is given to nobody but that part, so it is kept when that part is first asked. */
  let ask: Ask | null = null;
  const part = { ...agents, mcp: (request: Request, deps: Running['deps'], its: Ask) => { ask = its; return agents.mcp(request, deps, its); } };
  const begin = () => { ask = null; return start(config, { now, checkAnswers: true, fake: true, page: null, log: (line) => lines.push(line), ...options, parts: { agents: part, ...options.parts } }); };
  let running: Running = await begin();
  const page = (session: string | null = null) => new Page(running.url, session);
  const signIn = async (as: string, on = page(), alsoFor?: 'files' | 'events' | 'defty'): Promise<Page> => {
    const begun = await on.ask('signInStart', { in: { way: 'page', browser: on.browser, ...(alsoFor ? { alsoFor } : {}) } });
    if (begun.status !== 200) throw new Error(`sign-in did not begin: ${JSON.stringify(begun.body)}`);
    // The made-up Deft has its page where one agrees at its own address, also where a test gives its pages another one.
    const back = await deft.agree(begun.body.url.replace(config.deft.url, deft.url), as);
    const done = await on.ask('signInFinish', { in: { code: back.searchParams.get('code'), state: back.searchParams.get('state'), browser: on.browser } });
    if (done.status !== 200) throw new Error(`sign-in did not finish: ${JSON.stringify(done.body)}`);
    on.session = done.body.session;
    on.server = (await on.ask('me')).body.server;
    return on;
  };
  return {
    deft, config, clock, lines, page, signIn, now,
    /** The routes as `/mcp` asks them with this key, for what a route itself lets an agent do. From outside a key opens none of them: that is `page(key)`. */
    inside: (key: string | null, server: string | null = null) => { const one = new Page(running.url, key, async (request) => { if (!ask) await fetch(`${running.url}/mcp`); return ask!(request); }); one.server = server; return one; },
    get running() { return running; }, get deps() { return running.deps; }, get store() { return running.deps.store; },
    /** Our own id of a person by the id Deft has for them. */
    person: (deftPerson: string) => running.deps.store.db.prepare('SELECT id FROM people WHERE person = ?').pluck().get(deftPerson) as string,
    /** Connects a made-up mailbox. Nothing is fetched yet: `live` begins that. */
    connect(deftPerson: string, email: string, more: Partial<FakeOptions> = {}) {
      const person = running.deps.store.db.prepare('SELECT id, name FROM people WHERE person = ?').get(deftPerson) as { id: string; name: string };
      const box = new FakeMailbox({ email, name: person.name, ...more });
      fakeMailboxes.set(email, box);
      return { box, id: running.deps.store.addMailbox({ person: person.id, kind: 'fake', name: person.name, email, signIn: { box: email } }) };
    },
    /** Begins the sync of a mailbox and waits until all of its mail is here. */
    async live(mailbox: string, ms = 10_000) {
      running.deps.inside.emit('mailbox', mailbox);
      await until(() => { const { health } = running.deps.store.mailbox(mailbox)!; if (health.state === 'signed-out' || health.state === 'trouble') throw new Error(health.text); return health.state === 'live' && running.deps.store.mail(mailbox).state('fill') !== null; }, 'the mailbox did not fill', ms);
    },
    share(mailbox: string, deftPerson: string, may: May) {
      const { store } = running.deps;
      store.changeMailbox(mailbox, { shared: true });
      store.db.prepare('INSERT INTO access VALUES (?, (SELECT id FROM people WHERE person = ?), ?) ON CONFLICT DO UPDATE SET may = excluded.may').run(mailbox, deftPerson, may);
    },
    /** A key for an agent, as the part `agents` will make it. */
    agent(deftPerson: string, may: ('read' | 'file' | 'draft')[], mailboxes: string[]): { id: string; key: string } {
      const { store, auth } = running.deps, { key, hash } = auth.newKey(), id = `a_${hash.slice(0, 10)}`;
      store.db.prepare('INSERT INTO agents (id, person, name, key, may, made_at) VALUES (?, (SELECT id FROM people WHERE person = ?), ?, ?, ?, ?)').run(id, deftPerson, 'Helper', hash, JSON.stringify(may), now());
      for (const mailbox of mailboxes) store.db.prepare('INSERT INTO agent_mailboxes VALUES (?, ?)').run(id, mailbox);
      return { id, key };
    },
    async restart(between?: () => void | Promise<void>) { await running.stop(); await between?.(); running = await begin(); },
    async stop() { await running.stop(); if (!options.deft) await deft.stop(); place.remove(); },
  };
}
