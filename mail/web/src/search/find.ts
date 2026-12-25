/** Asks for hits while a person types: a moment after the last letter, one question at a time, and again while a provider is still being asked. */
import { useEffect, useRef, useState } from 'react';
import type { ThreadRow } from '../../../shared/types.ts';
import { Trouble } from '../data/client.ts';
import type { Out } from '../data/routes.ts';
import { mail, useMail } from '../lib/store.ts';
import { fitsHere } from './words.ts';

type Hit = Out<'search'>['hits'][number];
export type Found = {
  /** What these hits answer. While the next question is on its way they stay on the screen. */
  text: string; box: string | null; hits: Hit[]; cursor: string | null;
  /** The provider may still find more. `slow`: it was asked for a while and we stopped waiting. */
  more: 'no' | 'asking' | 'slow' | 'away'; /** `away`: it could not be asked. Only what is on this device. */ here: boolean; problem: Trouble | null;
};
const PAUSE = 140, AGAIN = [1200, 1800, 2500, 4000, 5000, 5000, 8000, 8000, 10_000, 10_000, 15_000, 15_000];
let last: { who: string; found: Found } | null = null;
const whose = () => mail.me?.person.id ?? '';
mail.onForget(() => { last = null; });
/** One row for each thread, with the first place where the words were found. */
const once = (hits: Hit[]) => { const seen = new Set<string>(); return hits.filter((one) => !seen.has(one.thread.id) && seen.add(one.thread.id)); };

export function useSearch(typed: string, box: string | null): { found: Found | null; busy: boolean; next: () => void; again: () => void } {
  const text = typed.trim(), up = useMail((m) => m.line.up), over = useMail((m) => m.searched), hurry = useRef<(() => void) | null>(null), same = (one: Found | undefined) => one?.text === text && one.box === box && !one.here;
  const [found, setFound] = useState<Found | null>(() => (last?.who === whose() && same(last.found) ? last.found : null)), [busy, setBusy] = useState(false), [turn, setTurn] = useState(0), reading = useRef(false);
  const tell = (one: Found) => { last = { who: whose(), found: one }; mail.book.show(one.hits.map((hit) => hit.thread)); mail.changed(); setFound(one); };
  useEffect(() => {
    if (!text) { setFound(null); setBusy(false); return; }
    if (!up) {
      const rows: ThreadRow[] = [...mail.book.base.values()].filter((row) => (!box || row.mailbox === box) && fitsHere(row, text)).sort((a, b) => b.at - a.at).slice(0, 100);
      setFound({ text, box, hits: rows.map((thread) => ({ thread, message: '', text: thread.snippet })), cursor: null, more: 'no', here: true, problem: null }); setBusy(false);
      return;
    }
    const stop = new AbortController(), who = whose();
    let timer: ReturnType<typeof setTimeout>;
    const ask = async (n: number) => {
      try {
        const answer = await mail.call('search', { in: { q: text, ...(box ? { mailbox: box } : {}) }, signal: stop.signal });
        if (stop.signal.aborted || who !== whose()) return;
        const asking = answer.more === 'asking-provider', wait = AGAIN[n];
        // Pages that were read on stay. What the provider found comes in at the top of its day.
        setBusy(false);
        tell({ text, box, hits: once(answer.hits), cursor: answer.cursor, more: answer.more === 'provider-away' ? 'away' : !asking ? 'no' : wait ? 'asking' : 'slow', here: false, problem: null });
        // The server says when the search at the provider is over. The clock is for a page that did not hear it.
        if (asking && wait) { timer = setTimeout(() => void ask(n + 1), wait); hurry.current = () => { hurry.current = null; clearTimeout(timer); void ask(n + 1); }; }
      } catch (error) {
        if (stop.signal.aborted) return;
        if (!(error instanceof Trouble)) throw error;
        setBusy(false);
        // Without a line the other half of this takes over.
        if (!error.silent) setFound({ text, box, hits: [], cursor: null, more: 'no', here: false, problem: error });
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
    void mail.call('search', { in: { q: found.text, cursor, ...(found.box ? { mailbox: found.box } : {}) } })
      .then((answer) => { if (last?.found.cursor === cursor) tell({ ...last.found, hits: once([...last.found.hits, ...answer.hits]), cursor: answer.cursor }); }, () => { /* scrolling on asks again */ }).finally(() => { reading.current = false; });
  };
  return { found: text ? found : null, busy, next, again: () => setTurn((n) => n + 1) };
}
