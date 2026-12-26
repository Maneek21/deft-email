/** Opens the mail at its own address. */
import { load } from './client.ts';
import type { Mail } from './mail.ts';

export type Place = { search: string; clean: () => void; go: (url: string) => void; /** Deft did not give one more permission. The mail is open all the same. */ said?: (problem: { text: string; fix: string | null }) => void; /** Somebody else was signed in here until now: their notices end. */ other?: () => Promise<unknown> };

/** Somebody can be on the way back from Deft: then the address says so. */
export async function start(mail: Mail, place: Place): Promise<void> {
  if (new URLSearchParams(place.search).has('state')) await (await load(() => import('./signing.ts'))).comeBack(mail, place);
  else await mail.enter();
}
