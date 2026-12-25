/** The address of a Deft as a person types it, and a look whether a Deft answers there that lets apps sign in. */

import tls from 'node:tls';

/** Every permission the server asks for (SCOPES in server/auth/deft.ts). Written here again, because nothing is installed yet when this runs. A test compares the two. */
export const NEEDED = ['read:workspace', 'read:tasks', 'read:wiki', 'write:tasks', 'write:wiki', 'offline_access', 'write:workspace', 'write:calendar'];

export type Found = { ok: true; deft: string; api: string } | { ok: false; text: string };
const no = (text: string): Found => ({ ok: false, text });
const local = (host: string) => ['localhost', '127.0.0.1', '[::1]'].includes(host);

/** `team.example/inbox` becomes `https://team.example`. Null: this is no address. */
export function clean(typed: string): string | null {
  const text = typed.trim().replace(/^<|>$/g, ''), named = /^[a-z][a-z0-9+.-]*:\/\//i.test(text);
  let url: URL;
  try { url = new URL(named ? text : `https://${text}`); } catch { return null; }
  if (!named && local(url.hostname)) url.protocol = 'http:';
  if (!/^https?:$/.test(url.protocol) || !url.hostname || url.username || /\s/.test(text)) return null;
  // One word without a dot is a name somebody forgot to finish.
  if (!local(url.hostname) && !url.hostname.includes('.') && !url.hostname.startsWith('[')) return null;
  return url.origin;
}

let trusted = false;
/** What this computer trusts, Email trusts, as the browser does: many a company network and virus scanner has an authority of its own there. */
export function trustThisComputer(): void {
  if (trusted) return;
  trusted = true;
  tls.setDefaultCACertificates([...new Set([...tls.getCACertificates('default'), ...tls.getCACertificates('system')])]);
}

type Answer = { status: number; body: Record<string, unknown>; to: string | null };
const causes = (error: unknown): string[] => { const { cause } = error as { cause?: { code?: string; errors?: { code?: string }[] } }; return [cause?.code, ...(cause?.errors ?? []).map((one) => one.code)].filter((code) => code !== undefined); };
class Silent extends Error { readonly codes: string[]; constructor(codes: string[]) { super('no answer'); this.codes = codes; } }
async function ask(address: string, body?: unknown): Promise<Answer> {
  let answer: Response;
  try { answer = await fetch(address, { redirect: 'manual', signal: AbortSignal.timeout(15_000), ...(body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) }); }
  catch (error) { throw new Silent(causes(error)); }
  const said = await answer.text().then((text) => JSON.parse(text) as unknown, () => null).catch(() => null);
  return { status: answer.status, body: typeof said === 'object' && said !== null ? said as Record<string, unknown> : {}, to: answer.headers.get('location') };
}
const words = (host: string, codes: string[]): string => {
  if (codes.some((code) => /ENOTFOUND|EAI_AGAIN/.test(code))) return `There is no ${host}, or this computer is not on the internet. Look at the address again: it is the one you open Deft with.`;
  if (codes.some((code) => /CERT|SSL|SELF_SIGNED|ISSUER|LEAF_SIGNATURE/.test(code))) return `${host} answers, but its secure connection is not in order, so Email does not trust it. Ask whoever runs your Deft.`;
  return `${host} does not answer. Is your Deft running, and can you open it in the browser?`;
};
const originOf = (address: unknown): string | null => { try { return typeof address === 'string' ? new URL(address).origin : null; } catch { return null; } };

/**
 * Looks at the doors that the server uses later (server/auth/deft.ts), without leaving anything behind there: an empty registration is refused, and so is a call without a key.
 * A Deft that has another address for itself is taken at that one: its sign-in works only there.
 */
export async function look(typed: string, hops = 3): Promise<Found> {
  const deft = clean(typed);
  if (!deft) return no('That does not look like an address. Write it like team.example, as you see it at the top of your browser when Deft is open.');
  trustThisComputer();
  const url = new URL(deft), { host } = url;
  if (url.protocol === 'http:' && !local(url.hostname)) return no(`Email signs in only over a secure connection. Try it with https://${host}.`);
  try {
    const about = await ask(`${deft}/.well-known/oauth-authorization-server`);
    if (about.status >= 300 && about.status < 400 && about.to && hops) { const next = originOf(new URL(about.to, deft).href); if (next && next !== deft) return look(next, hops - 1); }
    const told = about.status === 200, page = told ? originOf(about.body.authorization_endpoint) : null, api = (told ? originOf(about.body.issuer) : null) ?? deft;
    if (page && page !== deft && api !== deft && hops) return look(page, 0);
    const [register, tools] = await Promise.all([ask(`${api}/oauth/register`, {}), ask(`${api}/api/mcp/v1/ping`, {})]);
    if ([about, register, tools].some((one) => one.status === 429 || one.status >= 500)) return no(`Deft at ${host} is busy or being repaired right now. Try again in a few minutes.`);
    const missing: string[] = [];
    if (register.status !== 400 || typeof register.body.error !== 'string') missing.push('a way for apps to sign in');
    if (tools.status !== 401) missing.push('a way for apps to read and make tasks and pages');
    const scopes = told && Array.isArray(about.body.scopes_supported) ? about.body.scopes_supported as string[] : null;
    const lacks = scopes ? NEEDED.filter((one) => !scopes.includes(one)) : [];
    if (missing.length === 2) {
      const health = await ask(`${deft}/health`).catch(() => null), release = health?.body.release;
      if (typeof release !== 'string') return no(`What answers at ${host} is not Deft. Look at the address again: it is the one you open Deft with.`);
      return no(tooOld(host, release, missing));
    }
    if (missing.length || lacks.length) return no(tooOld(host, null, [...missing, ...(lacks.length ? [`the permission for ${lacks.map((one) => one.replace(':', ' ')).join(', ')}`] : [])]));
    return { ok: true, deft: page ?? deft, api };
  } catch (error) { if (error instanceof Silent) return no(words(host, error.codes)); throw error; }
}
const tooOld = (host: string, release: string | null, missing: string[]) => `The Deft at ${host}${release ? ` (${release})` : ''} is too old for Email. It does not have: ${missing.join('; ')}. Ask whoever runs it to update it.`;
