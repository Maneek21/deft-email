/**
 * Long work that waits for nothing lets the others have a turn. Whatever goes on side by side for one question shares one of these: with a pause each, their stretches of work would stand in a row.
 * After each pause one of them goes on, the one that has waited longest. Use: `if (turn.over()) await turn.others();`
 */
export function turns(ms = 10): { over(): boolean; others(): Promise<void> } {
  let began = performance.now();
  const waiting: (() => void)[] = [], next = () => { began = performance.now(); waiting.shift()!(); if (waiting.length) setImmediate(next); };
  return { over: () => performance.now() - began > ms, others: () => new Promise((go) => { if (waiting.push(go) === 1) setImmediate(next); }) };
}
