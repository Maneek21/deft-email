/** Mail on its way from the store to the page: the message as the contract has it, and the mail as it came. */
import type { Message, Outgoing } from '../../shared/types.ts';
import { notFound, Refusal, type Deps } from '../http.ts';
import { SignedOut, SlowDown } from '../providers/provider.ts';
import type { StoredMessage } from '../store/mailbox.ts';
import { mailboxOf } from '../store/names.ts';
import { outgoingWhere } from '../store/outgoing.ts';
import { readForStoreApart } from './apart.ts';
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

/** The mail as it came. From here when it is small, otherwise from the provider. */
export async function rawOf(deps: Needs, message: StoredMessage): Promise<Uint8Array> {
  const mailbox = mailboxOf(message.id), kept = deps.store.mail(mailbox).part<Uint8Array>(message.id, 'raw');
  if (kept) return kept;
  return recentOf(deps).get(`${message.id} ${message.ref}`, () => atProvider(deps, mailbox, (provider, signal) => provider.raw(message.ref, signal)));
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
    throw new Refusal(502, 'mailbox-away', 'The mail server could not give us this mail.', 'Try again in a minute. If the mail was deleted or moved in another program, look for it in its new place.');
  }
}

/** One message as the contract has it. When only its head is here, or it was read by an older reader, it is read (again) first. */
export async function wholeMessage(deps: Needs, id: string): Promise<Message> {
  const file = deps.store.mail(mailboxOf(id));
  const message = file.message(id);
  if (!message) throw notFound();
  const view = file.part<View>(id, 'view');
  if (message.whole && view?.form === FORM) return messageFor(deps, message, view);
  const mailbox = mailboxOf(id), options = readOptionsFor(deps, mailbox);
  if (!message.whole) {
    const [remote] = await atProvider(deps, mailbox, (provider, signal) => provider.get([message.ref], signal));
    if (!remote?.raw) throw notFound();
    const read = await readForStoreApart(remote, options), now = file.message(id);
    if (!now) throw notFound();
    // Moved in the meantime: what was fetched lies in its old place.
    if (now.ref !== remote.ref) return wholeMessage(deps, id);
    file.put([{ remote, read }], { filling: true, text: true });
  } else {
    try {
      const { parts, files } = await readForStoreApart({ raw: await rawOf(deps, message), headers: null }, options);
      for (const [name, value] of Object.entries(parts)) file.setPart(id, name, value);
      if (JSON.stringify(files) !== JSON.stringify(message.files)) {
        // The store takes the head of a mail once, when it comes in. Its files are found by the reader, so they change with it.
        file.db.prepare("UPDATE messages SET head = json_set(head, '$.files', json(?)) WHERE name = ?").run(JSON.stringify(files), id);
        file.refresh([message.thread]);
      }
      // It cannot be had right now: then it is shown as it is here, and read again the next time.
    } catch (error) { if (!view) throw error; }
  }
  // With its text it may have got another name: the one that something of ours rests on.
  return messageFor(deps, file.byRef(message.ref) ?? message);
}

/** The same without waiting: what is here now. For lists of messages, by whoever serves threads. */
export function messageFor(deps: Pick<Deps, 'store'>, message: StoredMessage, view = deps.store.mail(mailboxOf(message.id)).part<View>(message.id, 'view')): Message {
  const { outgoing, draftedBy } = message.mine ? sentByUs(deps, message) : { outgoing: null, draftedBy: null };
  return {
    id: message.id, thread: message.thread, place: message.place, unread: message.unread, from: message.from, to: message.to, cc: message.cc, bcc: message.bcc, replyTo: message.replyTo, at: message.at,
    html: view?.html ?? '', quoted: view?.quoted ?? null, text: view?.text ?? '', files: message.files, invite: view?.invite ?? null, pictures: view?.pictures ?? 0,
    unsubscribe: message.mine ? null : view?.unsubscribe ?? null, warning: message.mine ? null : view?.warning ?? null, mine: message.mine, draftedBy, outgoing,
  };
}

function sentByUs({ store }: Pick<Deps, 'store'>, message: StoredMessage): { outgoing: Outgoing | null; draftedBy: string | null } {
  // One Message-ID belongs to one operation. It was written down with its < >.
  const outgoing = message.messageId ? outgoingWhere(store, 'mailbox = ? AND message_id IN (?, ?) ORDER BY made_at DESC LIMIT 1', mailboxOf(message.id), message.messageId, `<${message.messageId}>`)[0] ?? null : null;
  return { outgoing, draftedBy: outgoing && ((store.db.prepare('SELECT written_by FROM drafts WHERE id = ?').pluck().get(outgoing.draft) as string | null | undefined) ?? null) };
}
