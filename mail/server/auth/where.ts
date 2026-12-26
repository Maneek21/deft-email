/**
 * Where this server asks Deft, and what Deft calls its tools there: that name stands in every sign-in, and Deft takes no other.
 * Mostly all of it is one address. On one's own computer Deft has two, one for its pages and one for its API. Only the API says anything about itself, and the pages name it to the browser.
 */
import { onThisMachine, type Config } from '../config.ts';
import { namedBy } from './named.ts';

/** `api`: where it is asked. `goesBy`: the address it has for everybody else. `known`: it said so itself. */
export type Where = { api: string; goesBy: string; known: boolean };
/** Why there is no answer that can be used, in words for the owner of the server. */
export class Nowhere extends Error { readonly wrong: boolean; constructor(words: string, wrong = false) { super(words); this.wrong = wrong; } }

const PATIENCE = 6_000, REASON: [RegExp, string][] = [[/ENOTFOUND|EAI_AGAIN/, 'There is no such name.'], [/CERT|SSL|SELF_SIGNED|ISSUER|LEAF_SIGNATURE/, 'Its certificate is not in order.']];
const originOf = (address: unknown) => (typeof address === 'string' ? URL.parse(address)?.origin ?? null : null);

/** Asks Deft what it goes by. It throws `Nowhere`. */
export async function findDeft(config: Config): Promise<Where> {
  const { url, api } = config.deft;
  const get = async (base: string, path: string): Promise<Response> => {
    let code = '';
    try {
      const answer = await fetch(`${base}${path}`, { redirect: 'manual', signal: AbortSignal.timeout(PATIENCE) });
      if (answer.status < 500 && answer.status !== 429) return answer;
      await answer.body?.cancel();
    } catch (error) { code = (error as { cause?: { code?: string } }).cause?.code ?? ''; }
    throw new Nowhere(`Deft does not answer at ${base}. ${REASON.find(([codes]) => codes.test(code))?.[1] ?? 'Is it running?'} Look at ${api === url ? 'DEFT_URL' : 'DEFT_URL and DEFT_API_URL'}. Until it answers nobody can sign in.`);
  };
  const says = async (base: string) => {
    const said = await (await get(base, '/.well-known/oauth-authorization-server')).json().catch(() => null) as { issuer?: unknown; authorization_endpoint?: unknown } | null;
    const issuer = originOf(said?.issuer), pages = originOf(said?.authorization_endpoint);
    return issuer && pages ? { issuer, pages } : null;
  };
  let at = api, its = await says(api);
  // Nobody said where the API is, and the pages are on this computer.
  if (!its && api === url && onThisMachine(url)) for (const one of namedBy((await get(url, '/')).headers.get('content-security-policy')).filter((name) => name !== url && onThisMachine(name)).slice(0, 3)) {
    const other = await says(one);
    if (other?.issuer === one && onThisMachine(other.pages)) { at = one; its = other; break; }
  }
  // A proxy may keep that to itself. Then the address counts that was set.
  if (!its) return { api, goesBy: api, known: false };
  const { issuer: goesBy, pages } = its;
  if (goesBy !== at || (at !== api && pages !== url)) throw new Nowhere(`Deft at ${url} says that people open it at ${pages}. Set DEFT_URL to that, and start Email again.`, true);
  return { api: at, goesBy, known: true };
}
