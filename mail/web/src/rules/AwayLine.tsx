/** The line over the list that says that a mailbox answers by itself, and how that is ended. */
import { useEffect, useState } from 'react';
import { CalendarClock } from 'lucide-react';
import type { Away, Mailbox } from '../../../shared/types.ts';
import { Trouble } from '../data/client.ts';
import { dismiss, mail, set, toast } from '../lib/store.ts';
import { whenIn } from '../lib/time.ts';
import { back, why } from './do.ts';

/** Whether it is on in this moment. */
export const isOn = ({ away }: Mailbox, now: number): boolean => Boolean(away && (away.from ?? 0) <= now && (away.until === null || away.until > now));
export const until = (away: { until: number | null }) => (away.until === null ? 'until you switch it off' : `until ${whenIn(away.until)}`);
export const write = (box: string, next: Away) => mail.call('setAway', { at: { id: box }, in: next });
let said = 0;
/** What was said of an automatic reply before is not true any more, and neither is its way back. */
export const unsaid = () => dismiss(said);
export const say = (text: string, undo: () => void) => { unsaid(); said = toast(text, { undo }); };
/** Off, with what was set there as the way back. */
export async function off(box: Mailbox): Promise<void> {
  unsaid();
  const { away } = await mail.call('away', { at: { id: box.id } });
  if (!away?.on) return;
  await write(box.id, { ...away, on: false });
  say(`${several() ? `${box.name} does` : 'Your mailbox does'} not answer by itself any more.`, back(() => write(box.id, away)));
}
const several = () => (mail.me?.mailboxes.length ?? 0) > 1;

/** Drawn anew when one of these times comes. */
export function useClock(times: (number | null | undefined)[]): number {
  const [now, setNow] = useState(() => Date.now()), next = Math.min(...times.flatMap((one) => (one && one > now ? [one] : [])));
  useEffect(() => { if (next === Infinity) return; const clock = setTimeout(() => setNow(Date.now()), Math.min(next - Date.now() + 50, 3_600_000)); return () => clearTimeout(clock); }, [next, now]);
  return now;
}
/** Over the list, for as long as it is on. It goes by itself when the last day is over. */
export function AwayLine({ boxes }: { boxes: Mailbox[] }) {
  const now = useClock(boxes.flatMap((one) => [one.away?.from, one.away?.until])), [busy, setBusy] = useState<string | null>(null), on = boxes.filter((one) => isOn(one, now));
  const stop = async (box: Mailbox) => { setBusy(box.id); try { await off(box); } catch (error) { if (error instanceof Trouble && error.code === 'needs-away') set({ overlay: { kind: 'away', box: box.id } }); else toast(why(error)); } finally { setBusy(null); } };
  return <>{on.map((box) => <div key={box.id} className="notice away-line" data-tone="neutral"><CalendarClock size={16} strokeWidth={1.5} aria-hidden="true" /><p>{several() ? <><strong>{box.name}</strong> answers by itself</> : <strong>Your mailbox answers by itself</strong>} {box.away!.until === null ? 'until it is switched off' : until(box.away!)}.</p>
    {box.may === 'manage' && <button type="button" className="btn ghost small" disabled={busy === box.id} aria-busy={busy === box.id} aria-label={`Switch it off, the automatic reply of ${box.name}`} onClick={() => void stop(box)}>Switch it off</button>}</div>)}</>;
}
