/**
 * Mail is read and built apart from the server, in a thread of its own. Nobody can stop a pattern from the thread it runs in, and a mail can hold
 * things nobody thought of. So each job has some seconds, counted from its start. Then its thread is ended and the next job gets a fresh one.
 */
import { Worker } from 'node:worker_threads';
import type { Attachment } from '../../shared/types.ts';
import type { RemoteMessage } from '../providers/provider.ts';
import type { ReadMail as KeptMail } from '../store/mailbox.ts';
import { CannotBuild, type BuiltMail, type MailToBuild } from './build.ts';
import type { ReadInvite } from './invite.ts';
import { keptOf } from './kept.ts';
import { LIMITS } from './limits.ts';
import { unreadable, type QuoteSource, type ReadMail, type ReadOptions } from './read.ts';
import type { SeenWords } from './unseen.ts';
import type { WayOut } from './unsubscribe.ts';
import { packed, type Done, type Job, type Jobs } from './work.ts';

type Waiting = { job: Job; ms: number; /** Its last reading was stopped. */ doubtful: boolean; done: (value: unknown) => void; fail: (error: Error) => void };
type Thread = { worker: Worker; /** What it works on. */ now: Waiting | null; timer: NodeJS.Timeout | undefined };

export class Threads {
  private readonly file: URL; private readonly job: string; private readonly memory: number;
  private readonly line: Waiting[] = [];
  private idle: Thread[] = [];
  private busy = 0;
  /** One of the threads reads a mail whose last reading was stopped. */
  private doubting = false;
  readonly ms: number; readonly headMs: number;
  /** Only tests give their own. */
  constructor({ file = new URL(import.meta.url.endsWith('.ts') ? './work.ts' : './work.js', import.meta.url), job = 'mail', ms = LIMITS.workMs, headMs = LIMITS.workHeadMs, memory = LIMITS.workMemory }: { file?: URL; job?: string; ms?: number; headMs?: number; memory?: number } = {}) {
    this.file = file; this.job = job; this.ms = ms; this.headMs = headMs; this.memory = memory;
  }

  /** `doubtful`: it was stopped before, and may take all its time again. Such jobs go one after the other, so there is always a thread for the others. */
  do<K extends keyof Jobs>(name: K, given: Parameters<Jobs[K]>, ms = this.ms, doubtful = false): Promise<Awaited<ReturnType<Jobs[K]>>> {
    return new Promise((done, fail) => { this.line.push({ job: { name, given } as Job, ms, doubtful, done: done as Waiting['done'], fail }); this.next(); });
  }

  private next(): void {
    while (this.busy < LIMITS.workers) {
      const at = this.line.findIndex((one) => !one.doubtful || !this.doubting);
      if (at === -1) return;
      const [job] = this.line.splice(at, 1) as [Waiting], known = this.idle.pop();
      let one: Thread;
      // The computer can refuse one more thread. Then this job has failed, and its place is free for the next.
      try { one = known ?? this.fresh(); } catch { job.fail(new Error('stopped')); continue; }
      this.busy++;
      this.doubting ||= job.doubtful;
      one.now = job;
      // A thread with nothing to do does not keep the server from ending.
      one.worker.ref();
      if (known) this.begin(one);
    }
  }
  private fresh(): Thread {
    const one: Thread = { worker: new Worker(this.file, { workerData: { job: this.job }, resourceLimits: { maxOldGenerationSizeMb: this.memory } }), now: null, timer: undefined };
    one.worker.on('message', (said: 'ready' | Done) => { if (said === 'ready') this.begin(one); else this.over(one, said); })
      .on('error', () => this.over(one, null)).on('exit', () => { this.idle = this.idle.filter((other) => other !== one); this.over(one, null); });
    return one;
  }
  private begin(one: Thread): void {
    const moved: ArrayBuffer[] = [];
    one.timer = setTimeout(() => this.over(one, null), one.now!.ms);
    try { one.worker.postMessage(packed(one.now!.job, moved), moved); } catch { this.over(one, null); }
  }
  /** The end of a job. Without an answer its thread is ended too. */
  private over(one: Thread, said: Done | null): void {
    const { now } = one;
    if (!now) return;
    one.now = null; clearTimeout(one.timer);
    if (said) { one.worker.unref(); this.idle.push(one); } else void one.worker.terminate();
    this.busy--;
    if (now.doubtful) this.doubting = false;
    if (said?.ok) now.done(said.value); else now.fail(said?.cannot ? new CannotBuild(said.cannot.code, said.cannot.text, said.cannot.fix) : new Error('stopped'));
    this.next();
  }
}
/** The threads of this server. */
export const threads = { own: new Threads() };

const cannotRead = () => new CannotBuild('cannot-read', 'This mail could not be read.', 'Save the original to see what is in it.');
/** What is wrong is said in words. Everything else that stops a job looks the same to a person. */
const orSay = <T>(work: Promise<T>, error: () => CannotBuild): Promise<T> => work.catch((why: unknown) => { throw why instanceof CannotBuild ? why : error(); });
const buffer = (bytes: Uint8Array): Buffer => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** Like `readMail`. When the reading was stopped there is what its head says, and `unread` says why there is no text. It never fails. */
export function readMailApart(raw: Uint8Array, options: ReadOptions = {}): Promise<ReadMail> {
  const { own } = threads;
  return own.do('read', [raw, options]).catch(() => own.do('head', [raw, options], own.headMs)).catch(() => unreadable(null));
}
/** The same for whoever must have the words of a mail: it fails with `CannotBuild` when there are none to be had. */
export const readWholeApart = (raw: Uint8Array, options: ReadOptions = {}): Promise<ReadMail> => orSay(threads.own.do('read', [raw, options]), cannotRead);
/** Like `readForStore`, and like `readMailApart`: it never fails. */
export const readForStoreApart = async (remote: Pick<RemoteMessage, 'raw' | 'headers'>, options: ReadOptions = {}): Promise<KeptMail> =>
  keptOf(await readMailApart(remote.raw ?? remote.headers ?? new Uint8Array(), options), remote);
/** A mail that is here already, once more. Null when the reading was stopped. `doubtful`: the last one was stopped too. */
export const readAnewApart = (raw: Uint8Array, options: ReadOptions, doubtful: boolean): Promise<KeptMail | null> => threads.own.do('read', [raw, options], threads.own.ms, doubtful).then((read) => keptOf(read, { raw }), () => null);
/** Like `buildMail`. It fails with `CannotBuild` only. */
export async function buildMailApart(mail: MailToBuild): Promise<BuiltMail> {
  const built = await orSay(threads.own.do('build', [mail]), () => new CannotBuild('cannot-build', 'This mail could not be made ready to send.', 'Make it shorter or take a file out, then send it again.'));
  return { ...built, wire: buffer(built.wire), copy: buffer(built.copy) };
}
/** Like `readFile`, and like the ones below: fails with `CannotBuild` when the mail cannot be read. */
export async function readFileApart(raw: Uint8Array, id: string): Promise<{ name: string; type: string; bytes: Buffer } | null> {
  const file = await orSay(threads.own.do('file', [raw, id]), cannotRead);
  return file && { ...file, bytes: buffer(file.bytes) };
}
export const originalFilesApart = (raw: Uint8Array): Promise<Attachment[]> => orSay(threads.own.do('files', [raw]), cannotRead);
export const mailInviteApart = (raw: Uint8Array, options: ReadOptions = {}): Promise<ReadInvite | null> => orSay(threads.own.do('invite', [raw, options]), cannotRead);
export const mailWayOutApart = (raw: Uint8Array): Promise<WayOut | null> => orSay(threads.own.do('out', [raw]), cannotRead);
export const readForQuoteApart = (raw: Uint8Array): Promise<QuoteSource> => orSay(threads.own.do('quote', [raw]), cannotRead);
/** Like `cleanReply`: the words of a saved reply, or nothing when nobody would see any. */
export const cleanReplyApart = (html: string): Promise<string> => orSay(threads.own.do('reply', [html]), () => new CannotBuild('cannot-read', 'This reply could not be read.', 'Write it once more, with less in it.'));
/** Like `seenWords`: the words of a mail that a person sees, for whoever has no eyes. One after the other, so that there is always a thread for mail that comes in. */
export const plainWordsApart = (bytes: Uint8Array): Promise<string> => orSay(threads.own.do('plain', [bytes]), cannotRead);
export const seenWordsApart = (html: string, ms?: number): Promise<SeenWords> => orSay(threads.own.do('seen', ms === undefined ? [html] : [html, ms], undefined, true), cannotRead);
