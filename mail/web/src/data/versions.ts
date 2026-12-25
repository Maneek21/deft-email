/**
 * What is written, and what happens when it was changed in more than one place: in two tabs of this browser, or here and on another device. No state here:
 * the page asks for what it holds, and the browser's store asks for what lies there, inside one transaction.
 */
import type { Attachment, Draft, DraftBody } from '../../../shared/types.ts';
import type { Saw } from './waiting.ts';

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
  /** The tab these words were written in. Not set for what was only heard from the server. */
  by?: string | undefined;
  /** The name of exactly these words. Other words have another one. Whoever writes over them must have seen them. */
  mark?: string | undefined;
  /** The draft that this one is another version of, while the server does not know it. */
  of?: string | undefined;
  /** How an answer or a passed-on mail began, before anybody wrote in it. */
  start?: Body | undefined;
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
export const bodyOf = ({ mode, mailbox, from, thread, answers, to, cc, bcc, subject, html, files, signature, quote }: Draft | DraftBody): DraftBody => ({ mode, mailbox, from, thread, answers, to, cc, bcc, subject, html, files, signature, quote });
/** The same mail: sender, people, subject and words, and the files too unless they are left out of account. */
export function same(one: Body, other: Body, files = true): boolean {
  const a = { ...NONE, ...one }, b = { ...NONE, ...other };
  return (['mode', 'mailbox', 'from', 'subject', 'html', 'signature', 'quote'] as const).every((x) => a[x] === b[x]) && (['to', 'cc', 'bcc'] as const).every((x) => people(a[x]) === people(b[x])) && (!files || ids(a.files) === ids(b.files));
}
/** Files as they are now: what was taken out or added there since these words began is out or in here too. */
export function filesNow(began: readonly Attachment[], there: readonly Attachment[], here: readonly Attachment[]): Attachment[] {
  const has = (all: readonly Attachment[], one: Attachment) => all.some((x) => x.id === one.id);
  return [...here.filter((one) => has(there, one) || !has(began, one)), ...there.filter((one) => !has(began, one) && !has(here, one))];
}
const newer = (a: Draft | null, b: Draft | null) => (a && b ? (b.revision > a.revision ? b : a) : a ?? b);
/** The first of all versions of a draft, by its id. */
export const firstOf = (one: Writing): string => one.of ?? one.draft?.versionOf ?? one.draft?.id ?? one.id;

/**
 * What the server says a draft is now, laid under what is here. What is written here and not saved is never replaced.
 * When its words are others there, the draft these words began with stays: the next save names that revision, and the server keeps both.
 */
export function hear(one: Writing | undefined, draft: Draft, server: string): Writing {
  const mark = `${draft.id} ${draft.revision}`;
  if (!one) return { id: draft.id, key: draft.key ?? draft.id, asked: true, draft, body: bodyOf(draft), unsaved: false, server, at: draft.savedAt, mayHaveGone: draft.mayHaveGone, mark };
  // Begun here, and the answer to its first save is not here: its words were the first revision, whoever has changed them since.
  if (!one.draft) return hear({ ...one, id: draft.id, asked: true, draft: draft.revision === 1 ? draft : { ...draft, ...(one.going?.body ?? one.body), revision: 1 } }, draft, server);
  const known = one.draft, { revision } = known;
  if (revision > draft.revision) return one;
  const mayHaveGone = draft.mayHaveGone ?? one.mayHaveGone;
  if (!one.unsaved) {
    if (revision < draft.revision) return { ...one, draft, body: bodyOf(draft), at: draft.savedAt, mayHaveGone, by: undefined, mark };
    // Our own save coming back. The words here are the ones that were saved, whatever the server made of them.
    return JSON.stringify(known.files) === JSON.stringify(draft.files) && draft.mayHaveGone === known.mayHaveGone ? one : { ...one, draft, body: { ...one.body, files: draft.files }, mayHaveGone };
  }
  // A warning counts at once, whatever else is written here.
  if (mayHaveGone !== one.mayHaveGone) one = { ...one, mayHaveGone };
  if (revision === draft.revision) return one;
  // Only its number or its files are new there, or it is what we have just sent.
  const began = same(known, draft, false) ? known : one.going && same(one.going.body, draft, false) ? one.going.body : null;
  if (!began) return one;
  const files = filesNow(began.files ?? [], draft.files, one.body.files ?? []), now: Writing = { ...one, draft, body: { ...one.body, files }, mayHaveGone };
  // The server has these very words. No answer is needed any more.
  return one.going?.at === one.at && same(now.body, draft) ? { ...now, unsaved: false, going: undefined } : now;
}

/**
 * This tab wants to write down what it holds, and something lies there. `saw`: the mark of what this tab last saw there.
 * `take`: what lies there is newer, and nothing of this tab is lost by it. `two`: both are words that somebody wrote.
 */
export function meet(there: Writing, mine: Writing, tab: string, saw: string | undefined): { put: Writing } | { take: true } | { two: true } {
  const own = mine.unsaved && mine.by === tab;
  if (there.thrown !== undefined) return own ? { put: mine } : { take: true };
  if ((there.by === tab && there.by !== undefined) || (there.mark !== undefined && there.mark === saw)) return { put: { ...mine, draft: newer(mine.draft, there.draft) } };
  if (!there.unsaved) {
    if ((there.draft?.revision ?? 0) <= (mine.draft?.revision ?? 0)) return { put: mine };
    const now = hear(mine, there.draft!, mine.server);
    return now.draft!.revision === there.draft!.revision ? { put: now } : { two: true };
  }
  if (same(there.body, mine.body)) return own ? { put: { ...mine, draft: newer(mine.draft, there.draft) } } : { take: true };
  return own ? { two: true } : { take: true };
}

// ── What was seen when Send was pressed ─────────────────────────
type Seen = Pick<Saw, 'body' | 'files' | 'signature'>;
/** The names files have now in place of those they had while they went up. */
export const named = (html: string, names: Record<string, string>): string => (html.includes('mail-file:up-') ? html.replace(/mail-file:(up-[\w-]+)/g, (all, id: string) => (names[id] ? `mail-file:${names[id]}` : all)) : html);
/**
 * Why the draft is not the one that was seen any more, or null when it is. What the page does by itself after the press is no difference: the ids that files get when they are up,
 * a picture that is not in the text any more and is taken out, the revision each file makes.
 */
export function differs(saw: Seen, now: Seen, names: Record<string, string>): 'words' | 'signature' | { file: string } | null {
  const plain = ({ body, files }: Seen) => { const html = named(body.html ?? '', names), all = files.map((one) => ({ ...one, id: names[one.id] ?? one.id })).filter((one) => !one.inline || html.includes(`mail-file:${one.id}`)); return { body: { ...body, html }, files: new Map(all.map((one) => [one.id, one.name])) }; };
  const then = plain(saw), is = plain(now), lost = [...then.files].find(([id]) => !is.files.has(id));
  if (lost) return { file: lost[1] };
  // What the page left open was filled in by the server.
  if (!same({ ...is.body, ...then.body }, is.body, false) || then.files.size !== is.files.size) return 'words';
  return (then.body.signature ?? true) && (saw.signature ?? '') !== (now.signature ?? '') ? 'signature' : null;
}
