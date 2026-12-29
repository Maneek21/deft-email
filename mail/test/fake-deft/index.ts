/**
 * A small Deft for tests and `npm run dev`: sign-in, refresh, removal of a person, being unreachable, and the tools this server calls.
 * Names, arguments, answers, refusals and page headers follow Deft's own code (apps/api and apps/web/next.config.ts). It holds made-up people only.
 */
import { createHash, randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { serve } from '@hono/node-server';
import { Hono, type Context } from 'hono';

export type DeftUser = { id: string; workspace: string; name: string; email: string; role: 'owner' | 'admin' | 'member' | 'guest'; active: boolean; agent?: boolean; /** Where the picture lies. Only a team says it. */ avatar_url?: string };
export const PEOPLE: DeftUser[] = [
  { id: 'u_maya', workspace: 'w_studio', name: 'Maya Lindqvist', email: 'maya@studio.example', role: 'member', active: true },
  { id: 'u_jonas', workspace: 'w_studio', name: 'Jonas Weber', email: 'jonas@studio.example', role: 'member', active: true },
  { id: 'u_hanne', workspace: 'w_studio', name: 'Hanne Vik', email: 'hanne@studio.example', role: 'owner', active: true },
  { id: 'u_gil', workspace: 'w_studio', name: 'Gil Sousa', email: 'gil@outside.example', role: 'guest', active: true },
  { id: 'u_defty', workspace: 'w_studio', name: 'Defty', email: 'defty@studio.example', role: 'member', active: true, agent: true },
  { id: 'u_priya', workspace: 'w_harbour', name: 'Priya Nair', email: 'priya@harbour.example', role: 'owner', active: true },
];
export const WORKSPACES: Record<string, string> = { w_studio: 'Studio', w_harbour: 'Harbour' };
/** `guests`: a guest belongs to a project through a room they share. */
export const PROJECTS: { id: string; workspace: string; name: string; prefix: string; guests?: string[] }[] = [{ id: 'pr_site', workspace: 'w_studio', name: 'Website', prefix: 'WEB', guests: ['u_gil'] }, { id: 'pr_print', workspace: 'w_studio', name: 'Print room', prefix: 'PRT' }, { id: 'pr_dock', workspace: 'w_harbour', name: 'Dock', prefix: 'DCK' }];
const READ = ['read:workspace', 'read:wiki', 'read:tasks', 'read:messages', 'read:calendar', 'read:modules'];
const KNOWN = new Set([...READ, 'write:tasks', 'write:messages', 'write:wiki', 'write:calendar', 'write:modules', 'write:workspace', 'approve:actions', 'read:apps', 'invoke:apps', 'read:app-runs', 'offline_access']);

/** Asking Defty: no other permission stands for it, and it stands in no list but that of the server where one agrees. */
const WRITES = 'ask:defty';

type Grant = { id: string; user: DeftUser; client: string; scopes: string[]; resource: string; revoked: boolean };
type Page = { id: string; workspace: string; slug: string; title: string; content: string; scope: string; user: string; version: number; is_deleted?: boolean };
type DriveFile = { drive: string; id: string; name: string; bytes: Uint8Array; user: string; is_deleted?: boolean };
type Ticket = { id: string; token: string; user: DeftUser; args: Record<string, unknown>; state: 'pending' | 'uploaded' | 'finalized'; bytes: Uint8Array; file: Record<string, unknown> | null; until: number };
/** One question for Defty, as Deft counts them. Here its words are kept too, for a test to look at. `cut`: whoever asked has hung up. */
type Question = { workspace: string; user: string; request: string; to: string; wish: string; text: string; at: number; runs: boolean; outcome: string | null; cut: boolean };
export type FakeDeft = Awaited<ReturnType<typeof startFakeDeft>>;

const sha = (text: string, as: 'hex' | 'base64url' = 'hex') => createHash('sha256').update(text).digest(as);
const text = (value: unknown, isError = false) => ({ content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }], isError });
/** How Deft keeps the text of a task: rich text stays, plain text becomes paragraphs. And how it gives it back: as plain text. */
const kept = (value: string) => (/^<(p|h[1-6]|ul|ol)>/.test(value) ? value : value.split(/\n\s*\n/).map((one) => `<p>${one.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>')}</p>`).join(''));
const plain = (html: string) => html.replace(/<br>|<\/p>/g, '\n').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&').trim();
/** Where Deft reads a row as it lies in the database, a time comes without its zone: "2026-12-24 21:50:27.123". It is UTC. */
const raw = (time: unknown) => (typeof time === 'string' ? time.replace('T', ' ').replace(/(\.000)?Z$/, '') : null);
const slugify = (value: string) => value.toLowerCase().replace(/[^a-z0-9\s-]/g, '').trim().replace(/\s+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 80);

/** The person agrees on the page of Deft. Gives the address the browser is sent back to. */
export async function agree(consent: string, as: string): Promise<URL> {
  const asked = new URL(consent);
  const answer = await fetch(`${asked.origin}/api/oauth/authorize`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...Object.fromEntries(asked.searchParams), as }) });
  const body = await answer.json() as { redirect_to?: string; error?: string };
  if (!body.redirect_to) throw new Error(`Deft did not agree: ${body.error}`);
  return new URL(body.redirect_to);
}
export async function startFakeDeft(options: { port?: number; now?: () => number; emailUrl?: string } = {}) {
  const now = options.now ?? Date.now;
  const people = PEOPLE.map((one) => ({ ...one }));
  const clients = new Map<string, { redirects: string[]; scope: string | null }>();
  const codes = new Map<string, { user: DeftUser; client: string; redirect: string; challenge: string; scopes: string[]; resource: string; until: number; used: boolean }>();
  const access = new Map<string, { grant: Grant; until: number; revoked: boolean }>(), refresh = new Map<string, { grant: Grant; until: number; revoked: boolean }>();
  const grants: Grant[] = [], tasks: Record<string, unknown>[] = [], pages: Page[] = [], documents: Record<string, unknown>[] = [], events: Record<string, unknown>[] = [], receipts = new Map<string, unknown>();
  /** People who have a drive of their own. As in Deft it is made with their first document, and before that there is none to put a file in. */
  const drives = new Set(['u_jonas', 'u_hanne']);
  /** More projects than Deft lists at once, the ones changed last first. */
  const projects = PROJECTS.map((one) => ({ ...one }));
  /** Without any, nobody hears of a picture. */
  const teams: { id: string; workspace: string; name: string; members: string[] }[] = [];
  /** The pictures that its own pages show, by their path. A string: it sends the browser there. */
  const pictures = new Map<string, Uint8Array<ArrayBuffer> | string>();
  /** Who shares a room with a guest. A guest sees nobody else. */
  const met: { guest: string; with: string }[] = [];
  /** How Deft calls the own drive of somebody, when it is not as usual. */
  const drivesAre = new Map<string, { kind: string; role: string }>();
  /** Somebody lets a colleague into their own drive. The list of drives does not say whose a drive is. */
  const shared: { of: string; to: string; role: 'full' | 'edit' | 'view' }[] = [];
  const drivesOf = (user: DeftUser) => [...(drives.has(user.id) ? [{ id: `dr_${user.id}`, name: 'My drive', kind: 'personal', role: 'full', ...drivesAre.get(user.id) }] : []), ...shared.filter((one) => one.to === user.id).map((one) => ({ id: `dr_${one.of}`, name: 'My drive', kind: 'personal', role: one.role }))];
  /** Defty for connected apps. `knows`: this Deft is new enough to have it. `on`: an owner or admin has turned it on. `place`: the AI provider of the workspace and the mark of its address; null when it has none. */
  const defty = {
    knows: false, on: true, place: { provider: 'Anthropic', to: 'place-1' } as { provider: string; to: string } | null,
    questions: [] as Question[],
    /** What the made-up AI writes, or the name of a no that comes after the question was taken, with what goes along with it. */
    answer: 'Friday suits me.' as string | ((question: Question) => string) | { code: string } & Record<string, unknown>,
    /** While this is there the AI is still writing. */
    holds: null as Promise<void> | null,
    /** So many questions of others count for today, and so many run. */
    today: { person: 0, workspace: 0 }, running: 0,
    /** The next page where one agrees gives everything but this permission: it was switched off in between. */
    givesLess: false,
  };
  const tickets = new Map<string, Ticket>(), files: DriveFile[] = [];
  /** Every call that reached it, with the person. */
  const calls: { what: string; user: string | null; args?: Record<string, unknown> }[] = [];
  /** How it misbehaves. */
  const behaviour = {
    /** The next refresh is done and its answer is lost. */
    loseRefreshAnswer: false,
    /** The next tool call is done and its answer is lost. With the name of a tool (or `upload`): the next call of that one. */
    loseToolAnswer: false as boolean | string,
    /** The next call of this tool never arrives: the line is cut and nothing was done. */
    loseToolCall: null as string | null,
    /** The next call of this tool, or the next few, is answered at the door with this status. `done`: the work was done before. */
    door: null as { tool: string; status: 401 | 403 | 500 | 502; done?: boolean; times?: number } | null,
    /** The next call of this tool does its work and then breaks: the route says so with 200, and the tool itself says nothing. */
    throwsAfter: null as string | null,
    /** The line of the next call of this tool is cut at once, and Deft goes on with it until `finish`. Until then the same key is told to wait. */
    stillAtWork: null as string | null,
    /** Everything is answered with 429 or 503. */
    status: null as 429 | 503 | null,
    /** The 429 comes from something before Deft, and is no JSON. */
    plainWords: false,
    /** Deft knows itself under another address than the one it is asked at: every token is for somebody else. */
    otherAddress: false,
    /** Its pages have an address of their own, as on a computer where it was just installed. */
    pages: null as string | null,
    /** The address it has for everybody else, when it is asked at another one: its tokens and its files name this one. */
    goesBy: null as string | null,
    /** A proxy before it has no answer to the question what it goes by, and passes on everything else. */
    saysNothing: false,
    /** It says what it goes by, and not which permissions it has. */
    hidesScopes: false,
    /** The search of Deft fails for tasks, and its answer looks as if there were none. */
    searchLosesTasks: false,
    /** Every tool says that something went wrong. That is no word about anybody. */
    brokenTools: false,
    /** Each answer takes this long. */
    slowMs: 0,
    /** Runs when an answer is ready and before it leaves: what happens while it is on its way. `what` is the name in `calls`. */
    meanwhile: null as ((what: string, user: string | null) => unknown) | null,
  };
  let url = '';
  const own = () => behaviour.goesBy ?? url, resource = () => `${own()}/api/mcp/v1`;
  const oauthError = (c: Context, status: 400 | 401, error: string, error_description: string) => c.json({ error, error_description }, status);
  const refuse = (c: Context, status: 400 | 401 | 403, code: string, message: string) => c.json({ error: { code, message } }, status);

  const app = new Hono<{ Variables: { call: (typeof calls)[number] } }>();
  const heard = (c: Context, call: (typeof calls)[number]) => { calls.push(call); c.set('call', call); };
  app.use('*', async (c, next) => {
    if (behaviour.slowMs) await new Promise((done) => setTimeout(done, behaviour.slowMs));
    if (behaviour.status && behaviour.plainWords) return c.text('Slow down.', behaviour.status);
    if (behaviour.status) return c.json({ error: { code: behaviour.status === 429 ? 'rate_limited' : 'unavailable', message: 'Try again shortly.' } }, behaviour.status);
    await next();
    const call = c.get('call') as (typeof calls)[number] | undefined;
    if (call) await behaviour.meanwhile?.(call.what, call.user);
  });

  // ── Pages, with the headers of Deft's pages ───────────────────
  const page = (c: Context, body: string) => {
    const headers: Record<string, string> = {
      'X-Frame-Options': 'DENY', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'Permissions-Policy': 'camera=(self), microphone=(self), geolocation=()',
      'Content-Security-Policy': ["default-src 'self'", "script-src 'self' 'unsafe-inline' 'unsafe-eval'", "worker-src 'self' blob:", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob: https:", "font-src 'self' data:",
        `connect-src 'self' ${url} ${url.replace(/^http/, 'ws')}`, "media-src 'self' blob:", "frame-ancestors 'none'", "form-action 'self'", "base-uri 'self'"].join('; '),
      'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
      // Only the page where a person agrees keeps the link to the window that opened it.
      'Cross-Origin-Opener-Policy': c.req.path === '/oauth/authorize' || (c.req.path === '/login' && c.req.query('from') === 'oauth') ? 'unsafe-none' : 'same-origin',
      'Origin-Agent-Cluster': '?1', 'Cross-Origin-Resource-Policy': 'same-origin', 'X-DNS-Prefetch-Control': 'off',
    };
    for (const [name, value] of Object.entries(headers)) c.header(name, value);
    return c.html(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Made-up Deft</title><style>body{font:16px system-ui;max-width:32rem;margin:4rem auto;padding:0 1rem}button{display:block;width:100%;margin:.5rem 0;padding:.75rem;text-align:left}</style>${body}`);
  };
  app.get('/', (c) => page(c, `<h1>Made-up Deft</h1><p>This is a small Deft for trying Email. Nothing here is real.</p>${options.emailUrl ? `<p><a href="${options.emailUrl}">Open Email</a></p>` : ''}`));
  app.get('/oauth/authorize', (c) => {
    const client = clients.get(c.req.query('client_id') ?? '');
    if (!client || !client.redirects.includes(c.req.query('redirect_uri') ?? '')) return page(c, '<h1>This app is not known here</h1>');
    return page(c, `<h1>Email wants to connect</h1><p>It asks for: ${(c.req.query('scope') ?? '').replace(/[^a-z:_ ]/g, '')}</p><p>Who are you?</p>
      ${people.filter((one) => one.active && !one.agent).map((one) => `<button data-as="${one.id}">Allow as ${one.name} (${one.role}, ${WORKSPACES[one.workspace]})</button>`).join('')}<p id="say"></p>
      <script>for (const button of document.querySelectorAll('button')) button.onclick = async () => {
        const answer = await fetch('/api/oauth/authorize', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...Object.fromEntries(new URLSearchParams(location.search)), as: button.dataset.as }) });
        const body = await answer.json(); if (body.redirect_to) location.href = body.redirect_to; else document.getElementById('say').textContent = body.error_description || 'It did not work.';
      };</script>`);
  });

  /** What the API says about itself. Its pages, where they have an address of their own, say nothing of it. */
  app.get('/.well-known/oauth-authorization-server', (c) => { if (behaviour.saysNothing) return c.text('Service unavailable', 503); const pages = behaviour.pages ?? own(), at = own(); return c.json({ issuer: at, authorization_endpoint: `${pages}/oauth/authorize`, token_endpoint: `${at}/oauth/token`, registration_endpoint: `${at}/oauth/register`, revocation_endpoint: `${at}/oauth/revoke`, ...(behaviour.hidesScopes ? {} : { scopes_supported: [...KNOWN, ...(defty.knows ? [WRITES] : [])] }) }); });

  // ── OAuth, as apps/api/src/routes/oauth-mcp.ts ────────────────
  const safeRedirect = (uri: string) => { try { const one = new URL(uri); return !uri.includes('#') && !one.username && (one.protocol === 'https:' || (one.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(one.hostname))); } catch { return false; } };
  app.post('/oauth/register', async (c) => {
    const body = await c.req.json() as { redirect_uris?: string[]; scope?: string; client_name?: string; client_uri?: string };
    heard(c, { what: 'register', user: null });
    if (!body.redirect_uris?.length || (body.client_uri && !body.client_uri.startsWith('https:'))) return oauthError(c, 400, 'invalid_client_metadata', 'Invalid client metadata');
    if (!body.redirect_uris.every(safeRedirect)) return oauthError(c, 400, 'invalid_redirect_uri', 'Redirect URIs must use https, or http on localhost, 127.0.0.1 or [::1], with no user name or fragment');
    const client_id = `deft_dcr_${randomUUID()}`;
    clients.set(client_id, { redirects: body.redirect_uris, scope: body.scope?.trim() || null });
    return c.json({ client_id, client_name: body.client_name, redirect_uris: body.redirect_uris, grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none', scope: body.scope }, 201);
  });
  /** What the page above does when a person presses a button. `as` is the person: real Deft takes them from its own sign-in. */
  app.post('/api/oauth/authorize', async (c) => {
    const body = await c.req.json() as Record<string, string | undefined>;
    const client = clients.get(body.client_id ?? ''), user = people.find((one) => one.id === body.as && one.active);
    if (!user) return c.json({ error: 'Unauthorized' }, 401);
    if (body.response_type !== 'code') return oauthError(c, 400, 'unsupported_response_type', 'Only response_type=code is supported');
    if (body.code_challenge_method !== 'S256' || !body.code_challenge) return oauthError(c, 400, 'invalid_request', 'PKCE S256 code_challenge is required');
    if (!client) return oauthError(c, 400, 'invalid_client', 'Unknown OAuth client');
    if (!client.redirects.includes(body.redirect_uri ?? '')) return oauthError(c, 400, 'invalid_redirect_uri', 'redirect_uri is not registered for this client');
    if (body.resource && body.resource !== resource()) return oauthError(c, 400, 'invalid_target', 'resource does not match this Deft MCP server');
    const named = (body.scope ?? client.scope ?? '').split(/\s+/), asked = named.filter((scope) => KNOWN.has(scope)), scopes = asked.length ? asked : [...READ];
    // An app that did not name it when it registered does not get it, and neither does a guest, or anybody while it is off. When it was all that was asked for, there is nothing to agree to.
    if (named.includes(WRITES) && defty.knows) {
      const less = defty.givesLess;
      defty.givesLess = false;
      if (client.scope?.split(' ').includes(WRITES) && defty.on && user.role !== 'guest' && !less) scopes.push(WRITES);
      else if (!less && scopes.every((scope) => scope === 'offline_access')) return oauthError(c, 400, 'invalid_scope', user.role === 'guest' ? 'This is not available to you here.' : 'Writing for connected apps is off in this workspace. An owner or admin can turn it on in Settings > AI configuration.');
    }
    if (client.scope && scopes.some((scope) => !client.scope!.split(' ').includes(scope))) return oauthError(c, 400, 'invalid_scope', 'Requested scope exceeds this client registration');
    const code = `deft_oac_${sha(randomUUID(), 'base64url')}`;
    codes.set(sha(code), { user, client: body.client_id!, redirect: body.redirect_uri!, challenge: body.code_challenge, scopes, resource: resource(), until: now() + 5 * 60_000, used: false });
    const back = new URL(body.redirect_uri!);
    back.searchParams.set('code', code);
    back.searchParams.set('iss', own());
    if (body.state) back.searchParams.set('state', body.state);
    return c.json({ redirect_to: back.toString() });
  });
  const issue = (grant: Grant) => {
    const a = `deft_oat_${sha(randomUUID(), 'base64url')}`, r = `deft_ort_${sha(randomUUID(), 'base64url')}`;
    access.set(sha(a), { grant, until: now() + 3_600_000, revoked: false });
    refresh.set(sha(r), { grant, until: now() + 30 * 86_400_000, revoked: false });
    return { access_token: a, token_type: 'Bearer', expires_in: 3600, refresh_token: r, scope: grant.scopes.join(' ') };
  };
  app.post('/oauth/token', async (c) => {
    const body = await c.req.json() as Record<string, string>;
    if (body.grant_type === 'authorization_code') {
      const row = codes.get(sha(body.code ?? ''));
      const bad = !row ? 'Invalid authorization code' : row.used ? 'Authorization code already used' : row.until < now() ? 'Authorization code expired' : row.client !== body.client_id ? 'client_id mismatch'
        : row.redirect !== body.redirect_uri ? 'redirect_uri mismatch' : row.challenge !== sha(body.code_verifier ?? '', 'base64url') ? 'PKCE verification failed' : null;
      heard(c, { what: 'token', user: row?.user.id ?? null });
      if (bad) return oauthError(c, 400, 'invalid_grant', bad);
      if (body.resource && body.resource !== row!.resource) return oauthError(c, 400, 'invalid_target', 'resource mismatch');
      row!.used = true;
      const grant: Grant = { id: randomUUID(), user: row!.user, client: row!.client, scopes: row!.scopes, resource: row!.resource, revoked: false };
      grants.push(grant);
      return c.json(issue(grant));
    }
    const row = refresh.get(sha(body.refresh_token ?? ''));
    heard(c, { what: 'refresh', user: row?.grant.user.id ?? null });
    const bad = !row || row.revoked ? 'Invalid refresh token' : row.until < now() ? 'Refresh token expired' : row.grant.revoked ? 'OAuth grant revoked' : row.grant.client !== body.client_id ? 'client_id mismatch' : null;
    if (bad) return oauthError(c, 400, 'invalid_grant', bad);
    if (behaviour.otherAddress) return oauthError(c, 400, 'invalid_target', 'resource does not match this Deft MCP server');
    row!.revoked = true;
    const answer = issue(row!.grant);
    if (behaviour.loseRefreshAnswer) { behaviour.loseRefreshAnswer = false; return cut(c); }
    return c.json(answer);
  });
  app.post('/oauth/revoke', async (c) => { const { token = '' } = await c.req.json() as { token?: string }; for (const row of [access.get(sha(token)), refresh.get(sha(token))]) if (row) row.revoked = true; return c.json({ ok: true }); });
  /** The line is cut after the work was done. */
  const cut = (c: Context): Response => { (c.env as { incoming: { socket: { destroy(): void } } }).incoming.socket.destroy(); return c.body(null); };

  // ── The tools, as apps/api/src/routes/mcp-server-v1.ts ────────
  const who = (c: Context): Grant | Response => {
    const token = /^Bearer (.+)$/.exec(c.req.header('Authorization') ?? '')?.[1] ?? '', row = access.get(sha(token));
    if (!row || row.revoked) return refuse(c, 401, 'unauthorized', 'Invalid OAuth access token');
    if (row.until < now()) return refuse(c, 401, 'unauthorized', 'OAuth access token expired');
    if (row.grant.resource !== resource() || behaviour.otherAddress) return refuse(c, 403, 'forbidden', 'OAuth token audience does not match this MCP server');
    if (row.grant.revoked) return refuse(c, 403, 'forbidden', 'OAuth grant revoked');
    if (!row.grant.user.active) return refuse(c, 403, 'forbidden', 'OAuth token owner is not an active org member');
    return row.grant;
  };
  // A picture of a person, as its web page has them: for everybody, and without a word about who asks.
  app.get('/avatars/:name', (c) => {
    const one = pictures.get(c.req.path);
    heard(c, { what: 'picture', user: null, args: { path: c.req.path, asks: c.req.header('Authorization') ?? null } });
    return typeof one === 'string' ? c.redirect(one) : one ? c.body(one, 200, { 'Content-Type': 'image/png' }) : c.body(null, 404);
  });
  app.post('/api/mcp/v1/ping', (c) => {
    const grant = who(c);
    heard(c, { what: 'ping', user: grant instanceof Response ? null : grant.user.id });
    return grant instanceof Response ? grant : c.json({ ok: true, org_id: grant.user.workspace, principal_kind: 'human', user_id: grant.user.id });
  });

  type Args = Record<string, unknown>;
  const said = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null);
  const inWorkspace = (user: DeftUser) => people.filter((one) => one.workspace === user.workspace && one.active);
  /** A guest sees only the people who share a room with them. */
  const seenBy = (user: DeftUser) => inWorkspace(user).filter((one) => user.role !== 'guest' || one.id === user.id || met.some((it) => it.guest === user.id && it.with === one.id));
  const projectsOf = (user: DeftUser) => projects.filter((one) => one.workspace === user.workspace && (user.role !== 'guest' || one.guests?.includes(user.id)));
  /** A guest sees no email address but their own. */
  const shown = (user: DeftUser, one: DeftUser) => ({ id: one.id, name: one.name, email: user.role === 'guest' && one.id !== user.id ? null : one.email, role: one.role, is_agent: one.agent ?? false });
  /** What Deft is still at work on, although nobody listens any more. */
  let unfinished: { place: string; work: () => void } | null = null;
  const CUT = text('');
  const once = (tool: string, grant: Grant, args: Args, work: () => ReturnType<typeof text>) => {
    const key = said(args.idempotency_key);
    if (!key) return work();
    const place = JSON.stringify([grant.user.id, grant.client, tool, key.slice(0, 160)]);
    if (unfinished?.place === place) return text('in_progress: Request still running. Retry with the same arguments.', true);
    if (behaviour.stillAtWork === tool) { behaviour.stillAtWork = null; unfinished = { place, work: () => { const result = work(); if (!result.isError) receipts.set(place, result); } }; return CUT; }
    if (!receipts.has(place)) { const result = work(); if (!result.isError) receipts.set(place, result); return result; }
    // A guest is told only that it is done.
    return grant.user.role === 'guest' ? text({ status: 'already_completed', replayed: true, message: 'This request was already completed. Read the current state with the matching read tool.' }) : receipts.get(place) as ReturnType<typeof text>;
  };
  const mayRead = (user: DeftUser, one: Page) => one.workspace === user.workspace && !one.is_deleted && (one.scope === 'user' ? one.user === user.id : user.role !== 'guest');
  /** A task that names people is seen by them alone. A guest sees the tasks of their projects, and those they made or have. */
  const seesTask = (user: DeftUser, one: Record<string, unknown>) => one.org_id === user.workspace && !one.is_deleted && (one.assignee_id === user.id || one.created_by === user.id || (!one.only && projectsOf(user).some((project) => project.id === one.project_id)));
  const taskOf = (user: DeftUser, id: unknown) => tasks.find((one) => one.id === id && seesTask(user, one));
  const eventsOf = (user: DeftUser) => events.filter((one) => one.org_id === user.workspace && one.user_id === user.id && !one.is_deleted);
  /** Deft's step before each question and what comes after it, in the same order (apps/api/src/lib/connected-writing.ts). */
  const write = async ({ request, to, wish, text: words, ...more }: Args, { user }: Grant, hungUp: AbortSignal): Promise<ReturnType<typeof text>> => {
    const no = (code: string, error: string, also: object = {}) => text({ code, error, ...also }, true), signs = (one: unknown, most: number): one is string => typeof one === 'string' && one.trim() !== '' && [...one].length <= most;
    if (typeof request !== 'string' || !/^[0-9a-f-]{36}$/.test(request) || !signs(to, 200) || !signs(wish, 2000) || !signs(words, 20_000) || Buffer.byteLength(wish) + Buffer.byteLength(words) > 30_000 || Object.keys(more).length) return no('VALIDATION_ERROR', 'Send request, to, wish and text.');
    if (!defty.on) return no('OFF', 'Writing for connected apps is off in this workspace.');
    const ours = defty.questions.filter((one) => one.workspace === user.workspace), today = ours.filter((one) => new Date(one.at).toISOString().slice(0, 10) === new Date(now()).toISOString().slice(0, 10)), runs = ours.filter((one) => one.runs && one.at > now() - 60_000);
    if (ours.some((one) => one.request === request)) return no('ASKED_ALREADY', 'This question was asked already, and is not asked again.');
    if (runs.some((one) => one.user === user.id)) return no('BUSY', 'Your last question is still being answered.', { whose: 'person' });
    if (runs.length + defty.running >= 4) return no('BUSY', 'Your workspace has too many questions running.', { whose: 'workspace' });
    const day = { new_day_at: new Date(new Date(now()).setUTCHours(24, 0, 0, 0)).toISOString() };
    if (today.filter((one) => one.user === user.id).length + defty.today.person >= 40) return no('DAY_USED_UP', 'You have asked 40 times today.', { whose: 'person', ...day });
    if (today.length + defty.today.workspace >= 200) return no('DAY_USED_UP', 'Your workspace has asked 200 times today.', { whose: 'workspace', ...day });
    if (!defty.place) return no('NO_PROVIDER', 'This workspace has no AI provider of its own that can write.');
    if (defty.place.to !== to) return no('PROVIDER_CHANGED', 'The AI provider of this workspace has changed.');
    const question: Question = { workspace: user.workspace, user: user.id, request, to, wish, text: words, at: now(), runs: true, outcome: null, cut: false };
    defty.questions.push(question);
    const cut = new Promise<void>((done) => { hungUp.addEventListener('abort', () => { question.cut = true; done(); }); });
    await Promise.race([defty.holds, cut]);
    question.runs = false;
    const answer = question.cut ? { code: 'NO_ANSWER' } : typeof defty.answer === 'function' ? defty.answer(question) : defty.answer;
    question.outcome = typeof answer === 'string' ? 'written' : answer.code;
    return typeof answer === 'string' ? text({ text: answer }) : no(answer.code, 'It was not written.', answer);
  };
  const tools: Record<string, { scope: string; run(args: Args, grant: Grant, hungUp: AbortSignal): ReturnType<typeof text> | Promise<ReturnType<typeof text>> }> = {
    defty_write: { scope: WRITES, run: write },
    platform_context: { scope: 'read:workspace', run: (_, { user }) => text({
      generated_at: new Date(now()).toISOString(), org: { id: user.workspace, name: WORKSPACES[user.workspace] }, user: { id: user.id, name: user.name, email: user.email, role: user.role },
      ...(defty.knows && defty.on && defty.place && user.role !== 'guest' ? { defty_writing: { ...defty.place } } : {}),
      teammates: seenBy(user).map((one) => shown(user, one)), active_projects: projectsOf(user).slice(0, 25).map(({ id, name, prefix }) => ({ id, name, prefix })), teams: [], relevant_wiki_snippets: [], mcp_principal: 'human',
    }) },
    project_list: { scope: 'read:workspace', run: (args, { user }) => text(projectsOf(user).filter((one) => [one.name, one.prefix].some((name) => name.toLowerCase().includes((said(args.query) ?? '').toLowerCase()))).slice(0, Math.min(Math.max(1, Number(args.limit ?? 50)), 100))
      .map(({ id, name, prefix }) => ({ id, name, prefix, lead_id: null, lead_name: null, is_archived: false, created_at: '2026-01-05T09:00:00.000Z', updated_at: '2026-01-05T09:00:00.000Z', open_tasks: tasks.filter((task) => task.project_id === id).length }))) },
    member_list: { scope: 'read:workspace', run: (args, { user }) => text(seenBy(user).filter((one) => args.include_agents !== false || !one.agent)
      .filter((one) => `${one.name}\n${user.role === 'guest' ? '' : one.email}`.toLowerCase().includes((said(args.query) ?? '').toLowerCase())).sort((a, b) => a.name.localeCompare(b.name)).slice(0, Math.min(Math.max(1, Number(args.limit ?? 100)), 200)).map((one) => ({ ...shown(user, one), is_active: true }))) },
    member_get: { scope: 'read:workspace', run: (args, { user }) => {
      if (!said(args.user_id) && !said(args.email)) return text('member_get requires user_id or email', true);
      // A guest finds nobody by an address.
      const one = seenBy(user).find((person) => (said(args.user_id) ? person.id === args.user_id : user.role !== 'guest' && person.email === args.email));
      return one ? text({ ...shown(user, one), is_active: true }) : text('member_get: member not found', true);
    } },
    team_list: { scope: 'read:workspace', run: (args, { user }) => { const all = teams.filter((one) => one.workspace === user.workspace).slice(0, Math.min(Math.max(1, Number(args.limit ?? 50)), 100)); return text({ teams: all.map(({ id, name, members }) => ({ id, name, handle: slugify(name), avatar_url: null, member_count: members.length })), count: all.length }); } },
    team_get: { scope: 'read:workspace', run: (args, { user }) => {
      const team = teams.find((one) => one.id === args.team_id && one.workspace === user.workspace);
      return text(team ? { status: 'resolved', team: { id: team.id, name: team.name }, members: seenBy(user).filter((one) => team.members.includes(one.id)).map((one) => ({ user_id: one.id, role: 'member', name: one.name, email: shown(user, one).email, avatar_url: one.avatar_url ?? null, title: null, kind: one.agent ? 'agent' : 'human', agent: null })), resources: [] } : { status: 'not_found', query: args.team_id, candidates: [] });
    } },
    task_create: { scope: 'write:tasks', run: (args, grant) => once('task_create', grant, args, () => {
      const title = said(args.title), project = projects.find((one) => one.workspace === grant.user.workspace && (args.project_id ? one.id === args.project_id : true));
      if (!title) return text('task_create requires title', true);
      // Without a project Deft takes the one that was changed last.
      if (!project) return text(args.project_id ? 'task_create: project not found' : 'task_create: no project available', true);
      if (!projectsOf(grant.user).includes(project)) return text({ error: 'task_create: Guests can add tasks only in a project shared with one of their rooms. Ask a member of the workspace to add this one.', code: 'FORBIDDEN' }, true);
      const assignee = said(args.assignee_id) ? seenBy(grant.user).find((one) => one.id === args.assignee_id) : undefined;
      if (said(args.assignee_id) && !assignee) return text('task_create assignee: member not found', true);
      const number = tasks.filter((task) => task.project_id === project.id).length + 1, id = randomUUID();
      const task = { id, task_id: id, org_id: grant.user.workspace, created_by: grant.user.id, is_deleted: false, project_id: project.id, number, identifier: `${project.prefix}-${number}`, title, description: said(args.description) && kept(said(args.description)!), status: 'backlog', priority: said(args.priority) ?? 'p2', assignee_id: assignee?.id ?? null,
        due_date: said(args.due_date) && new Date(said(args.due_date)!).toISOString(),
        start_date: null, estimation: null, source_message_id: null, created_at: new Date(now()).toISOString(), parent_task_id: null, task_key: `${project.prefix}-${number}`, project_name: project.name, assignee_name: assignee?.name ?? null, assignee_email: assignee?.email ?? null, subtasks: [] };
      tasks.push(task);
      return text(task);
    }) },
    task_get: { scope: 'read:tasks', run: (args, { user }) => { const task = taskOf(user, args.task_id); return task ? text({ task: { ...task, description: task.description ? plain(String(task.description)) : null, created_at: raw(task.created_at), due_date: raw(task.due_date) }, recent_comments: [], recent_activity: [] }) : text('task_get: task not found', true); } },
    // Without the text and without who made it. Those changed last first, or those with the highest number.
    task_query: { scope: 'read:tasks', run: (args, { user }) => {
      const field = (args.sort as { field?: string } | undefined)?.field === 'number' ? 'number' : 'updated_at', down = (args.sort as { direction?: string } | undefined)?.direction === 'asc' ? 1 : -1;
      return text(tasks.filter((one) => seesTask(user, one) && (!args.project_id || one.project_id === args.project_id)).map((one) => ({ ...one, updated_at: one.updated_at ?? one.created_at }) as Record<string, any>).sort((a, b) => (a[field] < b[field] ? -down : a[field] > b[field] ? down : 0)).slice(0, Math.min(Math.max(1, Number(args.limit ?? 20)), 100))
        .map(({ id, task_key, title, status, priority, assignee_id, assignee_name, due_date, project_id, project_name, updated_at }) => ({ id, task_key, title, status, priority, assignee_id, assignee_name, start_date: null, due_date, estimation: null, project_id, project_name, updated_at, allowed_next_statuses: [], labels: [] })));
    } },
    fetch: { scope: 'read:workspace', run: (args, { user }) => {
      const [, kind, id] = /^(\w+):(.+)$/.exec(String(args.id ?? '')) ?? [];
      if (kind === 'wiki') { const one = pages.find((page) => page.slug === id && mayRead(user, page)); return one ? text({ id: one.id, slug: one.slug, title: one.title, summary: one.content.slice(0, 240), content: one.content, type: 'fact', updated_at: new Date(now()).toISOString() }) : text('fetch: wiki page not found', true); }
      if (kind === 'event') { const one = eventsOf(user).find((event) => event.id === id); return one ? text({ ...one, timestamp: raw(one.timestamp) }) : text('fetch: event not found', true); }
      if (kind === 'task') { const one = taskOf(user, id); return one ? text(one) : text('fetch: task not found', true); }
      return text(`fetch: unsupported id type ${kind}`, true);
    } },
    // Events by the signs in them, tasks by whole words. When the part for tasks fails, Deft leaves them out and does not say so. Events come first, because only they have a time here.
    search: { scope: 'read:workspace', run: (args, { user }) => {
      const query = (said(args.query) ?? '').toLowerCase();
      const words = (one: unknown) => String(one ?? '').toLowerCase().split(/[^\p{L}\p{N}]+/u), found = behaviour.searchLosesTasks ? [] : tasks.filter((one) => seesTask(user, one) && words(`${String(one.title)} ${plain(String(one.description ?? '')).replace(/https?:\S+/g, '')}`).includes(query));
      const more = found.slice(0, 20).map((one) => ({ id: `task:${String(one.id)}`, type: 'task', title: one.title, snippet: '', url: `/tasks?task=${String(one.id)}`, score: 0.1, updated_at: null }));
      return query ? text([...eventsOf(user).filter((one) => `${one.title} ${one.body ?? ''}`.toLowerCase().includes(query)).slice(0, 20).map((one) => ({ id: `event:${one.id}`, type: 'event', title: one.title, snippet: one.body ?? 'native calendar event', url: `/calendar?event=${one.id}`, updated_at: one.timestamp })), ...more].slice(0, Math.min(Math.max(1, Number(args.limit ?? 10)), 20))) : text('search requires query', true);
    } },
    // As in Deft: a page with the same address, or else the same title, is overwritten.
    wiki_upsert: { scope: 'write:wiki', run: (args, grant) => once('wiki_upsert', grant, args, () => {
      const title = said(args.title), content = said(args.content ?? args.body), scope = ['org', 'space', 'user'].includes(String(args.scope)) ? String(args.scope) : 'org';
      if (!title) return text('wiki_upsert requires title', true);
      if (!content) return text('wiki_upsert requires content', true);
      if (scope === 'org' && grant.user.role === 'guest') return text('wiki_upsert: Guests cannot write team-wide knowledge.', true);
      const slug = said(args.slug) ? slugify(said(args.slug)!) : null;
      const there = pages.find((one) => mayRead(grant.user, one) && one.scope === scope && (slug ? one.slug === slug : one.title.toLowerCase() === title.toLowerCase()));
      if (there) Object.assign(there, { title, content, version: there.version + 1 });
      let free = slug ?? (slugify(title) || 'knowledge');
      while (!there && pages.some((one) => one.workspace === grant.user.workspace && one.slug === free)) free = `${slug ?? (slugify(title) || 'knowledge')}-${randomUUID().replace(/-/g, '').slice(0, 6)}`;
      const one = there ?? { id: randomUUID(), workspace: grant.user.workspace, slug: free, title, content, scope, user: grant.user.id, version: 1 };
      if (!there) pages.push(one);
      return text({ operation: there ? 'updated' : 'created', id: one.id, slug: one.slug, title: one.title, version: one.version, url: `/knowledge?slug=${encodeURIComponent(one.slug)}` });
    }) },
    drive_list: { scope: 'read:workspace', run: (args, { user }) => (args.drive_id ? text({ drive: { id: args.drive_id, name: 'My drive', kind: 'personal', role: 'full' }, folder: null, folders: [], documents: [], truncated: false })
      : text({ drives: drivesOf(user).reverse(), truncated: false })) },
    document_get: { scope: 'read:workspace', run: (args, { user }) => { const one = documents.find((it) => it.id === args.document_id && it.user === user.id && !it.is_deleted); return one ? text({ id: one.id, title: one.title, drive: { id: one.drive, name: 'My drive' }, role: 'full', markdown: one.markdown, block_ids: [], truncated: false, url: `/d/${one.id}` }) : text({ error: 'Document not found, or you can\'t open it', code: 'DOCUMENT_NOT_FOUND' }, true); } },
    drive_upload_prepare: { scope: 'write:workspace', run: (args, { user }) => {
      if (args.mode !== 'create' && args.mode !== 'new_version') return text("mode must be 'create' or 'new_version'", true);
      if (!said(args.mime_type)) return text('mime_type is required', true);
      if (typeof args.size_bytes !== 'number') return text('size_bytes must be an integer', true);
      if (args.mode === 'create' && !said(args.drive_id)) return text("drive_id is required when mode is 'create'", true);
      if (args.mode === 'create' && !drivesOf(user).some((one) => one.id === args.drive_id && one.role !== 'view')) return text('Drive not found', true);
      if (args.mode === 'create' && !said(args.name)) return text('Give the file a name of 1 to 255 characters', true);
      if (args.mode === 'new_version' && !files.some((one) => one.id === args.file_id && one.user === user.id && !one.is_deleted)) return text('File not found', true);
      const id = randomUUID(), token = `du1.${sha(id, 'base64url')}`;
      tickets.set(id, { id, token, user, args, state: 'pending', bytes: new Uint8Array(), file: null, until: now() + 600_000 });
      return text({ upload_id: id, upload_token: token, upload_url: `${own()}/api/mcp-drive-upload/${id}`, method: 'PUT', headers: { 'X-Deft-Upload-Token': token, 'Content-Type': args.mime_type, 'Content-Length': String(args.size_bytes) },
        expires_at: new Date(now() + 600_000).toISOString(), max_bytes: 52_428_800, size_bytes: args.size_bytes, mode: args.mode, auth_note: 'Upload raw binary bytes directly via HTTP PUT to upload_url with the single-use X-Deft-Upload-Token header (no web JWT required), then call drive_upload_finalize.' });
    } },
    drive_upload_finalize: { scope: 'write:workspace', run: (args, { user }) => {
      const ticket = tickets.get(String(args.upload_id ?? ''));
      if (!ticket) return text('Upload ticket not found or expired', true);
      if (ticket.until < now()) { tickets.delete(ticket.id); return text('Upload ticket has expired', true); }
      if (ticket.user.id !== user.id) return text('You cannot finalize an upload created by another user or workspace', true);
      if (ticket.state === 'pending') return text('Binary payload has not been uploaded to upload_url yet', true);
      const replay = ticket.state === 'finalized', at = new Date(now()).toISOString();
      if (!replay) {
        ticket.state = 'finalized';
        ticket.file = { id: randomUUID(), drive_id: ticket.args.drive_id, folder_id: null, name: ticket.args.name, size_bytes: ticket.bytes.length, mime_type: ticket.args.mime_type, kind: 'document', version_count: 1, preview: 'none', download_only: false, created_by: user.id, created_at: at, updated_by: user.id, updated_at: at };
        files.push({ drive: String(ticket.args.drive_id), id: String(ticket.file.id), name: String(ticket.args.name), bytes: ticket.bytes, user: user.id });
      }
      return text({ finalized: true, idempotent_replay: replay, mode: ticket.args.mode, upload_id: ticket.id, file: ticket.file });
    } },
    document_create: { scope: 'write:workspace', run: (args, grant) => once('document_create', grant, args, () => {
      const title = said(args.title);
      if (!title) return text({ error: 'title is required', code: 'VALIDATION_ERROR' }, true);
      const id = randomUUID();
      drives.add(grant.user.id);
      documents.push({ id, title, markdown: args.markdown ?? '', drive: args.drive_id ?? `dr_${grant.user.id}`, user: grant.user.id });
      return text({ created: true, document_id: id, title, url: `/d/${id}` });
    }) },
    calendar_event_create: { scope: 'write:calendar', run: (args, grant) => once('calendar_event_create', grant, args, () => {
      const title = said(args.title), start = Date.parse(String(args.start)), end = Date.parse(String(args.end));
      if (!title) return text('title is required', true);
      if (!Number.isFinite(start) || !Number.isFinite(end)) return text('start must be a valid ISO date string', true);
      if (end <= start) return text('end must be after start', true);
      const event = { id: randomUUID(), org_id: grant.user.workspace, source: 'native', event_type: 'calendar_event', title, body: said(args.description), timestamp: new Date(start).toISOString(), metadata: { start: new Date(start).toISOString(), end: new Date(end).toISOString(), location: said(args.location), attendees: [], status: 'confirmed', allDay: args.all_day === true }, user_id: grant.user.id };
      events.push(event);
      return text({ created: true, when: {}, invitations: 'This tool cannot invite people, so nobody was invited.', event, url: `/calendar?event=${event.id}` });
    }) },
  };
  app.post('/api/mcp/v1/tools/call', async (c) => {
    const grant = who(c);
    if (grant instanceof Response) return grant;
    const { name, arguments: args = {} } = await c.req.json() as { name?: string; arguments?: Args };
    heard(c, { what: String(name), user: grant.user.id, args });
    if (behaviour.loseToolCall === name) { behaviour.loseToolCall = null; return cut(c); }
    const tool = tools[name ?? ''];
    if (!tool || (name === 'defty_write' && !defty.knows)) return c.json(text(`Unknown tool: ${name}`, true));
    // Somebody who is a guest by now has this permission no more, whatever they had agreed to.
    if (!grant.scopes.includes(tool.scope) || (tool.scope === WRITES && grant.user.role === 'guest')) return refuse(c, 403, 'insufficient_scope', `Missing MCP scope: ${tool.scope}`);
    if (behaviour.brokenTools) return c.json(text('Something went wrong', true));
    const door = behaviour.door?.tool === name ? behaviour.door : null;
    if (door && (door.times = (door.times ?? 1) - 1) < 1) behaviour.door = null;
    if (door && !door.done) return c.json({ error: { code: 'refused', message: 'Not now' } }, door.status);
    const result = await tool.run(args, grant, c.req.raw.signal);
    if (result === CUT) return cut(c);
    if (door) return c.json({ error: { code: 'broken', message: 'Something went wrong' } }, door.status);
    if (behaviour.throwsAfter === name) { behaviour.throwsAfter = null; return c.json(text(`Tool "${String(name)}" threw: Something went wrong`, true)); }
    if (behaviour.loseToolAnswer === true || behaviour.loseToolAnswer === name) { behaviour.loseToolAnswer = false; return cut(c); }
    return c.json(result);
  });
  app.put('/api/mcp-drive-upload/:id', async (c) => {
    const ticket = tickets.get(c.req.param('id')), no = (status: 400 | 401 | 404 | 409 | 415, code: string, error: string) => c.json({ error, code }, status);
    if (!ticket) return no(404, 'UPLOAD_NOT_FOUND', 'Upload ticket not found or expired');
    if (c.req.header('X-Deft-Upload-Token') !== ticket.token) return no(401, 'INVALID_UPLOAD_TOKEN', 'Invalid upload token');
    if (ticket.state !== 'pending') return no(409, 'UPLOAD_ALREADY_USED', 'Upload ticket has already been used');
    if (c.req.header('Content-Type')?.split(';')[0] !== ticket.args.mime_type) return no(415, 'MIME_TYPE_MISMATCH', 'Content-Type does not match prepared mime_type');
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    if (bytes.length !== ticket.args.size_bytes) return no(400, 'SIZE_MISMATCH', 'Content-Length does not match the prepared size_bytes');
    ticket.bytes = bytes;
    ticket.state = 'uploaded';
    calls.push({ what: 'upload', user: ticket.user.id });
    if (behaviour.loseToolAnswer === 'upload') { behaviour.loseToolAnswer = false; return cut(c); }
    return c.json({ upload: { upload_id: ticket.id, received: true, size_bytes: bytes.length, content_sha256: `sha256:${createHash('sha256').update(bytes).digest('hex')}`, detected_mime_type: ticket.args.mime_type, expires_at: new Date(now() + 600_000).toISOString() } });
  });

  // ── Start, stop, and the hand of the test ─────────────────────
  let server: Server;
  const listen = (port: number) => new Promise<void>((done, fail) => { server = serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }, () => done()) as Server; server.once('error', fail); });
  const close = () => new Promise<void>((done) => { server.close(() => done()); server.closeAllConnections(); });
  await listen(options.port ?? 0);
  const port = (server!.address() as AddressInfo).port;
  url = `http://127.0.0.1:${port}`;
  const end = (id: string, scope?: string) => {
    for (const grant of grants) if (grant.user.id === id && (!scope || grant.scopes.includes(scope))) grant.revoked = true;
    for (const row of [...access.values(), ...refresh.values()]) if (row.grant.revoked) row.revoked = true;
  };
  const must = (id: string) => { const one = people.find((person) => person.id === id); if (!one) throw new Error(`no such person: ${id}`); return one; };
  return {
    url, people, clients, calls, behaviour, defty, tasks, pages, documents, events, files, grants, shared, projects, teams, pictures, met, drivesAre,
    /** Deft comes to the end of what it was still at work on. */
    finish() { const { work } = unfinished!; unfinished = null; work(); },
    agree,
    /** The owner takes a person out of the workspace. As in Deft, their grants and tokens end in the same step. */
    remove(id: string) { must(id).active = false; end(id); },
    /** Out of the workspace, but the token still lives: Deft then says so in words, with 403. */
    removeButKeepTokens(id: string) { must(id).active = false; },
    letIn(id: string) { must(id).active = true; },
    /** The person disconnects Email in the settings of Deft. */
    disconnect: (id: string) => end(id),
    /** Only what was given for this permission ends. */
    endGrant: (id: string, scope: string) => end(id, scope),
    /** How many tokens of a person still open something. */
    living: (id: string) => [...access.values(), ...refresh.values()].filter((row) => row.grant.user.id === id && !row.revoked && !row.grant.revoked && row.until > now()).length,
    /** It was restarted: what it knew about finished requests and tickets for files is gone. What was made stays. */
    forget() { receipts.clear(); tickets.clear(); },
    /** Somebody deletes a thing in Deft, by its id or by the address of a page. `back`: out of the bin again. */
    trash(id: string, back = false) { const one = [...tasks, ...events, ...files, ...documents].find((it) => it.id === id) ?? pages.find((it) => it.slug === id); if (!one) throw new Error(`no such thing: ${id}`); one.is_deleted = !back; },
    /** The hour of every access token is over. */
    expireAccess(id: string) { for (const row of access.values()) if (row.grant.user.id === id) row.until = 0; },
    /** Nobody listens at its address, and back again. */
    unreachable: close, reachable: () => listen(port),
    stop: close,
  };
}
