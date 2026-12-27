/** A mailbox is not here any more: somebody took this person out of it, or it was disconnected. What showed something of it goes from the screen. */
import type { Mailbox } from '../../../shared/types.ts';
import { queries } from '../lib/lists.ts';
import { get, mail, set, toast, type State } from '../lib/store.ts';

/** Mailboxes that are being disconnected in this page. The stream can tell of it before the answer is here, and it is said once. */
export const byHand = new Set<string>();
export function leaveMailbox(box: Mailbox, told: boolean): void {
  const s = get(), here = (id: string | null) => id !== null && (mail.book.row(id) !== undefined || mail.threads.has(id)), threadOf = (overlay: State['overlay']) => (overlay && 'id' in overlay ? overlay.id : overlay && 'thread' in overlay ? overlay.thread : null);
  const away = s.current !== null && !here(s.current), overlay = threadOf(s.overlay), writing = s.writing !== null && mail.drafts.all.get(s.writing)?.body.mailbox === box.id;
  set({
    ...(away ? { current: null, opened: false, asking: null } : {}), ...(away || writing ? { writing: null } : {}), ...(s.box === box.id ? { box: null } : {}), ...(s.label && !mail.book.labels.has(s.label) ? { label: null, where: 'inbox' as const } : {}),
    ...((overlay && !here(overlay)) || (s.overlay && 'ids' in s.overlay && !s.overlay.ids.every(here)) ? { overlay: null } : {}), selected: new Set([...s.selected].filter(here)), ...(typeof s.setup === 'object' && s.setup?.reconnect === box.id ? { setup: 'settings' as const } : {}),
  });
  mail.look(queries(get()));
  if (byHand.has(box.id)) return;
  // One's own was disconnected in another page. Nobody can be taken out of that.
  if (told && box.mine) toast(`${box.name} is disconnected.`);
  else if (told) toast(`You do not see ${box.name} any more.`, { fix: 'Somebody who manages it has taken you out.' });
}
// From here on without a wait: what the settings say of their own press comes right after this.
mail.onGone = leaveMailbox;
