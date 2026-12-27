/**
 * The rows and lists the page holds. `base` is what the server said last. What the person pressed and the server has not
 * answered yet lies over it, in order. So a refusal is only this: take the press away, and the row is back.
 */
import type { Group, Label, ThreadRow } from '../../../shared/types.ts';
import type { Out } from './routes.ts';
import { belongs, keyOf, newest, pressed, standsAt, type Before, type Do, type Query, type Seen, type Whose } from './rows.ts';

export type Press = { id: string; do: Do; threads: Seen[] } | { id: string; undo: Record<string, Before> };
export type List = {
  q: Query; ids: Set<string>;
  /** Rows older than this are not known to be complete, and are not shown. */
  until: number; cursor: string | null; total: number; unread: number;
  /** The server has answered. Before that the list is what the local copy holds. */
  read: boolean;
};
type Page = Out<'threads'>;

export class Book {
  readonly base = new Map<string, ThreadRow>();
  readonly lists = new Map<string, List>();
  labels: ReadonlyMap<string, Label> = new Map();
  whose: Whose = { me: '', shared: new Set() };
  /** Goes up with every change, so that a screen knows when to look again. */
  rev = 0;
  private presses: Press[] = [];
  private over = new Map<string, ThreadRow>();
  /** When each row was last told by the server outside a list, counted in steps of `clock`. */
  private told = new Map<string, number>();
  private clock = 0;
  /** When the numbers changed last by what was told, and when each list was last counted. */
  private moved = 0;
  private counted = new Map<string, number>();
  private views = new Map<string, { rev: number; rows: ThreadRow[] }>();

  row(id: string): ThreadRow | undefined { return this.over.get(id) ?? this.base.get(id); }

  private touch() { this.rev++; }
  private lay() {
    const over = new Map<string, ThreadRow>();
    for (const press of this.presses) {
      if ('undo' in press) for (const [id, back] of Object.entries(press.undo)) { const row = over.get(id) ?? this.base.get(id); if (row) { const { muted, waits, asks, ...rest } = { ...row, ...back }; over.set(id, { ...rest, ...(muted ? { muted } : {}), ...(waits ? { waits } : {}), ...(asks ? { asks } : {}) }); } }
      else for (const { id, at } of press.threads) { const row = over.get(id) ?? this.base.get(id); if (row) over.set(id, pressed(row, press.do, at, this.labels)); }
    }
    this.over = over;
    this.touch();
  }
  /** Everything that waits for an answer, oldest first. */
  setPresses(presses: Press[]) { this.presses = presses; this.lay(); }
  setLabels(labels: Label[]) { this.labels = new Map(labels.map((one) => [one.id, one])); this.lay(); }

  /** The server decides what stands in a list. A row that has not moved since stays where the server put it, whatever we would say. */
  private stands(row: ThreadRow, old: ThreadRow | undefined, was: boolean, q: Query): boolean {
    const moved = !old || String(old.places) !== String(row.places) || (q.label && String(old.labels) !== String(row.labels)) || (q.group && old.group !== row.group) || (q.where === 'starred' && old.starred !== row.starred) || old.owner !== row.owner || old.draft !== row.draft || old.sending !== row.sending || old.waits?.back !== row.waits?.back || old.asks?.at !== row.asks?.at;
    return moved || was === belongs(old, q, this.whose) ? belongs(row, q, this.whose) : was;
  }

  /** Rows that this page has fetched by itself: hits of a search, mail beside a thread. The numbers of the server have them already. */
  show(rows: ThreadRow[], asked = this.clock) { this.tell(this.still(rows, asked), [], false); }
  /** Those that nobody has said to be gone since this was asked. */
  still<T extends { id: string }>(rows: T[], asked: number): T[] { return rows.filter(({ id }) => this.base.has(id) || (this.told.get(id) ?? 0) <= asked); }
  /** Whether the server has said something of it since this was asked. */
  toldSince(id: string, asked: number): boolean { return (this.told.get(id) ?? 0) > asked; }
  /** Rows the server told, whoever changed them. A lower version never replaces a newer one. True when a count may be wrong now. */
  tell(rows: ThreadRow[], gone: string[] = [], fresh = true): boolean {
    let unsure = false;
    for (const row of rows) {
      const old = this.base.get(row.id);
      if (old && old.version > row.version) continue;
      this.base.set(row.id, row);
      this.told.set(row.id, ++this.clock);
      for (const list of this.lists.values()) {
        const was = list.ids.has(row.id), before = was || Boolean(old && belongs(old, list.q, this.whose)), now = this.stands(row, old, was, list.q);
        if (now) list.ids.add(row.id); else list.ids.delete(row.id);
        // One that was not known here is new only when an event says so.
        if (!old && !fresh) continue;
        if (now !== before) { if (!old && standsAt(row, list.q) < list.until) unsure = true; else list.total = Math.max(0, list.total + (now ? 1 : -1)); }
        list.unread = Math.max(0, list.unread + Number(now && row.unread) - Number(before && Boolean(old?.unread)));
      }
      if (!old && fresh) unsure = true;
      if (old || fresh) this.moved = this.clock;
    }
    for (const id of gone) {
      const old = this.base.get(id);
      this.told.set(id, ++this.clock); this.moved = this.clock;
      if (!old) { unsure = true; continue; }
      for (const list of this.lists.values()) if (list.ids.delete(id) || belongs(old, list.q, this.whose)) { list.total = Math.max(0, list.total - 1); if (old.unread) list.unread = Math.max(0, list.unread - 1); }
      this.base.delete(id);
    }
    this.lay();
    return unsure;
  }

  /** Rows of the local copy, before the server has answered. */
  recall(rows: ThreadRow[]) {
    for (const row of rows) if (!this.base.has(row.id)) this.base.set(row.id, row);
    for (const list of this.lists.values()) if (!list.read) this.fillFromBase(list);
    this.lay();
  }
  private fillFromBase(list: List) {
    list.ids = new Set(); list.total = 0; list.unread = 0;
    for (const row of this.base.values()) if (belongs(row, list.q, this.whose)) { list.ids.add(row.id); list.total++; if (row.unread) list.unread++; }
  }
  list(q: Query): List {
    const key = keyOf(q);
    let list = this.lists.get(key);
    if (!list) { list = { q, ids: new Set(), until: 0, cursor: null, total: 0, unread: 0, read: false }; this.fillFromBase(list); this.lists.set(key, list); }
    return list;
  }

  /** The moment a page is asked for: what is told after it is newer than the page. */
  asking() { return this.clock; }
  /** One page of a list. As far as it reaches it also says what is no longer there. False when its numbers are older than what was told since. */
  page(q: Query, page: Page, first: boolean, asked: number): boolean {
    const list = this.list(q), here = new Set<string>();
    for (const row of page.threads) {
      const old = this.base.get(row.id);
      here.add(row.id);
      if (old && old.version > row.version) { if (belongs(old, q, this.whose)) list.ids.add(row.id); continue; }
      // Told that it is gone while the page was on its way.
      if (!old && (this.told.get(row.id) ?? 0) > asked) continue;
      this.base.set(row.id, row);
      list.ids.add(row.id);
      // The groups are asked for side by side. A thread that went from one to another meanwhile stands only where the newer answer has it.
      if (q.group) for (const [key, other] of this.lists) if (other.q.group && key !== keyOf(q) && keyOf({ ...q, group: other.q.group }) === key) other.ids.delete(row.id);
    }
    const last = page.threads.at(-1), from = first ? Infinity : list.until, until = page.cursor && last ? standsAt(last, q) : 0;
    for (const id of list.ids) {
      const row = this.base.get(id), at = row ? standsAt(row, q) : 0;
      if (!here.has(id) && at < from && (at > until || !until) && (this.told.get(id) ?? 0) <= asked) list.ids.delete(id);
    }
    const counted = this.counts(q, page, asked, !list.read);
    list.until = until; list.cursor = page.cursor; list.read = true;
    this.lay();
    return counted;
  }
  /** The numbers of an answer, for this list and its sisters. False when they are not taken, because something was told since they were asked for. `anyway`: there are none yet. */
  counts(q: Query, page: Pick<Page, 'total' | 'groups'>, asked = this.clock, anyway = false): boolean {
    const { group: _, ...whole } = q, key = keyOf(page.groups ? whole : q);
    // An answer that was asked for earlier than the last one that counted.
    if ((this.counted.get(key) ?? -1) > asked) return true;
    if (this.moved > asked && !anyway) return false;
    this.counted.set(key, asked);
    if (page.groups) for (const group of Object.keys(page.groups) as Group[]) { const list = this.list({ ...q, group }); list.total = page.groups[group].count; list.unread = page.groups[group].unread; }
    else this.list(q).total = page.total;
    this.touch();
    return this.moved <= asked;
  }

  /** What a list shows, newest first. */
  rows(q: Query): ThreadRow[] {
    const key = keyOf(q), kept = this.views.get(key);
    if (kept?.rev === this.rev) return kept.rows;
    const list = this.list(q), rows: ThreadRow[] = [];
    for (const id of list.ids) { const row = this.row(id); if (row && standsAt(row, q) >= list.until && (!this.over.has(id) || this.stands(row, this.base.get(id), true, q))) rows.push(row); }
    for (const [id, row] of this.over) if (!list.ids.has(id) && standsAt(row, q) >= list.until && belongs(row, q, this.whose)) rows.push(row);
    rows.sort(newest(q));
    // The same rows in the same order stay the same array: nothing is drawn again for a change elsewhere.
    const same = kept && kept.rows.length === rows.length && rows.every((row, i) => row === kept.rows[i]);
    this.views.set(key, { rev: this.rev, rows: same ? kept.rows : rows });
    return same ? kept.rows : rows;
  }
  /** How many there are in all, also those not read yet. */
  total(q: Query): { count: number; unread: number } {
    const list = this.list(q);
    let count = list.total, unread = list.unread;
    for (const [id, row] of this.over) {
      const base = this.base.get(id)!, was = list.ids.has(id) || belongs(base, q, this.whose), now = this.stands(row, base, list.ids.has(id), q);
      count += Number(now) - Number(was); unread += Number(now && row.unread) - Number(was && base.unread);
    }
    return { count: Math.max(0, count), unread: Math.max(0, unread) };
  }

  /** After a gap nobody can fill: the lists start again, the rows stay until the server has answered. */
  forgetLists() { for (const list of this.lists.values()) list.read = false; this.touch(); }
  clear() { this.base.clear(); this.lists.clear(); this.told.clear(); this.counted.clear(); this.views.clear(); this.presses = []; this.over.clear(); this.labels = new Map(); this.touch(); }
}
