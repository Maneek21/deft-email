/**
 * Long work that waits for nothing lets the others have a turn. Whatever goes on side by side for one question shares one of these: with a pause each, their stretches of work would stand in a row.
 * Use: `if (turn.over()) await turn.others();`
 */
export function turns(ms = 10): { over(): boolean; others(): Promise<void> } {
  let began = performance.now(), pause: Promise<void> | null = null;
  const over = () => performance.now() - began > ms;
  // Whoever goes on first after the pause may use up the time again: then the next one waits once more.
  return { over, async others() { while (over()) await (pause ??= new Promise((go) => { setImmediate(() => { pause = null; began = performance.now(); go(); }); })); } };
}
