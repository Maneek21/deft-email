/** Going to Deft for one more permission, and coming back to the same place. It is loaded when somebody goes or comes back. */
import type { More } from '../data/session.ts';
import type { Making } from '../data/waiting.ts';
import { ask, goTo, show } from '../lib/actions.ts';
import { framed, get, mail, set, toast } from '../lib/store.ts';
import { toField } from '../lib/time.ts';
import { remember, type Over, type Place } from './place.ts';

/** One sentence, at the moment it is needed. */
export const WHY: Record<More, string> = {
  files: 'To save files, Email needs one more permission from Deft. It is used only when you press Save.',
  events: 'To put events in your calendar, Email needs one more permission from Deft. It is used only when you press Save.',
  defty: 'To ask Defty, Email needs one more permission from Deft. It is used only when you press a button here.',
};
/** What the panel of Defty begins with when somebody comes back from there. It is taken once. */
export const brought: { defty: { thread: string; told: string | null } | null } = { defty: null };
/** Asks Deft for the permission. Deft shows its own page and sends the person back. `thread`: where it is needed, whatever is open by now. `stays`: something was typed on this page that is kept nowhere else, so Deft gets a tab of its own. */
export async function allow(need: More, over: Over | null, thread: string, stays = false): Promise<void> {
  const url = await ask(mail.signIn(need));
  if (!url) return;
  remember(url, over, thread);
  if (framed || stays) window.open(url, '_blank', 'noopener'); else location.assign(url);
}
/** Deft took the permission back, or never gave it, and said so after the press: the wish goes along as it was. */
export function allowFor(need: More, { name, in: wish }: Making, thread: string): void {
  void allow(need, name === 'keepFile' ? { is: 'file', message: wish.message, file: wish.file }
    : name === 'makeEvent' ? { is: 'event', kept: { key: wish.key, title: wish.title, start: toField(wish.start), end: toField(wish.end), place: wish.place } } : null, thread);
}

/** The first thing after coming in. `state` is the one Deft sent back: only the place that was left with it is opened. */
export function comeBack(state: string | null, problem: { text: string; fix: string | null } | null): void {
  const place = state === null ? null : mail.keeper.backAt<Place>(state, Date.now()), told = problem ? { told: `${problem.text} ${problem.fix ?? ''}`.trim() } : {};
  // In the window that is opened again, not over its buttons. Without that window it is said all the same.
  const say = () => { if (problem) toast(problem.text, { fix: problem.fix }); };
  if (!place || (place.person !== null && place.person !== mail.me?.person.id)) return say();
  const { thread, over, writing } = place;
  if (place.person !== null) goTo(place.where, { box: place.box, label: place.label });
  if (thread) show(thread, true);
  if (writing) whenHere(writing, thread);
  if (!thread || !over) return say();
  if (over.is === 'defty') { brought.defty = { thread, told: told.told ?? null }; set({ asking: thread }); return; }
  if (over.is === 'event') { set({ overlay: { kind: 'event', id: thread, kept: over.kept, ...told } }); return; }
  void mail.open(thread).then(() => {
    const message = mail.threads.get(thread)?.messages.find((one) => one.id === over.message), files = message?.files.filter((one) => !one.inline || one.id === over.file) ?? [], at = files.findIndex((one) => one.id === over.file);
    if (message && at >= 0 && get().current === thread) set({ overlay: { kind: 'files', files, at, message: message.id, thread, ...told } }); else say();
  });
}
/** Opens the editor again. The draft is on this device, or it comes with the first answers of the server. */
function whenHere(id: string, thread: string | null): void {
  const open = () => { const one = mail.drafts.all.get(id); if (!one || get().current !== thread || get().writing) return Boolean(one); set({ writing: id, opened: true }); return true; };
  if (open()) return;
  const stop = mail.subscribe(() => { if (open()) end(); }), clock = setTimeout(() => end(), 10_000), end = () => { stop(); clearTimeout(clock); };
}

/** The page asks for it when it is loaded, a moment before this is here. */
let asked = Date.now();
/** Nothing of Defty is offered on this page, and somebody can have turned it on in Deft since it was asked. `back`: the person has just come back to this page. While they go from mail to mail it is asked once a minute. */
export const lookForDefty = (back: boolean): void => { if (back || Math.abs(Date.now() - asked) > 60_000) void askPlaces(); };

/** What Deft offers, as it is now: a new project, a permission that was given or taken back. The cards show what is known and are brought up to date. */
export async function askPlaces(): Promise<void> {
  const mine = mail.kept()?.session;
  asked = Date.now();
  try { const places = await mail.call('places'); if (mine && mail.kept()?.session === mine) { mail.deft = places; mail.changed(); } } catch { /* what is known stays */ }
}
