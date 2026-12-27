/**
 * Writing, from outside: starting a mail, opening a draft, sending it, stopping it, taking it back. The editor itself is in Writing.tsx, and what happens from Send on in going.ts:
 * both come with the thread and not with the first load, and so does what an answer begins with (answer.ts).
 * What is written is kept and sent through `mail.drafts`, `mail.uploads` and `mail.send`.
 */
import type { Mailbox } from '../../../shared/types.ts';
import { fetched } from '../data/client.ts';
import type { Body } from '../data/versions.ts';
import { show } from '../lib/actions.ts';
import { isTyping } from '../lib/commands.ts';
import { calledBefore, get, isPhone, mail, sends, set, subscribe, toast } from '../lib/store.ts';

export type Mode = 'new' | 'reply' | 'all' | 'forward';
/** A part of the page that was not here yet did not come. */
const away = () => { toast('Email could not be reached.', { fix: 'Try again in a moment.' }); };

// What this browser did not take is lost with the page. Toasts.tsx says how much that is.
addEventListener('beforeunload', (event) => { if (mail.atRisk() || mail.uploads.storing.size) event.preventDefault(); });
// Another tab has written in the same draft. What stands in this editor, or is typed for it, goes on as the other version of it.
mail.onParted = (from, to) => { const { writing } = get(), { ahead } = begins; if (writing && mail.drafts.all.now(writing) === from) { if (ahead) ahead.key = mail.drafts.all.get(to)!.key; set({ writing: to }); } };

// ── Starting ────────────────────────────────────────────────────
/** The words of a link as words, never as looks. */
export const asHtml = (text: string) => text.split(/\r?\n/).map((line) => `<div>${line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') || '<br>'}</div>`).join('');
/** Starts writing: a new message, or an answer to the open thread. What a pressed mailto link brings along (`wordsOf` in hand/link.ts) stands in the new message, and nothing is sent by it. */
export function compose(mode: Mode, more: Partial<Body> = {}): void {
  // Before anything is begun: it could not be opened, and would stay behind as an empty draft.
  if (unsaved()) return;
  if (mode === 'new') {
    const box = home();
    if (!box) { if (mail.me?.mailboxes.length) toast('You may not send from this mailbox.', { fix: 'Ask whoever shares it with you for more.' }); else set({ setup: 'connect' }); return; }
    const draft = fresh(box, more), now = more.html ?? '';
    begins.ahead = { key: draft, before: now, text: '', now, to: !more.to?.length };
    return openDraft(draft);
  }
  const id = get().current;
  if (!id) return;
  // The editor is here as soon as a thread is, and the answer begins at once: the next key is not one for the thread any more.
  if (begins.answer) return begins.answer(id, mode);
  const go = soon(id, mode, () => begins.answer!(named(id), mode));
  void fetched(() => import('../ui/Thread.tsx')).then(go.begin, () => { go.end(); away(); });
}
type Answer = Exclude<Mode, 'new'>;
/** `answer` comes from answer.ts, when the editor is loaded. `soon`: an answer was asked for and has not begun yet, so what is typed belongs to it. `ahead`: a draft that was begun by typing, and what was typed, until its editor is there. `now` is what stands in the draft by that. `to`: it is for the line To, where a new message to nobody begins: `text` is only the address that is not finished, and `before` are those that are. `over`: whoever went on to another button means that one, and what was typed stays. */
export const begins: { answer?: (thread: string, mode: Answer) => void; soon: { id: string; mode: Answer; row?: ReturnType<typeof mail.book.row>; end: () => void } | null; ahead: { key: string; before: string; text: string; now: string; to?: boolean; over?: boolean } | null } = { soon: null, ahead: null };
const unsaved = () => get().unsaved && (toast('Save what you changed here first.'), true);
const first = (id: string) => calledBefore.get(id) ?? id;
/** The name a thread has now: the server can have joined the open one with another. */
export const named = (id: string) => { const { current } = get(); return current && first(current) === first(id) ? current : id; };
/** The mailbox a new mail begins in, where the person may send. */
const home = (want = get().box) => { const boxes = (mail.me?.mailboxes ?? []).filter(sends); return boxes.find((one) => one.id === want) ?? boxes.find((one) => one.mine) ?? boxes[0]; };
const fresh = (box: Mailbox, change: Partial<Body>) => mail.drafts.write(null, { mode: 'new', mailbox: box.id, thread: null, answers: null, from: box.sendAs[0]?.email ?? box.email, to: [], cc: [], bcc: [], subject: '', html: '', files: [], signature: true, quote: true, ...change });
/** Until an answer to this thread can begin, or the first letter of it is typed. `begin` does nothing any more once the person has gone on to something else: another thread, a window, the settings, a search, a field to write in, or back to the list of a phone. */
export function soon(id: string, mode: Answer, begins_: () => void) {
  begins.soon?.end();
  const was = get(), field = (event: Event) => { if (isTyping(event.target)) one.end(); };
  const one = { id, mode, row: mail.book.row(id), end: () => { off(); removeEventListener('focusin', field); if (begins.soon === one) begins.soon = null; }, begin: () => { if (begins.soon === one) { one.end(); begins_(); } } };
  const off = subscribe(() => { const now = get(); if (now.current !== named(id) || (was.opened && !now.opened) || (['writing', 'overlay', 'setup', 'search', 'asking'] as const).some((what) => now[what] !== null && now[what] !== was[what])) one.end(); });
  addEventListener('focusin', field);
  return begins.soon = one;
}
/**
 * A key that comes before there is a field for it. The first letter begins the answer, as a draft like any other: nothing that was typed waits only in this page.
 * Whom it goes to and what it answers come with the text of the mail, in the editor. Beside an answer of another kind, and without such a mail, it is a new message.
 * False: the key is none of a text, and does what it always does.
 */
export function typeAhead(sign: string): boolean {
  const { soon } = begins, letter = sign.length === 1;
  if (soon) {
    if (!letter || !sign.trim()) return false;
    soon.end();
    const thread = named(soon.id), here = mail.book.row(thread), row = here ?? soon.row, box = home(row?.mailbox), there = mail.drafts.ofThread(thread), on = there?.body.mode === soon.mode && !mail.sending(there.id) ? there : null;
    if (!box) return true;
    const draft = on?.id ?? fresh(box, { subject: row?.subject ?? '', ...(here?.mailbox === box.id && !there ? { mode: soon.mode, thread } : {}) });
    const now = on?.body.html ?? '';
    begins.ahead = { key: on?.key ?? draft, before: now, text: '', now };
    openDraft(draft);
  }
  const { ahead } = begins, one = mail.drafts.all.get(get().writing ?? '');
  if (!ahead || one?.key !== ahead.key) return false;
  const to = ahead.to && [...one.body.to ?? []], half = ahead.text.trim(), back = sign === 'Backspace';
  // As in the line itself: Tab and Enter finish an address. Where there is none, Tab goes on.
  if (sign === 'Tab' && !(to && half)) ahead.over = true;
  if (ahead.over || !(letter || back || sign === 'Enter' || sign === 'Tab')) return false;
  // Another tab has written in it: that stays, and this goes on below it.
  if (!to && one.body.html !== ahead.now) { ahead.before = one.body.html ?? ''; ahead.text = ''; }
  // The one that is not finished stands there too, and goes on. Without letters, Backspace takes out the last one that was typed here. Whom another tab has put in stays.
  const at = !to ? -1 : half ? to.findLastIndex((x) => x.email === half) : back && !ahead.text ? to.findLastIndex((x) => ahead.before.split('\n').includes(x.email)) : -1;
  if (to && at >= 0) to.splice(at, 1);
  ahead.text = back ? ahead.text.slice(0, -1) : ahead.text + (letter ? sign : '\n');
  if (to) {
    const [now] = ahead.text.split(/[,;\n]/), email = now!.trim();
    if (email) to.push({ name: '', email });
    if (now !== ahead.text) { ahead.text = ''; ahead.before += `\n${email}`; }
  }
  mail.drafts.write(one.id, to ? { to } : { html: ahead.now = ahead.before + asHtml(ahead.text) });
  // The store of this browser can need a moment longer than the next reload.
  mail.leaveWords();
  return true;
}

/** The list was on the screen of the phone before, so it comes back after the editor. */
let fromList = false;
export const beginAlone = () => { if (!get().writing) fromList = !get().opened; };
/** Opens a draft, by its id in `mail.drafts`. */
export function openDraft(id: string): void {
  // A message at the foot can offer it over settings that somebody is in the middle of.
  if (unsaved()) return;
  const thread = mail.drafts.all.get(id)?.body.thread ?? null;
  if (thread && (get().current !== thread || !get().opened)) show(thread, true);
  if (!thread) beginAlone();
  else if (!get().writing) fromList = false;
  // The panel of Defty stays above what is written in its thread.
  set({ writing: id, opened: true, ...(get().asking === thread ? {} : { asking: null }), setup: null, overlay: null, selected: new Set() });
  // Another tab can have written in it since.
  void mail.catchUp();
}
/** Puts the editor away. Its draft is `one`. */
export function putAway(one = mail.drafts.all.get(get().writing ?? '')): void {
  // Its thread is not here, so there is nothing to go back to but the list.
  const lost = get().alone && Boolean(one?.body.thread);
  if (lost) mail.current = null;
  set({ writing: null, ...(lost ? { current: null, opened: false } : fromList && isPhone() ? { opened: false } : {}) });
}

// ── Sending, for screens that are there before the editor ────────
type Going = Omit<typeof import('./going.ts'), 'goes'>;
const going = <K extends keyof Going>(name: K) => async (...all: Parameters<Going[K]>): Promise<Awaited<ReturnType<Going[K]>> | undefined> => { const how = await fetched(() => import('./going.ts')).catch(away); return how ? await (how[name] as (...all: unknown[]) => ReturnType<Going[K]>)(...all) as Awaited<ReturnType<Going[K]>> : undefined; };
export const sendDraft = going('sendDraft'), stopSending = going('stopSending'), leaveList = going('leaveList');
