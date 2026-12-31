/** One request to the server. What goes wrong comes back as a `Trouble`, in words for a person. */
import { routes, type In, type Name, type Out, type Places } from './routes.ts';

export class Trouble extends Error {
  /** `offline`: nothing was reached. `later`: something is there but it does not answer as our server does. Everything else is the server's own code. */
  readonly code: string; readonly text: string; readonly fix: string | null; readonly status: number; /** With `many-people`: how many the server counts. */ readonly people: number | null; /** With `defty-day`: when a new day begins. */ readonly at: number | null;
  constructor(code: string, text: string, fix: string | null, status = 0, people: number | null = null, at: number | null = null) { super(text); this.code = code; this.text = text; this.fix = fix; this.status = status; this.people = people; this.at = at; }
  /** Trying the same again can help. */
  get passing() { return this.code === 'offline' || (this.status >= 500 && this.status !== 501) || this.status === 429 || this.status === 408; }
  /** Nobody answers. When our server itself says that something else is away (Deft, a mail server), the line is fine. */
  get silent() { return this.code === 'offline' || (this.code === 'later' && [502, 503, 504].includes(this.status)); }
}

export type Ask<K extends Name> = {
  /** The names in the path. */
  at?: Places<K>;
  in?: In<K>;
  /** The server's number from the moment the person pressed. */
  server?: string;
  signal?: AbortSignal;
  /** The code of the address that opens a new server. */
  door?: string | null;
  /** Raw bytes in place of `in`, with their name. */
  file?: { name: string; bytes: Blob };
  /** How much of the file has left. */
  sent?: (bytes: number) => void;
};
export type Wire = {
  fetch: typeof fetch;
  /** For files: `fetch` cannot say how much of them has left. */
  upload?: (url: string, init: RequestInit, sent: (bytes: number) => void) => Promise<Response>;
  session: () => string | null;
  /** Every answer and every silence, so that one place knows how the line is. With the session it was asked with: that one can be over by now. */
  heard: (trouble: Trouble | null, session: string | null) => void;
};

/** Defty writes for up to a minute. */
const PATIENCE = 30_000, WRITES = 65_000;
/** Files that came under another name. */
const others = new Map<string, Promise<unknown>>();
/** Brings a file of the page. Some browsers remember that one did not come, and never ask for it again. Then it is asked for under another name, once for everybody who needs it. */
export async function fetched<T>(part: () => Promise<T>): Promise<T> {
  try { return await part(); } catch (error) {
    const [file] = /https?:\/\/\S+\.js/.exec(String(error)) ?? [];
    if (!file) throw error;
    let one = others.get(file);
    if (!one) { one = import(/* @vite-ignore */ `${file}?again=${Date.now()}`); others.set(file, one); one.catch(() => others.delete(file)); }
    return await one as T;
  }
}
/** A part of the page that comes after the first picture. When it can not be had now, that passes like a line that is away. */
export const load = <T>(part: () => Promise<T>): Promise<T> => fetched(part).catch(() => { throw new Trouble('not-loaded', 'A part of Email could not be loaded.', 'It tries again by itself.', 503); });

export async function request<K extends Name>(wire: Wire, name: K, ask: Ask<K> = {}, patience: number | null = name === 'askDefty' ? WRITES : PATIENCE): Promise<Response> {
  const [method, path] = routes[name].split(' ') as [string, string];
  const places = (ask.at ?? {}) as Record<string, string>;
  let url = path.replace(/:(\w+)/g, (_, key: string) => encodeURIComponent(places[key] ?? ''));
  const headers: Record<string, string> = {}, session = wire.session();
  if (session) headers.authorization = `Bearer ${session}`;
  if (ask.server !== undefined && method !== 'GET') headers['x-email-server'] = ask.server;
  if (ask.door) headers['x-email-door'] = ask.door;
  let body: BodyInit | undefined;
  if (ask.file) { headers['x-file-name'] = encodeURIComponent(ask.file.name); headers['content-type'] = 'application/octet-stream'; body = ask.file.bytes; }
  else if (ask.in !== undefined && (method === 'GET' || method === 'DELETE')) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(ask.in as Record<string, unknown>)) if (value !== undefined) query.set(key, String(value));
    if (query.size) url += `?${query}`;
  } else if (ask.in !== undefined) { headers['content-type'] = 'application/json'; body = JSON.stringify(ask.in); }
  const signals = [ask.signal, patience === null ? undefined : AbortSignal.timeout(patience)].filter((one) => one !== undefined);
  let answer: Response;
  // A press on a thread arrives also when the page is closed right after it, and so does a sign-out or a setting. A browser lets only little go out like that.
  const init: RequestInit = { method, headers, body, signal: signals.length ? AbortSignal.any(signals) : undefined, cache: 'no-store', ...(/^(act|undo|signOut|settings)$/.test(name) && (typeof body !== 'string' || body.length < 20_000) ? { keepalive: true } : {}) };
  try { answer = await (ask.file && wire.upload ? wire.upload(url, init, ask.sent ?? (() => {})) : wire.fetch(url, init)); }
  catch (error) {
    if (ask.signal?.aborted) throw error;
    const trouble = new Trouble('offline', 'Email could not be reached.', 'Check your connection. It tries again by itself.');
    wire.heard(trouble, session);
    throw trouble;
  }
  if (answer.ok) { wire.heard(null, session); return answer; }
  const trouble = await readTrouble(answer);
  wire.heard(trouble, session);
  throw trouble;
}

export async function call<K extends Name>(wire: Wire, name: K, ask: Ask<K> = {}): Promise<Out<K>> {
  const session = wire.session();
  // A large file takes its time. `upload` itself notices when nothing moves any more.
  const answer = await (ask.file ? request(wire, name, ask, null) : request(wire, name, ask));
  try { return await answer.json() as Out<K>; }
  catch { if (ask.signal?.aborted) throw ask.signal.reason; const trouble = new Trouble('offline', 'The answer was cut off.', 'It tries again by itself.'); wire.heard(trouble, session); throw trouble; }
}

async function readTrouble(answer: Response): Promise<Trouble> {
  let said: { code?: unknown; text?: unknown; fix?: unknown; people?: unknown; at?: unknown } = {};
  try { said = ((await answer.json()) as { error?: typeof said }).error ?? {}; } catch { /* a page of a proxy, or nothing */ }
  const text = typeof said.text === 'string' ? said.text : null, fix = typeof said.fix === 'string' ? said.fix : null, { status } = answer;
  if (typeof said.code !== 'string' && (status >= 500 || status === 429 || status === 408)) return new Trouble('later', 'Email cannot answer right now.', 'It tries again by itself.', status);
  return new Trouble(typeof said.code === 'string' ? said.code : status === 401 ? 'signed-out' : 'unknown', text ?? 'Email did not understand that.', fix, status, typeof said.people === 'number' ? said.people : null, typeof said.at === 'number' ? said.at : null);
}
