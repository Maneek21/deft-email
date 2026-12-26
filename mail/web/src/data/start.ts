/** Opens the mail: at its own address, or inside a frame in Deft. */
import type { Parent, Windows } from './frame.ts';
import { load } from './client.ts';
import type { Mail } from './mail.ts';

export type Place = { search: string; clean: () => void; go: (url: string) => void; /** Deft did not give one more permission. The mail is open all the same. */ said?: (problem: { text: string; fix: string | null }) => void };

/** At its own address. Somebody can be on the way back from Deft: then the address says so. */
export async function start(mail: Mail, place: Place): Promise<void> {
  if (new URLSearchParams(place.search).has('state')) await (await load(() => import('./signing.ts'))).comeBack(mail, place);
  else await mail.enter();
}
export async function signIn(mail: Mail, place: Place): Promise<void> { place.go(await mail.signIn('page')); }

/** Deft's own address as this page knows it: written into the page by the server, or from the last time, or from where a sign-in goes. */
export async function addressOf(mail: Mail, written: string | null): Promise<string> {
  const known = written || mail.kept()?.who?.deft || new URL(await mail.signIn('frame')).origin;
  return new URL(known).origin;
}

/** In a frame. How is in framed.ts, which only a page in a frame loads. */
export const startInFrame = async (mail: Mail, deft: string, windows: Windows, patience?: number): Promise<Parent | null> => (await import('./framed.ts')).startInFrame(mail, deft, windows, patience);
