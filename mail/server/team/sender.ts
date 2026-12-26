/** Who in the team sent a mail out of a mailbox. It is said to those who may read it, and stands nowhere in the mail. */
import type { Message } from '../../shared/types.ts';
import { shownTo } from '../deft/places.ts';
import type { Deps } from '../http.ts';

/** Null when it went from another program, has not gone, or when Deft does not show this colleague to the reader. */
export function sentBy(deps: Pick<Deps, 'store'>, outgoing: string | undefined, reader: string | undefined): Message['sentBy'] {
  const { db } = deps.store, one = outgoing === undefined ? undefined : db.prepare("SELECT p.person AS id, p.name FROM outgoing o JOIN people p ON p.id = o.person WHERE o.id = ? AND o.state IN ('accepted', 'partly')").get(outgoing) as { id: string; name: string } | undefined;
  if (!one || reader === undefined) return null;
  const role = db.prepare('SELECT role FROM people WHERE id = ?').pluck().get(reader) as 'guest' | 'member' | undefined, shown = role && shownTo(deps, { id: reader, role });
  return !role || (shown && !shown.has(one.id)) ? null : one;
}
