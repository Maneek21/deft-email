/**
 * Starts the server: one process for the API, the page and `/mcp`.
 * Every part has a folder. This file knows all of them and is not changed when a part is built.
 */
import { EventEmitter } from 'node:events';
import { existsSync, realpathSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { serve } from '@hono/node-server';
import pack from '../package.json' with { type: 'json' };
import type { Folder } from '../shared/api.ts';
import type { ProviderKind } from '../shared/types.ts';
import * as agents from './agents/index.ts';
import { createAccess } from './auth/access.ts';
import * as auth from './auth/index.ts';
import * as away from './away/index.ts';
import { CannotStart, readConfig, type Config } from './config.ts';
import * as content from './content/index.ts';
import * as deft from './deft/index.ts';
import * as events from './events/index.ts';
import { createApp, type Deps, type Inside, type OpenProvider, type Part, type Providers } from './http.ts';
import * as mailboxes from './mailboxes/index.ts';
import * as fake from './providers/fake/index.ts';
import * as gmail from './providers/gmail/index.ts';
import * as graph from './providers/graph/index.ts';
import * as imap from './providers/imap/index.ts';
import { SignedOut, type MailProvider } from './providers/provider.ts';
import * as push from './push/index.ts';
import * as replies from './replies/index.ts';
import * as rules from './rules/index.ts';
import * as search from './search/index.ts';
import * as send from './send/index.ts';
import { createBackup } from './store/backup.ts';
import type { Migration } from './store/file.ts';
import { openStore, type Store } from './store/index.ts';
import * as sync from './sync/index.ts';
import * as team from './team/index.ts';
import * as threads from './threads/index.ts';

const PARTS: Record<Folder | 'sync', Part> = { auth, mailboxes, threads, send, content, search, deft, agents, team, events, push, replies, rules, away, sync };
const PROVIDERS: Record<ProviderKind, OpenProvider | null> = { imap: imap.open, gmail: gmail.open, graph: graph.open, fake: fake.open };

export type Running = { deps: Deps; url: string; stop(): Promise<void> };
export type Options = {
  /** For tests: other parts in place of the real ones, a clock, and a look at every answer. */
  parts?: Partial<Record<Folder | 'sync', Part>>; now?: () => number; checkAnswers?: boolean; log?: (line: string) => void;
  /** Made-up mailboxes can be used. Only `npm run dev` and tests turn this on. */
  fake?: boolean;
  page?: string | null;
};

function openProviders(config: Config, store: Store, fakes: boolean): Providers & { closeAll(): Promise<void> } {
  const kept = new Map<string, MailProvider>();
  const make = (kind: ProviderKind, email: string, signIn: unknown, keep: (signIn: unknown) => void) => {
    const open = kind === 'fake' && !fakes ? null : PROVIDERS[kind];
    if (!open) throw new Error(`no provider for ${kind} yet`);
    return open({ email, signIn, keep, config });
  };
  const close = async (mailbox: string) => { const one = kept.get(mailbox); kept.delete(mailbox); await one?.close(); };
  return {
    of(mailbox, again = false) {
      const row = store.mailbox(mailbox);
      if (!row) throw new Error('no such mailbox');
      if (row.health.state === 'signed-out' && !again) throw new SignedOut(row.health.text, row.health.fix);
      const there = kept.get(mailbox);
      if (there) return there;
      // When a newer sign-in took the place of the one it was opened with, it may not write its own over that. One that is being closed may: a last answer can still bring a new token.
      let own = store.signIn(mailbox);
      const made: MailProvider = make(row.kind, row.email, own, (signIn) => { if (store.mailbox(mailbox) && isDeepStrictEqual(store.signIn(mailbox), own)) store.keepSignIn(mailbox, own = signIn); });
      kept.set(mailbox, made);
      return made;
    },
    attempt: (kind, email, signIn) => make(kind, email, signIn, () => {}),
    close,
    async closeAll() { await Promise.allSettled([...kept.keys()].map(close)); },
  };
}

/** So long a stop may take. */
const STOPS = 20_000;
export async function start(config: Config, options: Options = {}): Promise<Running> {
  const log = options.log ?? ((line: string) => console.log(`${new Date().toISOString()} ${line}`));
  const parts = { ...PARTS, ...options.parts };
  const migrations = Object.fromEntries(Object.entries(parts).map(([name, part]) => [name, part.migrations]).filter((one): one is [string, Migration[]] => one[1] !== undefined));
  const store = openStore(config, { now: options.now, say: log, parts: migrations });
  const ending: (() => void | Promise<void>)[] = [];
  const stopping = new AbortController();
  let door: Server | undefined;
  try {
    const inside = new EventEmitter<Inside>().setMaxListeners(0);
    const access = createAccess(store, { gmailApiAgents: config.gmailApiAgents });
    const providers = openProviders(config, store, options.fake ?? false);
    const backup = createBackup(config, store, pack.version, log);
    const deps: Deps = { config, store, access, inside, providers, backup, log, stopping: stopping.signal, auth: auth.createAuth({ config, store, access, inside, log }), events: events.createEvents({ store, inside }) };
    ending.push(() => providers.closeAll(), () => backup.stop());
    const page = options.page === undefined ? join(import.meta.dirname, '..', 'web') : options.page;
    const app = createApp(deps, { parts, page: page && existsSync(join(page, 'assets')) ? page : null, checkAnswers: options.checkAnswers });
    const server = await new Promise<Server>((done, fail) => {
      const one = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, () => done(one)) as Server;
      one.once('error', (error: NodeJS.ErrnoException) => fail(error.code === 'EADDRINUSE' ? new CannotStart(`Port ${config.port} is taken by another program. Stop it, or choose another port with DEFT_EMAIL_PORT.`) : error));
    });
    door = server;
    const closeHttp = () => new Promise<void>((done) => {
      server.close(() => done());
      server.closeIdleConnections?.();
    });
    let stoppingHttp: Promise<void> | undefined;
    backup.start();
    for (const part of Object.values(parts)) { const end = part.start?.(deps); if (end) ending.push(end); }
    let stopped: Promise<void> | undefined;
    return {
      deps, url: `http://${config.host.includes(':') ? `[${config.host}]` : config.host}:${(server.address() as AddressInfo).port}`,
      // Stop accepting new requests first, let in-flight work and parts finish, then close lingering sockets and files.
      stop: () => stopped ??= (async () => {
        stopping.abort();
        stoppingHttp ??= closeHttp();
        for (const end of ending.reverse()) await end();
        server.closeAllConnections();
        await stoppingHttp;
        store.close();
      })(),
    };
  } catch (error) {
    stopping.abort();
    // The door can be open already when a part does not begin. Nobody is to hear from it that all is well.
    const closed = new Promise<void>((done) => { if (door) door.close(() => done()); else done(); });
    door?.closeAllConnections();
    // One of them can hang or fail. It is waited for as long as a stop may take, and what went wrong with the start is said all the same.
    const over = async () => { for (const end of ending.reverse()) try { await end(); } catch (also) { log(`start: something that had begun could not be ended: ${(also as Error)?.name}`); } await closed; };
    let limit: NodeJS.Timeout | undefined;
    await Promise.race([over(), new Promise((done) => { limit = setTimeout(done, STOPS); })]).finally(() => clearTimeout(limit));
    store.close();
    throw error;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    const config = readConfig(process.env);
    const running = await start(config);
    console.log(`Email is ready at ${config.url} (listening on ${running.url}). It belongs to ${config.deft.url}.`);
    const stop = () => {
      const watchdog = setTimeout(() => { console.error('Shutdown exceeded 20s; exiting.'); process.exit(1); }, STOPS);
      watchdog.unref();
      running.stop().then(() => { clearTimeout(watchdog); process.exit(0); }, () => { clearTimeout(watchdog); process.exit(1); });
    };
    process.once('SIGINT', stop).once('SIGTERM', stop);
  } catch (error) {
    // Words for the owner of the server. Anything else is a fault and shows where it is.
    console.error(error instanceof CannotStart ? error.message : error);
    // A clock of a part that had begun would keep this process alive, and nobody starts it again as long as it lives. So it ends as soon as the words are out.
    process.stderr.write('', () => process.exit(1));
  }
}
