/** The way to the page of Google or Microsoft, and what comes back from there (arrive.ts). */
import type { Mailbox } from '../../../shared/types.ts';
import { secret } from '../data/session.ts';
import { mail } from '../lib/store.ts';
import { KEY, taken, type Gone } from './arrive.ts';

/** Asks for the address of their page. `again`: the mailbox that is signed in anew. `away`: they are asked for one more permission, and the window of the automatic reply opens again as it was. */
export async function goThere(kind: 'google' | 'microsoft', provider: string, again: string | null, typed: string, signal: AbortSignal, away?: Gone['away']): Promise<string> {
  const browser = secret(), given = { kind, browser, ...(away ? { alsoFor: 'away' as const } : {}) }, answer = again ? await mail.call('reconnect', { at: { id: again }, in: given, signal }) : await mail.call('connect', { in: given, signal });
  if (!('goTo' in answer)) throw new Error('the server did not say where to go');
  localStorage.setItem(KEY, JSON.stringify({ browser, state: new URL(answer.goTo).searchParams.get('state') ?? '', at: Date.now(), provider, again, typed, ...(away ? { away } : {}) } satisfies Gone));
  return answer.goTo;
}

/** Hands the answer in, once. Null: they said no there. */
export async function handIn(): Promise<Mailbox | null> {
  const one = taken();
  return one?.code ? (await mail.call('connectFinish', { in: { code: one.code, state: one.gone.state, browser: one.gone.browser } })).mailbox : null;
}
/** The address that was typed, when the mailbox that came back is another one. At Gmail dots, capitals and googlemail.com make no other address. */
export function notTheOneTyped(typed: string | undefined, email: string): string | null {
  const plain = (one: string) => { const low = one.trim().toLowerCase(), at = low.lastIndexOf('@'), host = low.slice(at + 1); return host === 'gmail.com' || host === 'googlemail.com' ? `${low.slice(0, at).replace(/\./g, '')}@gmail.com` : low; };
  return typed && plain(typed) !== plain(email) ? typed.trim() : null;
}
