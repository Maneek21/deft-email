/** Stopping what still waits. It is loaded with what shows it. */
import type { Mail } from './mail.ts';
import { pressOf, type Waiting } from './waiting.ts';

/** For every page of this person. False when it may have reached the server, from here or from another page: then only taking it back helps. */
export async function stop(m: Mail, one: Waiting | undefined): Promise<boolean> {
  if (!one || one.left) return false;
  const { life } = m;
  if (!await m.withdraw(one)) return false;
  const now = m.waiting.find((x) => pressOf(x.what) === pressOf(one.what));
  if (life === m.life && now) { m.finish_(now); m.changed(); m.tell_(now.n, null); }
  return true;
}
/** The mail of this draft. */
export const unsend = (m: Mail, draft: string): Promise<boolean> => stop(m, m.sending(draft));
