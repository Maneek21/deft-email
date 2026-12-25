/** The way to the page of Google or Microsoft and back. This browser keeps a secret of its own, and only with it the answer is worth something. */
import type { Mailbox } from '../../../shared/types.ts';
import { secret } from '../data/session.ts';
import { mail } from '../lib/store.ts';

const KEY = 'deft-email:connecting', HOUR = 3_600_000;
type Gone = { browser: string; state: string; at: number; provider: string; again: string | null };
const kept = (): Gone | null => { try { const one = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Gone | null; return one && Date.now() - one.at < HOUR ? one : null; } catch { return null; } };

/** Asks for the address of their page. `again`: the mailbox that is signed in anew. */
export async function goThere(kind: 'google' | 'microsoft', provider: string, again: string | null, signal: AbortSignal): Promise<string> {
  const browser = secret(), given = { kind, browser }, answer = again ? await mail.call('reconnect', { at: { id: again }, in: given, signal }) : await mail.call('connect', { in: given, signal });
  if (!('goTo' in answer)) throw new Error('the server did not say where to go');
  localStorage.setItem(KEY, JSON.stringify({ browser, state: new URL(answer.goTo).searchParams.get('state') ?? '', at: Date.now(), provider, again } satisfies Gone));
  return answer.goTo;
}

let came: { code: string | null; gone: Gone } | null = null;
/** Looked at once, before anything else reads the address. True when somebody comes back from there. */
export function comesBack(search: string): boolean {
  const query = new URLSearchParams(search), state = query.get('state'), gone = kept();
  if (!state || !gone || gone.state !== state) return false;
  localStorage.removeItem(KEY);
  came = { code: query.get('code'), gone };
  return true;
}
/** Who is on the way back, or null. */
export const arriving = () => came?.gone ?? null;
/** Hands the answer in, once. Null: they said no there. */
export async function handIn(): Promise<Mailbox | null> {
  const one = came;
  came = null;
  return one?.code ? (await mail.call('connectFinish', { in: { code: one.code, state: one.gone.state, browser: one.gone.browser } })).mailbox : null;
}
