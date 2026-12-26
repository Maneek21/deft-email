/** Back from the page of Google or Microsoft (going.ts). This browser keeps a secret of its own, and only with it the answer is worth something. */
import type { Away } from '../../../shared/types.ts';

export const KEY = 'deft-email:connecting';
const HOUR = 3_600_000;
export type Gone = { browser: string; state: string; at: number; provider: string; again: string | null; /** The address that was typed before. On their page a person can choose another one. */ typed?: string; /** Their page was asked for one more permission, for the automatic reply of this mailbox. `kept`: what was typed there. */ away?: { box: string; kept: Partial<Away> } };
const kept = (): Gone | null => { try { const one = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Gone | null; return one && Date.now() - one.at < HOUR ? one : null; } catch { return null; } };

let came: { code: string | null; gone: Gone } | null = null;
/** Looked at once, before anything else reads the address. True when somebody comes back from there. */
export function comesBack(search: string): boolean {
  const query = new URLSearchParams(search), state = query.get('state'), gone = kept();
  if (!state || !gone || gone.state !== state) return false;
  localStorage.removeItem(KEY);
  // Why Microsoft says no matters: the admin of a company may have to agree first. So its no goes to the server like a code.
  const no = gone.provider === 'Microsoft' ? query.get('error') : null;
  came = { code: query.get('code') ?? (no && new URLSearchParams({ error: no, error_description: (query.get('error_description') ?? '').slice(0, 500) }).toString()), gone };
  return true;
}
/** Who is on the way back, or null. */
export const arriving = () => came?.gone ?? null;
/** What they brought along, once. */
export const taken = () => { const one = came; came = null; return one; };
