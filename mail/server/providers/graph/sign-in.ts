/**
 * The sign-in at Microsoft: its page, the trade of a code, and new access tokens.
 * https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow. The `error` of an answer decides; the numbers beside it (https://learn.microsoft.com/en-us/entra/identity-platform/reference-error-codes)
 * can change, says Microsoft, so they only choose better words, except where one says that it passes by itself.
 */
import type { Config } from '../../config.ts';
import type { House, Tokens } from '../../mailboxes/away.ts';
import { Refusal } from '../../http.ts';
import type { Net } from '../imap/net.ts';
import { TooMuch, Trouble } from '../imap/words.ts';
import { SignedOut } from '../provider.ts';
import { retryAfter } from '../retry-after.ts';
import { Line, PAGE, type Heard } from './line.ts';

/**
 * Reads, files and keeps drafts; sends; and says who this is. None of them needs an admin by itself, and all are there for personal accounts too: https://learn.microsoft.com/en-us/graph/permissions-reference.
 * `offline_access` gives the refresh token, `openid` and `profile` the number of the account.
 */
const NEEDS = ['Mail.ReadWrite', 'Mail.Send', 'User.Read'], SCOPE = `openid profile offline_access ${NEEDS.map((one) => `https://graph.microsoft.com/${one}`).join(' ')}`;
/** Reads and changes the automatic reply, also for personal accounts. It is asked for when a person first wants that: https://learn.microsoft.com/en-us/graph/api/user-update-mailboxsettings */
const AWAY = 'MailboxSettings.ReadWrite', WIDE = `${SCOPE} https://graph.microsoft.com/${AWAY}`;
/** `common`: personal accounts and those of every company, https://learn.microsoft.com/en-us/entra/identity-platform/v2-protocols#endpoints */
const COMMON = '/common/oauth2/v2.0';
/** What is kept to get in again. It is only ever stored sealed. */
export type SignIn = { refresh: string; /** They have allowed one more thing. A new token has only what is asked for, so it is asked for with this too. */ away?: true; /** Only right after the sign-in, for the first try. Never stored. */ access?: Access };
export type Access = { token: string; until: number };
/** Without a secret it is a public client: https://learn.microsoft.com/en-us/entra/identity-platform/msal-client-applications */
export type Client = { id: string; secret: string | null; at?: string };

const LONG = 64 * 1024, FORM = { 'Content-Type': 'application/x-www-form-urlencoded' };
const read = ({ body }: Heard): Record<string, unknown> => { try { const it: unknown = JSON.parse(body.toString('utf8')); return it && typeof it === 'object' ? it as Record<string, unknown> : {}; } catch { return {}; } };
const text = (value: unknown) => (typeof value === 'string' && value ? value : null);

const away = () => new Trouble('microsoft-away', 'Microsoft does not answer right now.', 'Try again in a minute.');
const app = (said: string, fix: string) => new Trouble('microsoft-app', said, fix);
export const signedOut = () => new SignedOut('Microsoft does not let us into this mailbox any more.', 'Sign in with Microsoft again. Nothing is lost.');
const companyRule = () => new SignedOut('Your company wants you to sign in at Microsoft again.', 'Sign in with Microsoft again. Nothing is lost.');

/** The service is busy or not well, whatever the word beside it: 50000, 90006, 90012, 90024, 90033, 90090, 90091, and 80001 where the company checks the password itself. */
const PASSES = new Set([50000, 90006, 90012, 90024, 90033, 90090, 90091, 80001]);
/** Too many questions: 90055, and 50196 for a loop. */
const TOO_MANY = new Set([90055, 50196]);
/** A second proof, a device or a time that the company asks for: https://learn.microsoft.com/en-us/entra/identity-platform/reference-error-codes */
const RULES = new Set([50072, 50074, 50076, 50078, 50079, 50097, 50131, 50158, 53000, 53001, 53002, 53003, 53004, 70043, 530032]);
const CONSENT = new Set([65001, 65004, 90008, 90094, 90095, 90099]);

/** Whatever Microsoft says here is not repeated: it is answered to a request that holds secrets. `began`: a person comes back with a code, and this is no mailbox that was open before. */
function no({ status, headers, ...rest }: Heard, client: Client, began: boolean, now: number): Error {
  const { error, error_codes: codes } = read({ status, headers, ...rest }), numbers = new Set((Array.isArray(codes) ? codes : []).map(Number)), has = (some: Set<number>) => [...numbers].some((one) => some.has(one));
  if (status === 429 || has(TOO_MANY)) return new TooMuch(retryAfter(headers['retry-after'], now, { date: headers.date, min: 60_000, max: 24 * 60 * 60_000 }) ?? 60_000, 'Microsoft asks us to wait before we sign in again.', 'Nothing to do. It is tried again by itself.');
  if (status >= 500 || error === 'temporarily_unavailable' || error === 'server_error' || has(PASSES)) return away();
  // The app of this server, not the person. Nobody is signed out for it.
  if (numbers.has(7000222)) return app('The secret of this server’s app at Microsoft has run out.', 'You are not signed out. Ask the person who runs this server to make a new secret at Microsoft and put it into the settings.');
  if (numbers.has(700025)) return app('Microsoft wants no secret from the app of this server.', 'Ask the person who runs this server to take the secret out of the settings.');
  if (numbers.has(7000218)) return app('Microsoft wants a secret from the app of this server.', 'Ask the person who runs this server to put its secret into the settings, or to add the way back as one for desktop applications.');
  if (error === 'invalid_client' || error === 'unauthorized_client') return app('Microsoft does not accept the app of this server.', 'Ask the person who runs this server to look at the client id and the secret from Microsoft.');
  if (error === 'consent_required' || (has(CONSENT) && (error === 'invalid_grant' || error === 'interaction_required'))) return began ? askAdmin(client) : new SignedOut('Microsoft wants somebody to agree again that this app may read your mail.', 'Sign in with Microsoft again. Nothing is lost.');
  if (error === 'interaction_required' || has(RULES)) return companyRule();
  if (error === 'invalid_grant' || error === 'login_required') return began ? new Refusal(400, 'sign-in-over', 'This sign-in at Microsoft is over.', 'Begin again from the start.') : signedOut();
  // Anything else is a question it did not understand. That is no word about the person.
  return app('Microsoft did not understand the app of this server.', 'Ask the person who runs this server to look at its app at Microsoft.');
}

/** The page where the admin of a company agrees for everybody there: https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/grant-admin-consent. It asks for what stands under “API permissions” of the app. */
export const adminPage = (client: Pick<Client, 'id'>): string => `${PAGE}/organizations/adminconsent?client_id=${encodeURIComponent(client.id)}`;
const askAdmin = (client: Pick<Client, 'id'>) => new Refusal(403, 'admin-first', 'Your company wants its admin to agree before this app may read your mail.', `Send this address to the person who runs your company’s Microsoft accounts and ask them to agree there: ${adminPage(client)} Then sign in again.`);

async function ask(line: Line, client: Client, form: Record<string, string>, now: () => number, signal: AbortSignal): Promise<{ access: Access; refresh: string | null; said: Record<string, unknown> }> {
  if (!client.id) throw app('This server has no app at Microsoft any more.', 'Ask the person who runs this server to put it back.');
  const answer = await line.ask({ to: 'token', method: 'POST', path: `${COMMON}/token`, headers: FORM, body: new URLSearchParams({ client_id: client.id, ...(client.secret === null ? {} : { client_secret: client.secret }), scope: SCOPE, ...form }).toString(), most: LONG, ms: 30_000 }, signal);
  if (answer.status !== 200) throw no(answer, client, form.grant_type === 'authorization_code', now());
  const said = read(answer), token = text(said.access_token);
  if (!token) throw away();
  return { access: { token, until: now() + (Number(said.expires_in) || 3600) * 1000 }, refresh: text(said.refresh_token), said };
}

/** So long an answer that is on its way is waited for when the mailbox is closed. Tests make it shorter. */
export const GRACE = { ms: 5000 };
const closed = () => new Trouble('closed', 'This mailbox was closed.', 'Nothing to do.');
/** The access token of one mailbox. It is only in memory. */
export class Key {
  readonly #line: Line; readonly #client: Client; readonly #keep: (signIn: SignIn) => void; readonly #now: () => number; readonly #stop = new AbortController();
  readonly #away: boolean;
  #refresh: string; #access: Access | null; #renewing: Promise<string> | null = null; #over = false;
  constructor(line: Line, client: Client, { refresh, access, away }: SignIn, keep: (signIn: SignIn) => void, now: () => number) { this.#away = away === true; this.#line = line; this.#client = client; this.#refresh = refresh; this.#access = access ?? null; this.#keep = keep; this.#now = now; }

  /** One that is good for some minutes more. `not`: one that Microsoft did not take. */
  async token(signal: AbortSignal, not?: string): Promise<string> {
    if (this.#access && this.#access.token !== not && this.#access.until - this.#now() > 2 * 60_000) return this.#access.token;
    if (this.#over) throw closed();
    // One renewal for everybody who waits. It goes on when one of them gives up.
    const renewing = this.#renewing ??= this.#renew().finally(() => { this.#renewing = null; });
    renewing.catch(() => {});
    return new Promise((done, fail) => {
      const stop = () => fail(signal.reason as Error);
      if (signal.aborted) { stop(); return; }
      signal.addEventListener('abort', stop, { once: true });
      renewing.then(done, fail).finally(() => signal.removeEventListener('abort', stop));
    });
  }
  /** Every renewal brings a new refresh token, and the old one is to be thrown away then: https://learn.microsoft.com/en-us/entra/identity-platform/refresh-tokens */
  async #renew(): Promise<string> {
    const { access, refresh } = await ask(this.#line, this.#client, { grant_type: 'refresh_token', refresh_token: this.#refresh, ...(this.#away ? { scope: WIDE } : {}) }, this.#now, this.#stop.signal);
    // Written down before anything is done with it.
    if (refresh && refresh !== this.#refresh) { this.#keep({ refresh, ...(this.#away ? { away: true } : {}) }); this.#refresh = refresh; }
    this.#access = access;
    return access.token;
  }
  /** Nothing is renewed any more. An answer that is on its way is waited for: a new refresh token can come with it. */
  async close(): Promise<void> {
    this.#over = true;
    if (this.#renewing) { let timer: NodeJS.Timeout | undefined; await Promise.race([this.#renewing.catch(() => {}), new Promise((done) => { timer = setTimeout(done, GRACE.ms); })]); clearTimeout(timer); }
    this.#stop.abort(closed());
  }
}

/**
 * The number of the account in the token that says who signed in: that of the directory and that of the person in it, which stay for good (https://learn.microsoft.com/en-us/entra/identity-platform/id-token-claims-reference).
 * The name somebody signs in with need not be the address of their mailbox, so no address is taken from here: the mailbox says it. It came from Microsoft itself over a safe line, so its signature says nothing more.
 */
function accountIn(token: unknown, client: string, now: number): string | null {
  try {
    const it = JSON.parse(Buffer.from(String(token).split('.')[1]!, 'base64url').toString('utf8')) as Record<string, unknown>, tid = text(it.tid), oid = text(it.oid);
    return tid && oid && it.aud === client && it.iss === `${PAGE}/${tid}/v2.0` && Number(it.exp) * 1000 > now ? `${tid}.${oid}` : null;
  } catch { return null; }
}
/** Microsoft names a permission with or without the address of Graph before it, and in capitals of its own. */
const plain = (scope: string) => scope.toLowerCase().replace(/^https:\/\/graph\.microsoft\.com\//, '');

/** Microsoft, as a house where a person signs in. It has no way to give one permission back: the person ends it in their account there. */
export function microsoft({ microsoft: client, net }: { microsoft: Client | null; net: Net }): House | null {
  if (!client) return null;
  const once = async <T>(work: (line: Line) => Promise<T>): Promise<T> => { const line = new Line(net, client.at); try { return await work(line); } finally { line.close(); } };
  return {
    name: 'Microsoft', kind: 'graph', needs: NEEDS.map(plain), lacks: 'Sign in again and agree to everything the page of Microsoft asks for.',
    // Whoever typed an address goes on with it. Without one the person chooses, also when only one account is signed in there. A forced agreement is not asked for: it would stop everybody whose admin has agreed for them.
    page: ({ back, state, challenge, email, alsoFor }) => `${client.at ?? PAGE}${COMMON}/authorize?${new URLSearchParams({
      client_id: client.id, redirect_uri: back, response_type: 'code', response_mode: 'query', scope: alsoFor ? WIDE : SCOPE, state, code_challenge: challenge, code_challenge_method: 'S256', ...(email ? { login_hint: email } : { prompt: 'select_account' }),
    }).toString()}`,
    // The token has what is asked for here, and not all that they have agreed to: https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow#request-an-access-token-with-a-client_secret
    trade: ({ back, code, verifier, alsoFor }, signal): Promise<Tokens> => once(async (line) => {
      const { access, refresh, said } = await ask(line, client, { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: back, ...(alsoFor ? { scope: WIDE } : {}) }, Date.now, signal);
      const scopes = (text(said.scope) ?? '').split(' ').map(plain);
      return { email: null, account: accountIn(said.id_token, client.id, Date.now()), scopes, signIn: refresh ? { refresh, access, ...(scopes.includes(plain(AWAY)) ? { away: true } : {}) } satisfies SignIn : null, access: access.token };
    }),
    keeps: (signIn) => { const { refresh, away } = signIn as SignIn; return { refresh, ...(away ? { away } : {}) } satisfies SignIn; },
    // https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow#error-codes-for-authorization-endpoint-errors. Whoever only may ask their admin comes back with the same word as somebody who pressed Cancel.
    refused(error, said) {
      const number = Number(/AADSTS(\d+)/.exec(said)?.[1]);
      if (error === 'consent_required' || number === 90094 || number === 90095) return askAdmin(client);
      if (error === 'access_denied') return new Refusal(403, 'said-no', 'Nobody agreed on the page of Microsoft.', `Try again. If that page says that your admin must agree, send them this address: ${adminPage(client)}`);
      if (error === 'server_error' || error === 'temporarily_unavailable') return new Refusal(503, 'microsoft-away', 'Microsoft could not sign you in right now.', 'Try again in a minute.');
      return new Refusal(400, 'microsoft-app', 'Microsoft did not let us in.', 'Try again. If it stays this way, ask the person who runs this server to look at its app at Microsoft.');
    },
  };
}
/** A server that has lost its app at Microsoft still opens the mailbox: what is here can be read, and whoever asks Microsoft for something is told in words. */
export const clientOf = (config: Config): Client => config.microsoft ?? { id: '', secret: null };
