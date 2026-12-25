/** The event stream, read with fetch so that it can carry the session. After a cut line it goes on from the last number it saw. */
import type { Event, Numbered } from '../../../shared/events.ts';

/** Takes the stream apart. A block ends with an empty line; `id:` is the number, `data:` the event, or both together as `{ n, event }`. */
export function reader(tell: (one: Numbered) => void): (text: string) => void {
  let rest = '', id = '', data: string[] = [];
  const line = (text: string) => {
    if (text === '') {
      if (data.length) {
        try {
          const said = JSON.parse(data.join('\n')) as Numbered | Event;
          if ('event' in said) tell(said); else tell({ n: Number(id), event: said });
        } catch { /* half a block, or a newer server: the number is not taken, so nothing is lost */ }
      }
      data = [];
    } else if (text.startsWith('id:')) id = text.slice(3).trim();
    else if (text.startsWith('data:')) data.push(text.slice(5).replace(/^ /, ''));
  };
  return (text) => {
    rest += text;
    const lines = rest.split(/\r\n|\n|\r(?!$)/);
    rest = lines.pop()!;
    lines.forEach(line);
  };
}

export type Listen = {
  /** Opens the stream after this number. */
  open: (after: number, signal: AbortSignal) => Promise<Response>;
  /** The number to go on from. */
  after: () => number;
  tell: (one: Numbered) => void;
  /** The stream is open. `again` when it had been cut. */
  opened: (again: boolean) => void;
  /** False: do not try again. */
  cut: (error: unknown) => boolean;
  /** How long to wait before try `n`, from 0. */
  wait?: (n: number) => number;
  /** No sign of life for this long counts as a cut line. */
  silence?: number;
};
export type Listening = { stop: () => void; /** Try now, do not wait. */ now: () => void; /** Whatever is open may be dead: begin again at once, from the last number. */ anew: () => void };

export function listen(how: Listen): Listening {
  const wait = how.wait ?? ((n) => Math.min(15_000, 500 * 2 ** n) * (0.75 + Math.random() / 2)), silence = how.silence ?? 90_000;
  let stopped = false, current = new AbortController(), wake: (() => void) | null = null, hurry = false;
  void (async () => {
    let tries = 0, before = false;
    while (!stopped) {
      current = new AbortController();
      let quiet: ReturnType<typeof setTimeout> | undefined;
      const alive = () => { clearTimeout(quiet); quiet = setTimeout(() => current.abort(new Error('silence')), silence); };
      try {
        alive();
        const answer = await how.open(how.after(), current.signal);
        how.opened(before);
        before = true; tries = 0;
        const take = reader(how.tell), stream = answer.body!.pipeThrough(new TextDecoderStream()).getReader();
        for (;;) { const { done, value } = await stream.read(); if (done || stopped) break; alive(); take(value); }
        if (!stopped && !how.cut(null)) stopped = true;
      } catch (error) { if (!stopped && !how.cut(error)) stopped = true; }
      clearTimeout(quiet);
      if (stopped) return;
      if (hurry) { hurry = false; tries = 0; continue; }
      await new Promise<void>((go) => { const timer = setTimeout(go, wait(tries++)); wake = () => { clearTimeout(timer); go(); }; });
      wake = null;
    }
  })();
  return { stop: () => { stopped = true; current.abort(); wake?.(); }, now: () => wake?.(), anew: () => { if (wake) { wake(); return; } hurry = true; current.abort(new Error('begun again')); } };
}
