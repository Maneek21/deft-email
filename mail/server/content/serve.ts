/** Mail in the store and on its way to the page: what is kept of each message, the message as the contract has it, and the bytes of its files. */
import type { Invite, Message, Outgoing } from '../../shared/types.ts';
import { notFound, Refusal, type Deps } from '../http.ts';
import { SignedOut, SlowDown, type RemoteMessage } from '../providers/provider.ts';
import type { ReadMail as KeptMail, StoredMessage } from '../store/mailbox.ts';
import { mailboxOf } from '../store/names.ts';
import { readMail, type ReadOptions } from './read.ts';

/** Goes up when reading or cleaning gets better. A message that was kept with a lower number is read again from its bytes when somebody opens it. */
export const FORM = 1;
/** What is kept for the page under the name `view`. `list` and `automatic` help to sort: a mail to many people, a mail a machine wrote by itself. */
export type View = Pick<Message, 'html' | 'quoted' | 'text' | 'invite' | 'pictures' | 'unsubscribe' | 'warning'> & { form: number; repeats: string | null; list: boolean; automatic: boolean; operation: string | null; draft: string | null; cut: boolean };

/** Small mails keep their bytes here, so that answering, saving and pictures work at once. The bytes of larger ones come from the provider when they are asked for. */
const KEEP_RAW = 128 * 1024;

/** For whoever puts mail into the store: `mail.put([{ remote, read: readForStore(remote, { mine }) }])`. Only the head may be there. */
export function readForStore(remote: Pick<RemoteMessage, 'raw' | 'headers'>, options: ReadOptions = {}): KeptMail {
  const read = readMail(remote.raw ?? remote.headers ?? new Uint8Array(), options);
  const { from, to, cc, bcc, replyTo, subject, snippet, files, text } = read;
  const view: View = {
    form: FORM, html: read.html, quoted: read.quoted, text, invite: read.invite, repeats: read.repeats, pictures: read.pictures, unsubscribe: read.unsubscribe, warning: read.warning,
    list: read.list, automatic: read.automatic, operation: read.operation, draft: read.draft, cut: read.cut,
  };
  return { from, to, cc, bcc, replyTo, subject, snippet, files, text, parts: { view, outside: read.outside, ...(remote.raw && remote.raw.length <= KEEP_RAW ? { raw: remote.raw } : {}) } };
}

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

/** The mail as it came. From here when it is small, otherwise from the provider. */
export async function rawOf(deps: Needs, message: StoredMessage): Promise<Uint8Array> {
  const mailbox = mailboxOf(message.id), kept = deps.store.mail(mailbox).part<Uint8Array>(message.id, 'raw');
  if (kept) return kept;
  return recentOf(deps).get(`${message.id} ${message.ref}`, () => atProvider(deps, mailbox, (provider, signal) => provider.raw(message.ref, signal)));
}

async function atProvider<T>(deps: Needs, mailbox: string, ask: (provider: ReturnType<Deps['providers']['of']>, signal: AbortSignal) => Promise<T>): Promise<T> {
  const owner = deps.store.mailbox(mailbox)?.person;
  if (!owner) throw notFound();
  // The server works with the sign-in of the person who connected the mailbox, so that person must still be let in.
  await deps.auth.check(owner, 'read');
  try { return await ask(deps.providers.of(mailbox), AbortSignal.any([deps.stopping, AbortSignal.timeout(30_000)])); }
  catch (error) {
    if (error instanceof SignedOut) throw new Refusal(409, 'mailbox-signed-out', error.text, error.fix);
    if (error instanceof SlowDown) throw new Refusal(503, 'mailbox-busy', 'The mail server asks us to wait a little.', 'Try again in a minute.');
    throw new Refusal(502, 'mailbox-away', 'The mail server could not give us this mail.', 'Try again in a minute. If the mail was deleted or moved in another program, look for it in its new place.');
  }
}

/** One message as the contract has it. When only its head is here, or it was read by an older reader, it is read (again) first. */
export async function wholeMessage(deps: Needs, id: string): Promise<Message> {
  const file = deps.store.mail(mailboxOf(id));
  const message = file.message(id);
  if (!message) throw notFound();
  const view = file.part<View>(id, 'view');
  if (message.whole && view?.form === FORM) return messageFor(deps, message);
  const mailbox = mailboxOf(id), options = readOptionsFor(deps, mailbox);
  if (!message.whole) {
    const [remote] = await atProvider(deps, mailbox, (provider, signal) => provider.get([message.ref], signal));
    if (!remote?.raw) throw notFound();
    file.put([{ remote, read: readForStore(remote, options) }], { filling: true });
  } else {
    try {
      const { parts } = readForStore({ raw: await rawOf(deps, message), headers: null }, options);
      for (const [name, value] of Object.entries(parts)) file.setPart(id, name, value);
    } catch (error) { if (!(error instanceof Refusal) || !view) throw error; }
  }
  return messageFor(deps, file.message(id) ?? message);
}

/** The same without waiting: what is here now. For lists of messages, by whoever serves threads. */
export function messageFor(deps: Pick<Deps, 'store'>, message: StoredMessage): Message {
  const view = deps.store.mail(mailboxOf(message.id)).part<View>(message.id, 'view');
  const { outgoing, draftedBy } = message.mine ? sentByUs(deps, message) : { outgoing: null, draftedBy: null };
  return {
    id: message.id, thread: message.thread, place: message.place, unread: message.unread, from: message.from, to: message.to, cc: message.cc, bcc: message.bcc, replyTo: message.replyTo, at: message.at,
    html: view?.html ?? '', quoted: view?.quoted ?? null, text: view?.text ?? '', files: message.files, invite: view ? inviteFor(view) : null, pictures: view?.pictures ?? 0,
    unsubscribe: message.mine ? null : view?.unsubscribe ?? null, warning: message.mine ? null : view?.warning ?? null, mine: message.mine, draftedBy, outgoing,
  };
}
/** The contract has no place for how an event repeats. A person who says yes must know it, so it stands behind the title. */
function inviteFor({ invite, repeats }: View): Invite | null {
  return invite && repeats ? { ...invite, title: `${invite.title} (${repeats[0]!.toLowerCase()}${repeats.slice(1)})` } : invite;
}

function sentByUs({ store }: Pick<Deps, 'store'>, message: StoredMessage): { outgoing: Outgoing | null; draftedBy: string | null } {
  if (!message.messageId) return { outgoing: null, draftedBy: null };
  type Row = { id: string; draft: string; thread: string | null; mailbox: string; state: Outgoing['state']; hold: Outgoing['hold']; kind: Outgoing['kind']; subject: string; goes_at: number; started_at: number | null; settled_at: number | null; copy: Outgoing['copy']; text: string | null; fix: string | null; written_by: string | null };
  const row = store.db.prepare(`SELECT o.*, d.written_by FROM outgoing o LEFT JOIN drafts d ON d.id = o.draft WHERE o.mailbox = ? AND o.message_id IN (?, ?) ORDER BY o.made_at DESC LIMIT 1`)
    .get(mailboxOf(message.id), message.messageId, `<${message.messageId}>`) as Row | undefined;
  if (!row) return { outgoing: null, draftedBy: null };
  const people = store.db.prepare('SELECT email, name, field, state, text FROM outgoing_people WHERE outgoing = ? ORDER BY field DESC, email').all(row.id) as { email: string; name: string; field: string; state: Outgoing['people'][number]['is']; text: string | null }[];
  return {
    draftedBy: row.written_by,
    outgoing: {
      id: row.id, draft: row.draft, thread: row.thread, mailbox: row.mailbox, state: row.state, hold: row.hold, kind: row.kind, to: people.filter((one) => one.field === 'to').map(({ name, email }) => ({ name, email })), subject: row.subject,
      goesAt: row.goes_at, startedAt: row.started_at, settledAt: row.settled_at, people: people.map((one) => ({ email: one.email, is: one.state, text: one.text })), copy: row.copy, text: row.text, fix: row.fix,
    },
  };
}
