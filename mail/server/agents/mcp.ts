/**
 * The address `/mcp`: the Model Context Protocol over HTTP, for assistants that have a key. One POST, one message, one answer in JSON. Nothing is remembered between two of them, and nothing is sent by itself.
 * Two ways of speaking are known. Since the version 2026-07-28 each message says its version, and the headers repeat what stands in it. Before that a program shakes hands first (`initialize`) and speaks a version that both know from then on.
 * What the tools do is in tools.ts. A "no" of ours is an answer of a tool with `isError`, in words that the assistant can hand on to its person. Only what is wrong with the message itself is an error of the protocol.
 */
import pack from '../../package.json' with { type: 'json' };
import type { Who } from '../auth/access.ts';
import { readBytes, Refusal, whereItBroke, type Deps } from '../http.ts';
import { instructionsFor } from './guide.ts';
import { doTool, notForIt, schemaOf, toolsFor } from './tools.ts';

/** The newest first. The first one says its version with each message, the others shake hands. */
const NOW = '2026-07-28', BEFORE = ['2025-11-25', '2025-06-18'];
const KNOWN = [NOW, ...BEFORE], META = 'io.modelcontextprotocol/';
/** One message with a file in it. A file that is larger belongs into the hands of a person. */
export const LARGEST_MESSAGE = 5_000_000;
/** So long a program may take a list of tools for the newest. The rights of a key never change. */
const FRESH = 60 * 60_000;

/** The numbers that JSON-RPC and the protocol have for what is wrong with a message. */
const WRONG = { json: -32700, message: -32600, method: -32601, params: -32602, inside: -32603, headers: -32020, version: -32022 };
type Id = string | number;
type Message = { id?: Id; method: string; params: Record<string, unknown> };
class NotSo extends Error {
  readonly status: number; readonly code: number; readonly data?: unknown;
  constructor(status: number, code: number, text: string, data?: unknown) { super(text); this.status = status; this.code = code; if (data !== undefined) this.data = data; }
}
const say = (status: number, body: object, headers: Record<string, string> = {}) => Response.json({ jsonrpc: '2.0', ...body }, { status, headers });
const no = (id: Id | undefined, { status, code, message, data }: NotSo) => say(status, { ...(id === undefined ? {} : { id }), error: { code, message, ...(data === undefined ? {} : { data }) } });

// ── Who asks ────────────────────────────────────────────────────
/** The same words and the same number for no key, for a wrong one and for one that has ended. */
const NO_KEY = () => say(401, { error: { code: WRONG.message, message: 'There is no right key with this. It goes into the header "Authorization: Bearer <key>". If it was right before, it has ended: ask the person for a new one, from the settings of Email under "Agents".' } }, { 'WWW-Authenticate': 'Bearer' });
/** Whoever tries many wrong keys waits longer each time, and a right one is never held up by that. */
export const GUESSING = { free: 10, forget: 60_000, step: 100, most: 5_000, atOnce: 50 };
type Guesses = { times: number[]; waiting: number };
const guesses = new WeakMap<object, Guesses>();
async function wrongKey({ store, stopping }: Pick<Deps, 'store' | 'stopping'>): Promise<Response> {
  const all = guesses.get(store) ?? { times: [], waiting: 0 }, at = store.now();
  guesses.set(store, all);
  all.times = [...all.times.filter((one) => one <= at && at - one < GUESSING.forget), at].slice(-1000);
  const ms = Math.min(GUESSING.most, Math.max(0, all.times.length - GUESSING.free) * GUESSING.step);
  if (!ms) return NO_KEY();
  if (all.waiting >= GUESSING.atOnce) return say(429, { error: { code: WRONG.message, message: 'Too many wrong keys. Try again in a minute.' } }, { 'Retry-After': '60' });
  all.waiting++;
  await new Promise<void>((done) => { const end = () => { clearTimeout(clock); stopping.removeEventListener('abort', end); done(); }, clock = setTimeout(end, ms); stopping.addEventListener('abort', end); });
  all.waiting--;
  return NO_KEY();
}

// ── The message ─────────────────────────────────────────────────
async function read(request: Request): Promise<Message> {
  if (!/^application\/json\s*(;|$)/i.test(request.headers.get('content-type') ?? '')) throw new NotSo(415, WRONG.message, 'The message has to be JSON, and to say so: "Content-Type: application/json".');
  let raw: unknown;
  try { raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await readBytes(request, LARGEST_MESSAGE))); }
  catch (error) {
    if (error instanceof Refusal && error.status === 413) throw new NotSo(413, WRONG.message, `This message is larger than ${LARGEST_MESSAGE / 1_000_000} MB.`);
    throw new NotSo(400, WRONG.json, 'This is not JSON.');
  }
  if (Array.isArray(raw)) throw new NotSo(400, WRONG.message, 'One message at a time.');
  const { jsonrpc, id, method, params = {} } = (raw ?? {}) as Record<string, unknown>;
  const named = typeof id === 'string' || Number.isSafeInteger(id);
  if (jsonrpc !== '2.0' || typeof method !== 'string' || (id !== undefined && !named) || typeof params !== 'object' || params === null || Array.isArray(params)) throw new NotSo(400, WRONG.message, 'This is no message of JSON-RPC 2.0.');
  return { ...(named ? { id: id as Id } : {}), method, params: params as Record<string, unknown> };
}
/** A value that a header can not hold as it is stands there in base64. */
const plain = (value: string | null): string | null => { const packed = /^=\?base64\?(.*)\?=$/.exec(value ?? '')?.[1]; return packed === undefined ? value : Buffer.from(packed, 'base64').toString('utf8'); };

/** Which way this program speaks. The new one has its version in the message, and the headers must say the same: whoever stands between us and the program believes them. */
function versionOf(request: Request, { method, params }: Message): 'new' | 'old' {
  const said = request.headers.get('mcp-protocol-version'), meta = params._meta as Record<string, unknown> | undefined, version = meta?.[`${META}protocolVersion`];
  if (version === undefined && said !== NOW && method !== 'server/discover') {
    // Before the handshake nobody knows a version, and programs of the first years never say one.
    if (method !== 'initialize' && said !== null && !BEFORE.includes(said) && said !== '2025-03-26') throw notKnown(said);
    return 'old';
  }
  if (typeof version !== 'string' || typeof meta?.[`${META}clientCapabilities`] !== 'object') throw new NotSo(400, WRONG.params, `Each message has to name "${META}protocolVersion" and "${META}clientCapabilities" in "_meta".`);
  // Whatever a program sent as a name can be no word at all.
  if (method === 'tools/call' && typeof params.name !== 'string') throw new NotSo(400, WRONG.params, 'This does not say which tool: "name" has to be a word.');
  const mirrors: [string, string][] = [['MCP-Protocol-Version', version], ['Mcp-Method', method], ...(method === 'tools/call' ? [['Mcp-Name', params.name as string] as [string, string]] : [])];
  for (const [header, value] of mirrors) if (plain(request.headers.get(header)) !== value) throw new NotSo(400, WRONG.headers, `The header ${header} does not say the same as the message.`);
  if (version !== NOW) throw notKnown(version);
  return 'new';
}
const notKnown = (requested: string) => new NotSo(400, WRONG.version, 'This server does not speak this version of the protocol.', { supported: KNOWN, requested });

// ── The answer ──────────────────────────────────────────────────
const SERVER = { name: 'deft-email', title: 'Email for Deft', version: pack.version };
/** The same request, as a route of the page gets it: see `Part.mcp` in http.ts. */
export type Ask = (request: Request) => Response | Promise<Response>;

export async function mcp(request: Request, deps: Deps, ask: Ask): Promise<Response> {
  // There is no stream to open and no session to end.
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  // A page of another site could send this from the browser of somebody who runs Email on their own computer. Programs that are no page name no origin.
  const origin = request.headers.get('origin');
  if (origin !== null && origin !== new URL(deps.config.url).origin) return no(undefined, new NotSo(403, WRONG.message, 'Pages of other sites can not ask this server.'));
  const key = /^Bearer (ea_[A-Za-z0-9_-]{20,200})$/i.exec(request.headers.get('authorization')?.trim() ?? '')?.[1];
  let id: Id | undefined;
  try {
    let who: Who & { is: 'agent' } | null = null, held: Refusal | null = null;
    // The key can be right while its person has to sign in at Deft again, or Deft is away. That is for the person to hear, in words.
    try { who = key ? await deps.auth.agent(key, 'read') : null; } catch (error) { if (!(error instanceof Refusal)) throw error; if (error.code !== 'sign-in' && error.code !== 'refused') held = error; }
    if (!key || (!who && !held)) return await wrongKey(deps);
    const message = await read(request);
    ({ id } = message);
    const way = versionOf(request, message);
    // Nothing that a program only tells us needs an answer.
    if (id === undefined) return new Response(null, { status: 202 });
    // The body can have come slowly, and the key can have ended meanwhile.
    if (who) try { who = deps.auth.still(who) as typeof who; } catch (error) { if (error instanceof Refusal && error.code === 'sign-in') return NO_KEY(); throw error; }
    const answer = await answerTo(way, message, who, held, deps, (path, init = {}) => ask(new Request(new URL(path, deps.config.url), { ...init, headers: { ...init.headers, Authorization: `Bearer ${key}`, 'X-Email-Server': deps.store.server() } })));
    return say(200, { id, result: way === 'new' ? { resultType: 'complete', ...answer, _meta: { [`${META}serverInfo`]: SERVER } } : answer });
  } catch (error) {
    if (error instanceof NotSo) return no(id, error);
    if (error instanceof Refusal) return no(id, new NotSo(error.status, WRONG.inside, [error.text, error.fix].filter(Boolean).join(' ')));
    return no(id, new NotSo(500, WRONG.inside, `Something went wrong on the server. If it comes back, the owner of the server can look for this number: ${whereItBroke(deps, error)}.`));
  }
}

async function answerTo(way: 'new' | 'old', { method, params }: Message, who: Who & { is: 'agent' } | null, held: Refusal | null, deps: Deps, route: Route): Promise<object> {
  const kept = way === 'new' ? { ttlMs: FRESH, cacheScope: 'private' } : {}, capabilities = { tools: {} };
  if (way === 'old' && method === 'ping') return {};
  if (method === 'tools/call') {
    const { name, arguments: given = {} } = params;
    if (typeof name !== 'string' || !toolsFor(who?.may ?? ['read', 'file', 'draft']).some((one) => one.name === name)) {
      if (who && typeof name === 'string') notForIt(deps, who, name);
      throw new NotSo(way === 'new' ? 400 : 200, WRONG.params, `There is no tool of this name for this key${typeof name === 'string' ? `: ${name.slice(0, 100)}` : ''}.`);
    }
    return doTool(deps, who, held, route, name, given);
  }
  // Without the person nobody knows what this key may do.
  if (!who) throw held!;
  if (way === 'new' && method === 'server/discover') return { supportedVersions: KNOWN, capabilities, instructions: instructionsFor(who), ...kept };
  // Who asks for a version that is not known here gets the newest that can be shaken hands on, and decides.
  if (way === 'old' && method === 'initialize') return { protocolVersion: BEFORE.find((one) => one === params.protocolVersion) ?? BEFORE[0], capabilities, serverInfo: SERVER, instructions: instructionsFor(who) };
  if (method === 'tools/list') return { tools: toolsFor(who.may).map(({ name, title, description, given, gives, hints }) => ({ name, title, description, inputSchema: schemaOf(given, 'input'), outputSchema: schemaOf(gives, 'output'), annotations: hints })), ...kept };
  throw new NotSo(way === 'new' ? 404 : 200, WRONG.method, `This server does not know "${method.slice(0, 100)}".`);
}
/** A question to one of our own routes, with the key of this agent. */
export type Route = (path: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Response | Promise<Response>;
