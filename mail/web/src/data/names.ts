/**
 * Whose mail may be seen, by the ids that Deft has for them. In a frame Deft says it. A window that Deft opens has it in its address: `/for#<person>.<workspace>`, with `.back` behind it when the person goes back to Deft afterwards.
 * The names open nothing. They are taken out of the address at once, if this browser keeps them. It stays `/for` until the mail is open. They are kept for this tab, over a reload and the way to Deft and back: as long as they are there, every start in it is for that person alone (for.ts).
 */
import type { Who } from './copy.ts';
import { placeOf } from './session.ts';

export type Names = { person: string; workspace: string };
export type For = Names & { back: boolean; /** It has been to Deft. From then on the person presses. */ went?: boolean; /** Why nobody is signed in yet. */ why?: { text: string; fix: string | null } | null };
export const same = (who: Who, names: Names) => who.person === names.person && who.workspace === names.workspace;

const KEY = 'deft-email:for', tab = () => placeOf(() => sessionStorage);
/** False when this browser did not take them. Then they count until the page is left. */
export const keepNames = (one: For | null): boolean => { try { const at = tab(); if (one) at!.setItem(KEY, JSON.stringify(one)); else at?.removeItem(KEY); return true; } catch { return false; } };
/** Called before anything else looks who is signed in. */
export function takeNames(): For | null {
  const [person, workspace = '', back] = location.hash.slice(1).split('.');
  if (location.pathname === '/for' && person) {
    const one = { person, workspace, back: back === 'back' };
    // Where they are not kept they stay in the address, so that a reload is for this person too.
    if (keepNames(one)) history.replaceState(null, '', '/for');
    return one;
  }
  try { return JSON.parse(tab()?.getItem(KEY) ?? 'null') as For | null; } catch { return null; }
}
