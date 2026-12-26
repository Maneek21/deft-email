/** What each process of ours does before it works with the data: it holds a lock outside the data for as long as it lives, and asks its window whether it may begin. */
import { waitForLock } from './places.ts';

/**
 * A window that was killed cannot answer any more. So a process that was only just begun by it does nothing, and the next start, which waits for this lock, never meets one of them at work.
 * A window from before this rule names no lock and is not asked.
 */
export async function mayBegin(): Promise<void> {
  const lock = process.env.DEFT_EMAIL_LOCK;
  if (!lock) return;
  const gone = new AbortController(), over = () => gone.abort();
  process.once('disconnect', over);
  if (!process.connected) process.exit(1);
  await waitForLock(lock, { signal: gone.signal }).catch(() => process.exit(1));
  await new Promise<void>((done) => {
    const hear = (what: unknown) => { if (what === 'stop') process.exit(0); if (what === 'go') { process.off('message', hear).off('disconnect', over); done(); } };
    process.on('message', hear);
    gone.signal.addEventListener('abort', () => process.exit(1));
    if (gone.signal.aborted) process.exit(1);
    process.send!({ is: 'may-i' }, undefined, undefined, (error: Error | null) => { if (error) process.exit(1); });
  });
}
