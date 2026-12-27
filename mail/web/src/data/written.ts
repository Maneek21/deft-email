/** What the person writes, in the store of the browser. It belongs to `Copy`, and comes right after the first list: nobody writes before that. */
import type { Draft } from '../../../shared/types.ts';
import { answer, type Copy, type Put, type Store } from './copy.ts';
import type { Upload } from './uploads.ts';
import { firstOf, hear, newer, nobodys, rev, same, type Writing } from './versions.ts';
import type { Waiting } from './waiting.ts';

/** Thrown away and taken back, they are still these words. */
export const plain = (mark: string): string => mark.replace(/( back)+$/, '');
/**
 * This tab wants to write down what it holds, and something lies there. `saw`: the mark of what this tab last saw there.
 * `own`: nobody else has what it holds. `take`: what lies there is newer, and nothing of this tab is lost by it. `two`: both are words that somebody wrote.
 */
export function meet(there: Writing, mine: Writing, tab: string, saw: string | undefined, own: boolean): { put: Writing } | { take: true } | { two: true } {
  // Thrown away by somebody who had seen these very words. Only what was written since brings it back.
  if (there.thrown !== undefined) return own && there.mark !== mine.mark ? { put: mine } : { take: true };
  if (nobodys(there)) return { put: { ...mine, draft: newer(mine.draft, there.draft) } };
  if (nobodys(mine)) return { take: true };
  // Of two things that the same tab wrote the later one counts. The earlier one can have waited until there was room.
  if (there.unsaved && there.by !== undefined && there.by === mine.by && there.at > mine.at) return { take: true };
  // Thrown away in another tab and taken back there, once or more, they are the words that this one has seen.
  if ((there.by === tab && there.by !== undefined) || (there.mark !== undefined && saw !== undefined && plain(there.mark) === plain(saw))) return { put: { ...mine, draft: newer(mine.draft, there.draft) } };
  if (!there.unsaved) {
    if (rev(there) <= rev(mine)) return { put: mine };
    const now = hear(mine, there.draft!, mine.server);
    return now.draft!.revision === there.draft!.revision ? { put: now } : own ? { two: true } : { take: true };
  }
  if (same(there.body, mine.body) || (own && there.by === mine.by)) return own ? { put: { ...mine, draft: newer(mine.draft, there.draft) } } : { take: true };
  return own ? { two: true } : { take: true };
}
/** Everything that names a draft by the page's own key goes along to its new name. */
async function rename(store: (name: Store) => IDBObjectStore, from: string, to: string) {
  const [waiting, files, writing] = await Promise.all([answer(store('waiting').getAll()) as Promise<Waiting[]>, answer(store('files').getAll()) as Promise<Upload[]>, answer(store('writing').getAll()) as Promise<Writing[]>]);
  for (const one of waiting) if (one.what.is === 'send' && one.what.draft === from) store('waiting').put({ ...one, what: { ...one.what, draft: to } });
  for (const one of files) if (one.draft === from) store('files').put({ ...one, draft: to });
  for (const one of writing) if (one.of === from) store('writing').put({ ...one, of: to });
  store('writing').delete(from);
}
/**
 * Writes down what this tab holds of a draft. `from`: its name until now, when it has got another one. `saw`: what this tab last saw there.
 * `own`: these are its words, or those of a closed tab that nobody else has. `aside`: the name of a second version, for when somebody else's words lie there that this tab has never seen.
 */
export async function keepWriting(c: Copy, one: Writing, tab: string, saw: string | undefined, aside: string, from = one.id, own = one.unsaved && one.by === tab): Promise<Put> {
  const put = await c.words<Put>(['writing', 'waiting', 'files'], async (store) => {
    const all = store('writing'), get = (id: string) => answer(all.get(id)) as Promise<Writing | undefined>, byKey = await answer(all.index('key').get(one.key)) as Writing | undefined;
    // Words that lay there and do not any more are not lost: whoever wrote over them had seen them.
    const fresh = own && (one.mark === undefined || one.mark !== saw || (await get(from))?.mark === one.mark);
    // A draft of its own from now on: its old name goes, unless somebody has written there what this tab has never seen. Thrown away there meanwhile, it stays so.
    let moved = false;
    if (from !== one.id && !one.draft) {
      const old = await get(from);
      if (old?.thrown !== undefined && old.mark === one.mark) return { is: 'gone' };
      if (old && !(old.unsaved && old.by !== tab && old.mark !== saw && old.mark !== one.mark)) { await rename(store, from, one.id); moved = true; }
      from = one.id;
    }
    const there = [from === one.id ? undefined : await get(from), await get(one.id) ?? byKey].filter((x, i, some) => x !== undefined && some.findIndex((y) => y?.id === x.id) === i) as Writing[];
    if (!there.length && !moved && one.unsaved && !own && saw !== undefined) return { is: 'gone' };
    let mine = one, taken = false, other: Writing | null = null;
    for (const row of there) {
      const is = meet(row, mine, tab, saw, fresh && !taken && mine.unsaved);
      if ('put' in is) { mine = is.put; continue; }
      // A thing that another tab throws away goes on its own way.
      if (row.thrown !== undefined) return { is: 'gone' };
      if ('two' in is) { const { draft: _, going: __, ...words } = mine; other = { ...words, id: aside, key: aside, asked: false, draft: null, of: firstOf(row) }; }
      // Those words began before the server had given the draft an id.
      mine = row.draft || !mine.draft ? row : hear(row, mine.draft, row.server); taken = true;
    }
    // The server has given it an id, here or in another tab.
    const id = mine.draft?.id ?? there.find((x) => x.draft)?.id ?? mine.id;
    if (mine.id !== id) mine = { ...mine, id };
    for (const old of new Set([from, one.id, ...there.map((x) => x.id)])) if (old !== id) await rename(store, old, id);
    all.put(mine);
    if (!other) return { is: taken ? 'taken' : 'kept', one: mine };
    all.put(other);
    return { is: 'two', one: mine, other };
  });
  return put ?? { is: 'not' };
}
/** What the server says a draft is now. Nothing that somebody wrote is written over by it. Null: it was thrown away here, or nothing is kept. */
export async function hearWriting(c: Copy, draft: Draft, server: string): Promise<Writing | null> {
  return c.in(['writing', 'waiting', 'files'], 'readwrite', async (store) => {
    const all = store('writing'), old = (await answer(all.get(draft.id)) ?? (draft.key ? await answer(all.index('key').get(draft.key)) : undefined)) as Writing | undefined;
    if (old?.thrown !== undefined) return null;
    const now = hear(old, draft, server);
    if (old && old.id !== now.id) await rename(store, old.id, now.id);
    if (now !== old) all.put(now);
    return now;
  });
}
/** Gone from the server too, or sent: nothing of it stays, unless somebody wrote in it what this tab has never seen, or it left as a mail in another tab that has no answer yet. */
export async function dropWriting(c: Copy, id: string, mark?: string) {
  await c.in(['writing', 'waiting'], 'readwrite', async (store) => {
    const [old, waiting] = await Promise.all([answer(store('writing').get(id)) as Promise<Writing | undefined>, answer(store('waiting').getAll()) as Promise<Waiting[]>]);
    if (old && !(old.unsaved && old.mark !== mark && mark !== undefined) && !waiting.some((one) => one.what.is === 'send' && one.what.draft === id && one.left)) store('writing').delete(id);
  });
}
/** Thrown away, until this moment not for good. Words that this tab has never seen are not its to throw away. */
export async function throwWriting(c: Copy, one: Writing, until: number) { await c.words(['writing'], async (store) => { const old = await answer(store('writing').get(one.id)) as Writing | undefined; if (!old?.unsaved || old.mark === one.mark) store('writing').put({ ...one, thrown: until }); return true; }); }
/** Taken back in time: it takes the place of what lies there as thrown away. `from`: the name it was thrown away with. When there is no room for it that goes at least, or the next page would throw it away for good. */
export async function bringWriting(c: Copy, one: Writing, from: string) {
  const step = (work: (store: (name: Store) => IDBObjectStore) => unknown) => c.words(['writing', 'waiting', 'files'], async (store) => {
    const [old, there] = await Promise.all([from, one.id].map((id) => answer(store('writing').get(id)) as Promise<Writing | undefined>));
    // Somebody goes on with it there, or what was written after the undo was quicker.
    if ([old, there].every((x) => !x || x.thrown !== undefined)) await work(store);
    return true;
  });
  if (await step(async (store) => { if (from !== one.id) await rename(store, from, one.id); store('writing').put(one); }) === null) await step((store) => { store('writing').delete(from); });
}
/** The time is over. False: somebody goes on with it, or another version still needs this draft of the server. `other`: another page threw it away. When its mark is gone, that page has seen to it. */
export async function endWriting(c: Copy, id: string, draft: string | null, other = false): Promise<boolean | null> {
  return c.in(['writing', 'files'], 'readwrite', async (store) => {
    const all = await answer(store('writing').getAll()) as Writing[], mine = all.find((one) => one.id === id);
    if (mine ? mine.thrown === undefined : other) return false;
    for (const one of await answer(store('files').getAll()) as Upload[]) if (one.draft === id) store('files').delete(one.id);
    store('writing').delete(id);
    return !all.some((one) => one.id !== id && draft !== null && one.draft?.id === draft);
  });
}
