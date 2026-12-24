/** Search at the server. Gmail gets the words as they are and uses its own search. Other servers get the plain IMAP search, for the few words with a meaning that people type. */
import type { ImapFlow, SearchObject } from 'imapflow';
import type { Ref } from '../provider.ts';
import { refOf, type Boxes } from './boxes.ts';
import { ifThere } from './fill.ts';
import { openBox } from './lines.ts';
import { find } from './load.ts';
import { pack } from './uids.ts';

const FIELDS = new Set(['from', 'to', 'cc', 'subject', 'before', 'after']);
/** from:ana subject:"the plan" after:2026-01-31 and plain words. All of them must fit. */
export function readQuery(query: string): SearchObject[] {
  const terms: SearchObject[] = [];
  for (const [, field, quoted, plain] of query.matchAll(/(?:(\w+):)?(?:"([^"]*)"|(\S+))/g)) {
    const text = (quoted ?? plain ?? '').trim(), name = field?.toLowerCase() ?? '';
    if (!text) continue;
    if (!FIELDS.has(name)) { terms.push({ text: field ? `${field}:${text}` : text }); continue; }
    if (name === 'before' || name === 'after') {
      const day = new Date(text.replace(/\//g, '-'));
      if (Number.isNaN(day.getTime())) terms.push({ text: `${field}:${text}` }); else terms.push(name === 'before' ? { before: day } : { since: day });
    } else terms.push({ [name]: text });
  }
  return terms;
}

export async function search(line: ImapFlow, boxes: Boxes, query: string, limit: number): Promise<Ref[]> {
  const terms = readQuery(query), hits: { at: number; ref: Ref }[] = [];
  if (!terms.length || limit < 1) return [];
  for (const box of boxes.shown) {
    const open = await ifThere(null, () => openBox(line, box.path));
    if (!open?.exists) continue;
    // One command for each word: a key may stand only once in the library's query. Both lists are of one folder and short.
    let uids: number[] | null = null;
    if (boxes.gmail) uids = await find(line, { gmraw: query });
    else for (const term of terms) { const found = new Set(await find(line, term)); uids = uids ? uids.filter((uid) => found.has(uid)) : [...found]; if (!uids.length) break; }
    const newest = (uids ?? []).sort((a, b) => b - a).slice(0, limit);
    if (!newest.length) continue;
    for await (const row of line.fetch(pack(newest), { uid: true, internalDate: true, flags: true, labels: true }, { uid: true })) {
      if (!row.internalDate || row.flags?.has('\\Deleted') || row.labels?.has('\\Draft')) continue;
      hits.push({ at: new Date(row.internalDate).getTime(), ref: refOf(box.path, open.validity, row.uid) });
    }
  }
  return hits.sort((a, b) => b.at - a.at).slice(0, limit).map((one) => one.ref);
}
