/**
 * What is written, and what happens when it was changed in more than one place: in two tabs of this browser, or here and on another device. No state here:
 * the page asks for what it holds, and the browser's store asks for what lies there, inside one transaction.
 */
import type { Attachment, Draft, DraftBody } from '../../../shared/types.ts';

export type Body = Partial<DraftBody> & Pick<DraftBody, 'mode' | 'mailbox'>;
export type Writing = {
  /** The page's own key until the server has given the draft an id, and that id from then on. So there is one record for each draft of the server, in every tab. */
  id: string;
  /** Makes a new draft only once, however often it is asked for, and leads to it. `asked`: a request with it has left. */
  key: string; asked: boolean;
  /** The draft as the server had it when these words began. The next save names its revision. */
  draft: Draft | null; body: Body; unsaved: boolean; server: string; at: number;
  /** Words that say it may have gone out already. The person must agree before it is sent. */
  mayHaveGone: string | null;
  /** The tab these words were written in. Not set for what was only heard from the server. When that is not saved, a server that came back from a backup lacks it, and it gives way to anything that lies there already. */
  by?: string | undefined;
  /** The name of exactly these words. Other words have another one. Whoever writes over them must have seen them. */
  mark?: string | undefined;
  /** The draft that this one is another version of, while the server does not know it. */
  of?: string | undefined;
  /** Begun anew after a restore: the newest revision of the server that the backup was made on that these words go on from. */
  before?: number | undefined;
  /** How an answer or a passed-on mail began, before anybody wrote in it. */
  start?: Body | undefined;
  /** The assistant that wrote it, when the page has begun it anew: the server knows only then whose names stand in it. */
  author?: string | undefined;
  /** What each file became that went up: its place here, and its id. */
  names?: Record<string, string> | undefined;
  /** A save that has left and has no answer. The same one comes again before any other. */
  going?: { body: Body; revision: number; at: number } | undefined;
  /** Thrown away. Until this moment it can come back. */
  thrown?: number | undefined;
};

const NONE = { from: '', to: [], cc: [], bcc: [], subject: '', html: '', files: [], signature: true, quote: true };
const people = (some: readonly { name: string; email: string }[]) => JSON.stringify(some.map((one) => [one.name, one.email]));
const ids = (files: readonly Attachment[]) => files.map((one) => one.id).sort().join();
export const bodyOf = ({ mode, mailbox, from, thread, answers, to, cc, bcc, subject, html, files, signature, quote, remind }: Draft | DraftBody): DraftBody => ({ mode, mailbox, from, thread, answers, to, cc, bcc, subject, html, files, signature, quote, ...(remind === undefined ? {} : { remind }) });
/** The same mail: what it answers, sender, people, subject and words, when to say that nobody has answered, and the files too unless they are left out of account. */
export function same(one: Body, other: Body, files = true): boolean {
  const a = { ...NONE, ...one }, b = { ...NONE, ...other };
  return (a.answers ?? null) === (b.answers ?? null) && JSON.stringify(a.remind ?? null) === JSON.stringify(b.remind ?? null) && (['mode', 'mailbox', 'from', 'subject', 'html', 'signature', 'quote'] as const).every((x) => a[x] === b[x]) && (['to', 'cc', 'bcc'] as const).every((x) => people(a[x]) === people(b[x])) && (!files || ids(a.files) === ids(b.files));
}
/** Files as they are now: what was taken out or added there since these words began is out or in here too. */
export function filesNow(began: readonly Attachment[], there: readonly Attachment[], here: readonly Attachment[]): Attachment[] {
  const has = (all: readonly Attachment[], one: Attachment) => all.some((x) => x.id === one.id);
  return [...here.filter((one) => has(there, one) || !has(began, one)), ...there.filter((one) => !has(began, one) && !has(here, one))];
}
/** Not saved, and nobody wrote it: what a page still had of a draft that the server does not have any more. */
export const nobodys = (one: Writing): boolean => one.unsaved && one.by === undefined;
const newer = (a: Draft | null, b: Draft | null) => (a && b ? (b.revision > a.revision ? b : a) : a ?? b);
/** The number of a revision that nobody here has seen. The server keeps both when a save names it. */
const UNSEEN = -1_000_000;
/** Which revision of the server these words go on from. Less than any other: the server has given them no draft yet. */
export const rev = (one: Writing | null | undefined): number => one?.draft?.revision ?? -Infinity;
/** The first of all versions of a draft, by its id. */
export const firstOf = (one: Writing): string => one.of ?? one.draft?.versionOf ?? one.draft?.id ?? one.id;

/**
 * What the server says a draft is now, laid under what is here. What is written here and not saved is never replaced.
 * When its words are others there, the draft these words began with stays: the next save names that revision, and the server keeps both.
 */
export function hear(one: Writing | undefined, draft: Draft, server: string): Writing {
  const mark = `${draft.id} ${draft.revision}`;
  if (!one) return { id: draft.id, key: draft.key ?? draft.id, asked: true, draft, body: bodyOf(draft), unsaved: false, server, at: draft.savedAt, mayHaveGone: draft.mayHaveGone, mark };
  // Another key: the page has begun it anew after a restore, and this is what the backup has of it. The words here go on from that.
  const other = !one.draft && draft.key !== one.key;
  // Nobody has touched it there since the backup, and what is here was saved after that: then it is what these words were written over.
  const under = other && draft.revision === draft.restored && draft.revision <= (one.before ?? 0);
  if (!one.draft && nobodys(one) && !other) return { ...hear(undefined, draft, server), mayHaveGone: draft.mayHaveGone ?? one.mayHaveGone };
  if (!one.draft) {
    // Begun here, and the answer to its first save is not here: its words were the first revision, whoever has changed them since. If that has other words, another page was quicker and has not seen these.
    const first = one.going?.body ?? one.body, seen = under || (draft.revision === 1 && same(first, draft, false));
    return hear({ ...one, id: draft.id, asked: true, going: other ? undefined : one.going, draft: seen ? draft : { ...draft, ...first, revision: UNSEEN } }, draft, server);
  }
  const known = one.draft, { revision } = known;
  if (revision > draft.revision) return one;
  // What an agent asks about it changes no word of it, so it has no revision of its own.
  if (revision === draft.revision && known.askedToSend?.at !== draft.askedToSend?.at) return hear({ ...one, draft: { ...known, askedToSend: draft.askedToSend } }, draft, server);
  const mayHaveGone = draft.mayHaveGone ?? one.mayHaveGone;
  if (!one.unsaved) {
    if (revision < draft.revision) return { ...one, draft, body: bodyOf(draft), at: draft.savedAt, mayHaveGone, by: undefined, mark };
    // Our own save coming back. The words here are the ones that were saved, whatever the server made of them.
    return JSON.stringify(known.files) === JSON.stringify(draft.files) && draft.mayHaveGone === known.mayHaveGone ? one : { ...one, draft, body: { ...one.body, files: draft.files }, mayHaveGone };
  }
  // A warning counts at once, whatever else is written here.
  if (mayHaveGone !== one.mayHaveGone) one = { ...one, mayHaveGone };
  if (revision === draft.revision) return one;
  // Only its number or its files are new there, or it is what we have just sent, or another tab has.
  const began = same(known, draft, false) ? known : one.going && same(one.going.body, draft, false) ? one.going.body : same(one.body, draft, false) ? one.body : null;
  if (!began) return one;
  const files = filesNow(began.files ?? [], draft.files, one.body.files ?? []), now: Writing = { ...one, draft, body: { ...one.body, files }, mayHaveGone };
  // The server has these very words. No answer is needed any more.
  return same(now.body, draft) ? { ...now, unsaved: false, going: undefined } : now;
}

/** Thrown away and taken back, they are still these words. */
export const plain = (mark: string): string => mark.replace(/( back)+$/, '');
/**
 * This tab wants to write down what it holds, and something lies there. `saw`: the mark of what this tab last saw there.
 * `own`: nobody else has what it holds. `take`: what lies there is newer, and nothing of this tab is lost by it. `two`: both are words that somebody wrote.
 */
export function meet(there: Writing, mine: Writing, tab: string, saw: string | undefined, own: boolean): { put: Writing } | { take: true } | { two: true } {
  // Thrown away by somebody who had seen these very words. Only what was written since brings it back.
  if (there.thrown !== undefined) return own && there.mark !== mine.mark ? { put: mine } : { take: true };
  if (nobodys(there)) return { put: { ...mine, draft: newer(mine.draft, there.draft) } };
  if (nobodys(mine)) return { take: true };
  // Of two things that the same tab wrote the later one counts. The earlier one can have waited until there was room.
  if (there.unsaved && there.by !== undefined && there.by === mine.by && there.at > mine.at) return { take: true };
  // Thrown away in another tab and taken back there, once or more, they are the words that this one has seen.
  if ((there.by === tab && there.by !== undefined) || (there.mark !== undefined && saw !== undefined && plain(there.mark) === plain(saw))) return { put: { ...mine, draft: newer(mine.draft, there.draft) } };
  if (!there.unsaved) {
    if (rev(there) <= rev(mine)) return { put: mine };
    const now = hear(mine, there.draft!, mine.server);
    return now.draft!.revision === there.draft!.revision ? { put: now } : own ? { two: true } : { take: true };
  }
  if (same(there.body, mine.body) || (own && there.by === mine.by)) return own ? { put: { ...mine, draft: newer(mine.draft, there.draft) } } : { take: true };
  return own ? { two: true } : { take: true };
}
/** The names files have now in place of those they had while they went up. */
export const named = (html: string, names: Record<string, string>): string => (html.includes('mail-file:up-') ? html.replace(/mail-file:(up-[\w-]+)/g, (all, id: string) => (names[id] ? `mail-file:${names[id]}` : all)) : html);
