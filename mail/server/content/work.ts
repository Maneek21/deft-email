/** What is done with a mail in a thread of its own (see apart.ts), and the loop of that thread. */
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { buildMail, CannotBuild } from './build.ts';
import { decodeBytes } from './charset.ts';
import { withoutTurns } from './ends.ts';
import { cleanReply } from './reply.ts';
import { mailInvite, mailWayOut, originalFiles, readFile, readForQuote, readMail, unreadable } from './read.ts';
import { seenWords, withoutSigns } from './unseen.ts';

/** The words of a text file, without the signs that nobody sees. */
const plain = (bytes: Uint8Array): string => withoutTurns(withoutSigns(decodeBytes(bytes, null))).toWellFormed();

export const JOBS = { read: readMail, head: unreadable, file: readFile, files: originalFiles, invite: mailInvite, out: mailWayOut, quote: readForQuote, build: buildMail, reply: cleanReply, seen: seenWords, plain };
export type Jobs = typeof JOBS;
export type Job = { [K in keyof Jobs]: { name: K; given: Parameters<Jobs[K]> } }[keyof Jobs];
/** `cannot`: words for a person. Without them something broke. */
export type Done = { ok: true; value: unknown } | { ok: false; cannot: { code: string; text: string; fix: string } | null };

/**
 * A copy to send to another thread. Bytes are copied by themselves and once: a piece of a large mail does not take all of it along,
 * and what the giver has stays where it is. The copies are in `moved` and go over without being copied again.
 */
export function packed<T>(value: T, moved: ArrayBuffer[], known = new Map<unknown, unknown>()): T {
  if (value instanceof Uint8Array) {
    let own = known.get(value) as Uint8Array<ArrayBuffer> | undefined;
    if (!own) { known.set(value, own = new Uint8Array(value)); moved.push(own.buffer); }
    return own as T;
  }
  if (Array.isArray(value)) return value.map((one) => packed(one, moved, known)) as T;
  if (value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) return Object.fromEntries(Object.entries(value).map(([name, one]) => [name, packed(one, moved, known)])) as T;
  return value;
}

/** Says that it is ready, and then does one job after the other. */
export function work(jobs: Jobs): void {
  parentPort!.on('message', async ({ name, given }: Job) => {
    let done: Done;
    const moved: ArrayBuffer[] = [];
    try { done = { ok: true, value: packed(await (jobs[name] as (...given: unknown[]) => unknown)(...given), moved) }; }
    catch (error) { done = { ok: false, cannot: error instanceof CannotBuild ? { code: error.code, text: error.text, fix: error.fix } : null }; }
    parentPort!.postMessage(done, moved);
  });
  parentPort!.postMessage('ready');
}

if (!isMainThread && workerData?.job === 'mail') work(JOBS);
