/**
 * Rows are taken onto a place in the menu with the mouse. It does what "Move to", "Label" and "Give to" do. A finger never starts it, for that is how a list is scrolled, and neither does a press that does not move.
 * It works on what is drawn and keeps nothing: `data-to` says where a line of the menu leads, and `data-row` which thread a row is.
 */
import { moveTo, targets } from '../lib/actions.ts';
import { putLabel, toggleLabel } from '../lib/deeds.ts';
import { placeOf } from '../lib/lists.ts';
import { get, isPhone, mail, maySort, set } from '../lib/store.ts';
import { many } from '../lib/text.ts';
import { givable, give, take, takers } from '../team/give.ts';

/** So far the mouse goes before it is more than a press, and so long it rests on something that is folded before that opens. */
const FAR = 6, REST = 450, EDGE = 32;
/** The nearer to the edge the faster it scrolls, and slowly at first: the last line one sees can still be met. */
const pace = (deep: number) => Math.ceil((Math.min(1, deep / EDGE) ** 2) * 12);
type Place = { /** What the card says of it behind the number. */ name: string; /** `at`: where the line stands. */ drop: (at: DOMRect) => void };

/** What a line of the menu does with these threads. Null: it does not take them, or all of them are there already. */
function placeOfRow(to: string, ids: string[]): Place | null {
  const rows = ids.flatMap((id) => mail.book.row(id) ?? []);
  if (to.startsWith('label:')) {
    const id = to.slice(6), one = mail.book.labels.get(id);
    if (!one || rows.some((row) => row.mailbox !== one.mailbox) || rows.every((row) => row.labels.includes(id))) return null;
    return one.kind === 'folder' ? { name: ` to ${one.name}`, drop: () => putLabel(ids, id) } : { name: `, label ${one.name}`, drop: () => { toggleLabel(ids, id, true); set({ selected: new Set() }); } };
  }
  if (to === 'snoozed') return { name: ' to Snoozed', drop: (at) => set({ overlay: { kind: 'snooze', ids, at } }) };
  if (to === 'mine' || to === 'nobody') {
    const me = mail.me?.person.id, some = givable(ids).filter((id) => to === 'nobody' || takers([id]).some((one) => one.id === me));
    if (some.every((id) => mail.book.row(id)?.owner === (to === 'mine' ? me : null))) return null;
    return to === 'mine' ? { name: ' to you', drop: () => take(ids) } : { name: ' to nobody', drop: () => give(ids, null) };
  }
  if ((to !== 'inbox' && to !== 'archive' && to !== 'spam' && to !== 'bin') || rows.every((row) => row.places.includes(to))) return null;
  return { name: ` to ${placeOf(to).name}`, drop: () => moveTo(ids, to) };
}

function begin(ids: string[], start: PointerEvent) {
  const root = document.documentElement, card = document.createElement('div'), on = new AbortController(), heard = { signal: on.signal, capture: true };
  let { clientX: x, clientY: y } = start, over: HTMLElement | null = null, since = 0, frame = 0, unfolded: HTMLElement | null = null, drawer = false;
  const placeAt = (el: HTMLElement | null) => (el?.dataset.to ? placeOfRow(el.dataset.to, ids) : null);
  card.className = 'drag-card'; card.setAttribute('aria-hidden', 'true'); document.body.append(card);
  root.dataset.dragging = ''; document.getSelection()?.removeAllRanges(); root.setPointerCapture(start.pointerId);

  /** Again with each picture: the list and the menu are drawn anew while somebody drags. */
  const draw = () => {
    frame = requestAnimationFrame(draw);
    const under = document.elementFromPoint(x, y), now = under?.closest<HTMLElement>('.nav-row, .title-button') ?? null;
    if (now !== over) { over = now; since = performance.now(); }
    for (const el of document.querySelectorAll<HTMLElement>('.nav-row')) { const takes = placeAt(el) !== null; el.toggleAttribute('data-takes', takes); el.toggleAttribute('data-opens', opens(el)); if (takes || opens(el)) el.removeAttribute('aria-disabled'); else el.setAttribute('aria-disabled', 'true'); }
    for (const el of document.querySelectorAll<HTMLElement>('.nav-row, .title-button')) el.toggleAttribute('data-over', el === over && (placeAt(el) !== null || opens(el)));
    for (const el of document.querySelectorAll<HTMLElement>('.row[data-row]')) el.toggleAttribute('data-taken', ids.includes(el.dataset.row!));
    const place = placeAt(over);
    card.replaceChildren(many(ids.length, 'thread'), ...(place ? [Object.assign(document.createElement('span'), { textContent: place.name })] : []));
    card.style.transform = `translate(${Math.min(x + 14, innerWidth - card.offsetWidth - 8)}px, ${Math.min(y + 12, innerHeight - card.offsetHeight - 8)}px)`;
    // Whoever rests on what is folded opens it. What it opened goes again at the end.
    if (over && opens(over) && performance.now() - since > REST) { if (over.hasAttribute('aria-expanded')) unfolded = over; else drawer = true; over.click(); since = Infinity; }
    const pane = under?.closest<HTMLElement>('.side-scroll, .dialog-body, .drawer');
    for (let el = pane; el; el = el.parentElement) if (el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY)) { const { top, bottom } = el.getBoundingClientRect(), up = EDGE - (y - top), down = EDGE - (bottom - y); if (up > 0 || down > 0) el.scrollTop += up > 0 ? -pace(up) : pace(down); break; }
  };
  const end = (event?: PointerEvent) => {
    const at = event ? document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('.nav-row') ?? null : null, place = placeAt(at), where = at?.getBoundingClientRect();
    on.abort(); cancelAnimationFrame(frame); card.remove(); delete root.dataset.dragging;
    if (root.hasPointerCapture(start.pointerId)) root.releasePointerCapture(start.pointerId);
    for (const name of ['takes', 'opens', 'over', 'taken']) for (const el of document.querySelectorAll(`[data-${name}]`)) el.removeAttribute(`data-${name}`);
    for (const el of document.querySelectorAll('.nav-row[aria-disabled]')) el.removeAttribute('aria-disabled');
    // The browser says that something was pressed. Nothing was.
    const still = (click: MouseEvent) => { click.stopPropagation(); click.preventDefault(); };
    addEventListener('click', still, true); setTimeout(() => removeEventListener('click', still, true), 0);
    if (unfolded?.isConnected && unfolded.getAttribute('aria-expanded') === 'true') setTimeout((el: HTMLElement) => el.click(), 0, unfolded);
    if (drawer && get().overlay?.kind === 'menu') set({ overlay: null });
    if (place) place.drop(where!);
  };
  addEventListener('pointermove', (event) => { ({ clientX: x, clientY: y } = event); }, heard);
  addEventListener('pointerup', end, heard);
  addEventListener('pointercancel', () => end(), heard);
  // Only when the page itself is left: a window that opens takes the keyboard from the row.
  addEventListener('blur', (event) => { if (event.target === window) end(); }, heard);
  addEventListener('keydown', (event) => { if (event.key !== 'Escape') return; event.preventDefault(); event.stopPropagation(); end(); }, heard);
  draw();
}
/** What is folded: the places behind "More", and the whole menu where only its pictures stand or where there is none. */
const opens = (el: HTMLElement) => el.getAttribute('aria-expanded') === 'false' || (el.getAttribute('aria-haspopup') === 'dialog' && !el.closest('[role="dialog"]'));

document.addEventListener('pointerdown', (event) => {
  const main = (event.target as Element).closest?.<HTMLElement>('[data-main]'), id = main?.closest<HTMLElement>('.row[data-row]')?.dataset.row;
  // In a window as narrow as a phone the rows follow the mouse as they follow a finger, and there is no menu beside them.
  if (event.pointerType !== 'mouse' || isPhone() || event.button !== 0 || event.shiftKey || event.ctrlKey || event.metaKey || !id || !mail.book.row(id) || !maySort(id)) return;
  const on = new AbortController(), off = () => on.abort();
  addEventListener('pointermove', (move) => {
    if (Math.hypot(move.clientX - event.clientX, move.clientY - event.clientY) < FAR) return;
    off();
    // One of the chosen rows takes the others along, as far as they may be sorted.
    begin(get().selected.has(id) ? targets().filter((one) => maySort(one)) : [id], move);
  }, { signal: on.signal });
  for (const what of ['pointerup', 'pointercancel', 'blur'] as const) addEventListener(what, off, { signal: on.signal });
});
