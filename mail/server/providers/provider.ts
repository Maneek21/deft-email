/**
 * One way in to a mailbox. IMAP, Gmail, Microsoft and the fake one for tests all look like this to the rest of the server.
 * A provider never touches storage and never decides: it reads, it changes what it is told to, and it reports honestly.
 */
import type { Address, Away, Place, ProviderKind } from '../../shared/types.ts';

/**
 * Where the provider keeps a message right now. Only the provider reads what is inside, and it holds everything that makes it certain:
 * for IMAP the folder, its UIDVALIDITY and the UID. A ref that no longer fits is answered with "gone", never with another message.
 */
export type Ref = string;

export type RemoteMessage = {
  ref: Ref;
  /** The provider's own thread id when it has one. Otherwise threads are made from Message-ID, In-Reply-To and References. */
  threadRef: string | null;
  place: Place; labels: string[]; unread: boolean; starred: boolean; at: number;
  /**
   * The whole message as it came, or null when only the headers were fetched (`headers`). Null after `get` of this mail alone: the provider does not hand its text over.
   * Null with empty `headers` means that only the marks are known: the place, the labels, unread, starred.
   */
  raw: Uint8Array | null; headers: Uint8Array | null; size: number;
  /** Beside `raw: null`: the provider has the text and has trouble with it right now, so asking again can help. In words for whoever wants to read it. Left out: it does not hand the text over. */
  notNow?: { text: string; fix: string };
};
export type RemoteChange =
  | { is: 'new'; message: RemoteMessage }
  | { is: 'changed'; ref: Ref; place: Place; labels: string[]; unread: boolean; starred: boolean }
  | { is: 'gone'; ref: Ref };

export type FrozenMail = {
  /** Our own id for this send. It is in the Message-ID and in a header, and it is how the message is found in Sent. `draft` is in a header too: after a restore it shows that a draft has gone out. */
  operation: string; draft: string; messageId: string; from: Address;
  /** Everyone it goes to, Bcc included. This is the envelope. */
  to: string[];
  /** What goes over the line. It never names the Bcc people. */
  wire: Uint8Array;
  /** The same mail with its Bcc line, for our own Sent. A provider whose API reads the people from the mail and takes the Bcc line out by itself (Gmail) is given this one. */
  copy: Uint8Array;
  /**
   * True when a name before an @ is not in plain letters. Then the mail server must know SMTPUTF8. A provider that finds that its server does not know it
   * answers `nothing-went` in words before anything leaves. It never sends such an address some other way.
   */
  utf8: boolean;
  thread: { threadRef: string | null; answers: Ref | null };
  /** Earlier sends of the same draft of which nobody was sure, until a person said that they did not go. A provider that puts a mail into Drafts before it sends it can still have them there. */
  over?: string[];
};
/**
 * `nothing-went` only when it is certain that the mail went to nobody. `later` says that trying again can help. It is also the word when the mail server took nobody and every no
 * was a temporary one (SMTP 4xx to the sender, to all people, or to the mail itself), with `later`, and when the mail is too big for it (552), whenever it says so.
 * `answered` has one answer for each person. A complete answer of the mail server is clear, also a no after the body (SMTP 4xx or 5xx to DATA).
 * When one person was accepted, everybody else has their own answer beside it, also a temporary no: the mail is never sent again by itself then.
 * `unsure` is for a missing answer after the body began to leave: a cut line, a timeout, an HTTP 5xx. A clear no that came before a cut line stays a clear no.
 */
export type SendResult =
  | { is: 'answered'; ref: Ref | null; people: { email: string; is: 'accepted' | 'refused' | 'unsure'; text: string | null }[]; /** Somebody had changed at the provider to whom it goes. So of these people nobody can say it, and it does not help to find it in Sent. With a `ref` it lies there, without one nobody knows yet whether it went. */ others?: true }
  | { is: 'nothing-went'; code: string; text: string; fix: string; later: boolean; /** With `too-big`: it is certain that the size was the reason (5.3.4, or the limit the server names). A plain 552 can mean other things too. */ certain?: boolean };

/** `place: 'sent'` only brings our own mail back to where it lay, for an undo. */
export type Change = { place?: Exclude<Place, 'snoozed'>; unread?: boolean; starred?: boolean; addLabels?: string[]; removeLabels?: string[] };
/** `place`: where it lies now, when that is another place than the one that was asked for. At Google our own mail that leaves the inbox lies in Sent. `labels` goes with it where a folder holds the mail. */
export type ChangeResult = { ref: Ref; newRef: Ref | null; ok: boolean; text: string | null; place?: Exclude<Place, 'snoozed'>; labels?: string[] };

/** The person has to sign in again. Every other error may pass by itself. */
export class SignedOut extends Error {
  readonly text: string; readonly fix: string;
  /** Set by `check` when reading works, and only the server that sends refused. */
  readonly only?: 'sending';
  constructor(text: string, fix: string, only?: 'sending') { super(text); this.text = text; this.fix = fix; if (only) this.only = only; }
}
/** The provider asked us to slow down. */
export class SlowDown extends Error {
  readonly waitMs: number;
  /** In whole milliseconds: it is counted on to a time that is written down. */
  constructor(waitMs: number) { super(`wait ${waitMs} ms`); this.waitMs = Math.ceil(waitMs); }
}
/**
 * The provider has this mail and says nothing about it right now, though it may answer about others. It is not gone: whoever asked keeps what is here, and asks again later. `text` and `fix` are for whoever wanted to see it.
 */
export class NotNow extends Error {
  readonly code = 'not-now'; readonly text: string; readonly fix: string;
  constructor(text: string, fix: string) { super(text); this.text = text; this.fix = fix; }
}
/** The person has to allow this one thing at the provider first. Everything else goes on as before. */
export class NotAllowed extends Error {
  readonly code = 'needs-away'; readonly text: string; readonly fix: string;
  constructor(text: string, fix: string) { super(text); this.text = text; this.fix = fix; }
}
/** Whether this says something clear about what was asked for. Any other error says only that no answer came. A mailbox that was closed meanwhile did not answer either. */
export const isNo = (error: unknown): boolean => { const { code, text } = (error ?? {}) as { code?: unknown; text?: unknown }; return error instanceof SignedOut || error instanceof SlowDown || (error instanceof Error && typeof text === 'string' && code !== 'closed'); };
/** Says of an error of `saveDraft` that surely nothing of ours was put there. */
export const nothingPut = (error: unknown): unknown => (error instanceof Error ? Object.assign(error, { nothingPut: true }) : error);
export const isNothingPut = (error: unknown): boolean => (error as { nothingPut?: unknown } | null)?.nothingPut === true;

export interface MailProvider {
  readonly kind: ProviderKind;
  readonly can: { labels: boolean; searchAll: boolean };
  /** Signs in and says who this is. Throws SignedOut with words for a person when it cannot. */
  check(signal: AbortSignal): Promise<{ email: string; sendAs: Address[]; labels: { ref: string; name: string; color: string | null }[] }>;
  /**
   * The mailbox from the newest backwards. The first page is small, so that a screen fills in seconds.
   * `later`, here and in `changes`: mail the provider says nothing about right now, though it answered about others. The cursor and the state are behind it already, so whoever goes on with them writes it down first and asks `get` for it.
   * When the provider answers about no mail at all, nothing is given and it throws.
   */
  page(cursor: string | null, limit: number, signal: AbortSignal): Promise<{ messages: RemoteMessage[]; cursor: string | null; total: number | null; later?: Ref[] }>;
  /** Everything that changed since `state`, in its order: the last word about a ref is how it is now, so a place that is filled again is not `gone`. The same can be told twice. `lost` means the provider no longer knows that point: compare with `all` again, drop nothing before that is done. `labels`: the folders are others than those that `check` or `labels` gave last, so they are asked for again. */
  changes(state: string | null, signal: AbortSignal): Promise<{ changes: RemoteChange[]; state: string; more: boolean; lost: boolean; later?: Ref[]; labels?: true }>;
  /** Calls back when something may have changed. Without it the server asks on a clock. */
  watch?(wake: () => void, signal: AbortSignal): Promise<void>;
  /** Everything that exists now with its state but without its text, for finding what a gap has hidden. The newest come first; where mail lies in folders, one folder after the other, the inbox before the others, and the newest first in each. */
  all(signal: AbortSignal): AsyncIterable<{ ref: Ref; place: Place; labels: string[]; unread: boolean; starred: boolean }[]>;
  /**
   * Messages by their refs, for a search hit or a gap. What is gone is left out. One alone comes whole. Of several, those over 32 MB come with their head only: whoever needs one of them whole asks for it alone.
   * What the provider says nothing about right now is put into `later`. Without that set it throws `NotNow`, so that nobody takes it for gone.
   */
  get(refs: Ref[], signal: AbortSignal, later?: Set<Ref>): Promise<RemoteMessage[]>;
  /** The bytes of one mail. Throws an error with the code `gone` when it is not there any more, and `NotNow` when nobody can say. */
  raw(ref: Ref, signal: AbortSignal): Promise<Uint8Array>;
  /** One answer for each mail. What the provider refuses, or what is not there any more, is `ok: false` with words. It throws only when it could not ask; then the same call comes again. */
  apply(refs: Ref[], change: Change, signal: AbortSignal): Promise<ChangeResult[]>;
  send(mail: FrozenMail, signal: AbortSignal): Promise<SendResult>;
  /** True when the provider files the copy in Sent by itself. Otherwise `fileCopy` is called after the send, as a step of its own. */
  readonly filesSent: boolean;
  /** Puts the copy in Sent. Safe to call again: it looks first. */
  fileCopy?(mail: FrozenMail, signal: AbortSignal): Promise<Ref>;
  /**
   * Looks in Sent for a send of ours. `absent` never proves that nothing went out, and it is only said when the provider showed all that could be the one.
   * `elsewhere`: only a mail that another program sent out of the copy in Drafts. That one has the name of the draft, and no mark of an operation.
   */
  // `since`: it was not sent before that. Each looks somewhat further back by itself, because the clocks differ.
  findSent(what: { operation: string; messageId: string } | { draft: string; elsewhere?: true }, since: number, signal: AbortSignal): Promise<{ is: 'found'; ref: Ref } | { is: 'absent' } | { is: 'cannot-tell' }>;
  /**
   * Keeps a copy of a draft in the provider's own Drafts. Returns its place. A place of a draft names one version: when somebody goes on with it, that one has another place, also where the provider keeps it under the same name.
   * `before` is written over only while exactly this version lies there. It fails as `gone` when it does not any more, because somebody changed, sent or deleted it. Then nothing of ours lies there, and whoever keeps the copies looks for it first.
   * `threadRef`: the conversation it answers, for a provider that has them.
   * An error that `nothingPut` names says that surely nothing of ours lies there. After any other one it may, although nobody heard of it.
   */
  saveDraft?(before: Ref | null, mime: Uint8Array, signal: AbortSignal, threadRef?: string | null): Promise<Ref>;
  /** The draft that lies at this place now, with the place of the version that was read: another one than `ref` when somebody went on with it. Null: there is none any more. Provided with `saveDraft`. */
  readDraft?(ref: Ref, signal: AbortSignal): Promise<{ ref: Ref; raw: Uint8Array } | null>;
  /** Takes exactly this version away. `dropped` is only said when this very call did it. `changed`: somebody went on with it, whether that was read here or not, and it stays. `gone`: nothing is at this place any more, and nobody knows why. */
  dropDraft?(ref: Ref, signal: AbortSignal): Promise<'dropped' | 'changed' | 'gone'>;
  /**
   * Looks in the provider's Drafts for the newest mail with our header for this draft. A draft that was edited in another program lies at another place than the one we know.
   * `messageIds`: the Message-IDs that the copy can have. It is looked for by them first. Null does not prove that there is none: where there are very many drafts, only the newest are looked through.
   * `except`: places that are left out, because another draft of this name is known to lie there.
   */
  findDraft?(draft: string, signal: AbortSignal, messageIds?: string[], except?: Ref[]): Promise<Ref | null>;
  makeLabel?(name: string, signal: AbortSignal): Promise<{ ref: string; name: string }>;
  renameLabel?(ref: string, name: string, signal: AbortSignal): Promise<{ ref: string; name: string }>;
  dropLabel?(ref: string, signal: AbortSignal): Promise<{ ok: true } | { ok: false; text: string }>;
  /** Searches the whole mailbox at the provider, for mail that is not here yet. `get` brings what is found. */
  search?(query: string, limit: number, signal: AbortSignal): Promise<Ref[]>;
  close(): Promise<void>;
  /**
   * The automatic reply, where the provider answers by itself. Left out where there is no common way to set it. `read` and `set` throw `NotAllowed` when the person has to allow it first. `set` gives back what the provider has after it.
   * Words that somebody wrote there with looks stay as they are for as long as they say the same.
   */
  away?: { read(signal: AbortSignal, two?: boolean): Promise<Away>; set(away: Away, signal: AbortSignal, two?: boolean): Promise<Away> };
  /** The labels or folders as they are now, over a line that is open. Without a new sign-in, unlike `check`. */
  labels?(signal: AbortSignal): Promise<{ ref: string; name: string; color: string | null }[]>;
  /** How long this provider still wants to be left alone with everything, also with sending, in whole milliseconds. Left out where reading and sending go by two ways. */
  readonly rests?: number;
  /** The largest finished mail it takes, in bytes, as far as it has said so by now. */
  readonly largest?: number | null;
}
