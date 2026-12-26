/**
 * What the page must hear from its first moment on, before the rest of this folder is here: an address somebody pressed in another program, a notice that was pressed, and that the browser would install Email.
 */
const LINK = 'deft-email:mailto', HERE = 'deft-email:notices';

let link: string | null = null;
/** A `mailto:` address stands behind the # of ours, where no server sees it. It is kept for this tab, also over the way to Deft and back, and goes from the address at once: loading the page anew does not write the same mail twice. */
export function takeLink(): boolean {
  // In Deft no other program opens anything.
  if (window.parent !== window) return false;
  const said = /^#mailto=(.+)/s.exec(location.hash)?.[1];
  if (!said) return false;
  link = said;
  try { sessionStorage.setItem(LINK, said); } catch { /* this browser keeps nothing */ }
  history.replaceState(history.state, '', location.pathname + location.search);
  return true;
}
takeLink();
/** The one that was pressed, once. */
export function pressedLink(): string | null {
  let one = link;
  link = null;
  try { one ??= sessionStorage.getItem(LINK); sessionStorage.removeItem(LINK); } catch { /* see above */ }
  try { return one && decodeURIComponent(one); } catch { return null; }
}

/** What the browser gives when it could install the page. It is used when the person asks for it in the settings, and nothing comes up by itself. */
export type Offer = Event & { prompt: () => Promise<unknown>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };
export const offer: { now: Offer | null; changed: () => void } = { now: null, changed: () => {} };
addEventListener('beforeinstallprompt', (event) => { event.preventDefault(); offer.now = event as Offer; offer.changed(); });
addEventListener('appinstalled', () => { offer.now = null; offer.changed(); });

/** A notice was pressed: `open` gets its thread, or null for the list, which is that of the drafts when only those wait. The worker waits for a word that somebody is there. A window at `/for`, where somebody has to sign in first, takes none, and says so when it is asked. */
export function whenPressed(open: (thread: string | null, where?: 'drafts') => void): void {
  if (window.parent !== window || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker.addEventListener('message', ({ data, ports }) => {
    const { is, thread = null, where } = (data ?? {}) as { is?: string; thread?: string | null; where?: 'drafts' }, waits = location.pathname === '/for', opens = is === 'open';
    if (!opens && is !== 'waits') return;
    ports[0]?.postMessage(opens !== waits);
    if (opens && !waits) open(thread, where);
  });
  navigator.serviceWorker.startMessages();
}

/** What was chosen for this device. `again`: the sign-in it was switched on with is over, so its address is not used any more. When the same person is back, it is switched on anew. */
export type Here = { who: string; endpoint: string; says: 'that' | 'who'; which: 'needs' | 'all'; quiet: { from: string; to: string; zone: string } | null; again?: true };
export const kept = {
  get(): Here | null { try { return JSON.parse(localStorage.getItem(HERE) ?? 'null') as Here | null; } catch { return null; } },
  set(one: Here | null): void { try { if (one) localStorage.setItem(HERE, JSON.stringify(one)); else localStorage.removeItem(HERE); } catch { /* then it is asked for in the settings once more */ } },
  /** Whether the server tells this device. */
  on(): boolean { const one = kept.get(); return one !== null && !one.again; },
  /** The session is over. Whoever signs out by hand, or is not let in any more, hears nothing here until they choose it again. */
  over(ended: boolean): void { const one = kept.get(); if (one && !(ended && one.again)) kept.set(ended ? { ...one, again: true } : null); },
};
