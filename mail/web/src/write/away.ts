/** What was written, once somebody turns away from it: it stays in Drafts, or is thrown away. It comes with the editor. */
import type { Outgoing } from '../../../shared/types.ts';
import { same, type Writing } from '../data/versions.ts';
import { show } from '../lib/actions.ts';
import { asks, get, mail, set, toast } from '../lib/store.ts';
import { beginAlone, openDraft, putAway } from './index.tsx';

/** Nothing in it that a person wrote or chose. An answer and a mail that is passed on begin with people, a subject and files: they are empty as long as nothing differs from that. */
export function isBlank({ id, body, start }: Writing): boolean {
  const { html = '', files = [], to = [], cc = [], bcc = [], subject = '' } = body;
  if (/<img/i.test(html) || html.replace(/<[^>]+>|&nbsp;|\s/g, '') || mail.uploads.of(id).length) return false;
  return body.mode === 'new' ? !files.length && !subject.trim() && !(to.length + cc.length + bcc.length) : start !== undefined && same({ ...start, html: '' }, { ...body, html: '' });
}
/** Our mail on its way: in its thread, or by itself when it has none yet. */
export function openOut(out: Outgoing): void {
  if (out.thread && mail.book.row(out.thread)) { show(out.thread, true); return; }
  if (asks(get().setup && get().typed, () => openOut(out))) return;
  beginAlone();
  set({ writing: out.id, opened: true, asking: null, setup: null });
}
/** Puts the editor away. What was written stays in Drafts. */
export function closeWriting(): void {
  const one = mail.drafts.all.get(get().writing ?? '');
  putAway(one);
  if (one && !one.body.thread && !isBlank(one) && !mail.sending(one.id)) toast(mail.drafts.state(one.id) === 'not' ? 'It is in Drafts, but not saved yet.' : 'Saved in Drafts.', { ms: 4000, action: { label: 'Open', run: () => openDraft(one.id) } });
}
/** Throws a draft away. For a few seconds it can come back. */
export function discard(id: string): void {
  const one = mail.drafts.all.get(id);
  if (!one) return;
  const blank = isBlank(one), back = mail.drafts.drop(id, blank ? 0 : 8000);
  putAway(one);
  // By its own name: the one it was opened by can belong to the draft it was begun anew from, and that can be back by then.
  if (!blank) toast('Draft deleted.', { ms: 8000, undo: () => { if (back()) openDraft(one.id); } });
}
