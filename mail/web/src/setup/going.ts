/** The way to the page of Google or Microsoft, and what comes back from there (arrive.ts). */
import type { Mailbox } from '../../../shared/types.ts';
import { secret } from '../data/session.ts';
import { mail } from '../lib/store.ts';
import { KEY, taken, type Gone } from './arrive.ts';

/** Asks for the address of their page. `again`: the mailbox that is signed in anew. */
export async function goThere(kind: 'google' | 'microsoft', provider: string, again: string | null, signal: AbortSignal): Promise<string> {
  const browser = secret(), given = { kind, browser }, answer = again ? await mail.call('reconnect', { at: { id: again }, in: given, signal }) : await mail.call('connect', { in: given, signal });
  if (!('goTo' in answer)) throw new Error('the server did not say where to go');
  localStorage.setItem(KEY, JSON.stringify({ browser, state: new URL(answer.goTo).searchParams.get('state') ?? '', at: Date.now(), provider, again } satisfies Gone));
  return answer.goTo;
}

/** Hands the answer in, once. Null: they said no there. */
export async function handIn(): Promise<Mailbox | null> {
  const one = taken();
  return one?.code ? (await mail.call('connectFinish', { in: { code: one.code, state: one.gone.state, browser: one.gone.browser } })).mailbox : null;
}
