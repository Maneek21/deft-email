/**
 * How mail is given to an assistant. What other people wrote stands under `from_the_mail` and nowhere else, without what a person would not see of it and without signs that nobody sees. What was left out is named beside it, in our words.
 * One answer holds so much and no more. A longer one names a mark (`more`) with which the rest is asked for.
 */
import { z } from 'zod';
import type { Address, Message, Thread, ThreadRow } from '../../shared/types.ts';
import type { Who } from '../auth/access.ts';
import { withoutTurns } from '../content/ends.ts';
import { seenWordsApart, snippet, withoutSigns, type SeenWords, type Unseen, type View } from '../content/index.ts';
import type { Deps } from '../http.ts';
import { mailboxOf } from '../store/names.ts';
import { sql } from '../sync/file.ts';

export type Agent = Who & { is: 'agent' };
/** So many letters of mail stand in one answer. Well-known programs put an answer of more than 50,000 aside. */
export const ROOM = 30_000;
/** So many mails of a thread stand in one answer. */
const MAILS = 20;

export const words = (text: string, most = 2000): string => { const clean = withoutTurns(withoutSigns(text)); return clean.length > most ? `${clean.slice(0, most - 1).toWellFormed()}…` : clean.toWellFormed(); };
/** So much of a text from here on, and never half of a sign. */
export const piece = (text: string, from: number, most: number): string => { const end = from + most, half = end < text.length && /[\ud800-\udbff]/.test(text[end - 1] ?? ''); return text.slice(from, half ? end - 1 : end).toWellFormed(); };
export const named = ({ name, email }: Address): string => words(name && name !== email ? `${name} <${email}>` : email, 700);
export const time = (at: number): string => new Date(at).toISOString();

// ── Shapes ──────────────────────────────────────────────────────
const Time = z.string().describe('ISO 8601, UTC');
export const More = z.string().nullable().describe('Give this back as "cursor" for the rest. Null: that was all.');
const People = z.array(z.string());
const Label = z.object({ label: z.string(), name: z.string() });
export const ThreadShape = z.object({
  thread: z.string(), version: z.number().int().describe('Give it back when you file the thread.'), mailbox: z.string(), at: Time, unread: z.boolean(), starred: z.boolean(), mails: z.number().int(), files: z.number().int(), places: z.array(z.string()),
  group: z.enum(['needs', 'waiting', 'rest']).describe('needs: it needs the person. waiting: they wait for somebody. rest: everything else.'), due: Time.nullable(), snoozed_until: Time.nullable(), labels: z.array(Label),
  waits_for_answer: z.object({ since: Time, until: Time, over: z.boolean().describe('The person was told that nobody has answered.') }).nullable().describe('The person asked to be told if nobody answers. Only they change that.'),
  draft: z.object({ draft: z.string().nullable(), yours: z.boolean() }).nullable().describe('An answer is being written: by you, or by the person, and then it has no name here.'),
});
const Head = z.object({ subject: z.string(), people: People });
export const ListedShape = ThreadShape.extend({ from_the_mail: Head.extend({ why: z.string().nullable().describe('Why it is in its group.'), begins: z.string().describe('The first words of the newest mail.') }) });
export const FoundShape = ThreadShape.extend({ mail: z.string().describe('The mail in which the words stand.'), from_the_mail: Head.extend({ found: z.string() }) });
export const FileShape = z.object({ file: z.string(), name: z.string(), type: z.string(), size: z.number().int().describe('In bytes.') });
export const MailShape = z.object({
  mail: z.string(), at: Time, new: z.boolean().describe('It came since you last read this thread.'), mine: z.boolean().describe('The person wrote it, or somebody who shares the mailbox.'), sent_by: z.string().nullable(), written_by_agent: z.string().nullable(), unread: z.boolean(), place: z.string(),
  suspicious: z.boolean().describe('Email itself warns the person of this sender. Why stands in "warning".'), left_out: z.array(z.string()).describe('What stands in the mail and a person would not see, or not always. It is not in the text, unless it says so.'), pictures: z.number().int().describe('Pictures from outside that were not loaded.'),
  not_here: z.string().nullable().describe('Why the words are not here.'), text_from: z.number().int().describe('Where in the text this answer begins. 0: at its beginning.'),
  from_the_mail: z.object({
    from: z.string(), to: People, cc: People, answers_go_to: People, warning: z.string().nullable().describe('Why Email warns of the sender. It repeats names and addresses out of the mail.'), text: z.string(), files: z.array(FileShape),
    invitation: z.object({ title: z.string(), start: Time, end: Time, all_day: z.boolean(), place: z.string(), from: z.string(), repeats: z.string().nullable(), kind: z.string(), answer: z.string().nullable() }).nullable(),
  }),
});
const WHY: Record<Unseen['why'], (letters: number) => string> = {
  hidden: (n) => `${n} letters that the mail itself hides`, colour: (n) => `${n} letters in the colour of what lies under them`, small: (n) => `${n} letters that are too small to be read`, beside: (n) => `${n} letters that stand beside the page`,
  signs: (n) => `${n} signs that nobody sees and that can stand for letters`, some: (n) => `${n} letters that a person sees only in some windows, or after a press. They stand in the text.`, perhaps: () => 'Nothing for certain. But the mail has rules for its looks that can not be checked, so some of the words that stand in the text may be hidden from a person.',
};

// ── Rows ────────────────────────────────────────────────────────
/** What is in the row of a thread and no word of a stranger. */
function rowOf(deps: Pick<Deps, 'store'>, who: Agent, row: ThreadRow): z.input<typeof ThreadShape> {
  const { store } = deps, labels = new Map(store.labels(row.mailbox).map((one) => [one.id, one.name])), own = store.db.prepare('SELECT id FROM drafts WHERE thread = ? AND agent = ? AND sent_at IS NULL ORDER BY saved_at DESC').pluck().get(row.id, who.agent) as string | undefined;
  return {
    thread: row.id, version: row.version, mailbox: row.mailbox, at: time(row.at), unread: row.unread, starred: row.starred, mails: row.count, files: row.files, places: row.places, group: row.group, due: row.due === null ? null : time(row.due), snoozed_until: row.snoozedUntil === null ? null : time(row.snoozedUntil),
    labels: row.labels.map((label) => ({ label, name: words(labels.get(label) ?? '') })), waits_for_answer: row.waits ? { since: time(row.waits.since), until: time(row.waits.until), over: row.waits.back !== null } : null,
    draft: own ? { draft: own, yours: true } : row.draft ? { draft: null, yours: false } : null,
  };
}
const headOf = (row: ThreadRow): z.input<typeof Head> => ({ subject: words(row.subject), people: row.people.slice(-10).map((one) => (one.me ? 'me' : named(one))) });

/** For a list nobody waits long for one mail. What was not looked at by then is not said. */
const QUICK = 1000;
/** So many letters are remembered, for all mails together. */
const REMEMBERED = 10_000_000;
type Seen = { text: Promise<string>; letters: number };
const seen = new WeakMap<object, { all: Map<string, Seen>; letters: number }>();
/** The words of a mail that a person sees. They are remembered, because a list and a search ask for many at once, and mostly for the same ones again. */
function seenIn({ store }: Pick<Deps, 'store'>, mail: string): Promise<string> {
  const view = store.mail(mailboxOf(mail)).part<View>(mail, 'view'), html = view?.html ?? '', here = seen.get(store) ?? { all: new Map<string, Seen>(), letters: 0 }, { all } = here, key = `${mail} ${html.length} ${view?.form ?? 0}`, there = all.get(key);
  seen.set(store, here);
  if (!html) return Promise.resolve('');
  if (there) { all.delete(key); all.set(key, there); return there.text; }
  const drop = (name: string) => { here.letters -= all.get(name)?.letters ?? 0; all.delete(name); };
  const made: Seen = { letters: 0, text: seenWordsApart(html, QUICK).then(({ text }) => {
    if (all.get(key) === made) { made.letters = text.length; here.letters += text.length; while (here.letters > REMEMBERED || all.size > 2000) drop(all.keys().next().value!); }
    return text;
  }, () => { if (all.get(key) === made) drop(key); return ''; }) };
  all.set(key, made);
  return made.text;
}
/** The first words of a mail as a person sees them. The ones in a row of the page can hold words that are only hidden by their colour. */
const begins = async (deps: Pick<Deps, 'store'>, mail: string): Promise<string> => words(snippet(await seenIn(deps, mail)));
export async function listed(deps: Pick<Deps, 'store'>, who: Agent, rows: ThreadRow[]): Promise<z.input<typeof ListedShape>[]> {
  return Promise.all(rows.map(async (row) => {
    const last = sql(deps.store.mail(row.mailbox), 'SELECT name FROM messages WHERE thread = ? ORDER BY at DESC, name DESC LIMIT 1').pluck().get(row.id) as string | undefined;
    return { ...rowOf(deps, who, row), from_the_mail: { ...headOf(row), why: row.why === null ? null : words(row.why), begins: last === undefined ? '' : await begins(deps, last) } };
  }));
}
/** `text`: about one line around what was found, with marks around the words. It is given out only when a person sees it too. */
export async function found(deps: Pick<Deps, 'store'>, who: Agent, hits: { thread: ThreadRow; message: string; text: string }[]): Promise<z.input<typeof FoundShape>[]> {
  const tight = (text: string) => text.replace(/\s+/g, '');
  return Promise.all(hits.map(async ({ thread, message, text }) => {
    const line = words(text.replace(/[\u0001\u0002]/g, '')), core = tight(line.replace(/^… | …$|…$/g, ''));
    const seen = tight(await seenIn(deps, message)), files = deps.store.mail(mailboxOf(message)).message(message)?.files ?? [];
    const shown = seen.includes(core) || files.some((one) => tight(words(one.name)).includes(core)) ? line : await begins(deps, message);
    return { ...rowOf(deps, who, thread), mail: message, from_the_mail: { ...headOf(thread), found: shown } };
  }));
}

// ── A thread ────────────────────────────────────────────────────
/** Where an answer goes on: at this mail, and at this letter of its text. `before`: the version of the thread when it was read the time before. */
type Point = { mail: string; at: number; before: number };
const pointOf = (cursor: string | undefined): Point | null => {
  try { const [mail, at, before] = JSON.parse(Buffer.from(cursor ?? '', 'base64url').toString('utf8')) as unknown[]; return typeof mail === 'string' && Number.isSafeInteger(at) && Number.isSafeInteger(before) ? { mail, at: Math.max(0, at as number), before: before as number } : null; } catch { return null; }
};
export const OneThread = ThreadShape.extend({ from_the_mail: Head, asks: z.string().nullable().describe('What you asked the person about the draft in it. They have not said anything yet.'), mails_newest_first: z.array(MailShape), more: More });
/** `last`: the version it had when this agent read it before. Null: it never has. */
export async function wholeOf(deps: Deps, who: Agent, thread: Thread, cursor: string | undefined, last: () => string | null): Promise<z.input<typeof OneThread>> {
  const point = pointOf(cursor), before = point?.before ?? Number(last() ?? 0), all = thread.messages.toReversed(), came = new Map(deps.store.mail(thread.mailbox).messages(thread.id).map((one) => [one.id, one.since]));
  const from = Math.max(0, point ? all.findIndex((one) => one.id === point.mail) : 0), out: z.input<typeof MailShape>[] = [];
  let room = ROOM, more: Point | null = null;
  for (let i = from; i < all.length; i++) {
    const one = all[i]!, start = i === from && point && one.id === point.mail ? point.at : 0;
    if (room < 500 || out.length === MAILS) { more = { mail: one.id, at: start, before }; break; }
    const { text, left, unread } = await wordsOf(one, i === all.length - 1).then((it) => ({ ...it, unread: null }), () => ({ text: '', left: [], unread: 'The words of this mail could not be looked through, so they are not given out. The person can read it in Email.' })), part = piece(text, start, room);
    room -= part.length + 500;
    out.push({ ...mailOf(one, part, left, start, (came.get(one.id) ?? 0) > before), ...(unread === null ? {} : { not_here: unread }) });
    if (start + part.length < text.length) { more = { mail: one.id, at: start + part.length, before }; break; }
  }
  return { ...rowOf(deps, who, thread), from_the_mail: headOf(thread), asks: deps.store.db.prepare("SELECT asked_to_send ->> 'note' FROM drafts WHERE thread = ? AND agent = ? AND sent_at IS NULL AND asked_to_send IS NOT NULL").pluck().get(thread.id, who.agent) as string | undefined ?? null, mails_newest_first: out, more: more && Buffer.from(JSON.stringify([more.mail, more.at, more.before])).toString('base64url') };
}
/** What a person sees of a mail. The older mail that is quoted under the first one of a thread stands nowhere else, so there it is given too, with a ">" before each line. */
async function wordsOf({ html, quoted, missing }: Message, first: boolean): Promise<SeenWords> {
  if (missing !== null) return { text: '', left: [] };
  const own = await seenWordsApart(html), older = first && quoted ? await seenWordsApart(quoted) : null;
  if (!older?.text) return own;
  return { text: `${own.text}\n\n${older.text.split('\n').map((line) => `> ${line}`).join('\n')}`.trim(), left: [...own.left, ...older.left] };
}
const mailOf = (one: Message, text: string, left: Unseen[], start: number, fresh: boolean): z.input<typeof MailShape> => ({
  mail: one.id, at: time(one.at), new: fresh, mine: one.mine, sent_by: one.sentBy?.name ?? null, written_by_agent: one.draftedBy, unread: one.unread, place: one.place, suspicious: one.warning !== null, left_out: left.map(({ why, letters }) => WHY[why](letters)), pictures: one.pictures, not_here: one.missing, text_from: start,
  from_the_mail: {
    from: named(one.from), to: one.to.slice(0, 50).map(named), cc: one.cc.slice(0, 50).map(named), answers_go_to: one.replyTo.slice(0, 10).map(named), warning: one.warning === null ? null : words(one.warning), text, files: one.files.filter((file) => !file.inline).map(({ id, name, type, size }) => ({ file: id, name: words(name), type, size })),
    invitation: one.invite && { title: words(one.invite.title), start: time(one.invite.start), end: time(one.invite.end), all_day: one.invite.allDay, place: words(one.invite.place), from: named(one.invite.organiser), repeats: one.invite.repeats, kind: one.invite.method, answer: one.invite.answer },
  },
});
