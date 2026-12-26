/** A mailbox over IMAP and SMTP. Everything that knows a server's language is in the files beside this one; here is only who does what on which line. */
import type { ImapFlow } from 'imapflow';
import type { Change, ChangeResult, FrozenMail, MailProvider, Ref, RemoteChange, RemoteMessage, SendResult } from '../provider.ts';
import { isNo, NotNow, nothingPut, SignedOut, SlowDown } from '../provider.ts';
import { isGoogle } from '../known.ts';
import { isGmail, readBoxes, readRef, refOf, stateOf, type Boxes } from './boxes.ts';
import { Lost, looksUntouched, pointNow, pointsOf, readState, scan, sets, Told, untouched, writeState } from './changes.ts';
import { dateOf, dropDraft, fileCopy, findDraft, findSent, isDraft, saveDraft, type Wanted } from './copies.ts';
import { Fill, ifThere } from './fill.ts';
import { Lines, openBox, Shut } from './lines.ts';
import { find, load, LOOK, rowsOf } from './load.ts';
import type { Net, Server } from './net.ts';
import { search } from './search.ts';
import { send, signIn, type Smtp } from './send.ts';
import { pieces } from './uids.ts';
import { Gone, inWords, Trouble } from './words.ts';
import { apply, dropSecond, Moves } from './write.ts';

export type Settings = {
  email: string; name: string; user: string; password: string; imap: Server; smtp: Server; net: Net;
  /** The name for the server that sends, when it wants another one. */
  smtpUser?: string;
  /** Whether the provider puts what we send into Sent by itself. With `maybe` we wait a moment before we do it. For a mailbox at Gmail the server for sending decides. */
  filesSent?: 'yes' | 'no' | 'maybe'; gmail?: boolean;
  /** For tests: shorter times. */
  times?: { renew?: number; clock?: number; look?: number; recheck?: number; silence?: number; back?: number; late?: number; send?: Smtp['waits'] };
};
const MINUTE = 60_000;
type Item = ReturnType<MailProvider['all']> extends AsyncIterable<(infer T)[]> ? T : never;

export class ImapProvider implements MailProvider {
  readonly kind = 'imap' as const;
  readonly #is: Settings;
  readonly #lines: Lines;
  readonly #fill: Fill;
  readonly #smtp: Smtp;
  readonly #moves = new Moves();
  readonly #told = new Told();
  /** When each folder of a server that does not count changes was last compared in full. */
  readonly #compared = new Map<string, number>();
  /** Marks of the copies of drafts that were written here. */
  readonly #wrote = new Set<string>();
  /** Folders that did not open on a new line either. No line is given up for them. */
  readonly #shut = new Set<string>();
  #gmail: boolean;
  #largest: number | null = null;

  constructor(settings: Settings) {
    this.#is = settings;
    this.#gmail = settings.gmail ?? false;
    const { user, password, net, times = {} } = settings;
    this.#lines = new Lines({ server: settings.imap, user, password, net, ...(times.silence ? { silenceMs: times.silence } : {}) });
    this.#lines.onOpen = (line) => { this.#gmail = isGmail(line); };
    this.#fill = new Fill(this.#lines, this.#told);
    this.#smtp = { server: settings.smtp, user: settings.smtpUser ?? user, password, net, ...(times.send ? { waits: times.send } : {}) };
  }
  /** Known for certain after the first sign-in, and before it from the name of the server. */
  get can() { return { labels: this.#gmail, searchAll: true }; }
  get filesSent(): boolean { return this.#files === 'yes'; }
  /** Gmail's own server files the copy. Another one beside a mailbox at Gmail may, and nobody can say. */
  get #files() { return this.#gmail ? isGoogle(this.#is.smtp.host) ? 'yes' : 'maybe' : this.#is.filesSent ?? 'no'; }

  async check(signal: AbortSignal) {
    await this.#lines.fresh('front'); // a line that is still open says nothing about the password
    const both = await Promise.allSettled([this.#lines.use('front', signal, (line) => readBoxes(line)), signIn(this.#smtp, signal)]);
    const [reading, sending] = both;
    if (reading.status === 'fulfilled' && sending.status === 'rejected' && sending.reason instanceof SignedOut) throw new SignedOut(sending.reason.text, sending.reason.fix, 'sending');
    // The clearest word first: a password that is wrong is wrong for both.
    const wrong = both.filter((one) => one.status === 'rejected').map((one) => one.reason as unknown);
    if (wrong.length) throw wrong.find((one) => one instanceof SignedOut) ?? wrong[0];
    this.#largest = (both[1] as PromiseFulfilledResult<number | null>).value;
    return { email: this.#is.email, sendAs: [{ name: this.#is.name, email: this.#is.email }], labels: foldersOf((both[0] as PromiseFulfilledResult<Boxes>).value) };
  }
  labels(signal: AbortSignal) { return this.#lines.use('front', signal, async (line) => foldersOf(await readBoxes(line, false))); }
  /** As the server for sending said it when we signed in (RFC 1870). */
  get largest(): number | null { return this.#largest; }

  page(cursor: string | null, limit: number, signal: AbortSignal) { return this.#fill.page(cursor, limit, signal); }

  changes(state: string | null, signal: AbortSignal): Promise<{ changes: RemoteChange[]; state: string; more: boolean; lost: boolean }> {
    return this.#lines.use('back', signal, async (line, fresh) => {
      const boxes = await readBoxes(line, true), was = state === null ? null : readState(state);
      /** One folder that does not open stops only itself. */
      const look = async <T>(path: string, work: () => Promise<T>): Promise<T | null> => {
        try { const seen = await work(); this.#shut.delete(path); return seen; } catch (error) {
          if (!(error instanceof Shut) || (!error.certain && !fresh && !this.#shut.has(path))) throw error;
          if (!error.certain) this.#shut.add(path);
          return null;
        }
      };
      if (!boxes.gmail) await dropSecond(line, boxes, this.#moves);
      const start = async (lost: boolean) => {
        const points = pointsOf();
        for (const box of boxes.shown) { const point = await look(box.path, () => pointNow(line, boxes, box)); if (point) points[box.path] = point; }
        return { changes: [], state: writeState(points), more: false, lost };
      };
      if (!was) return start(state !== null);
      const here = new Set(boxes.shown.map((box) => box.path)), away = this.#told.paths().filter((path) => !boxes.list.some((box) => box.path === path));
      // A folder that is gone, or has another name: nobody can say what became of each message. One that was empty at the last look can have had some since, also from us, and so can one that no look has seen.
      if (away.length || Object.keys(was).some((path) => !here.has(path))) { for (const path of away) this.#told.forget(path); return start(true); }
      const points = pointsOf(Object.entries(was).filter(([path]) => here.has(path))), found: RemoteChange[] = [];
      const budget = { messages: 100, whole: 8 * 1024 * 1024, budget: 24 * 1024 * 1024 };
      const dealt: (() => void)[] = [];
      let more = false;
      for (const box of boxes.shown) {
        const old = was[box.path], said = this.#told.has(box.path);
        if (box.path === 'INBOX') console.error('DBG', new Date().toISOString().slice(17), 'INBOX', JSON.stringify(box.status), JSON.stringify(old), 'said', said);
        if (!said && untouched(box, old)) continue;
        if (!said && looksUntouched(box, old) && Date.now() - (this.#compared.get(box.path) ?? 0) < (this.#is.times?.recheck ?? 5 * MINUTE)) continue;
        if (budget.messages <= 0 || budget.budget <= 0) { more = true; break; }
        const now = await look(box.path, () => scan(line, boxes, box, old, budget, this.#told).catch((error) => { if (error instanceof Lost) return 'lost' as const; throw error; }));
        if (now === 'lost') return start(true);
        if (!now) continue;
        this.#compared.set(box.path, Date.now());
        points[box.path] = now.point;
        dealt.push(() => this.#told.done(box.path, now.point.v, now.said));
        found.push(...now.changes);
        more ||= now.more;
      }
      for (const one of dealt) one();
      // A folder can be read twice in one answer. A message that is there again the second time has not gone.
      const last = new Map(found.flatMap((one, at) => (one.is === 'gone' ? [] : [[one.is === 'new' ? one.message.ref : one.ref, at] as const]))), left = found.filter((one, at) => one.is !== 'gone' || (last.get(one.ref) ?? -1) < at);
      // What is new comes first: a message that was moved is there again before it goes.
      const order = { new: 0, changed: 1, gone: 2 };
      return { changes: left.sort((a, b) => order[a.is] - order[b.is]), state: writeState(points), more, lost: false };
    });
  }

  /** Runs until it is stopped. The clock looks after the other folders, and after servers that forget to call. */
  async watch(wake: () => void, signal: AbortSignal): Promise<void> {
    const stop = AbortSignal.any([signal, this.#lines.closed]), { renew = 9 * MINUTE, clock = 3 * MINUTE, look = 25_000, back = 1000 } = this.#is.times ?? {};
    const ticking = setInterval(wake, clock).unref();
    let wait = back, first = true;
    try {
      while (!stop.aborted) {
        let line: ImapFlow | undefined;
        try {
          line = await this.#lines.listen(stop, renew);
          const end = () => line!.close();
          // A server that cannot call is asked often enough that new mail is here within half a minute.
          const looking = line.capabilities.has('IDLE') ? undefined : setInterval(wake, look).unref();
          stop.addEventListener('abort', end, { once: true });
          try {
            await openBox(line, 'INBOX');
            for (const news of ['exists', 'expunge', 'flags'] as const) line.on(news, wake);
            // Whatever happened while nobody was listening.
            if (!first) wake();
            first = false;
            while (line.usable && !stop.aborted) { const began = Date.now(); await line.idle(); if (Date.now() - began > 1000) wait = back; else await pause(back, stop); }
          } finally { clearInterval(looking); stop.removeEventListener('abort', end); }
        } catch (error) {
          const words = stop.aborted ? null : inWords(error, 'imap', this.#is.imap.host);
          if (words instanceof SignedOut) throw words;
          if (words instanceof SlowDown) wait = Math.max(wait, words.waitMs);
        } finally { line?.close(); }
        first = false;
        if (stop.aborted) break;
        await pause(wait * (0.8 + Math.random() * 0.4), stop);
        wait = Math.min(wait * 2, 5 * MINUTE);
      }
    } finally { clearInterval(ticking); }
  }

  /** Between two pieces the line is free for others. The newest have the highest numbers, and come first in their folder. */
  async *all(signal: AbortSignal): AsyncGenerator<Item[]> {
    const boxes = await this.#lines.use('back', signal, (line) => readBoxes(line, true));
    for (const box of boxes.shown) {
      if (box.status?.messages === 0) continue;
      const found = await this.#lines.use('back', signal, (line) => ifThere(null, async () => {
        const open = await openBox(line, box.path, { fresh: true });
        return { validity: open.validity, ...(boxes.gmail ? { all: new Set(open.uidNext > 1 ? await find(line, { uid: `1:${open.uidNext - 1}` }) : []), marks: null } : { all: null, marks: await sets(line, open.uidNext) }) };
      }));
      if (!found) continue;
      const { validity, marks } = found;
      for (const some of pieces([...(marks?.all ?? found.all!)].sort((a, b) => b - a), 1000)) {
        if (marks) {
          const items = some.filter((uid) => !marks.deleted.has(uid)).map((uid) => ({ ref: refOf(box.path, validity, uid), ...stateOf(boxes, box, new Set([...(marks.unread.has(uid) ? [] : ['\\Seen']), ...(marks.starred.has(uid) ? ['\\Flagged'] : [])]))! }));
          for (const item of items) this.#told.note(item.ref, item);
          for (const uid of some) if (marks.deleted.has(uid)) this.#told.note(refOf(box.path, validity, uid), null);
          yield items;
          continue;
        }
        yield await this.#lines.use('back', signal, async (line) => {
          if ((await openBox(line, box.path)).validity !== validity) throw new Trouble('reset', 'This folder was made new by the mail server.', 'It is read again by itself.');
          const items: Item[] = [];
          for (const row of [...(await rowsOf(line, boxes, some, LOOK)).values()].sort((a, b) => b.uid - a.uid)) {
            const state = stateOf(boxes, box, row.flags!, row.labels), ref = refOf(box.path, validity, row.uid);
            this.#told.note(ref, state);
            if (state) items.push({ ref, ...state });
          }
          return items;
        });
      }
    }
  }

  get(refs: Ref[], signal: AbortSignal): Promise<RemoteMessage[]> {
    // Somebody opens this mail: the server is asked for it anew, whatever happened before.
    if (refs.length === 1) this.#lines.suspects.forget(` ${refs[0]}`);
    return this.#lines.use('front', signal, async (line) => {
      const boxes = await readBoxes(line), found = new Map<Ref, RemoteMessage>();
      const at = refs.flatMap((ref) => { try { return [{ ref, ...readRef(ref) }]; } catch { return []; } });
      // One alone always comes whole. Of several, what is more than this comes with its headers.
      const room = { whole: Infinity, budget: new Set(at.map((one) => one.ref)).size > 1 ? 32 * 1024 * 1024 : Infinity };
      for (const [path, some] of Map.groupBy(at, (one) => one.path)) {
        const box = boxes.list.find((one) => one.path === path), open = box && await ifThere(null, () => openBox(line, path));
        if (!open) continue;
        const uids = [...new Set(some.filter((one) => one.validity === open.validity).map((one) => one.uid))];
        for (const message of await load(line, boxes, box, uids, room, (ref) => this.#told.note(ref, null))) found.set(message.ref, message);
      }
      for (const message of found.values()) this.#told.note(message.ref, message, true);
      return refs.flatMap((ref) => found.get(ref) ?? []);
    });
  }

  raw(ref: Ref, signal: AbortSignal): Promise<Uint8Array> {
    return this.#lines.use('front', signal, async (line) => {
      const { path, validity, uid } = readRef(ref), open = await ifThere(null, () => openBox(line, path));
      const row = open?.validity === validity && await line.fetchOne(String(uid), { uid: true, source: true }, { uid: true });
      if (row && row.source) return row.source;
      // It lies there all the same, and only its text does not come.
      if (open?.validity === validity && (await find(line, { uid: String(uid) })).length) throw new NotNow('Your mail server does not hand this mail over.', 'Try again later, or open it on the site of your mail provider.');
      throw new Gone();
    });
  }

  async apply(refs: Ref[], change: Change, signal: AbortSignal): Promise<ChangeResult[]> {
    const told = new Map<Ref, ChangeResult>(), refused = new Set<Ref>();
    let sure = false;
    for (let round = 0; ; round++) {
      try {
        await this.#lines.use('front', signal, async (line) => apply(line, await readBoxes(line), refs, change, this.#moves, told, refused, (ref, state) => this.#told.note(ref, state, true)));
        if (sure || !refused.size) return refs.map((ref) => told.get(ref)!);
        // A server can also say no because of what it keeps for this line, such as a folder that another program made new. So a no counts only when it is said on a new line too.
        sure = true;
        for (const ref of refused) told.delete(ref);
        await this.#lines.fresh('front');
      } catch (error) {
        // The line broke in the middle. What was done is known or can be found, so the rest is done on a new one.
        if (round === 2 || signal.aborted || !(error instanceof Trouble) || error.code !== 'line') throw error;
      }
    }
  }

  send(mail: FrozenMail, signal: AbortSignal): Promise<SendResult> { return send(mail, this.#smtp, signal); }
  /** Not there when the provider files the copy itself. */
  get fileCopy(): ((mail: FrozenMail, signal: AbortSignal) => Promise<Ref>) | undefined {
    if (this.filesSent) return undefined;
    return async (mail, signal) => {
      // The provider may be putting it there itself. We look a few times first, and the line is free in between.
      const end = this.#files === 'maybe' ? Date.now() + (this.#is.times?.late ?? 4000) : 0;
      while (Date.now() < end) {
        const there = await this.findSent(mail, dateOf(mail), signal);
        if (there.is === 'found') return there.ref;
        await pause(1000, signal);
        signal.throwIfAborted();
      }
      return this.#lines.use('front', signal, async (line) => fileCopy(line, await readBoxes(line), mail), false);
    };
  }
  findSent(what: Wanted, since: number, signal: AbortSignal) { return this.#lines.use('front', signal, async (line) => findSent(line, await readBoxes(line), what, since)); }
  async saveDraft(before: Ref | null, mime: Uint8Array, signal: AbortSignal): Promise<Ref> {
    const may = { be: false };
    try { return await this.#lines.use('front', signal, async (line) => saveDraft(line, await readBoxes(line), before, mime, this.#wrote, may), false); }
    catch (error) { throw !may.be && isNo(error) ? nothingPut(error) : error; }
  }
  findDraft(draft: string, signal: AbortSignal, messageIds: string[] = [], except: Ref[] = []): Promise<Ref | null> { return this.#lines.use('front', signal, async (line) => findDraft(line, await readBoxes(line), draft, messageIds, except)); }
  /** A mail never changes at its place, so the place names the version. */
  async readDraft(ref: Ref, signal: AbortSignal): Promise<{ ref: Ref; raw: Uint8Array } | null> {
    if (!await this.#lines.use('front', signal, async (line) => isDraft(line, await readBoxes(line), ref))) return null;
    try { return { ref, raw: await this.raw(ref, signal) }; } catch (error) { if (error instanceof Gone) return null; throw error; }
  }
  dropDraft(ref: Ref, signal: AbortSignal): Promise<'dropped' | 'gone'> {
    return this.#lines.use('front', signal, async (line) => dropDraft(line, await readBoxes(line), ref));
  }

  makeLabel(name: string, signal: AbortSignal): Promise<{ ref: string; name: string }> {
    return this.#lines.use('front', signal, async (line) => {
      const wanted = parts(line, name);
      free(await readBoxes(line), wanted);
      const { path } = await line.mailboxCreate(wanted);
      return this.#label(await readBoxes(line), path);
    });
  }
  renameLabel(ref: string, name: string, signal: AbortSignal): Promise<{ ref: string; name: string }> {
    return this.#lines.use('front', signal, async (line) => {
      const boxes = await readBoxes(line), wanted = parts(line, name);
      const there = boxes.list.find((one) => one.path === ref && one.role === 'folder');
      if (!there) {
        // Done already, by an earlier try whose answer never came.
        const done = boxes.list.find((one) => one.name === wanted.join('/') && one.role === 'folder');
        if (done) return { ref: done.path, name: done.name };
        throw new Trouble('no-folder', 'This folder is not there any more.', 'Nothing to do.');
      }
      if (there.name === wanted.join('/')) return { ref, name: there.name };
      free(boxes, wanted);
      // The library closes a folder that is open, and closing one that is open for writing can throw away what others have marked as deleted.
      await openBox(line, 'INBOX');
      const { newPath } = await line.mailboxRename(ref, wanted);
      await line.mailboxSubscribe(newPath).catch(() => false);
      return this.#label(await readBoxes(line), newPath);
    });
  }
  dropLabel(ref: string, signal: AbortSignal): Promise<{ ok: true } | { ok: false; text: string }> {
    return this.#lines.use('front', signal, async (line): Promise<{ ok: true } | { ok: false; text: string }> => {
      const boxes = await readBoxes(line), there = boxes.list.find((one) => one.path === ref);
      if (!there) return { ok: true };
      if (there.role !== 'folder') return { ok: false, text: 'This folder belongs to the mailbox and cannot be deleted.' };
      // On Gmail a label holds nothing: the mail stays where it is.
      if (!boxes.gmail) {
        // Opened anew: a count of a folder that is open already can be old, and mail that has just come would be lost.
        const messages = await openBox(line, ref, { fresh: true }).then(async ({ exists }) => (exists ? (await find(line, { deleted: false })).length : 0), (error) => { if (error instanceof Shut && error.missing) return 0; throw error; });
        if (messages) return { ok: false, text: `There ${messages === 1 ? 'is 1 message' : `are ${messages} messages`} in this folder. Move ${messages === 1 ? 'it' : 'them'} first.` };
        if (boxes.list.some((one) => one !== there && one.name.startsWith(`${there.name}/`))) return { ok: false, text: 'There are folders in this folder. Delete them first.' };
      }
      await line.mailboxUnsubscribe(ref).catch(() => false);
      // Some servers do not delete a folder that is open.
      if (line.mailbox && line.mailbox.path === ref) await openBox(line, 'INBOX');
      await line.mailboxDelete(ref);
      return { ok: true };
    }).catch((error: unknown) => {
      if (error instanceof Shut) return { ok: false, text: 'We can not look into this folder, so there may be mail in it, and it stays. Delete it on the site of your mail provider.' };
      throw error;
    });
  }
  #label(boxes: Boxes, path: string): { ref: string; name: string } {
    const made = boxes.list.find((one) => one.path === path);
    if (made && made.role !== 'folder') throw taken(made.name);
    return { ref: path, name: made?.name ?? path };
  }

  /** On the line for filling: a slow search must not hold up what the person does. */
  search(query: string, limit: number, signal: AbortSignal): Promise<Ref[]> { return this.#lines.use('back', signal, async (line) => search(line, await readBoxes(line), query, limit)); }

  async close(): Promise<void> { this.#fill.drop(); await this.#lines.close(); }
}

const foldersOf = ({ list }: Boxes) => list.filter((one) => one.role === 'folder').map(({ path, name }) => ({ ref: path, name, color: null }));
/** A name as a person writes it, in parts for the server. A slash makes a folder in a folder. The server's own separator may not be in a part. */
function parts(line: ImapFlow, name: string): string[] {
  const separator = line.namespace?.delimiter ?? '/';
  const all = name.split('/').map((one) => one.replace(/[\u0000-\u001f\u007f]/g, '').split(separator).join(separator === '-' ? '_' : '-').trim()).filter(Boolean);
  if (!all.length) throw new Trouble('no-name', 'A folder needs a name.', 'Give it one.');
  return all;
}
const taken = (name: string) => new Trouble('taken', `“${name}” is a folder of the mailbox itself.`, 'Choose another name.');
/** Asked before anything is made. */
function free(boxes: Boxes, wanted: string[]): void { if (boxes.belongs(wanted.join('/'))) throw taken(wanted.join('/')); }
const pause = (ms: number, signal: AbortSignal) => new Promise<void>((done) => {
  const end = () => { clearTimeout(timer); signal.removeEventListener('abort', end); done(); };
  const timer = setTimeout(end, ms);
  signal.addEventListener('abort', end, { once: true });
  if (signal.aborted) end();
});
