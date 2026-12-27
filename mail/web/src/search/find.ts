/** Asks for hits while a person types: a moment after the last letter, one question at a time, and again while a provider is still being asked. */
import { useEffect, useRef, useState } from 'react';
import type { Thread, ThreadRow } from '../../../shared/types.ts';
import { Trouble } from '../data/client.ts';
import { answer as read, type TextKept } from '../data/copy.ts';
import type { Out } from '../data/routes.ts';
import { mail, useMail } from '../lib/store.ts';
import { pieceOf, readTerms, searchHere } from './here.ts';
import { marksOf } from './words.ts';

type Hit = Out<'search'>['hits'][number];
export type Found = {
  /** What these hits answer. While the next question is on its way they stay on the screen. */
  text: string; box: string | null; hits: Hit[]; cursor: string | null; /** So many were read on while scrolling. */ pages: number;
  /** The provider may still find more. `slow`: it was asked for a while and we stopped waiting. */
  more: 'no' | 'asking' | 'slow' | 'away'; /** `away`: it could not be asked. Only what is on this device. */ here: boolean; /** What was typed and could not be looked for in all of it. */ unsure: string[]; problem: Trouble | null;
};
/** So short that the first hits are here within 200 ms of the last letter, over a line that takes 50. */
const PAUSE = 60, AGAIN = [1200, 1800, 2500, 4000, 5000, 5000, 8000, 8000, 10_000, 10_000, 15_000, 15_000];
let last: { who: string; found: Found } | null = null;
const whose = () => mail.me?.person.id ?? '';
/** The texts that lie on this device. They are read once for as long as there is no line. */
let texts: Promise<Map<string, Thread>> | null = null;
mail.onForget(() => { last = null; texts = null; });
const textsHere = () => (texts ??= (async () => new Map((await mail.copy?.in(['threads'], 'readonly', (store) => read(store('threads').getAll()) as Promise<TextKept[]>) ?? []).map((one) => [one.id, one.thread])))());
/** One row for each thread, with the first place where the words were found. */
const once = (hits: Hit[]) => { const seen = new Set<string>(); return hits.filter((one) => !seen.has(one.thread.id) && seen.add(one.thread.id)); };

/** Went to the bin or to spam since it was found. What was found there is not meant. */
const thrown = ({ thread }: Hit, now: ThreadRow | undefined) => now !== undefined && now.places.every((one) => one === 'bin' || one === 'spam') && String(now.places) !== String(thread.places);
/** So it goes from the hits. */
export const deleted = (hit: Hit) => thrown(hit, mail.book.row(hit.thread.id));
/** An answer to what was asked then, without this hit, does not say that it is none any more: it was deleted since, or is just being taken back. */
const older = (hit: Hit, asked: number) => { const { id } = hit.thread, { book } = mail; return deleted(hit) || thrown(hit, book.base.get(id)) || book.toldSince(id, asked); };
/**
 * What was deleted while one looks at the hits is not in a newer answer. It stays among them, unseen, so that taking it back shows it in its place.
 */
function withDeleted({ text, box, hits }: Found, stays: (hit: Hit) => boolean): Hit[] {
  const before = last?.who === whose() && last.found.text === text && last.found.box === box ? last.found.hits : [], all = [...hits];
  before.forEach((hit, n) => { if (!hits.some((one) => one.thread.id === hit.thread.id) && stays(hit)) all.splice(n, 0, hit); });
  return all;
}

export function useSearch(typed: string, box: string | null): { found: Found | null; busy: boolean; next: () => void; again: () => void } {
  const text = typed.trim(), up = useMail((m) => m.line.up), over = useMail((m) => m.searched), hurry = useRef<(() => void) | null>(null), same = (one: Found | undefined) => one?.text === text && one.box === box && !one.here;
  const [found, setFound] = useState<Found | null>(() => (last?.who === whose() && same(last.found) ? last.found : null)), [busy, setBusy] = useState(false), [turn, setTurn] = useState(0), reading = useRef(false);
  /** `asked`: what was said to be gone since then does not come back with an older answer. `stays`: whether a hit that is on the screen and not in this answer is still one. */
  const tell = (one: Found, asked: number, stays = (hit: Hit) => older(hit, asked)) => {
    const hits = withDeleted(one, stays);
    mail.book.show(one.hits.map((hit) => hit.thread), asked);
    const now = { ...one, hits: hits.filter((hit) => mail.book.base.has(hit.thread.id)) };
    last = { who: whose(), found: now };
    mail.changed();
    setFound(now);
  };
  useEffect(() => {
    if (!text) { setFound(null); setBusy(false); return; }
    const stop = new AbortController(), who = whose();
    if (!up) {
      setBusy(true);
      void textsHere().then((kept) => {
        if (stop.signal.aborted || who !== whose()) return;
        const rows = [...mail.book.base.keys()].flatMap((id) => { const row = mail.book.row(id)!; return !box || row.mailbox === box ? [row] : []; }), marks = marksOf(text);
        const { found: all, unsure } = searchHere(readTerms(text, mail.world.now()), { rows, texts: (id) => mail.threads.get(id) ?? kept.get(id), labels: mail.me?.labels ?? [], me: mail.me?.person.id ?? '', team: new Map((mail.me?.mailboxes ?? []).flatMap((one) => (one.shared ? [[one.id, one.people ?? []] as const] : []))), mine: new Set([mail.me?.person.email ?? '', ...(mail.me?.mailboxes ?? []).flatMap((one) => [one.email, ...one.sendAs.map((x) => x.email)])].map((one) => one.toLowerCase())) });
        setFound({ text, box, hits: all.slice(0, 200).map(({ row, message }) => ({ thread: row, message: message?.id ?? '', text: message ? pieceOf(message.text, marks) : row.snippet })), cursor: null, pages: 1, more: 'no', here: true, unsure, problem: null }); setBusy(false);
      });
      return () => stop.abort();
    }
    texts = null;
    let timer: ReturnType<typeof setTimeout>;
    const page = (cursor?: string) => mail.call('search', { in: { q: text, ...(box ? { mailbox: box } : {}), ...(cursor ? { cursor } : {}) }, signal: stop.signal });
    const ask = async (n: number) => {
      try {
        const asked = mail.book.asking(), answer = await page();
        if (stop.signal.aborted || who !== whose()) return;
        const asking = answer.more === 'asking-provider', wait = AGAIN[n], more = answer.more === 'provider-away' ? 'away' : !asking ? 'no' : wait ? 'asking' : 'slow', before = last?.who === who && same(last.found) ? last.found : null;
        const one: Found = { text, box, hits: once(answer.hits), cursor: answer.cursor, pages: 1, more, here: false, unsure: [], problem: null };
        setBusy(false);
        // Pages that were read on stay where they are while the provider is asked. When it is done they are read once more, as what it found can stand in any of them.
        if (before && before.pages > 1) {
          const kept = new Set(before.hits.filter((hit) => older(hit, asked)).map((hit) => hit.thread.id));
          tell({ ...one, hits: once([...answer.hits, ...before.hits.filter((hit) => !kept.has(hit.thread.id))]), cursor: before.cursor, pages: before.pages }, asked);
          // What this first page has just told of its rows is no reason to keep a hit.
          const since = mail.book.asking();
          if (!asking) {
            reading.current = true;
            try {
              const all = [...answer.hits];
              let { cursor } = answer, pages = 1;
              while (cursor && pages < before.pages) { const next = await page(cursor); if (stop.signal.aborted || who !== whose()) return; all.push(...next.hits); ({ cursor } = next); pages++; }
              tell({ ...one, hits: once(all), cursor, pages }, asked, (hit) => kept.has(hit.thread.id) || older(hit, since));
            } finally { reading.current = false; }
          }
        } else tell(one, asked);
        // The server says when the search at the provider is over. The clock is for a page that did not hear it.
        if (asking && wait) { timer = setTimeout(() => void ask(n + 1), wait); hurry.current = () => { hurry.current = null; clearTimeout(timer); void ask(n + 1); }; }
      } catch (error) {
        if (stop.signal.aborted) return;
        if (!(error instanceof Trouble)) throw error;
        setBusy(false);
        // Without a line the other half of this takes over.
        if (!error.silent) setFound({ text, box, hits: [], cursor: null, pages: 1, more: 'no', here: false, unsure: [], problem: error });
      }
    };
    const known = last?.who === who && same(last.found) && !turn ? last.found : null;
    setBusy(!known);
    timer = setTimeout(() => void ask(0), known ? 0 : PAUSE);
    return () => { stop.abort(); clearTimeout(timer); hurry.current = null; };
  }, [text, box, up, turn]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { hurry.current?.(); }, [over]);

  const next = () => {
    const { cursor } = found ?? {};
    if (!cursor || reading.current || !found) return;
    reading.current = true;
    const asked = mail.book.asking();
    let late = false;
    void mail.call('search', { in: { q: found.text, cursor, ...(found.box ? { mailbox: found.box } : {}) } })
      .then((answer) => { if (last?.found.cursor === cursor) tell({ ...last.found, hits: once([...last.found.hits, ...answer.hits]), cursor: answer.cursor, pages: last.found.pages + 1 }, asked); else late = true; }, () => { /* scrolling on asks again */ })
      // The first page was asked for again meanwhile, and the next one begins somewhere else now. The list is drawn once more, and asks for it when its end is in view.
      .finally(() => { reading.current = false; if (late) setFound((one) => one && { ...one }); });
  };
  return { found: text ? found : null, busy, next, again: () => setTurn((n) => n + 1) };
}
