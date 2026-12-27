/**
 * Everything this server says to Deft, and nothing else says anything to it. It speaks only to the one configured address and follows no redirect.
 * The names, permissions and answers are those of Deft's own code: its OAuth server and its tools for people (`/api/mcp/v1`).
 */
import { createHash } from 'node:crypto';
import { inDocker, onThisMachine, type Config } from '../config.ts';
import { Refusal } from '../http.ts';
import { asSet, findDeft, Nowhere, wayTo, type Where } from './where.ts';

/** What a grant is for. The basic one is asked for at sign-in, the others only when they are first needed. */
export type GrantKind = 'basic' | 'files' | 'events' | 'defty';
export const SCOPES: Record<GrantKind, string[]> = {
  basic: ['read:workspace', 'read:tasks', 'read:wiki', 'write:tasks', 'write:wiki', 'offline_access'],
  files: ['write:workspace', 'offline_access'],
  events: ['write:calendar', 'offline_access'],
  defty: ['ask:defty', 'offline_access'],
};
/** What every Deft that this server goes with has. */
export const ALWAYS = [...new Set([...SCOPES.basic, ...SCOPES.files, ...SCOPES.events])];
/** The only tools this server ever calls, and the grant each one needs. Deft's tools for approvals are not here and must never be. */
export const TOOLS = {
  platform_context: 'basic', project_list: 'basic', member_list: 'basic', member_get: 'basic', task_create: 'basic', task_get: 'basic', wiki_upsert: 'basic', drive_list: 'basic',
  // Only reading: to look for a thing when Deft's answer was lost, to see how it stands now, and in whose drive a page lies. They need no more than the first grant.
  task_query: 'basic', search: 'basic', fetch: 'basic', document_get: 'basic',
  // The teams say where the pictures of their members lie.
  team_list: 'basic', team_get: 'basic',
  drive_upload_prepare: 'files', drive_upload_finalize: 'files', document_create: 'files', calendar_event_create: 'events',
  defty_write: 'defty',
} as const satisfies Record<string, GrantKind>;
export type Tool = keyof typeof TOOLS;
/** So long an answer is waited for. Defty writes for up to 50 seconds. */
const PATIENCE = 15_000, LONGER: Partial<Record<Tool, number>> = { defty_write: 58_000 };
/** So often a Deft that did not have a permission is asked whether it has it by now. */
const ASK_ANEW = 60_000;

/** Deft gave no usable answer. `sent` is false only when it is certain that Deft never got the question. */
export class DeftAway extends Refusal {
  readonly sent: boolean;
  constructor(sent: boolean) { super(503, 'deft-away', 'Deft can not be reached right now.', 'What is already here can be read. Try the rest again in a moment.'); this.sent = sent; }
}
/** Deft understood and said no. `why` is Deft's own code, `said` its own sentence, and `more` what it said beside them. */
export class DeftSaysNo extends Refusal {
  readonly answered: number; readonly why: string; readonly said: string; readonly more: Record<string, unknown>;
  constructor(answered: number, why: string, said: string, more: Record<string, unknown> = {}) { super(409, 'deft-said-no', `Deft did not do it${said ? `: ${said.slice(0, 300)}` : '.'}`); this.answered = answered; this.why = why; this.said = said; this.more = more; }
}
/** The token is good, but Deft goes by another address than the one this server has for it. A setting is wrong, and nothing is said about the person. */
export class WrongAddress extends Refusal {
  constructor() { super(503, 'wrong-setting', 'Deft goes by another address than the one this server has for it.', 'Ask the owner of the server to look at DEFT_URL and DEFT_API_URL.'); }
}
/** Deft's words for somebody who is not in the workspace any more. Deft uses 403 for other things too, and those say nothing of the kind. */
export const notAMember = (error: unknown): boolean => error instanceof DeftSaysNo && error.answered === 403 && /not an active .*member/i.test(error.said);
/** What `member_get` says about somebody who is not in the workspace. */
export const notFoundThere = (error: unknown): boolean => error instanceof DeftSaysNo && error.answered === 200 && /member not found/i.test(error.said);
export type Tokens = { access: string; refresh: string; until: number; scopes: string[] };

// The question did not leave this machine.
const NOT_SENT = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT']);
const causes = (error: unknown): string[] => {
  const cause = (error as { cause?: { code?: string; errors?: { code?: string }[] } }).cause;
  return [cause?.code, ...(cause?.errors ?? []).map((one) => one.code)].filter((code) => code !== undefined);
};

export type Deft = ReturnType<typeof createDeft>;
/** `before`: what Deft went by when somebody last began to sign in here. */
export function createDeft(config: Config, now: () => number, before: () => string | null = () => null) {
  const TOOLS_AT = '/api/mcp/v1';
  let found: Where | null = null, looking: Promise<Where> | null = null, missed = -Infinity;
  /** Asked once, and again when Deft calls itself something else than before. */
  const where = async (): Promise<Where> => {
    try { return found ?? await (looking ??= findDeft(config).then((one) => { if (one.known || !onThisMachine(config.deft.url)) found = one; return one; }).finally(() => { looking = null; })); }
    catch (error) {
      if (!(error instanceof Nowhere)) throw error;
      // A proxy can have no answer to this one question and pass on all others. Then what was set counts, until the next question.
      // Only of a Deft on this computer nobody may have said where its API is, unless people signed in with this address before. And by its name in Docker nobody knows what it goes by there.
      const { url, api, named } = config.deft, unsure = onThisMachine(url) && (inDocker(api) || (api === url && !named && before() !== api));
      if (error.busy && !unsure) return asSet(config);
      throw error.wrong ? new WrongAddress() : new DeftAway(false);
    }
  };
  /** The name Deft has for its tools. It stands in every sign-in. */
  const resource = async () => `${(await where()).goesBy}${TOOLS_AT}`;

  /** `last`: may still say no, right before the question leaves. `signal`: nobody waits for the answer any more. */
  const ask = async (path: string, init: RequestInit, waitMs = PATIENCE, last?: () => void, signal?: AbortSignal): Promise<{ status: number; body: Record<string, unknown> }> => {
    const base = await where().then(({ api }) => wayTo(config, api)).catch((error: unknown) => { throw error instanceof Refusal ? error : error instanceof Nowhere ? new WrongAddress() : new DeftAway(false); });
    last?.();
    let answer: Response;
    try { answer = await fetch(`${base}${path}`, { ...init, redirect: 'error', signal: AbortSignal.any([AbortSignal.timeout(waitMs), ...signal ? [signal] : []]) }); }
    catch (error) {
      const codes = causes(error);
      throw new DeftAway(!(codes.length > 0 && codes.every((code) => NOT_SENT.has(code))));
    }
    // Too many questions: this one was turned away at the door, whoever stands there and whatever they say.
    if (answer.status === 429) throw new DeftAway(false);
    let body: unknown;
    try { body = await answer.json(); } catch { throw new DeftAway(true); }
    if (answer.status >= 500) throw new DeftAway(true);
    return { status: answer.status, body: typeof body === 'object' && body !== null ? body as Record<string, unknown> : {} };
  };
  const json = (body: unknown, token?: string): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
  /** `{ error: 'code', error_description }` from the OAuth pages, `{ error: { code, message } }` from the tools. */
  const no = (status: number, body: Record<string, unknown>) => {
    const error = body.error as string | { code?: string; message?: string } | undefined;
    const [code, said] = typeof error === 'object' ? [error.code ?? 'unknown', error.message ?? ''] : [error ?? 'unknown', String(body.error_description ?? '')];
    if (code !== 'invalid_target' && !(status === 403 && /audience/i.test(said))) return new DeftSaysNo(status, code, said);
    found = null;
    return new WrongAddress();
  };
  const tokens = async (form: Record<string, string>): Promise<Tokens> => {
    const { status, body } = await ask('/oauth/token', json({ ...form, resource: await resource() }));
    if (status !== 200) throw no(status, body);
    if (typeof body.access_token !== 'string' || typeof body.refresh_token !== 'string') throw new DeftAway(true);
    return { access: body.access_token, refresh: body.refresh_token, until: now() + Number(body.expires_in ?? 3600) * 1000, scopes: String(body.scope ?? '').split(' ').filter(Boolean) };
  };

  return {
    where,
    /** Whether Deft has these permissions, and null when nobody says which ones it has. One that was updated since has more, so it is asked anew when one is missing. */
    async has(scopes: string[]): Promise<boolean | null> {
      const all = async () => { const { scopes: known } = await where(); return known && scopes.every((scope) => known.includes(scope)); }, had = await all();
      if (had || Math.abs(now() - missed) < ASK_ANEW) return had;
      missed = now();
      found = null;
      return all();
    },
    /** For the owner of the server, at the start: how it stands with Deft. */
    look: async (): Promise<string> => { try { const { known } = await findDeft(config); return known ? `Deft answers at ${config.deft.url}.` : `What answers at ${config.deft.api} does not say that it is Deft. Look at DEFT_URL. When it is right, the proxy before your Deft must pass /.well-known, /api, /oauth/register, /oauth/token and /oauth/revoke on to its API, and /oauth/authorize to its pages.`; } catch (error) { if (error instanceof Nowhere) return error.message; throw error; } },
    /** Makes this server known to Deft, with all that it may ever ask for: Deft gives an app nothing else. */
    async register(redirect: string): Promise<{ id: string; scopes: string[] }> {
      const has = (await where()).scopes, scopes = [...ALWAYS, ...SCOPES.defty.filter((scope) => !ALWAYS.includes(scope) && has?.includes(scope))];
      const { status, body } = await ask('/oauth/register', json({
        client_name: 'Email', application_type: 'web', redirect_uris: [redirect], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none',
        scope: scopes.join(' '), ...(config.url.startsWith('https:') ? { client_uri: config.url } : {}),
      }));
      if (status !== 201 || typeof body.client_id !== 'string') throw no(status, body);
      return { id: body.client_id, scopes };
    },
    /** The page of Deft where the person agrees. */
    async consent(it: { client: string; redirect: string; kind: GrantKind; state: string; verifier: string }): Promise<string> {
      const page = new URL('/oauth/authorize', config.deft.url);
      page.search = new URLSearchParams({
        response_type: 'code', client_id: it.client, redirect_uri: it.redirect, scope: SCOPES[it.kind].join(' '), state: it.state,
        code_challenge: createHash('sha256').update(it.verifier).digest('base64url'), code_challenge_method: 'S256', resource: await resource(),
      }).toString();
      return page.href;
    },
    trade: (it: { client: string; redirect: string; code: string; verifier: string }) => tokens({ grant_type: 'authorization_code', client_id: it.client, code: it.code, redirect_uri: it.redirect, code_verifier: it.verifier }),
    refresh: (client: string, refresh: string) => tokens({ grant_type: 'refresh_token', client_id: client, refresh_token: refresh }),
    /** Tells Deft that tokens are no longer used. It does not matter when it fails. */
    async drop(held: Tokens): Promise<void> { for (const token of [held.access, held.refresh]) await ask('/oauth/revoke', json({ token })).catch(() => {}); },
    /** Who a token belongs to, said by Deft itself. */
    async ping(access: string): Promise<{ workspace: string; person: string }> {
      const { status, body } = await ask(`${TOOLS_AT}/ping`, json({}, access), 6_000);
      if (status !== 200) throw no(status, body);
      if (body.ok !== true || body.principal_kind !== 'human' || typeof body.org_id !== 'string' || typeof body.user_id !== 'string') throw new DeftSaysNo(403, 'not-a-person', '');
      return { workspace: body.org_id, person: body.user_id };
    },
    async call(access: string, tool: Tool, args: Record<string, unknown>, last?: () => void, signal?: AbortSignal): Promise<unknown> {
      if (!Object.hasOwn(TOOLS, tool)) throw new Error('this tool is not on the list');
      const { status, body } = await ask(`${TOOLS_AT}/tools/call`, json({ name: tool, arguments: args }, access), LONGER[tool], last, signal);
      if (status !== 200) throw no(status, body);
      const text = (body.content as { text?: string }[] | undefined)?.[0]?.text ?? '';
      if (body.isError) {
        // Some refusals are a sentence, some are { error, code }.
        let said = text, code = text.startsWith('in_progress') ? 'in_progress' : 'tool', more = {};
        try { const refusal = JSON.parse(text) as { error?: string; code?: string }; more = refusal; said = refusal.error ?? text; code = refusal.code ?? code; } catch { /* a sentence */ }
        throw new DeftSaysNo(200, code, said, more);
      }
      try { return JSON.parse(text); } catch { throw new DeftAway(true); }
    },
    /** The bytes of a file, to the address `drive_upload_prepare` gave. Only an address of this Deft is taken. */
    async upload(prepared: { upload_url: string; headers: Record<string, string> }, bytes: Uint8Array<ArrayBuffer>, last?: () => void): Promise<void> {
      const { goesBy } = await where();
      if (!prepared.upload_url.startsWith(`${goesBy}/api/mcp-drive-upload/`)) throw new Error('the address for the file is not one of this Deft');
      const { status, body } = await ask(prepared.upload_url.slice(goesBy.length), { method: 'PUT', headers: { 'X-Deft-Upload-Token': prepared.headers['X-Deft-Upload-Token'] ?? '', 'Content-Type': prepared.headers['Content-Type'] ?? 'application/octet-stream' }, body: bytes }, 120_000, last);
      if (status !== 200) throw new DeftSaysNo(status, String(body.code ?? 'upload'), String(body.error ?? ''));
    },
  };
}
