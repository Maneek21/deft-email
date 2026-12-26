/** Search at the server. Gmail gets the words as they are and uses its own search. Other servers get the plain IMAP search, for the few words with a meaning that people type. */
import type { ImapFlow, SearchObject } from 'imapflow';
import type { Ref } from '../provider.ts';
import { refOf, stateOf, type Boxes } from './boxes.ts';
import { ifThere } from './fill.ts';
import { openBox } from './lines.ts';
import { find, LOOK, rowsOf, time } from './load.ts';

const FIELDS = new Set(['from', 'to', 'cc', 'subject', 'before', 'after']);
const IS = new Map<string, SearchObject>([['unread', { seen: false }], ['read', { seen: true }], ['starred', { flagged: true }]]);
/** Only Gmail can be asked for these. Elsewhere they are left out, and we do not look for the word itself. */
const NOT_ASKED = new Set(['has', 'in', 'label', 'is']);
/** from:ana subject:"the plan" after:2026-01-31 is:unread, plain words, and a minus before what must not be there. All of them must fit. */
export function readQuery(query: string): SearchObject[] {
  const terms: SearchObject[] = [];
  for (const [, minus, field, quoted, plain] of query.matchAll(/(-?)(?:(\w+):)?(?:"([^"]*)"|(\S+))/g)) {
    const text = (quoted ?? plain ?? '').trim(), name = field?.toLowerCase() ?? '', add = (term: SearchObject) => { terms.push(minus ? { not: term } : term); };
    if (!text) continue;
    const mark = name === 'is' ? IS.get(text.toLowerCase()) : undefined;
    if (mark) { terms.push(minus ? Object.fromEntries(Object.entries(mark).map(([key, on]) => [key, !on])) : mark); continue; }
    if (NOT_ASKED.has(name)) continue;
    if (!FIELDS.has(name)) { add({ text: field ? `${field}:${text}` : text }); continue; }
    if (name === 'before' || name === 'after') {
      const day = new Date(text.replace(/\//g, '-'));
      add(Number.isNaN(day.getTime()) ? { text: `${field}:${text}` } : name === 'before' ? { before: day } : { since: day });
    } else add({ [name]: text });
  }
  return terms;
}

export async function search(line: ImapFlow, boxes: Boxes, query: string, limit: number): Promise<Ref[]> {
  const terms = readQuery(query), hits: { at: number; ref: Ref }[] = [];
  if (!(boxes.gmail ? query.trim() : terms.length) || limit < 1) return [];
  for (const box of boxes.shown) {
    const open = await ifThere(null, () => openBox(line, box.path));
    if (!open?.exists) continue;
    // One command for each word: a key may stand only once in the library's query. Both lists are of one folder and short.
    let uids: number[] | null = null;
    if (boxes.gmail) {
      const drafts = new Set(box.role === 'all' ? await find(line, { gmraw: 'in:draft' }) : []);
      uids = (await find(line, { gmraw: query, deleted: false })).filter((uid) => !drafts.has(uid));
    } else for (const term of terms) { const found = new Set(await find(line, { ...term, deleted: false })); uids = uids ? uids.filter((uid) => found.has(uid)) : [...found]; if (!uids.length) break; }
    const newest = (uids ?? []).sort((a, b) => b - a).slice(0, limit);
    for (const row of (await rowsOf(line, boxes, newest, { ...LOOK, internalDate: true })).values()) if (stateOf(boxes, box, row.flags!, row.labels)) hits.push({ at: time(row), ref: refOf(box.path, open.validity, row.uid) });
  }
  return hits.sort((a, b) => b.at - a.at).slice(0, limit).map((one) => one.ref);
}
