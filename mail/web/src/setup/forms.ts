/**
 * What stands in a form when the sign-in runs out. It is taken right before everything of the person goes from the page, lies in their copy (data/forms.ts), and stands in the same form after the next sign-in, not saved yet.
 * A form says its name (`useKept`, or `useTyped` and `useLeave` in unsaved.ts) and begins with what came back under it (`useCame`). Its element has the same name as `data-form`, so that the cursor finds its way back.
 * A password or a key is never among it.
 */
import { useEffect, useRef, useState } from 'react';
import { Trouble } from '../data/client.ts';
import { Copy } from '../data/copy.ts';
import { dropForms, leaveForms, openForms, takeForms, type Left } from '../data/forms.ts';
import { backTo, type Spot } from '../deft/place.ts';
import { into } from '../lib/commands.ts';
import { get, isPhone, mail, set, subscribe, toast, useApp, type Overlay, type State } from '../lib/store.ts';

/** `box`: the mailbox that it is about. */
type One = { is: unknown; box: string | null };
type Cursor = { form: string; /** Which of its fields of this kind. Others can still be on their way. */ kind: string; n: number; from: number; to: number };
type Mine = Left<One> & { spot: Spot; overlay: Overlay | null; setup: State['setup']; cursor: Cursor | null };

/** The windows with a form in them. The name of such a form begins with that of its window. All others stand in the settings. */
const WINDOWS = ['task', 'save', 'event', 'save-reply', 'away', 'rule', 'labels'], windowOf = (name: string) => name.split(' ')[0]!, inWindow = (name: string) => WINDOWS.includes(windowOf(name));
/** Forms in which something is typed now. */
const typed = new Map<string, { now: () => unknown; box: string | null }>();
/** What came back and stands in no form yet, and what it lies under until all of it is seen to. */
const given = new Map<string, One>();
let mine: { id: string; names: Set<string> } | null = null, cursor: Cursor | null = null, turns = 0;

// ── In a form ───────────────────────────────────────────────────
/** What came back under this name. Whoever opens the form asks for it too. */
export const came = <T>(name: string): T | undefined => given.get(name)?.is as T | undefined;
export const cameLike = (begin: string): string[] => [...given.keys()].filter((name) => name.startsWith(begin));
/** The same for the form itself. It stays for as long as the form is open. */
export const useCame = <T>(name: string): T | undefined => useState(() => came<T>(name))[0];
/** For what stands on the page before something comes back for it: it begins anew with each turn. */
export const useTurn = (): number => useApp(() => turns);
/** `on`: something is typed in it that is not saved. `now`: what stands in it. */
export function useKept(on: boolean, name: string, now: () => unknown, box: string | null = null): void {
  const is = useRef(now);
  is.current = now;
  useCursor(name);
  useEffect(() => { given.delete(name); }, [name]);
  useEffect(() => {
    if (!on) return seenTo([name]);
    const one = { now: () => is.current(), box };
    typed.set(name, one);
    // When the sign-in ran out, `take` was here first.
    return () => { if (typed.get(name) === one) { typed.delete(name); seenTo([name]); } };
  }, [on, name, box]);
}

// ── The cursor ──────────────────────────────────────────────────
const TICKS = 'input:is([type=checkbox], [type=radio])', KINDS = [TICKS, `input:not(${TICKS}, [type=file], [aria-hidden])`, 'select', 'textarea', '[contenteditable=true]'], END = 1e9;
const first = (form: string): Cursor => ({ form, kind: KINDS[1]!, n: 0, from: END, to: END });
/** The last field that somebody was in: whoever has pressed Save stands on that button. */
let last: HTMLElement | null = null;
document.addEventListener('focusin', ({ target }) => { const one = target as HTMLElement; if (one.matches(KINDS.join()) && one.closest('[data-form]')) last = one; });
function where(): Cursor | null {
  const form = last?.isConnected ? last.closest<HTMLElement>('[data-form]') : null, name = form?.dataset.form ?? [...typed.keys()][0];
  if (!name || !form) return name ? first(name) : null;
  const field = last as HTMLInputElement, kind = KINDS.find((one) => field.matches(one))!, at = { ...first(name), kind, n: [...form.querySelectorAll(kind)].indexOf(field) }, marked = getSelection();
  if (!field.isContentEditable) return { ...at, from: field.selectionStart ?? END, to: field.selectionEnd ?? END };
  if (!marked?.rangeCount || !field.contains(marked.anchorNode)) return at;
  // Counted in letters, without those that the editor puts in for itself.
  const range = marked.getRangeAt(0), before = range.cloneRange(), long = (one: Range) => one.toString().replace(/\u200b/g, '').length;
  before.selectNodeContents(field); before.setEnd(range.startContainer, range.startOffset);
  return { ...at, from: long(before), to: long(before) + long(range) };
}
/** Puts it back as soon as its field is here. */
export function useCursor(name: string): void {
  useEffect(() => {
    if (cursor?.form !== name) return;
    const { kind, n, from, to } = cursor, form = [...document.querySelectorAll<HTMLElement>('[data-form]')].find((one) => one.dataset.form === name), field = form?.querySelectorAll<HTMLInputElement>(kind)[n];
    if (!field) return;
    cursor = null;
    field.focus();
    // Some fields have a cursor of which a page knows nothing.
    if (!field.isContentEditable) { try { field.setSelectionRange(from, to); } catch { /* it stands in the field */ } return; }
    const range = document.createRange(), walk = document.createTreeWalker(field, NodeFilter.SHOW_TEXT);
    range.selectNodeContents(field); range.collapse(false);
    let start: number | null = from, end = to;
    for (let one = walk.nextNode() as Text | null; one; one = walk.nextNode() as Text | null) {
      if (start !== null) { if (start <= one.length) { range.setStart(one, start); start = null; } else start -= one.length; }
      if (end <= one.length) { range.setEnd(one, end); break; }
      end -= one.length;
    }
    getSelection()?.removeAllRanges(); getSelection()?.addRange(range);
  }, [name]);
}

// ── When the sign-in runs out ───────────────────────────────────
/** The name of this page, for the one that this tab loads next. It says nothing of what lies there. */
const page = (now?: string): string | null => { const { second } = mail.world; try { if (now) second?.setItem('deft-email:page', now); return second?.getItem('deft-email:page') ?? null; } catch { return null; } };
/** Only the windows in which something is typed. */
const windows = (one: Overlay | null | undefined): Overlay | null => {
  if (!one) return null;
  const { under, ...top } = one, rest = windows(under);
  return [...typed.keys()].some((name) => windowOf(name) === one.kind) ? { ...top, ...(rest ? { under: rest } : {}) } as Overlay : rest;
};
/** A task, a page or an event was given to Deft, and that press was the one that found the sign-in gone. Its card is closed by now, and opens again with the same key. */
function pressed(): { n: number; name: string; is: unknown; overlay: Overlay } | null {
  const one = mail.waiting.find(({ n, tried, what }) => what.is === 'ask' && what.card && what.thread && !tried && mail.asked_.has(n));
  return one?.what.is === 'ask' ? { n: one.n, name: one.what.card!.kind, is: one.what.card!.kept, overlay: { kind: one.what.card!.kind, id: one.what.thread! } as Overlay } : null;
}
function take(): void {
  const who = mail.session?.who, s = get(), names = [...typed.keys()], press = pressed(), all: Mine[] = [];
  const what = { tab: mail.name, at: Date.now(), spot: { where: s.where, box: s.box, label: s.label, thread: s.current, opened: s.opened, writing: s.writing && mail.drafts.all.now(s.writing) } };
  if (names.length) all.push({ ...what, id: mine?.id ?? crypto.randomUUID(), overlay: windows(s.overlay), cursor: where(), forms: Object.fromEntries([...given, ...[...typed].map(([name, { now, box }]): [string, One] => [name, { is: now(), box }])]),
    // Without a mailbox the place to connect one stands there by itself.
    setup: s.setup ?? (names.every(inWindow) ? null : 'connect') });
  if (press) all.push({ ...what, id: crypto.randomUUID(), overlay: press.overlay, cursor: first(press.name), forms: { [press.name]: { is: press.is, box: null } }, setup: null });
  typed.clear(); letGo(); last = null;
  if (!who || !all.length) return;
  page(mail.name);
  const { copy, world } = mail, keep = (one: Copy) => leaveForms(one, all, press?.n);
  // This copy closes in the same moment. Where it had no room, another one makes some.
  void (async () => { if (copy && await keep(copy)) return; const other = await Copy.open(who, world.indexedDB); await keep(other); other.close(); })();
}
mail.field(take);

// ── After the next sign-in ──────────────────────────────────────
/** So long somebody may take on the page of Deft before their tab counts as gone. */
const WAY = 600_000;
/** `wants`: something can lie there. `over`: a sign-in had run out. The mail can also have been put away for a moment, while it was not clear whose it is. */
let wants = false, looking = false, over = true;
/** Why it can not stand in its form again. */
const GONE = { mail: 'its mail is not here any more', mailbox: 'its mailbox is not here any more', label: 'its label is not here any more', other: 'it can not be opened again' };
const why = new Map<string, keyof typeof GONE>();
let said: { news: State['news']; names: string[] } | null = null;
function letGo(): void { mine = cursor = said = null; given.clear(); why.clear(); }

/** These are saved, thrown away or closed. When nothing is left the next one comes. */
export function seenTo(names: string[]): void {
  if (!mine || !names.some((name) => mine!.names.has(name))) return;
  for (const name of names) { mine.names.delete(name); given.delete(name); }
  if (mail.copy) void dropForms(mail.copy, mine.id, names);
  if (!mine.names.size) { letGo(); wants = true; void look(); }
}
/** Nothing is opened over something that somebody is in the middle of. */
const free = () => { const { overlay, setup, unsaved, writing } = get(); return !(overlay || setup || unsaved || writing || typed.size); };
/** One window at a time. */
async function look(): Promise<void> {
  const { copy } = mail;
  if (!wants || looking || !copy || !mail.is('in') || mine || !free()) return;
  wants = false; looking = true;
  try {
    const now = Date.now(), open = await mail.open_(), way = Object.values(mail.keeper.places(now)).flatMap(({ at, place }) => (now - at < WAY ? (place as { page?: string }).page ?? [] : []));
    const { next, own } = await takeForms<Mine>(copy, mail.name, page(), ({ tab, at }) => (open ? !open.has(tab) && !way.includes(tab) : now - at > WAY));
    if (!next || mail.copy !== copy) return;
    page(mail.name);
    mine = { id: next.id, names: new Set(Object.keys(next.forms)) };
    await bring(next, own, copy);
  } finally { looking = false; }
  lost(); void look();
}
async function bring({ id, forms, spot, overlay, setup, cursor: at }: Mine, own: boolean, copy: Copy): Promise<void> {
  // A thread can be gone, or be one with another by now. Without an answer it is taken for there.
  const there = (thread: string) => Promise.race([mail.call('thread', { at: { id: thread } }).then((one) => one.id, (error: unknown) => (error instanceof Trouble && error.status === 404 ? null : thread)), new Promise<string>((go) => setTimeout(go, 4000, thread))]);
  const about = overlay && 'id' in overlay ? [overlay.id] : overlay?.kind === 'labels' ? overlay.chosen ?? [] : [], [thread, ...its] = await Promise.all([spot.thread, ...about].map((one) => one && there(one))), some = its.flatMap((one) => one ?? []);
  if (mail.copy !== copy || mine?.id !== id) return;
  // Somebody was quicker, and has begun something else.
  if (!free()) { letGo(); wants = true; return; }
  const names = Object.keys(forms);
  for (const name of names) {
    const { box } = forms[name]!, label = /^labels name (.*)/s.exec(name)?.[1];
    if (about.length && !some.length && inWindow(name)) why.set(name, 'mail'); else if (box && !mail.mailbox(box)) why.set(name, 'mailbox'); else if (label && !mail.me?.labels.some((one) => one.id === label)) why.set(name, 'label');
  }
  const left = names.filter((name) => !why.has(name)), opens = left.some(inWindow);
  // Whoever has followed a link to a thread stays there, when it is what another page has left. What is said about those that are gone stands over the list.
  if (own || !into.named || into.named !== get().current) backTo({ ...spot, thread: why.size && isPhone() ? null : thread ?? null });
  for (const name of names) given.set(name, forms[name]!);
  void openForms(copy, id, left);
  if (!left.length) return;
  cursor = at; turns++;
  set({ setup, overlay: opens ? { ...overlay!, ...('id' in overlay! ? { id: some[0]! } : some.length ? { chosen: some } : {}) } as Overlay : null });
  toast(`${over ? 'Your sign-in had run out. ' : ''}What you were typing is here.`, { ms: 8000 });
}
/** What has no form to stand in is not thrown away without a word, and stays until they have seen to it: what it was about is gone, or its window was closed before the form was there, for instance while a provider did not answer. */
function lost(): void {
  const { overlay, setup, news } = get();
  if (!mine || looking || !mail.is('in')) return;
  if (said) { if (said.news === news) return; const { names } = said; said = null; if (!news) return seenTo(names); }
  const names = [...given.keys()].filter((name) => why.has(name) || !(inWindow(name) ? overlay : setup));
  if (!names.length || news) return;
  void openForms(mail.copy!, mine.id, [...mine.names].filter((name) => !names.includes(name)));
  const now = { title: 'What you were typing is kept.', text: `${over ? 'Your sign-in had run out, and ' : 'But '}${GONE[why.get(names[0]!) ?? 'other']}.`, copy: names.map((name) => words(given.get(name)!.is)).filter(Boolean).join('\n\n') };
  said = { names, news: now };
  set({ news: now });
}
/** What a person has typed there, in the order of the form. The rest are names that only the page knows. */
const TYPED = ['title', 'name', 'email', 'start', 'end', 'due', 'place', 'domain', 'subject', 'text', 'outside', 'html', 'user', 'host'], INSIDE = ['words', 'when', 'from', 'own', 'half', 'imap', 'smtp'];
function words(is: unknown, all = false): string {
  if (typeof is === 'string') return is.trim();
  const plain = (html: string) => new DOMParser().parseFromString(html.replace(/<br|<\/(div|p|li|tr|h\d)>/gi, '\n$&'), 'text/html').body.textContent!.trim(), at = (name: string) => TYPED.indexOf(name);
  return Object.entries(is ?? {}).sort(([a], [b]) => at(a) - at(b)).flatMap(([name, one]: [string, unknown]) => (typeof one === 'string' ? (all || at(name) >= 0 ? (name === 'html' ? plain(one) : one.trim()) || [] : []) : INSIDE.includes(name) ? words(one, name === 'half') || [] : [])).join('\n');
}

subscribe(() => { lost(); void look(); });
let phase = '';
const follow = () => {
  if (mail.phase === phase) return;
  if (mail.phase === 'signed-out') over = true; else if (phase === 'in') over = false;
  phase = mail.phase;
  if (phase === 'in') { wants = true; void look(); } else letGo();
};
mail.subscribe(follow); follow();
