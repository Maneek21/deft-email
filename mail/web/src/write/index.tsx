/**
 * The place of the editor. Another session builds it here; see "Clean places" in web/README.md. Until then these say so.
 * What is written is kept and sent through `mail.drafts.write`, `mail.drafts.drop` and `mail.send`, which are built and tested.
 */
import type { Address, Thread } from '../../../shared/types.ts';
import { toast } from '../lib/store.ts';

export type Mode = 'new' | 'reply' | 'all' | 'forward';
const notYet = () => { toast('The editor is not built yet.', { ms: 3000 }); };
/** Starts writing: a new message, or an answer to the open thread. `to`: a pressed mailto link. */
export function compose(_mode: Mode, _more: { to?: Address[] } = {}): void { notYet(); }
/** Opens a draft, by its id in `mail.drafts`. */
export function openDraft(_id: string): void { notYet(); }
/** The editor. In a thread it stands at its foot, for a new message in place of the thread. It is shown while `writing` in the store is set. */
export function Writing(_props: { draft: string; thread: Thread | null }) { return null; }
