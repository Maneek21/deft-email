/**
 * Where this server asks Deft, and what Deft calls its tools there: that name stands in every sign-in, and Deft takes no other.
 * Mostly all of it is one address. On one's own computer Deft has two, one for its pages and one for its API. Only the API says anything about itself, and the pages name it to the browser.
 * And when both stand on one machine the API can be asked over a network of Docker, where it still goes by its address on the internet.
 */
import { lookup as systemLookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { networkInterfaces } from 'node:os';
import { inDocker, onThisMachine, type Config } from '../config.ts';
import { isPublic } from '../providers/imap/net.ts';
import { namedBy } from './named.ts';

/** `api`: where it is asked. `goesBy`: the address it has for everybody else. `known`: it said so itself. `scopes`: the permissions that it has for apps, and null when nobody says them: something in between can keep that back. */
export type Where = { api: string; goesBy: string; known: boolean; scopes: string[] | null };
/** Why there is no answer that can be used, in words for the owner of the server. `wrong`: a setting is. `busy`: something is there, and it has no answer to this question right now. */
export class Nowhere extends Error { readonly wrong: boolean; readonly busy: boolean; constructor(words: string, { wrong = false, busy = false } = {}) { super(words); this.wrong = wrong; this.busy = busy; } }

const PATIENCE = 6_000, REASON: [RegExp, string][] = [[/ENOTFOUND|EAI_AGAIN/, 'There is no such name.'], [/CERT|SSL|SELF_SIGNED|ISSUER|LEAF_SIGNATURE/, 'Its certificate is not in order.']];
/** An address in a network that this machine is in itself, so that no router passes on what goes there. */
function isNear(address: string): boolean {
  if (!isIP(address) || isPublic(address)) return false;
  const near = new BlockList(), kind = (one: string) => (isIP(one) === 6 ? 'ipv6' : 'ipv4');
  for (const one of Object.values(networkInterfaces()).flat()) if (one?.cidr && !isPublic(one.address)) near.addSubnet(one.address, Number(one.cidr.split('/')[1]), kind(one.address));
  return near.check(address, kind(address));
}
/** The address for one question. The name of a service in Docker is looked up each time, and what was looked at is what is asked. */
export async function wayTo({ net }: Pick<Config, 'net'>, api: string): Promise<string> {
  if (!inDocker(api)) return api;
  const { hostname, port } = new URL(api), all = (await (net.lookup ?? ((name) => systemLookup(name, { all: true })))(hostname)).map((one) => one.address), [first] = all;
  if (!first || !all.every(isNear)) throw new Nowhere(`DEFT_API_URL is ${api}, and ${hostname} leads out of the networks of this machine. Without https nothing is sent there. Does your DEFT_API_URL have the name of a service in a network of Docker that Email is in too?`, { wrong: true });
  return `http://${isIP(first) === 6 ? `[${first}]` : first}${port && `:${port}`}`;
}
const originOf = (address: unknown) => (typeof address === 'string' ? URL.parse(address)?.origin ?? null : null);

/** As it was set, when Deft says nothing about it. */
export const asSet = ({ deft: { url, api } }: Pick<Config, 'deft'>): Where => ({ api, goesBy: inDocker(api) ? url : api, known: false, scopes: null });
/** Asks Deft what it goes by. It throws `Nowhere`. */
export async function findDeft(config: Config): Promise<Where> {
  const { url, api, named } = config.deft;
  const get = async (base: string, path: string): Promise<Response> => {
    let code = '', busy = false;
    try {
      const answer = await fetch(`${await wayTo(config, base)}${path}`, { redirect: 'manual', signal: AbortSignal.timeout(PATIENCE) });
      if (answer.status < 500 && answer.status !== 429) return answer;
      busy = true;
      await answer.body?.cancel();
    } catch (error) { if (error instanceof Nowhere) throw error; const { code: own, cause } = error as { code?: unknown; cause?: { code?: string } }; code = cause?.code ?? (typeof own === 'string' ? own : ''); busy = /ECONNRESET|EPIPE|UND_ERR_SOCKET/.test(code); }
    throw new Nowhere(`Deft does not answer at ${base}. ${REASON.find(([codes]) => codes.test(code))?.[1] ?? 'Is it running?'} Look at ${api === url ? 'DEFT_URL' : 'DEFT_URL and DEFT_API_URL'}.${busy ? '' : ' Until it answers nobody can sign in.'}`, { busy });
  };
  const says = async (base: string) => {
    const said = await (await get(base, '/.well-known/oauth-authorization-server')).json().catch(() => null) as { issuer?: unknown; authorization_endpoint?: unknown; scopes_supported?: unknown } | null;
    const issuer = originOf(said?.issuer), pages = originOf(said?.authorization_endpoint);
    return issuer && pages ? { issuer, pages, scopes: Array.isArray(said?.scopes_supported) ? said.scopes_supported.map(String) : null } : null;
  };
  let at = api, its = await says(api);
  // Nobody said where the API is, and the pages are on this computer. They name other things too, and one of those may be away.
  let away: unknown = null, stranger: { at: string; its: NonNullable<typeof its> } | null = null;
  const names = async () => { const page = await get(url, '/'); await page.body?.cancel(); return namedBy(page.headers.get('content-security-policy')); };
  if (!its && api === url && onThisMachine(url)) for (const one of (await names()).filter((name) => name !== url && onThisMachine(name)).slice(0, 3)) {
    const other = await says(one).catch((error: unknown) => { away ??= error; return null; });
    if (other?.issuer !== one || !onThisMachine(other.pages)) continue;
    // Two of them can run here. The one with these pages is ours, and only when there is none the other is named.
    if (other.pages === url) { at = one; its = other; break; }
    stranger ??= { at: one, its: other };
  }
  // One that is away may be ours. So nobody is told to take the other one, unless its pages are at the same door: then it is ours under another name of this computer. And where somebody said where the API is, that counts.
  const door = (one: string) => { const { protocol, port } = new URL(one); return protocol + port; }, ours = stranger !== null && door(stranger.its.pages) === door(url);
  if (!its && away && !named && !ours) throw away;
  if (!its && stranger && (ours || !named)) ({ at, its } = stranger);
  // A proxy may keep that to itself. Then the address counts that was set.
  if (!its) return asSet(config);
  const { issuer: goesBy, pages, scopes } = its, near = inDocker(api);
  // On this computer somebody can have given the address of the API for that of the pages.
  const turned = at === url && onThisMachine(url) && onThisMachine(pages) && new URL(pages).port !== new URL(url).port;
  // Deft on this computer has two addresses, also when it is asked at a third one.
  if ((near ? goesBy !== url && !(onThisMachine(goesBy) && onThisMachine(url)) : goesBy !== at) || ((near || at !== api) && pages !== url) || turned) throw new Nowhere(pages === url ? `Deft at ${url} says that its API is at ${goesBy}. Set DEFT_API_URL to that, and start Email again.` : `Deft at ${url} says that people open it at ${pages}. Set DEFT_URL to that, and start Email again.`, { wrong: true });
  return { api: at, goesBy, known: true, scopes };
}
