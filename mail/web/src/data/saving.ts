/**
 * What a draft needs the server for: saving it, throwing it away for good, and finding its place again after a restore. It belongs to `Drafts` and works on its fields;
 * it is a file of its own because the first picture does not need it.
 */
import type { Draft } from '../../../shared/types.ts';
import { Trouble } from './client.ts';
import { HAS_GONE, MAY_HAVE_GONE, type Drafts } from './drafts.ts';
import { bodyOf, filesNow, hear, same, type Writing } from './versions.ts';
import { plain } from './written.ts';

/** Always the same key out of the same text, so that two tabs that begin the same draft anew begin one. */
function keyFrom(text: string): string {
  const part = (seed: number) => { let n = seed; for (let i = 0; i < text.length; i++) n = Math.imul(n ^ text.charCodeAt(i), 0x01000193) ^ (n >>> 13); return (n >>> 0).toString(16).padStart(8, '0'); };
  const all = [0x811c9dc5, 0x2f0b4c47, 0x5bd1e995, 0x1b873593].map(part).join('');
  return `${all.slice(0, 8)}-${all.slice(8, 12)}-4${all.slice(13, 16)}-a${all.slice(17, 20)}-${all.slice(20)}`;
}

export async function saveNow(d: Drafts, id: string): Promise<'saved' | 'two' | 'gone'> {
  const { life } = d;
  let two = false, parted = d.partings.length;
  /** Where the words are now that this save is about. */
  const here = () => { for (const [from, to] of d.partings.slice(parted)) if (from === d.all.now(id)) { id = to; two = true; } parted = d.partings.length; return d.all.get(id); };
  d.notSoon(id);
  for (;;) {
    // What was written lies in the store first: only then it is known whether another tab has written in it too.
    await d.keeping.get(d.all.now(id));
    if (life !== d.life) return 'gone';
    let one = here();
    if (!one) return 'gone';
    if (!one.unsaved) return two ? 'two' : 'saved';
    // A save that left and has no answer comes again as it was, before anything that was written since.
    const going = one.going ?? { body: one.body, revision: one.draft?.revision ?? 0, at: one.at };
    if (!one.going) { await d.put({ ...one, asked: true, going }); if (life !== d.life) return 'gone'; one = here(); if (!one) return 'gone'; if (one.going?.at !== going.at) continue; }
    const { key, server } = one, known = one.draft;
    let draft: Draft, also: Draft | null = null;
    try {
      if (going.revision) ({ draft, also } = await d.host.call('saveDraft', { at: { id: known!.id }, in: { ...going.body, revision: going.revision }, server }));
      else { const first = one.of === undefined ? undefined : d.all.get(one.of)?.draft?.id; draft = await d.host.call('newDraft', { in: { ...going.body, key, ...(first ? { versionOf: first } : {}) }, server }); }
    } catch (error) {
      const still = here();
      if (!(error instanceof Trouble)) throw error;
      if (error.code === 'deft-away') d.host.away(true);
      if (!error.silent) { d.troubled.add(d.all.now(id)); d.host.changed(); }
      if (error.passing || error.status === 401 || error.code === 'refused' || error.code === 'server-restored') throw error;
      // Deleted or sent somewhere else: what is written here stays, as a draft of its own.
      if (still && (error.code === 'gone-out' || (going.revision && error.status === 404))) { id = anew(d, still, error.code === 'gone-out' || d.host.went(known!.id) ? HAS_GONE : still.mayHaveGone); continue; }
      if (still?.going) void d.put({ ...still, going: undefined });
      d.host.say(`Your draft is not saved. ${error.text}`, error.fix);
      throw error;
    }
    d.host.away(false);
    const saved = (now: Writing): Writing => {
      if (going.revision || (draft.revision === 1 && same(going.body, draft, false))) return { ...now, id: draft.id, asked: true, draft, going: undefined, unsaved: now.at !== going.at, body: { ...now.body, files: filesNow(going.body.files ?? [], draft.files, now.body.files ?? []) } };
      // The answer to the first save was lost, and the draft has gone on since. The words here began with its first revision.
      // Or another tab was quicker to save the same draft for the first time.
      const next = { ...hear({ ...now, draft: null, going, unsaved: true }, draft, server), going: undefined };
      return next.draft!.revision === draft.revision && now.at === going.at ? { ...next, unsaved: !same(next.body, draft) } : next;
    };
    const now = here();
    if (!now) {
      // Thrown away meanwhile. It can still come back, and then it knows its draft.
      const thrown = [...d.thrown.values()].find((x) => x.one.key === key);
      if (thrown) { thrown.one = saved(thrown.one); d.leaving.add(draft.id); }
      return 'gone';
    }
    // The server came back from a backup meanwhile. The writing has a new key now and is saved again under it.
    if (now.key !== key) return two ? 'two' : 'saved';
    d.troubled.delete(now.id);
    const next = saved(now);
    if (draft.versionOf) next.of = undefined;
    // Its thread may have become one with another meanwhile. The server knows its name.
    if (now.body.thread && now.body.thread === going.body.thread) next.body = { ...next.body, thread: draft.thread };
    next.mayHaveGone = now.mayHaveGone ?? draft.mayHaveGone;
    const late = d.news.get(draft.id);
    d.news.delete(draft.id);
    void d.put(next, now.id);
    if (late && late.revision > draft.revision) d.told(late);
    if (also) {
      two = true;
      // The copy that the server made when somebody else saved over what was here: these words go on from it, so it is no version of its own.
      for (const one of d.twins(draft.id)) if (known && one.draft && one.draft.id !== also.id && !one.unsaved && same(one.body, known)) void remove(d, one);
      d.told(also);
      if (d.twins(draft.id).length) d.host.say('This draft was also changed somewhere else. Both are kept in Drafts.', 'Choose one, then send it.', draft.id);
    }
  }
}
/** Goes on as a draft of its own, with a new key. Every page makes the same one out of the same revision. Of one that no server ever had there can be other words in every tab, and each of them goes on by itself. */
function fresh(d: Drafts, one: Writing, mayHaveGone: string | null, from?: string | null): Writing {
  const key = keyFrom(`${one.key} ${one.draft ? `${one.draft.id} ${one.draft.revision}` : plain(one.mark ?? '')} ${d.host.server()}`);
  // The words that every page knows under this key go there first, and what is typed on after them. So the server sees it when two have typed in the same draft, and keeps both.
  const going = { body: one.draft ? bodyOf(one.draft) : one.body, revision: 0, at: one.unsaved && one.draft ? 0 : one.at };
  // The first revision is the same on every server, whichever backup it came from.
  const before = one.draft && (one.server === from ? one.draft.revision : Math.min(one.draft.revision, 1));
  return { ...one, id: key, key, asked: true, draft: null, author: one.draft?.writtenBy ?? one.author, before: before ?? undefined, going, unsaved: true, by: one.unsaved ? one.by : undefined, server: d.host.server(), mayHaveGone };
}
function anew(d: Drafts, one: Writing, mayHaveGone: string | null, from?: string | null): string {
  const now = fresh(d, one, mayHaveGone, from);
  // Nobody wrote it just now, so it takes no place that was seen before.
  if (!one.unsaved) d.saw.delete(one.id);
  void d.put(now, one.id);
  return now.id;
}
/** The same words lie in another draft too. */
export async function remove(d: Drafts, one: Writing) { d.leaving.add(one.draft!.id); d.forget(one.id); try { await d.host.call('dropDraft', { at: { id: one.draft!.id }, server: d.host.server() }); } catch { /* it is shown again with the next list */ } d.leaving.delete(one.draft!.id); }

export async function end(d: Drafts, id: string): Promise<void> {
  const { life } = d, thrown = d.thrown.get(id), over = () => life !== d.life || d.thrown.get(id) !== thrown;
  if (!thrown) return;
  clearTimeout(thrown.timer);
  // A save under way brings the id. Without it nothing could be deleted.
  await d.saving.get(id)?.catch(() => {});
  if (over()) return;
  const first = thrown.one.draft?.versionOf ?? thrown.one.draft?.id ?? id;
  // Another version that only this device has took files of this one along. The server must have it first.
  for (const one of [...d.all.values()]) if (!one.draft && one.of === first && one.body.files?.length) await d.save(one.id).catch(() => {});
  if (over()) return;
  const { one } = thrown, draft = one.draft?.id ?? null, may = await d.host.end(id, draft, thrown.other);
  if (over()) return;
  d.thrown.delete(id);
  // Looked at only now: somebody can go on with it in another tab, or another version still names this draft of the server.
  if (may === false || (draft && d.byDraft(draft))) { d.leaving.delete(one.key); if (draft) d.leaving.delete(draft); d.host.rest(id, false); d.host.look(); return; }
  if (!draft) { d.host.forget(id, undefined); if (!one.asked) d.leaving.delete(one.key); return; }
  try { await d.host.call('dropDraft', { at: { id: draft }, server: d.host.server() }); d.host.forget(id, undefined); }
  catch (error) {
    if (!(error instanceof Trouble)) throw error;
    if (!error.passing) { d.host.forget(id, undefined); d.leaving.delete(draft); d.leaving.delete(one.key); return; }
    d.thrown.set(id, thrown);
    d.bring(id);
    d.host.say('The draft is still there. Email could not be reached.', 'Delete it again when Email can be reached.');
    return;
  }
  d.leaving.delete(draft); d.leaving.delete(one.key);
}
/**
 * The server came back from a backup, with these drafts. What is written here and is not in them is kept as a new draft that warns, also when they have the same draft with the words it had before.
 * `waited`: drafts whose sending was still waiting here. `open`: the tabs that are open; each sees to its own words. `from`: the server that the backup was made on. Gives back how many were kept.
 */
export function restored(d: Drafts, waited: ReadonlySet<string>, drafts: Draft[], open: ReadonlySet<string> | null, from: string | null): number {
  const there = new Map(drafts.map((one) => [one.id, one])), names = new Set([...waited].map((id) => d.all.now(id)));
  /** This server has these words, or some that were written after them. A higher number alone does not say so: what the backup lacks was saved before somebody went on from an older form. */
  const has = (one: Writing, mine: Draft) => { const theirs = there.get(mine.id); return theirs !== undefined && (same(mine, theirs) || (one.server === from && theirs.revision > mine.revision && mine.revision <= (theirs.restored ?? 0))); };
  let kept = 0;
  // A save that is still on its way was meant for the server as it was. Nothing waits for it.
  d.saving.clear(); d.news.clear();
  for (const one of [...d.all.values()]) {
    // Begun anew here or in another tab.
    if (one.server === d.host.server()) continue;
    if (one.unsaved && one.by !== undefined && one.by !== d.host.tab && open?.has(one.by)) { d.leave(one.id); continue; }
    if (!one.unsaved && !names.has(one.id) && one.draft && has(one, one.draft)) { d.forget(one.id); continue; }
    kept++;
    anew(d, one, MAY_HAVE_GONE, from);
  }
  // Thrown away a moment ago: when it is undone it goes to this server anew, too.
  for (const thrown of d.thrown.values()) {
    const { one } = thrown, server = d.host.server(), theirs = one.draft ? there.get(one.draft.id) : undefined;
    if (one.server === server || (!one.unsaved && !one.draft)) continue;
    if (!one.unsaved && has(one, one.draft!)) { thrown.one = hear(undefined, theirs!, server); continue; }
    const now = fresh(d, one, MAY_HAVE_GONE, from);
    thrown.one = theirs ? hear(now, theirs, server) : now;
    d.leaving.delete(one.key); d.leaving.add(now.key);
  }
  drafts.forEach((one) => d.told(one));
  return kept;
}
