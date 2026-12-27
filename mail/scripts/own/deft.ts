/** The address of a Deft as a person types it, and a look whether a Deft answers there that lets apps sign in. */

import tls from 'node:tls';
import { namedBy } from '../../server/auth/named.ts';
import { Ending } from './places.ts';

/** Every permission without which Email does not go with a Deft (ALWAYS in server/auth/deft.ts). Asking Defty is none of them: a Deft without it lacks nothing else. Written here again, because nothing is installed yet when this runs. A test compares the two. */
export const NEEDED = ['read:workspace', 'read:tasks', 'read:wiki', 'write:tasks', 'write:wiki', 'offline_access', 'write:workspace', 'write:calendar'];

export type Found = { ok: true; deft: string; api: string } | { ok: false; text: string };
const no = (text: string): Found => ({ ok: false, text });
/** The names of this computer that a Deft may have on it, as on a developer's machine. */
const local = (host: string) => ['localhost', '127.0.0.1', '[::1]'].includes(host);
/** Every name and number that leads to this computer, however it is written. A number always comes with its four parts here. A name can begin like one. */
const here = (host: string) => local(host) || /(^|\.)localhost\.?$|^127(\.\d+){3}$|^0\.0\.0\.0$|^\[::\]$|^\[::ffff:(7f|0:0\])/.test(host);

/** `team.example/inbox` becomes `https://team.example`. Null: this is no address. */
export function clean(typed: string): string | null {
  const text = typed.trim().replace(/^<|>$/g, ''), named = /^[a-z][a-z0-9+.-]*:\/\//i.test(text);
  let url: URL;
  try { url = new URL(named ? text : `https://${text}`); } catch { return null; }
  if (!named && local(url.hostname)) url.protocol = 'http:';
  if (!/^https?:$/.test(url.protocol) || !url.hostname || url.username || /\s/.test(text)) return null;
  // One word without a dot is a name somebody forgot to finish.
  if (!local(url.hostname) && !url.hostname.startsWith('[') && !/^[^.]+(\.[^.]+)+\.?$/.test(url.hostname)) return null;
  return url.origin;
}

let trusted = false;
/** What this computer trusts, Email trusts, as the browser does: many a company network and virus scanner has an authority of its own there. */
export function trustThisComputer(): void {
  if (trusted) return;
  trusted = true;
  // The first versions of Node 24 cannot do this yet. Then only what Node itself trusts counts.
  if (typeof tls.setDefaultCACertificates !== 'function') return;
  tls.setDefaultCACertificates([...new Set([...tls.getCACertificates('default'), ...tls.getCACertificates('system')])]);
}

type Answer = { status: number; body: Record<string, unknown>; to: string | null; /** What the page tells the browser about itself. */ policy: string | null };
const causes = (error: unknown): string[] => { const { cause } = error as { cause?: { code?: string; errors?: { code?: string }[] } }; return [cause?.code, ...(cause?.errors ?? []).map((one) => one.code)].filter((code) => code !== undefined); };
class Silent extends Error { readonly codes: string[]; constructor(codes: string[]) { super('no answer'); this.codes = codes; } }
/** Nothing a Deft says here is longer. */
const MOST = 64 * 1024;
async function textOf(answer: Response): Promise<string> {
  const parts: Uint8Array[] = [];
  let size = 0;
  // Leaving the loop ends the line.
  for await (const part of answer.body ?? []) { size += part.byteLength; if (size > MOST) return ''; parts.push(part); }
  return Buffer.concat(parts).toString('utf8');
}
async function ask(address: string, signal: AbortSignal, body?: unknown): Promise<Answer> {
  try {
    const answer = await fetch(address, { redirect: 'manual', signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]), ...(body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
    const text = await textOf(answer);
    let said: unknown = null;
    try { said = JSON.parse(text); } catch { /* It is a page, or nothing. */ }
    return { status: answer.status, body: typeof said === 'object' && said !== null ? said as Record<string, unknown> : {}, to: answer.headers.get('location'), policy: answer.headers.get('content-security-policy') };
  } catch (error) { if (signal.aborted) throw new Ending(); throw new Silent(causes(error)); }
}
const words = (host: string, codes: string[]): string => {
  if (codes.some((code) => /ENOTFOUND|EAI_AGAIN/.test(code))) return `There is no ${host}, or this computer is not on the internet. Look at the address again: it is the one you open Deft with.`;
  if (codes.some((code) => /CERT|SSL|SELF_SIGNED|ISSUER|LEAF_SIGNATURE/.test(code))) return `${host} answers, but its secure connection is not in order, so Email does not trust it. Ask whoever runs your Deft.`;
  return `${host} does not answer. Is your Deft running, and can you open it in the browser?`;
};
/** Only an address of the web is one. Null: it is something else (`file:`, `javascript:`), or nothing that can be read. */
const originOf = (address: unknown, from?: string): string | null => {
  if (typeof address !== 'string') return null;
  try { const { origin, protocol } = new URL(address, from); return /^https?:$/.test(protocol) ? origin : null; } catch { return null; }
};
/** An address on the internet leads neither to this computer nor to an open line. One on this computer may lead anywhere that is safe. */
const mayLead = (from: string, to: string) => { const { protocol, hostname } = new URL(to); return protocol === 'https:' ? here(new URL(from).hostname) || !here(hostname) : local(hostname) && here(new URL(from).hostname); };

/** What a Deft says about itself: every address in it by its origin. */
type Told = { status: number; /** Who gives it out, and where one signs in. */ issuer: string | null; page: string | null; names: (string | null)[]; scopes: string[] | null };
async function askAbout(at: string, signal: AbortSignal): Promise<Told & { to: string | null }> {
  const { status, body, to } = await ask(`${at}/.well-known/oauth-authorization-server`, signal), given = status === 200 ? body : {};
  const names = Object.entries(given).filter(([name]) => name === 'issuer' || name.endsWith('_endpoint')).map(([, value]) => originOf(value));
  return { status, to, issuer: originOf(given.issuer), page: originOf(given.authorization_endpoint), names, scopes: Array.isArray(given.scopes_supported) ? given.scopes_supported as string[] : null };
}
/** Where the pages of a Deft on this computer let the browser ask: that is its API. Only addresses of this computer count. */
const asksAt = async (page: string, signal: AbortSignal): Promise<string[]> => namedBy((await ask(page, signal)).policy).filter((one) => local(new URL(one).hostname));
const wrongAddress = (at: string, says: string | null) => `For whoever runs this Deft: at ${at} it says that its address is ${says ?? 'one that is none'}, and Email can sign in only when a Deft gives the address it is opened with.`;

/**
 * Looks at the doors that the server uses later (server/auth/deft.ts), without leaving anything behind there: an empty registration is refused, and so is a call without a key.
 * What an answer says about another address is not believed: that one is asked itself, once, and must say the same. Only on this computer may a Deft have two, one for its pages and one for its API, as it is installed.
 */
export async function look(typed: string, signal: AbortSignal = new AbortController().signal): Promise<Found> {
  const first = clean(typed);
  if (!first) return no('That does not look like an address. Write it like team.example, as you see it at the top of your browser when Deft is open.');
  trustThisComputer();
  let at = first, { host } = new URL(at);
  if (new URL(at).protocol === 'http:' && !local(new URL(at).hostname)) return no(`Email signs in only over a secure connection. Try it with https://${host}.`);
  try {
    let about: Awaited<ReturnType<typeof askAbout>>;
    for (let hops = 3; ; ) {
      about = await askAbout(at, signal);
      const sent = about.status >= 300 && about.status < 400 && about.to ? originOf(about.to, at) : null;
      if (!sent || sent === at || !hops--) break;
      if (!mayLead(at, sent)) return no(`${host} sends us on to ${sent}, and Email does not go there from an address on the internet. Look at the address again: it is the one you open Deft with.`);
      at = sent; ({ host } = new URL(at));
      continue;
    }
    // On this computer a Deft has two addresses, one for its pages and one for its API, and only the API says anything about itself. The pages name it to the browser.
    if (!about.names.length && local(new URL(at).hostname)) for (const one of (await asksAt(at, signal)).slice(0, 3)) {
      // Not everything that the pages name has to be running.
      const its = one === at ? null : await askAbout(one, signal).catch((error: unknown) => { if (error instanceof Silent) return null; throw error; });
      if (its?.issuer === one && its.page) { about = its; break; }
    }
    let api = at;
    const others = about.names.filter((one) => one !== at);
    if (others.length) {
      const pair = [...new Set(about.names)], other = others[0]!, wrong = no(wrongAddress(at, other));
      if (pair.includes(null) || !mayLead(at, other)) return wrong;
      if (pair.every((one) => local(new URL(one!).hostname)) && about.issuer && about.page && about.issuer !== about.page) {
        // Both of them must say so: the API about its pages, and the pages about their API. What pages say about themselves counts before what they name to the browser.
        const [its, pages, named] = await Promise.all([askAbout(about.issuer, signal), askAbout(about.page, signal), asksAt(about.page, signal)]), { issuer, page } = about;
        if (pair.length > 2 || its.issuer !== issuer || its.page !== page || !(pages.names.length ? pages.issuer === issuer && pages.page === page : named.includes(issuer))) return wrong;
        api = issuer; at = page;
      } else {
        // It goes by another address. That one is asked anew, and must name itself.
        if (pair.length > 1) return wrong;
        at = other; api = at;
        about = await askAbout(at, signal);
        if (about.issuer !== at || about.names.some((one) => one !== at)) return wrong;
        ({ host } = new URL(at));
      }
    }
    const [register, tools] = await Promise.all([ask(`${api}/oauth/register`, signal, {}), ask(`${api}/api/mcp/v1/ping`, signal, {})]);
    if ([about, register, tools].some((one) => one.status === 429 || one.status >= 500)) return no(`Deft at ${host} is busy or being repaired right now. Try again in a few minutes.`);
    const missing: string[] = [];
    if (register.status !== 400 || typeof register.body.error !== 'string') missing.push('a way for apps to sign in');
    if (tools.status !== 401) missing.push('a way for apps to read and make tasks and pages');
    const lacks = about.scopes ? NEEDED.filter((one) => !about.scopes!.includes(one)) : [];
    if (missing.length === 2) {
      const health = await ask(`${at}/health`, signal).catch(() => null), release = health?.body.release;
      if (typeof release !== 'string') return no(`What answers at ${host} is not Deft. Look at the address again: it is the one you open Deft with.`);
      return no(tooOld(host, release, missing));
    }
    if (missing.length || lacks.length) return no(tooOld(host, null, [...missing, ...(lacks.length ? [`the permission for ${lacks.map((one) => one.replace(':', ' ')).join(', ')}`] : [])]));
    return { ok: true, deft: at, api };
  } catch (error) { if (error instanceof Silent) return no(words(host, error.codes)); throw error; }
}
const tooOld = (host: string, release: string | null, missing: string[]) => `The Deft at ${host}${release ? ` (${release.slice(0, 40)})` : ''} is too old for Email. It does not have: ${missing.join('; ')}. Ask whoever runs it to update it.`;
