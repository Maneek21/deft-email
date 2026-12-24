/**
 * What people did here and the provider has not been told yet. The list and the thread show it at once; the provider hears it in the order it was done.
 * A wish names a mail by our own name for it, so it finds the mail also after it was moved, and after the mailbox file was filled again.
 */
import type { Deps } from '../http.ts';
import type { Change, MailProvider } from '../providers/provider.ts';
import type { Changed, RemoteState } from '../store/mailbox.ts';

export type Wish = { message: string; change: Change; action: string | null };
type Row = { id: number; message: string; change: string };

/** Writes wishes down. Call it in the transaction that writes down what the person did, and `inside.emit('wishes', mailbox)` after it. */
export function wish({ store }: Pick<Deps, 'store'>, mailbox: string, wishes: Wish[]): void {
  const insert = store.db.prepare('INSERT INTO wishes (mailbox, message, change, action, at, next_at) VALUES (?, ?, ?, ?, ?, ?)');
  for (const one of wishes) insert.run(mailbox, one.message, JSON.stringify(one.change), one.action, store.now(), store.now());
}

const AT_ONCE = 200;
/** Tells the provider, the oldest first. Several mails that get the same change go in one call. Throws what the provider throws; the wish then stays for the next round. */
export async function tell({ store }: Pick<Deps, 'store'>, mailbox: string, provider: MailProvider, signal: AbortSignal): Promise<void> {
  const { db } = store, next = db.prepare('SELECT id, message, change FROM wishes WHERE mailbox = ? ORDER BY id LIMIT ?');
  const drop = db.prepare('DELETE FROM wishes WHERE id = ?'), tried = db.prepare('UPDATE wishes SET tries = tries + 1 WHERE id = ?');
  for (;;) {
    const rows = next.all(mailbox, AT_ONCE) as Row[], [first] = rows;
    if (!first) return;
    const file = store.mail(mailbox), some: (Row & { ref: string })[] = [], named = new Set<string>();
    for (const row of rows) {
      if (row.change !== first.change || named.has(row.message)) break;
      named.add(row.message);
      const ref = file.message(row.message)?.ref;
      // The mail is not here any more, so there is nobody to tell about it.
      if (ref) some.push({ ...row, ref }); else drop.run(row.id);
    }
    if (!some.length) continue;
    let answers: Awaited<ReturnType<MailProvider['apply']>>;
    try { answers = await provider.apply(some.map((one) => one.ref), JSON.parse(first.change) as Change, signal); }
    catch (error) { for (const one of some) tried.run(one.id); throw error; }
    // The new places first. If the server stops right here, the same wish is told once more and changes nothing.
    file.moved(answers.flatMap(({ ref, newRef }) => (newRef ? [{ ref, newRef }] : [])));
    db.transaction(() => { for (const one of some) drop.run(one.id); })();
    // What the provider did not do is shown as it is there. A mail that is not there any more is told about by the next look.
    const not = answers.filter((one) => !one.ok).map((one) => one.ref);
    if (not.length) file.change((await provider.get(not, signal)).map(({ ref, place, labels, unread, starred }) => ({ ref, place, labels, unread, starred })));
  }
}

/** Lays the wishes that still wait over what the provider said, so that nothing jumps back while it has not heard them. */
export function lay({ store }: Pick<Deps, 'store'>, mailbox: string): Changed {
  const file = store.mail(mailbox), states = new Map<string, Partial<RemoteState>>();
  for (const { message, change } of store.db.prepare('SELECT message, change FROM wishes WHERE mailbox = ? ORDER BY id').all(mailbox) as Row[]) {
    const mail = file.message(message);
    if (!mail) continue;
    const { place, unread, starred, addLabels = [], removeLabels = [] } = JSON.parse(change) as Change, now = states.get(mail.ref) ?? {};
    if (place !== undefined) now.place = place;
    if (unread !== undefined) now.unread = unread;
    if (starred !== undefined) now.starred = starred;
    if (addLabels.length || removeLabels.length) now.labels = [...new Set([...(now.labels ?? mail.labels.flatMap((id) => file.labelRef(id) ?? [])).filter((ref) => !removeLabels.includes(ref)), ...addLabels])];
    states.set(mail.ref, now);
  }
  return file.change([...states].map(([ref, state]) => ({ ref, ...state })));
}
