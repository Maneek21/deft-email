/**
 * The address in the log of a new server opens it for the workspace of whoever signs in there. Its code stands behind #, so no server sees it with the address.
 * It is taken out of the address at once and waits in this tab, also while the person is in Deft, until they are in or the server says that it counts no more.
 */
import { placeOf } from './session.ts';

const KEY = 'deft-email:door', tab = () => placeOf(() => sessionStorage);
export const door = (): string | null => { try { return tab()?.getItem(KEY) ?? null; } catch { return null; } };
export const forgetDoor = (): void => { try { tab()?.removeItem(KEY); } catch { /* there is no place, so there is none kept */ } };
/** Whether the address had one. */
export function takeDoor(): boolean {
  const code = /^#\/door\/([\w-]{1,200})$/.exec(location.hash)?.[1];
  if (!code) return false;
  try { tab()?.setItem(KEY, code); } catch { /* the sign-in says what is missing */ }
  history.replaceState(null, '', location.pathname + location.search);
  return true;
}
