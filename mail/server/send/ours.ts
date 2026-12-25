/**
 * Our own mail in Sent. Three things show that it is the one that this press sent: the place the provider named (`copy_ref`), the mark of the operation in its head, and our Message-ID. Google can write one of its own over
 * ours, a lost answer names no place, and another mail program leaves marks out: so any of them is enough. The marks count only in Sent, because our own mail that comes back to us over a list carries them too.
 */
import { tidySubject, type View } from '../content/index.ts';
import { cleanLine } from '../content/headers.ts';
import type { Deps } from '../http.ts';
import type { StoredMessage } from '../store/mailbox.ts';
import type { OutgoingRow } from './outgoing.ts';

const DAY = 86_400_000;
/** So many of our mails with this subject are looked at for the mark. */
const LOOKED = 50;
export function copyInSent({ store }: Pick<Deps, 'store'>, row: Pick<OutgoingRow, 'id' | 'mailbox' | 'message_id' | 'copy' | 'copy_ref' | 'made_at' | 'subject'>): StoredMessage | null {
  const file = store.mail(row.mailbox), named = row.copy_ref === null ? null : file.byRef(row.copy_ref);
  if (named) return named;
  const all = file.byMessageId(row.message_id.replace(/[<>]/g, '')), same = all.find((one) => one.remotePlace === 'sent')
    // It lay there once, and somebody has put it away since. Where folders hold the mail, it has another place then.
    ?? (row.copy === 'filed' ? all.find((one) => one.remotePlace !== 'inbox') : undefined);
  if (same) return same;
  const some = file.db.prepare("SELECT name FROM messages WHERE mine = 1 AND remote_place = 'sent' AND at >= ? AND head ->> '$.subject' IN (?, ?) ORDER BY at DESC LIMIT ?").pluck().all(row.made_at - DAY, row.subject, tidySubject(cleanLine(row.subject)), LOOKED) as string[];
  const marked = some.find((name) => file.part<View>(name, 'view')?.operation === row.id);
  return marked === undefined ? null : file.message(marked);
}
