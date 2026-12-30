/**
 * The one way in. Every request to a route of shared/api.ts goes through the same steps here, in this order:
 * who is it, does Deft still let them in, does the page know this server, is the request well formed, is the session still good, may they touch what it names. Then the part does its work.
 * A part only answers: it never looks at a header and never sees an id its person may not touch.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { extname, join, relative, sep } from 'node:path';
import { brotliCompressSync } from 'node:zlib';
import type { EventEmitter } from 'node:events';
import { Hono } from 'hono';
import type { z } from 'zod';
import { api, type Api, type Folder } from '../shared/api.ts';
import { Id, type Problem, type ProviderKind } from '../shared/types.ts';
import type { Access, Right, Thing, Who } from './auth/access.ts';
import type { Auth } from './auth/index.ts';
import type { Config } from './config.ts';
import type { Events } from './events/index.ts';
import type { MailProvider } from './providers/provider.ts';
import type { Migration } from './store/file.ts';
import type { Backup } from './store/backup.ts';
import type { Store } from './store/index.ts';

// ── What a part gets and gives ──────────────────────────────────
export type Deps = {
  config: Config; store: Store; auth: Auth; access: Access; events: Events; providers: Providers; backup: Backup;
  /** What one part tells another inside the server. Nothing here goes to a page. */
  inside: EventEmitter<Inside>;
  /** Goes off when the server stops. */
  stopping: AbortSignal;
  /** One line for the owner of the server. Never put mail, names, addresses or secrets in it. */
  log(line: string): void;
};
export type Inside = {
  /** Look at this mailbox now. `asked`: a person pressed "Check now". Only that, or a new sign-in, tries a sign-in once more that was refused. */
  check: [mailbox: string, asked?: boolean];
  /** Something waits to be told to the provider of this mailbox (`wishes`), or to go out (`outgoing`). */
  wishes: [mailbox: string]; outgoing: [mailbox: string];
  /** Deft lets this person in (again), or stopped doing so. Work for their mailboxes begins or ends. */
  allowed: [person: string]; stopped: [person: string, why: 'signed-out' | 'refused'];
  /** A mailbox was connected or removed. */
  mailbox: [mailbox: string]; 'mailbox-gone': [mailbox: string];
  /** Somebody signed out. */
  'session-ended': [person: string];
  /** An event was written down. */
  said: [];
};
export type Providers = {
  /** The one open provider of a mailbox, made when it is first asked for. After its sign-in was refused it throws `SignedOut`, so that nothing signs in again by itself. `again`: a person asked for it. */
  of(mailbox: string, again?: boolean): MailProvider;
  /** A provider that is not kept, to try a sign-in before it is saved. */
  attempt(kind: ProviderKind, email: string, signIn: unknown): MailProvider;
  /** Forgets the open one, after a new sign-in or when the mailbox is removed. */
  close(mailbox: string): Promise<void>;
};
/** What `server/providers/<kind>/index.ts` exports as `open`. `signIn` is what that folder made when the mailbox was connected; `keep` saves a newer one. */
export type OpenProvider = (it: { email: string; signIn: unknown; keep(signIn: unknown): void; config: Config }) => MailProvider;

type Names<F extends Folder> = { [K in keyof Api]: Api[K]['by'] extends F ? K : never }[keyof Api];
type Params<P extends string> = P extends `${string}:${infer Name}/${infer Rest}` ? { [K in Name | keyof Params<Rest>]: string } : P extends `${string}:${infer Name}` ? { [K in Name]: string } : {};
type Given<K extends keyof Api> = Api[K] extends { in: infer S extends z.ZodType } ? z.output<S> : undefined;
export type Answer<K extends keyof Api> = Api[K]['out'] extends z.ZodType ? z.input<Api[K]['out']> : Response;
export type Asked<K extends keyof Api> = {
  /** Null only on a route that is `open`. */
  who: Api[K] extends { open: true } ? Who | null : Who;
  in: Given<K>; params: Params<Api[K]['path']>;
  /** Ids in the request that are not there for this person, on routes that take several. They are already taken out of `in`. */
  missing: string[];
  /** For raw bytes and for the signal. Everything else is above. */
  request: Request;
};
export type Handler<K extends keyof Api> = (asked: Asked<K>) => Answer<K> | Promise<Answer<K>>;
/** What `routes(deps)` of a folder gives back: its handlers by the name of the route. A missing one answers "not built yet". */
export type Routes<F extends Folder> = { [K in Names<F>]?: Handler<K> };
export type Part = {
  routes?(deps: Deps): Record<string, unknown>;
  /** Work in the background. What it returns is called when the server stops. */
  start?(deps: Deps): void | (() => void | Promise<void>);
  /** Tables of its own in the workspace file, numbered for this part alone. */
  migrations?: Migration[];
  /** Only `agents` has it: the MCP endpoint. `ask` answers a request as if it had come from outside, so what an agent does goes through every step that a page goes through. It is the only way on which a route takes the key of an agent. */
  mcp?(request: Request, deps: Deps, ask: (request: Request) => Response | Promise<Response>): Response | Promise<Response>;
};

// ── Refusals ────────────────────────────────────────────────────
/** A "no" with words for a person. Throw it anywhere; everything else that is thrown becomes "something went wrong" without details. */
export class Refusal extends Error {
  readonly status: number; readonly code: string; readonly text: string; readonly fix: string | null;
  /** The number of people that is asked about, with `many-people`. */
  readonly people?: number; /** The time that the words speak of, with `defty-day`: the page says it as it is where the person is. */ readonly at?: number;
  constructor(status: number, code: string, text: string, fix: string | null = null, people?: number, at?: number) { super(code); this.status = status; this.code = code; this.text = text; this.fix = fix; if (people !== undefined) this.people = people; if (at !== undefined) this.at = at; }
}
/** The same words for a thing that is not there and for a thing that is somebody else's. */
export const notFound = () => new Refusal(404, 'not-found', 'This is not here.', 'It may have been moved or deleted. Go back to the list.');
export const signIn = () => new Refusal(401, 'sign-in', 'You are not signed in.', 'Sign in with Deft.');
/** A draft that is a mail by now, whichever press it went with. */
export const goneOut = () => new Refusal(409, 'gone-out', 'This has gone out already.', 'Look in Sent.');
export const notAllowed = (text: string, fix: string | null = null) => new Refusal(403, 'not-allowed', text, fix);

/** After a wait, right before something is written down or sent out: the session is still good, and the person still may. */
export const stillMay = ({ auth, access }: Pick<Deps, 'auth' | 'access'>, who: Who, right: Right, thing: Thing): void => access.must(auth.still(who), right, thing);

/** Writes down where something broke, and not what was in it: a message can hold a piece of mail. Gives back the number it stands under. */
export function whereItBroke({ log }: Pick<Deps, 'log'>, error: unknown): string {
  const id = randomUUID().slice(0, 8);
  const at = error instanceof Error ? `${error.name} ${(error as { code?: string }).code ?? ''} ${(error.stack ?? '').split('\n').filter((line) => line.startsWith('    at ')).slice(0, 6).map((line) => line.trim()).join(' | ')}` : typeof error;
  log(`error ${id}: ${at}`);
  return id;
}

const problem = (refusal: Refusal) => Response.json({ error: { code: refusal.code, text: refusal.text, fix: refusal.fix, ...(refusal.people === undefined ? {} : { people: refusal.people }), ...(refusal.at === undefined ? {} : { at: refusal.at }) } } satisfies Problem, { status: refusal.status });

// ── Headers ─────────────────────────────────────────────────────
/** What every answer carries. */
export function headers(config: Config): { all: Record<string, string>; page: Record<string, string>; api: Record<string, string>; bytes: Record<string, string> } {
  const all: Record<string, string> = {
    'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()', 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Resource-Policy': 'same-origin',
    ...(config.url.startsWith('https:') ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}),
  };
  return {
    all,
    // Styles inside a mail are written into its tags, and its frame has the policy of the page: that is the only reason for 'unsafe-inline' here.
    page: {
      'Content-Security-Policy': [
        "default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' blob: data:", "font-src 'self'", "connect-src 'self'", "media-src 'self' blob:",
        "worker-src 'self'", "manifest-src 'self'", "frame-src 'self' blob:", "object-src 'none'", "base-uri 'none'", "form-action 'none'", `frame-ancestors ${config.deft.url}`,
      ].join('; '),
    },
    api: { 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'" },
    // A file out of a mail can hold anything. It never runs as a page of ours. The frame of a mail has no address of its own, so its pictures count as asked for from elsewhere.
    bytes: { 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox; frame-ancestors 'self'", 'Cross-Origin-Resource-Policy': 'cross-origin' },
  };
}

// ── The routes ──────────────────────────────────────────────────
const LARGEST_REQUEST = 10_000_000;

/** Reads the bytes of a request and stops as soon as there are too many. */
export async function readBytes(request: Request, most: number): Promise<Uint8Array<ArrayBuffer>> {
  const tooLarge = () => new Refusal(413, 'too-large', `This is larger than ${Math.floor(most / 1_000_000)} MB.`, 'Use a smaller file.');
  if (Number(request.headers.get('content-length') ?? 0) > most) throw tooLarge();
  const parts: Uint8Array[] = [];
  let size = 0;
  if (request.body) for await (const part of request.body) {
    size += part.byteLength;
    if (size > most) throw tooLarge();
    parts.push(part);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const part of parts) { all.set(part, at); at += part.byteLength; }
  return all;
}

async function given(name: keyof Api, request: Request): Promise<unknown> {
  const route = api[name] as { method: string; in?: z.ZodType };
  if (!route.in) return undefined;
  let raw: unknown;
  if (route.method === 'GET' || route.method === 'DELETE') raw = Object.fromEntries(new URL(request.url).searchParams);
  else {
    // A browser asks before it sends JSON to another site, and does not ask before it sends plain text.
    if (!/^application\/json\s*(;|$)/i.test(request.headers.get('content-type') ?? '')) throw new Refusal(415, 'not-understood', 'The request does not say that it is JSON.', 'Load the page again.');
    try { raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await readBytes(request, LARGEST_REQUEST))); }
    catch (error) { if (error instanceof Refusal) throw error; throw new Refusal(400, 'not-understood', 'The request is not JSON.'); }
  }
  const read = route.in.safeParse(raw);
  if (read.success) return read.data;
  // The name of the field comes from our own schema; what was in it is not repeated.
  const fields = [...new Set(read.error.issues.map((issue) => issue.path.join('.')).filter(Boolean))].slice(0, 5);
  throw new Refusal(400, 'not-understood', `The request was not understood${fields.length ? `: ${fields.join(', ')}` : ''}.`, 'Load the page again. If it comes back, the page and the server do not fit together.');
}

/** The same request, for a part that reads the bytes itself. When the last of them has come in, `look` may throw, and reading ends with that. */
function watched(request: Request, look: () => unknown): Request {
  if (!request.body) return request;
  const init: RequestInit & { duplex: 'half' } = { body: request.body.pipeThrough(new TransformStream({ flush() { look(); } })), duplex: 'half' };
  return new Request(request, init);
}

/** The routes that give out mail. Reading it takes a moment, and somebody may have lost the mailbox meanwhile. */
const GIVES_MAIL = new Set<keyof Api>(['threads', 'thread', 'threadsById', 'search', 'message', 'file', 'drafts']);

export type AppOptions = {
  parts: Record<Folder, Part>;
  /** The folder with the built page. Null: this server has no page (when it is developed, vite serves it). */
  page: string | null;
  /** Checks each answer with its schema and fails when it does not fit. On in tests and in `npm run dev`. */
  checkAnswers?: boolean;
};

export function createApp(deps: Deps, options: AppOptions): Hono {
  const app = new Hono();
  const head = headers(deps.config);
  /** The questions that `/mcp` puts to the routes for an agent. Each is known by being this very object, and by nothing in it: no request that comes in over a line can be one of them. */
  const ours = new WeakSet<Request>(), ask = (request: Request) => { ours.add(request); return app.fetch(request); };
  const handlers = new Map<string, Handler<never>>();
  for (const [folder, part] of Object.entries(options.parts)) {
    for (const [name, handler] of Object.entries(part.routes?.(deps) ?? {})) {
      if (api[name as keyof Api]?.by !== folder) throw new Error(`${folder} answers ${name}, which is not its route`);
      handlers.set(name, handler as Handler<never>);
    }
  }

  const refuse = (error: unknown): Response => {
    if (error instanceof Refusal) return problem(error);
    return problem(new Refusal(500, 'broken', 'Something went wrong on the server.', `Try again. If it comes back, tell the owner of the server this number: ${whereItBroke(deps, error)}.`));
  };
  const finish = (response: Response, more: Record<string, string>): Response => {
    const answer = new Response(response.body, response);
    for (const [name, value] of Object.entries({ ...head.all, ...more })) if (!response.headers.has(name)) answer.headers.set(name, value);
    return answer;
  };
  app.onError((error) => finish(refuse(error), head.api));
  app.notFound(() => finish(problem(new Refusal(404, 'not-found', 'There is no such address on this server.')), head.api));

  for (const [key, route] of Object.entries(api)) {
    const name = key as keyof Api;
    const extra = route.out === 'bytes' ? { ...head.api, ...head.bytes } : head.api;
    app.on(route.method, route.path, async (c) => {
      const request = c.req.raw;
      try {
        const params: Record<string, string> = c.req.param();
        let who = await deps.auth.who(request, name, params, ours.has(request));
        // Everything but reading must come from a page that knows this server: after a restore, what waited in an old page must not be done.
        if (route.method !== 'GET' && !('open' in route) && request.headers.get('x-email-server') !== deps.store.server()) {
          throw new Refusal(409, 'server-restored', 'The server was set back to an earlier copy since you did this, so it was not done.', 'Look at what is here now, then do it again if it is still needed.');
        }
        for (const [param, value] of Object.entries(params)) if (param !== 'what' && !Id.safeParse(value).success) throw notFound();
        const input = await given(name, request);
        // A body comes in as slowly as its sender likes, and the session may have ended meanwhile.
        const reads = route.method !== 'GET' && route.method !== 'DELETE';
        if (who && reads && 'in' in route) who = 'open' in route ? (deps.auth.alive(who) ? who : null) : deps.auth.still(who);
        const raw = who && reads && !('in' in route) ? watched(request, () => deps.auth.still(who!)) : request;
        const asked = { who, in: input, params, missing: [], request: raw };
        deps.access.guard(name, asked);
        const handler = handlers.get(name) as ((asked: unknown) => unknown) | undefined;
        if (!handler) throw new Refusal(501, 'not-built', 'This is not built yet.');
        const open = (one: Who | null) => (one ? JSON.stringify([deps.access.mailboxes(one), deps.access.mailboxes(one, 'reply')]) : '');
        let mine = open(who), answer = await handler(asked);
        // While the same mailboxes are open to them, the answer is theirs. Otherwise it is made anew with what they may do now.
        while (GIVES_MAIL.has(name)) {
          asked.who = deps.auth.still(asked.who!);
          const now = open(asked.who);
          if (now === mine) break;
          mine = now;
          deps.access.guard(name, asked);
          answer = await handler(asked);
        }
        if (route.out === 'stream' || route.out === 'bytes') return finish(answer as Response, extra);
        if (options.checkAnswers) {
          const read = (route.out as z.ZodType).safeParse(answer);
          if (!read.success) throw new Error(`the answer of ${name} does not fit its schema: ${read.error.message}`);
        }
        return finish(Response.json(answer), extra);
      } catch (error) {
        if (options.checkAnswers && !(error instanceof Refusal)) deps.log(`${name}: ${String((error as Error)?.stack ?? error)}`);
        return finish(refuse(error), head.api);
      }
    });
  }
  app.all('/api/*', () => finish(problem(new Refusal(404, 'not-found', 'There is no such address on this server.')), head.api));
  app.all('/mcp', async (c) => {
    const mcp = options.parts.agents.mcp;
    try {
      if (!mcp) throw new Refusal(501, 'not-built', 'This is not built yet.');
      return finish(await mcp(c.req.raw, deps, ask), head.api);
    } catch (error) { return finish(refuse(error), head.api); }
  });
  // A program that looks here for another way to sign in must not get the page for an answer.
  app.all('/.well-known/*', () => finish(problem(new Refusal(404, 'not-found', 'There is no such address on this server.')), head.api));
  // Unauthenticated liveness probe for container healthchecks and uptime monitors.
  app.get('/healthz', () => finish(Response.json({ ok: true }), head.api));

  const page = options.page ? readPage(options.page, deps.config.deft.url) : null;
  app.get('*', (c) => {
    const index = page?.get('/index.html');
    if (!page || !index) return finish(new Response('The page is not built. Run: npm run build\n', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }), head.api);
    const path = c.req.path;
    const file = page.get(path);
    // An address inside the page (a thread, the way back from Deft) is the page itself. Ids have a dot in them, so only what looks like a file of ours is missing.
    if (!file && (path.startsWith('/assets/') || extname(path) in TYPES)) return finish(new Response('Not here.\n', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }), head.api);
    // The browser says how a frame came to its page. Another site keeps a sign-in out of it, so the page there says that it needs a window of its own.
    const isPage = !file || file === index, apart = isPage && c.req.header('sec-fetch-dest') === 'iframe' && c.req.header('sec-fetch-site') === 'cross-site';
    const { bytes, br, type } = apart ? page.get(APART)! : file ?? index;
    const small = br && /\bbr\b/.test(c.req.header('accept-encoding') ?? '');
    return finish(new Response(small ? br : bytes, {
      headers: {
        'Content-Type': type, Vary: isPage ? 'Accept-Encoding, Sec-Fetch-Site, Sec-Fetch-Dest' : 'Accept-Encoding', ...(small ? { 'Content-Encoding': 'br' } : {}),
        // Files in assets/ have the mark of their content in their name. The page is another one in another place, so no browser keeps it.
        'Cache-Control': isPage ? 'no-store' : path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      },
    }), type.startsWith('text/html') ? head.page : {});
  });
  return app;
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};
type PageFile = { bytes: Uint8Array<ArrayBuffer>; br: Uint8Array<ArrayBuffer> | null; type: string };
/** The page in a frame on another site than its own. No address of a request is like this. */
const APART = 'apart';
/** The built page is small and does not change while the server runs: it is read once. The build puts a packed `.br` beside each file. `deft`: its address goes into the page, which speaks to nobody else when it stands in a frame. */
function readPage(folder: string, deft: string): Map<string, PageFile> {
  const files = new Map<string, PageFile>();
  const names = new Set(readdirSync(folder, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => join(one.parentPath, one.name)));
  for (const path of names) {
    if (path.endsWith('.br')) continue;
    files.set(`/${relative(folder, path).split(sep).join('/')}`, {
      bytes: new Uint8Array(readFileSync(path)), br: names.has(`${path}.br`) ? new Uint8Array(readFileSync(`${path}.br`)) : null, type: TYPES[extname(path)] ?? 'application/octet-stream',
    });
  }
  const index = files.get('/index.html'), address = deft.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  if (index) for (const [name, more] of [['/index.html', ''], [APART, 'data-apart ']] as const) {
    const bytes = Buffer.from(Buffer.from(index.bytes).toString().replace('name="deft-address" content=""', () => `name="deft-address" ${more}content="${address}"`));
    files.set(name, { ...index, bytes, br: index.br && brotliCompressSync(bytes) });
  }
  return files;
}
