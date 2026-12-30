/**
 * The sign-in at Google: its page, the trade of a code, new access tokens, and giving the permission back.
 * https://developers.google.com/identity/protocols/oauth2/web-server and https://accounts.google.com/.well-known/openid-configuration
 */
import type { Config } from '../../config.ts';
import type { House, Tokens } from '../../mailboxes/away.ts';
import type { Net } from '../imap/net.ts';
import { TooMuch, Trouble } from '../imap/words.ts';
import { SignedOut } from '../provider.ts';
import { retryAfter } from '../retry-after.ts';
import { Line, PAGE, type Heard } from './line.ts';

/** Reads, sends, files, and knows the labels and the addresses to send from. It can not delete for good. `gmail.settings.basic` is not needed: `sendAs.list` takes this one too, says Google's description of the API. */
const MAIL = 'https://www.googleapis.com/auth/gmail.modify';
/** Changes the automatic reply. It is asked for when a person first wants that, and not before: https://developers.google.com/identity/protocols/oauth2/web-server#incrementalAuth */
const AWAY = 'https://www.googleapis.com/auth/gmail.settings.basic';
/** What is kept to get in again. It is only ever stored sealed. */
export type SignIn = { refresh: string; /** Only right after the sign-in, for the first try. Never stored. */ access?: Access };
export type Access = { token: string; until: number };
export type Client = { id: string; secret: string; at?: string };

const LONG = 64 * 1024, FORM = { 'Content-Type': 'application/x-www-form-urlencoded' };
const read = ({ body }: Heard): Record<string, unknown> => { try { const it: unknown = JSON.parse(body.toString('utf8')); return it && typeof it === 'object' ? it as Record<string, unknown> : {}; } catch { return {}; } };
const text = (value: unknown) => (typeof value === 'string' && value ? value : null);

const away = () => new Trouble('google-away', 'Google does not answer right now.', 'Try again in a minute.');
/** The app of this server, not the person. */
const badClient = () => new Trouble('google-app', 'Google does not accept the app of this server.', 'Ask the person who runs this server to look at the client id and the secret from Google.');
export const signedOut = () => new SignedOut('Google does not let us into this mailbox any more.', 'Sign in with Google again. Nothing is lost.');

/** Whatever Google says here is not repeated: it is answered to a request that holds secrets. */
function no({ status, headers, ...rest }: Heard, now: number): Error {
  const { error, error_subtype: kind } = read({ status, headers, ...rest });
  if (error === 'invalid_grant') return kind === 'invalid_rapt' ? new SignedOut('Your company wants you to sign in at Google again from time to time.', 'Sign in with Google again. Nothing is lost.') : signedOut();
  if (error === 'admin_policy_enforced' || error === 'org_internal') return new SignedOut('Your company does not let this app into your mail.', 'Ask the person who runs your company’s Google account to allow it.');
  if (error === 'invalid_client' || error === 'unauthorized_client' || error === 'deleted_client' || error === 'redirect_uri_mismatch') return badClient();
  if (status === 429 || status === 403) return new TooMuch(retryAfter(headers['retry-after'], now, { date: headers.date, min: 60_000, max: 60 * 60_000 }) ?? 60_000, 'Google asks us to wait before we sign in again.', 'Nothing to do. It is tried again by itself.');
  return away();
}

async function ask(line: Line, client: Client, form: Record<string, string>, now: () => number, signal: AbortSignal): Promise<{ access: Access; refresh: string | null; said: Record<string, unknown> }> {
  if (!client.id) throw new Trouble('google-app', 'This server has no app at Google any more.', 'Ask the person who runs this server to put it back.');
  const answer = await line.ask({ to: 'token', method: 'POST', path: '/token', headers: FORM, body: new URLSearchParams({ client_id: client.id, client_secret: client.secret, ...form }).toString(), most: LONG, ms: 30_000 }, signal);
  if (answer.status !== 200) throw no(answer, now());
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
  #refresh: string; #access: Access | null; #renewing: Promise<string> | null = null; #over = false;
  constructor(line: Line, client: Client, { refresh, access }: SignIn, keep: (signIn: SignIn) => void, now: () => number) { this.#line = line; this.#client = client; this.#refresh = refresh; this.#access = access ?? null; this.#keep = keep; this.#now = now; }

  /** One that is good for some minutes more. `not`: one that Google did not take. */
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
  async #renew(): Promise<string> {
    const { access, refresh } = await ask(this.#line, this.#client, { grant_type: 'refresh_token', refresh_token: this.#refresh }, this.#now, this.#stop.signal);
    // Written down before anything is done with it: the old one may be worth nothing by now.
    if (refresh && refresh !== this.#refresh) { this.#keep({ refresh }); this.#refresh = refresh; }
    this.#access = access;
    return access.token;
  }
  /** Nothing is renewed any more. An answer that is on its way is waited for: a new refresh token can come with it, and the old one may be worth nothing by then. */
  async close(): Promise<void> {
    this.#over = true;
    if (this.#renewing) { let timer: NodeJS.Timeout | undefined; await Promise.race([this.#renewing.catch(() => {}), new Promise((done) => { timer = setTimeout(done, GRACE.ms); })]); clearTimeout(timer); }
    this.#stop.abort(closed());
  }
}

/** The address and the number of the account in the token that says who signed in. The number stays the same for good, an address can change. It came from Google itself over a safe line, so its signature says nothing more: https://developers.google.com/identity/openid-connect/openid-connect */
function whoIs(token: unknown, client: string, now: number): { email: string | null; account: string | null } {
  try {
    const it = JSON.parse(Buffer.from(String(token).split('.')[1]!, 'base64url').toString('utf8')) as Record<string, unknown>;
    return it.aud === client && (it.iss === PAGE || it.iss === 'accounts.google.com') && Number(it.exp) * 1000 > now ? { email: text(it.email), account: text(it.sub) } : { email: null, account: null };
  } catch { return { email: null, account: null }; }
}

/** Google, as a house where a person signs in. */
export function google({ google: client, net }: { google: Client | null; net: Net }): House | null {
  if (!client) return null;
  const once = async <T>(work: (line: Line) => Promise<T>): Promise<T> => { const line = new Line(net, client.at); try { return await work(line); } finally { line.close(); } };
  return {
    name: 'Google', kind: 'gmail', needs: [MAIL],
    page: ({ back, state, challenge, email, alsoFor }) => `${client.at ?? PAGE}/o/oauth2/v2/auth?${new URLSearchParams({
      client_id: client.id, redirect_uri: back, response_type: 'code', scope: `openid email ${MAIL}${alsoFor ? ` ${AWAY}` : ''}`, state, code_challenge: challenge, code_challenge_method: 'S256', access_type: 'offline', prompt: 'consent', ...(email ? { login_hint: email } : {}),
    }).toString()}`,
    trade: ({ back, code, verifier }, signal): Promise<Tokens> => once(async (line) => {
      const { access, refresh, said } = await ask(line, client, { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: back }, Date.now, signal);
      return { ...whoIs(said.id_token, client.id, Date.now()), scopes: text(said.scope)?.split(' ') ?? [], signIn: refresh ? { refresh, access } satisfies SignIn : null, access: access.token };
    }),
    keeps: (signIn) => ({ refresh: (signIn as SignIn).refresh } satisfies SignIn),
    async giveBack(token) {
      const answer = await once((line) => line.ask({ to: 'token', method: 'POST', path: '/revoke', headers: FORM, body: new URLSearchParams({ token: typeof token === 'string' ? token : (token as SignIn).refresh }).toString(), most: LONG, ms: 15_000 }, AbortSignal.timeout(15_000))), { error } = read(answer);
      // Its own short word for the reason says nothing secret. Whatever else stands there is not repeated.
      if (answer.status !== 200) throw new Trouble('not-taken-back', `it says ${answer.status}${typeof error === 'string' && /^[a-z_]{1,40}$/.test(error) ? ` ${error}` : ''}`, 'End it in the Google account.');
    },
  };
}
/** A server that has lost its app at Google still opens the mailbox: what is here can be read, and whoever asks Google for something is told in words. */
export const clientOf = (config: Config): Client => config.google ?? { id: '', secret: '' };
