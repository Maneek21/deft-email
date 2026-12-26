/**
 * The lines to the IMAP server: at most three for one mailbox. One for what the person does, one for filling and comparing, one that waits for news.
 * Work on a line goes one after another. A line that broke is opened again for the next piece of work.
 */
import { ImapFlow, type MailboxObject } from 'imapflow';
import { addressesOf, target, within, type Net, type Server } from './net.ts';
import { share, Suspects } from './suspects.ts';
import { inWords, refused, Trouble } from './words.ts';

export type Imap = { server: Server; user: string; password: string; net: Net; /** For tests: how long a silent server is waited for. */ silenceMs?: number };
export type Lane = 'front' | 'back';

/** What the server said when it refused something, or which marks a folder does not keep. The library writes it to its log and answers only `false`. */
type No = { responseStatus?: string; responseText?: string; serverResponseCode?: string; response?: unknown; dropped?: string[] };
const refusals = new WeakMap<ImapFlow, No>();

export async function openLine(imap: Imap, signal: AbortSignal, options: { silenceMs?: number; renewMs?: number } = {}): Promise<ImapFlow> {
  const { server } = imap, addresses = await addressesOf(server.host, imap.net, signal);
  for (const [i, address] of addresses.entries()) {
    const to = target(server, address, imap.net);
    let line!: ImapFlow, opening = true, named = false;
    line = new ImapFlow({
      ...to, ...(to.secure ? {} : { doSTARTTLS: true }), auth: { user: imap.user, pass: imap.password }, qresync: true, disableAutoIdle: true, disableCompression: true, disableIMAP4rev2: true,
      clientInfo: { name: 'Deft Email', version: false, os: false, vendor: false, 'support-url': false }, connectionTimeout: 20_000, greetingTimeout: 20_000,
      socketTimeout: options.silenceMs ?? imap.silenceMs ?? 120_000, maxLiteralSize: 256 * 1024 * 1024, maxResponseSize: 260 * 1024 * 1024, ...(options.renewMs ? { maxIdleTime: options.renewMs } : {}),
      // Until the line is open we listen to what the server says to ENABLE.
      logger: { debug: (entry: { src?: string; msg?: string }) => { if (entry?.src === 's' && /^\* ENABLED\b.*\bQRESYNC\b/i.test(entry.msg ?? '')) named = true; }, info() {}, warn: (entry: { err?: No; dropped?: string[] }) => { if (entry?.err) refusals.set(line, entry.err); else if (entry?.dropped) refusals.set(line, { dropped: entry.dropped }); }, error() {}, isLevelEnabled: (level: string) => level === 'warn' || (opening && level === 'debug') } as never,
    });
    line.on('error', () => {}); // the work that was running is told, that is enough
    try {
      await within(60_000, line.connect(), signal, () => line.close());
      if (!line.secureConnection || !line.tls || line.tls.authorized !== true) throw Object.assign(new Error('no TLS'), { tlsFailed: true });
      opening = false;
      // The library believes in it also when the server only says OK. Then nobody would tell us what is gone, so we look ourselves.
      if (!named) line.enabled.delete('QRESYNC');
      return line;
    } catch (error) {
      line.close();
      signal.throwIfAborted();
      const words = inWords(error, 'imap', server.host);
      if (words instanceof Trouble && words.code === 'not-reached' && i < addresses.length - 1) continue;
      throw words;
    }
  }
  throw new Trouble('not-reached', `${server.host} does not answer.`, 'It is tried again by itself.');
}

/** The socket dies a moment before the library says that the line is closed. In that moment every command fails, and it is not the server that refuses. */
export const alive = (line: ImapFlow) => line.usable && !line.isClosed && (line as { socket?: { destroyed?: boolean } | false }).socket !== false && !(line as { socket?: { destroyed?: boolean } }).socket?.destroyed;

export class Lines {
  readonly #imap: Imap;
  readonly #stop = new AbortController();
  readonly #lanes: Record<Lane, { line: ImapFlow | null; last: Promise<unknown>; usedAt: number }> = {
    front: { line: null, last: Promise.resolve(), usedAt: 0 }, back: { line: null, last: Promise.resolve(), usedAt: 0 },
  };
  /** What was asked for when a line broke, for all lines of this mailbox. */
  readonly suspects = new Suspects();
  /** Called with each new line, before its first work. */
  onOpen: (line: ImapFlow) => void = () => {};
  constructor(imap: Imap) { this.#imap = imap; }

  /**
   * Does one piece of work on a lane. When a line that was opened earlier turns out to be dead, the work is done again on a new one. So it is when a line broke while messages
   * were asked for: the next try asks in another way, and finds the one the server cannot read. And when a folder does not open: Dovecot can keep it shut for one line for as long as it is asked, and opens it on a new one.
   * That is only for work that may be done twice (`again`). For the rest the line is tried first. The work hears whether its line is a new one (`fresh`).
   */
  async use<T>(lane: Lane, signal: AbortSignal, work: (line: ImapFlow, fresh: boolean) => Promise<T>, again = true): Promise<T> {
    const place = this.#lanes[lane], stop = AbortSignal.any([signal, this.#stop.signal]);
    const turn = place.last.then(async () => {
      const began = Date.now();
      for (let round = 0; ; round++) {
        stop.throwIfAborted();
        const used = place.line && alive(place.line) ? place.line : null;
        if (used && !again && Date.now() - place.usedAt > 5000) await within(10_000, used.noop(), stop).catch(() => used.close());
        const old = used && alive(used);
        const line = old ? used : place.line = await openLine(this.#imap, stop);
        if (!old) { share(line, this.suspects); this.onOpen(line); }
        try {
          return await untilStopped(line, stop, work(line, !old));
        } catch (error) {
          stop.throwIfAborted();
          const words = inWords(error, 'imap', this.#imap.server.host), broken = !alive(line) || (words instanceof Trouble && ['line', 'not-reached'].includes(words.code)) || (old && words instanceof Shut && !words.certain);
          if (broken) line.close();
          const learned = broken && this.suspects.broke(line);
          if (again && ((broken && old && round === 0) || (learned && round < 12 && Date.now() - began < 60_000))) continue;
          throw words;
        } finally { place.usedAt = Date.now(); }
      }
    });
    place.last = turn.catch(() => {});
    // Whoever stops waiting is told at once, also when the turn has not come yet.
    return within(0, turn, stop);
  }

  /** Forgets the open line of a lane, so that the next work signs in again. */
  async fresh(lane: Lane): Promise<void> {
    const place = this.#lanes[lane];
    await (place.last = place.last.then(() => { place.line?.close(); place.line = null; }));
  }

  /** The line that waits for news. It belongs to the caller. */
  async listen(signal: AbortSignal, renewMs: number): Promise<ImapFlow> {
    return openLine(this.#imap, AbortSignal.any([signal, this.#stop.signal]), { renewMs, silenceMs: this.#imap.silenceMs ?? 10 * 60_000 });
  }
  get closed(): AbortSignal { return this.#stop.signal; }

  async close(): Promise<void> {
    const lines = Object.values(this.#lanes).map((one) => one.line).filter((one) => one !== null && alive(one)) as ImapFlow[];
    this.#stop.abort(new Trouble('closed', 'This mailbox was closed.', 'Nothing to do.'));
    await Promise.all(lines.map((line) => within(2000, line.logout()).catch(() => {}).finally(() => line.close())));
  }
}

/** When nobody waits any more the line is closed: that is the only way to stop a server in the middle of an answer. */
async function untilStopped<T>(line: ImapFlow, signal: AbortSignal, work: Promise<T>): Promise<T> {
  let stopped!: () => void;
  const stop = new Promise<never>((_, reject) => { stopped = () => { line.close(); reject(signal.reason); }; });
  signal.addEventListener('abort', stopped, { once: true });
  try { return await Promise.race([work, stop]); } finally { signal.removeEventListener('abort', stopped); work.catch(() => {}); }
}

/**
 * Does one thing on a line. The library says `false` when the server said no, when the line broke, and when it did not even ask, because the folder does not keep such a mark.
 * This tells them apart. A no goes through our words, so a server that is only busy is a SlowDown.
 */
export async function sure<T>(line: ImapFlow, work: () => Promise<T | false | undefined>): Promise<T> {
  refusals.delete(line); // what was said to something else before
  const answer = await work(), said = refusals.get(line);
  // One no the library takes for a yes, because for a FETCH it is one: that some of the messages are gone. Then a server has moved, copied and marked nothing at all.
  const nothing = said?.responseStatus === 'NO' && /no longer exist/i.test(said.responseText ?? '');
  if (answer !== false && answer !== undefined && !nothing) return answer;
  if (!alive(line) || (said && !said.dropped && said.responseStatus !== 'NO' && said.responseStatus !== 'BAD')) throw Object.assign(new Error('the line broke'), { code: 'NoConnection' });
  if (said?.dropped) throw new Trouble('not-kept', `This folder does not keep ${said.dropped.includes('\\Flagged') ? 'stars' : 'this mark'}.`, 'Move the mail to another folder, or leave it as it is.');
  if (!said) throw refused(undefined);
  // Not every command names the code of its no.
  const code = (said.response as { attributes?: { section?: { value?: unknown }[] }[] } | undefined)?.attributes?.[0]?.section?.[0]?.value;
  throw inWords(typeof code === 'string' ? { ...said, serverResponseCode: code } : said, 'imap', '');
}

/** A folder that does not open. `certain`: it is not there, or not for us. Otherwise it may open the next time. `missing`: the server says that it is not there. Of every other one nobody knows what is in it. */
export class Shut extends Trouble {
  readonly certain: boolean; readonly missing: boolean;
  constructor(path: string, certain: boolean, missing = false) { super('shut', `The folder “${path}” does not open.`, 'It is tried again by itself.'); this.certain = certain; this.missing = missing; }
}
/** The numbers of a folder as they were when it was opened. */
export type Open = Pick<MailboxObject, 'exists' | 'uidNext' | 'highestModseq' | 'noModseq' | 'readOnly'> & { validity: string; /** The server itself said the next number. */ named: boolean };
/**
 * Opens a folder. For reading only unless `write`. `fresh` asks again even when it is open already, for its newest numbers. A folder that a person made is always opened anew: another program
 * can have given it another name since, and a new one the old name. Dovecot damages the new one when somebody goes on in the old one, and then no program can use it that knew the old one.
 */
export async function openBox(line: ImapFlow, path: string, how: { write?: boolean; fresh?: boolean } = {}): Promise<Open> {
  const now = line.mailbox;
  let box = now && now.path === path && now.specialUse && !how.fresh && (!how.write || !now.readOnly) ? now : null;
  try {
    // In a folder that stays open the server shows mail that has just come only after it was asked. Without this a new mail would look gone.
    if (box) { await line.noop(); box = line.mailbox || null; }
    box ??= await line.mailboxOpen(path, { readOnly: !how.write });
  } catch (error) {
    const { responseStatus, responseText = '', serverResponseCode = '', mailboxMissing } = error as { responseStatus?: string; responseText?: string; serverResponseCode?: string; mailboxMissing?: boolean };
    // A folder can stand in the list and not be there: Dovecot leaves half of one behind when two programs use it in the moment in which it is deleted. It says so only in words.
    // "Does not exist or permission denied" says neither of the two.
    const shut = /NOPERM|CANNOT/i.test(serverResponseCode) || /denied|not permitted|not allowed/i.test(responseText);
    const missing = !shut && (!!mailboxMissing || /NONEXISTENT/i.test(serverResponseCode) || /(does not|doesn't) exist|no such (mailbox|folder)/i.test(responseText));
    if (alive(line) && (responseStatus === 'NO' || responseStatus === 'BAD')) throw new Shut(path, missing || /NOPERM|CANNOT/i.test(serverResponseCode), missing);
    throw error;
  }
  if (!box) throw Object.assign(new Error('the line broke'), { code: 'NoConnection' });
  // It counts changes here, whatever it said to ENABLE: STATUS (HIGHESTMODSEQ) and CHANGEDSINCE switch that on by themselves (RFC 7162, 3.1). The library asks this set.
  if (line.capabilities.has('CONDSTORE') && box.highestModseq && !box.noModseq) line.enabled.add('CONDSTORE');
  if (how.write && box.readOnly) throw new Trouble('read-only', 'Your mail server lets us only read this folder.', 'Change it on the site of your mail provider.');
  // A few servers do not name the next number. Then it is one above the highest.
  const uidNext = box.uidNext ?? (box.exists ? ((await sure(line, () => line.search({ all: true }, { uid: true }))).at(-1) ?? 0) + 1 : 1);
  return { exists: box.exists ?? 0, uidNext, highestModseq: box.highestModseq, noModseq: box.noModseq, readOnly: box.readOnly, named: box.uidNext !== undefined, validity: String(box.uidValidity ?? 0) };
}
