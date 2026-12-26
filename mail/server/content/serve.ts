/** Mail on its way from the store to the page: the message as the contract has it, and the mail as it came. */
import { setTimeout as pause } from 'node:timers/promises';
import type { Message, Outgoing } from '../../shared/types.ts';
import { DeftAway } from '../auth/deft.ts';
import { notFound, Refusal, type Deps } from '../http.ts';
import { NotNow, SignedOut, SlowDown, type RemoteMessage } from '../providers/provider.ts';
import type { Changed, MailFile, StoredMessage } from '../store/mailbox.ts';
import { headerPart, mailboxOf, marksOf, type Marks } from '../store/names.ts';
import { bccOf, lastAnswerTo, outgoingWhere, senderOf } from '../store/outgoing.ts';
import { copyInSent } from '../send/ours.ts';
import { sentBy } from '../team/sender.ts';
import type { OutgoingRow } from '../send/outgoing.ts';
import { lateTurn } from '../rules/run.ts';
import { lateStays, tellPages, together } from '../sync/changes.ts';
import { whole } from '../sync/file.ts';
import { lay } from '../sync/wishes.ts';
import { byRules } from '../threads/actions.ts';
import { noteAgain, sort } from '../threads/sort.ts';
import { readAnewApart, readForStoreApart } from './apart.ts';
import { FORM, type View } from './kept.ts';
import type { ReadOptions } from './read.ts';

/** The addresses that are ours in this mailbox. */
export function readOptionsFor(deps: Pick<Deps, 'store'>, mailbox: string): ReadOptions {
  const row = deps.store.mailbox(mailbox);
  return { mine: row ? [row.email, ...row.sendAs.map((one) => one.email)] : [], ...(row?.kind === 'gmail' ? { receiver: ['mx.google.com'] } : {}) };
}

/** The last whole mails that came from a provider: a mail with ten pictures is fetched once. */
class Recent {
  readonly #kept = new Map<string, Uint8Array>();
  readonly #running = new Map<string, Promise<Uint8Array>>();
  #size = 0;
  get(key: string, fetch: () => Promise<Uint8Array>): Promise<Uint8Array> {
    const have = this.#kept.get(key);
    if (have) { this.#kept.delete(key); this.#kept.set(key, have); return Promise.resolve(have); }
    let run = this.#running.get(key);
    if (!run) {
      run = fetch().then((bytes) => {
        this.#kept.set(key, bytes); this.#size += bytes.length;
        for (const [old, one] of this.#kept) { if (this.#size <= 96 * 1024 * 1024) break; this.#kept.delete(old); this.#size -= one.length; }
        return bytes;
      }).finally(() => this.#running.delete(key));
      this.#running.set(key, run);
    }
    return run;
  }
}
const recent = new WeakMap<object, Recent>();
const recentOf = (deps: Pick<Deps, 'store'>): Recent => { let one = recent.get(deps.store); if (!one) recent.set(deps.store, one = new Recent()); return one; };

type Needs = Pick<Deps, 'store' | 'providers' | 'auth' | 'stopping'>;

const NO_TEXT = 'Your mail provider does not hand over the text of this mail.';
/** The provider has the mail and gives nothing but its head: never, or not right now (`now`), and then its words say so. */
export class NoText extends Refusal {
  readonly head: Uint8Array;
  constructor(head: Uint8Array, now?: RemoteMessage['notNow']) { super(409, 'no-text', now?.text ?? NO_TEXT, now?.fix ?? 'Look at it on the site of your mail provider.'); this.head = head; }
}

/** The mail as it came. From here when it is small, otherwise from the provider. */
export async function rawOf(deps: Needs, message: StoredMessage): Promise<Uint8Array> {
  const mailbox = mailboxOf(message.id), kept = deps.store.mail(mailbox).part<Uint8Array>(message.id, 'raw');
  if (kept) return kept;
  return recentOf(deps).get(`${message.id} ${message.ref}`, async () => {
    if (message.whole) return atProvider(deps, mailbox, (provider, signal) => provider.raw(message.ref, signal));
    // Its text never came. The provider may have the mail all the same, and then it says so here.
    const remote = await fromProvider(deps, message);
    if (!remote.raw) throw new NoText(remote.headers ?? new Uint8Array(), remote.notNow);
    return remote.raw;
  });
}
/**
 * A mail for whoever answers it or passes it on. `quote` is false when its words can not be had: then only its head is here, which is enough to answer it. What can not be had can not be passed on.
 * So nothing we say about a mail ever goes out as its words.
 */
export async function toAnswer(deps: Needs, message: StoredMessage, passedOn: boolean): Promise<{ raw: Uint8Array; quote: boolean }> {
  const unread = deps.store.mail(mailboxOf(message.id)).part<View>(message.id, 'view')?.unread ?? null;
  try {
    const raw = await rawOf(deps, message);
    if (unread === null) return { raw, quote: true };
    if (passedOn) throw new Refusal(409, 'cannot-read', 'This mail could not be read, so it can not be passed on.', 'Save its original, and add that to a new message.');
    return { raw: headerPart(raw), quote: false };
  } catch (error) {
    if (!(error instanceof NoText)) throw error;
    if (passedOn) throw new Refusal(409, 'no-text', `${error.text} So it can not be passed on.`, error.text === NO_TEXT ? 'Pass it on from the site of your mail provider.' : 'Try again in a few minutes.');
    return { raw: error.head, quote: false };
  }
}

async function fromProvider(deps: Needs, message: StoredMessage): Promise<RemoteMessage> {
  // Asked for alone, so it comes whole however large it is.
  const [remote] = await atProvider(deps, mailboxOf(message.id), (provider, signal) => provider.get([message.ref], signal));
  if (!remote) throw new Refusal(404, 'not-found', 'This mail is not at this place any more.', 'It was moved or deleted in another program. It shows up in its new place by itself.');
  return remote;
}
async function atProvider<T>(deps: Needs, mailbox: string, ask: (provider: ReturnType<Deps['providers']['of']>, signal: AbortSignal) => Promise<T>): Promise<T> {
  const owner = deps.store.mailbox(mailbox)?.person;
  if (!owner) throw notFound();
  // The server works with the sign-in of the person who connected the mailbox, so that person must still be let in. Asking a provider is work: it is not done on an old yes.
  await deps.auth.check(owner, 'work');
  try { return await ask(deps.providers.of(mailbox), AbortSignal.any([deps.stopping, AbortSignal.timeout(30_000)])); }
  catch (error) {
    if (error instanceof SignedOut) throw new Refusal(409, 'mailbox-signed-out', error.text, error.fix);
    if (error instanceof SlowDown) throw new Refusal(503, 'mailbox-busy', 'The mail server asks us to wait a little.', 'Try again in a minute.');
    if (error instanceof NotNow) throw new Refusal(503, 'mail-not-now', error.text, error.fix);
    throw new Refusal(502, 'mailbox-away', 'The mail server could not give us this mail.', 'Try again in a minute. If the mail was deleted or moved in another program, look for it in its new place.');
  }
}

const inFull = ({ text, fix }: Refusal) => `${text} ${fix ?? 'Open it again in a minute.'}`;
/** Why a mail can not be shown whole now, for whoever shows the rest of its thread. Null when it is a fault and no word for a person. */
export function whyMissing(error: unknown): string | null {
  if (error instanceof DeftAway) return 'Deft can not be reached, so the text of this mail could not be fetched. Open it again in a minute.';
  return error instanceof Refusal ? inFull(error) : null;
}

const MINUTE = 60_000, HOUR = 60 * MINUTE;
/** A mail whose reading was stopped rests for a minute, and twice as long after each time that it is stopped again, up to an hour. A clock that was set back does not keep it longer. */
export const rests = ({ at, times }: NonNullable<View['stopped']>, now: number): boolean => now >= at && now - at < Math.min(HOUR, MINUTE * 2 ** (times - 1));
/** So long whoever opens a thread waits for a mail in it whose last reading was stopped. When it takes longer, the others are shown first, and the page hears of this one when it is read. */
export const PATIENCE = { ms: 1500 };
/** The mails that are read once more right now. Whoever opens one meanwhile waits for the same reading. */
const running = new WeakMap<object, Map<string, Promise<void>>>();

/**
 * One message as the contract has it. When only its head is here, or it was read by an older reader, or its last reading was stopped and it has rested, it is read (again) first.
 * `person`: who looks. What only the sender may know is shown to nobody else. `now`: the person asks for this one mail, so it does not rest.
 */
export async function wholeMessage(deps: Needs & Pick<Deps, 'events' | 'inside' | 'access'>, id: string, person?: string, now = false): Promise<Message> {
  const mailbox = mailboxOf(id), file = deps.store.mail(mailbox), message = file.message(id);
  if (!message) throw notFound();
  const view = file.part<View>(id, 'view');
  if (message.whole && view && (view.stopped ? !now && rests(view.stopped, deps.store.now()) : view.form === FORM)) return messageFor(deps, message, { view, person });
  const options = readOptionsFor(deps, mailbox);
  /** One step for both files, as the sync does it. What is known now may move the thread to another group, and a rule may have waited for it. */
  const keep = (work: (file: MailFile) => Changed, marks?: Marks) => {
    let turn = false;
    whole(deps, [mailbox], () => {
      const changed = [work(file)], now = file.byRef(message.ref), late = now?.whole && marks ? lateTurn(deps, mailbox, now) : null, deeds = late ?? [];
      if (now) noteAgain(deps, mailbox, [now.id]);
      if (deeds.length) changed.push(byRules(deps, mailbox, deps.store.mailbox(mailbox)!.person, deeds));
      changed.push(lay(deps, mailbox));
      if (late) changed.push(lateStays(deps, mailbox, message.ref, marks!));
      const all = together(changed);
      tellPages(deps, mailbox, together([all, sort(deps, mailbox, all.threads)]));
      turn = late !== null;
    });
    // The provider hears of what a rule did, and of what this mail woke.
    if (turn) deps.inside.emit('wishes', mailbox);
  };
  if (!message.whole) {
    const remote = await fromProvider(deps, message), read = await readForStoreApart(remote, options), there = file.message(id);
    if (!there) throw notFound();
    // Moved in the meantime: what was fetched lies in its old place.
    if (there.ref !== remote.ref) return wholeMessage(deps, id, person);
    // Without its text there may still be a head that was not here before.
    if (remote.raw || remote.headers?.length) keep(() => file.put([{ remote, read }], { filling: true, text: true }), marksOf(remote));
    if (!remote.raw) return { ...messageFor(deps, file.byRef(message.ref) ?? message, { person }), missing: inFull(new NoText(new Uint8Array(), remote.notNow)) };
  } else {
    const anew = async () => {
      const raw = await rawOf(deps, message), read = await readAnewApart(raw, options, view?.stopped !== undefined);
      if (deps.stopping.aborted || !file.hasMessage(id)) return;
      if (read) keep(() => file.renew(id, read));
      // What was stopped has found nothing, so it takes the place of nothing. Only that it was stopped is kept.
      else if (view) file.setPart(id, 'view', { ...view, stopped: { at: deps.store.now(), times: (view.stopped?.times ?? 0) + 1 } } satisfies View);
    };
    const all = running.get(deps.store) ?? new Map<string, Promise<void>>();
    running.set(deps.store, all);
    // It cannot be had right now: then it is shown as it is here, and read again the next time.
    const one = all.get(id) ?? anew().catch((error: unknown) => { if (!view) throw error; }).finally(() => all.delete(id));
    all.set(id, one);
    await (view?.stopped && !now ? Promise.race([one, pause(PATIENCE.ms, undefined, { ref: false })]) : one);
  }
  // With its text it may have got another name: the one that something of ours rests on.
  return messageFor(deps, file.byRef(message.ref) ?? message, { person });
}

/** The same without waiting: what is here now. For lists of messages, by whoever serves threads. */
export function messageFor(deps: Pick<Deps, 'store'>, message: StoredMessage, more: { view?: View | null; person?: string } = {}): Message {
  const file = deps.store.mail(mailboxOf(message.id)), view = more.view === undefined ? file.part<View>(message.id, 'view') : more.view;
  const { outgoing, draftedBy } = message.mine ? sentByUs(deps, message, view) : { outgoing: null, draftedBy: null };
  // Not every provider names the Bcc people in its own copy in Sent. Who wrote to them may know it.
  const bcc = message.bcc.length || !outgoing || !more.person || senderOf(deps.store, outgoing.id) !== more.person ? message.bcc : bccOf(deps.store, outgoing.id);
  const invite = view?.invite ?? null;
  return {
    id: message.id, thread: message.thread, place: message.place, unread: message.unread, from: message.from, to: message.to, cc: message.cc, bcc, replyTo: message.replyTo, at: message.at,
    html: view?.html ?? '', quoted: view?.quoted ?? null, text: view?.text ?? '', files: message.files,
    // What was answered here counts more than what stood in the mail, and it is still known when the mailbox file was filled again.
    invite: invite && { ...invite, answer: lastAnswerTo(deps.store, message.id) ?? invite.answer }, pictures: view?.pictures ?? 0,
    unsubscribe: message.mine ? null : view?.unsubscribe ?? null, warning: message.mine ? null : view?.warning ?? null, ...(view?.list && !message.mine ? { list: true as const } : {}), mine: message.mine, draftedBy, sentBy: sentBy(deps, outgoing?.id, more.person), outgoing,
    ...(view?.original ? { original: view.original } : {}), missing: message.whole ? view?.unread ?? null : 'The text of this mail is not here yet. Open it again in a minute.', copies: file.copies(message.id),
  };
}

/**
 * Which of our operations this mail is: by the place that the provider named, by the mark in it, or by our Message-ID. The last two only in Sent, because our own mail can come back to us with them. Where folders hold the
 * mail, one that lay in Sent once and was put away since has another place: it is known like everywhere else (send/ours.ts).
 */
function sentByUs(deps: Pick<Deps, 'store'>, message: StoredMessage, view: View | null): { outgoing: Outgoing | null; draftedBy: string | null } {
  const { store } = deps, known = { mailbox: mailboxOf(message.id), ref: message.ref, operation: view?.operation ?? null, id: message.messageId };
  // One Message-ID belongs to one operation. It was written down with its < >.
  const marks = message.remotePlace === 'sent' ? known : { ...known, operation: null, id: null };
  const outgoing = outgoingWhere(store, `mailbox = @mailbox AND (copy_ref = @ref OR id = @operation OR message_id IN (@id, '<' || @id || '>')) ORDER BY copy_ref IS @ref DESC, id IS @operation DESC, made_at DESC LIMIT 1`, marks)[0] ?? putAway(deps, message);
  return { outgoing, draftedBy: outgoing && ((store.db.prepare('SELECT written_by FROM drafts WHERE id = ?').pluck().get(outgoing.draft) as string | null | undefined) ?? null) };
}
function putAway(deps: Pick<Deps, 'store'>, { id, messageId, remotePlace }: StoredMessage): Outgoing | null {
  if (messageId === null || remotePlace === 'sent' || remotePlace === 'inbox') return null;
  const row = deps.store.db.prepare("SELECT * FROM outgoing WHERE mailbox = ? AND copy = 'filed' AND message_id IN (@id, '<' || @id || '>') ORDER BY made_at DESC LIMIT 1").get(mailboxOf(id), { id: messageId }) as OutgoingRow | undefined;
  return row && copyInSent(deps, row)?.id === id ? outgoingWhere(deps.store, 'id = ?', row.id)[0] ?? null : null;
}
