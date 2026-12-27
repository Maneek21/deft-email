/**
 * How mail is given to an assistant. What other people wrote stands under `from_the_mail` and nowhere else, without what a person would not see of it and without signs that nobody sees. What was left out is named beside it, in our words.
 * One answer holds so much and no more. A longer one names a mark (`more`) with which the rest is asked for.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { STATE } from '../../shared/sending.ts';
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
  who_has_it: z.string().nullable().describe('In a mailbox that is shared: who of the team sees to this thread. "me" is the person. Null: nobody has it. Only a person changes that.'),
  draft: z.object({ draft: z.string().nullable(), yours: z.boolean() }).nullable().describe('An answer is being written: by you, or by the person, and then it has no name here.'),
});
const Head = z.object({ subject: z.string(), people: People });
/** What the words of a mail lack, or hold and are not always seen. It is ours, so it stands outside of what comes from the mail. */
const Left = z.array(z.string()).describe('What stands in this mail and a person would not see, or not always. It is not in the words here, unless it says so.');
export const ListedShape = ThreadShape.extend({ left_out: Left, from_the_mail: Head.extend({ why: z.string().nullable().describe('Why it is in its group.'), begins: z.string().describe('The first words of the newest mail.') }) });
export const FoundShape = ThreadShape.extend({ mail: z.string().describe('The mail in which the words stand.'), left_out: Left, from_the_mail: Head.extend({ found: z.string() }) });
export const FileShape = z.object({ file: z.string(), name: z.string(), type: z.string(), size: z.number().int().describe('In bytes.') });
export const MailShape = z.object({
  mail: z.string().nullable().describe('Null: it is still on its way out, so nothing can be done with it yet.'), at: Time, new: z.boolean().describe('It came since you last read this thread.'), mine: z.boolean().describe('The person wrote it, or somebody who shares the mailbox.'), sent_by: z.string().nullable(), written_by_agent: z.string().nullable(), sending: z.string().nullable().describe('How it stands with a mail of the person that has not gone, or not to everybody. Null: it has gone, or it came in.'), unread: z.boolean(), place: z.string(),
  suspicious: z.boolean().describe('Email itself warns the person of this sender. Why stands in "warning".'), left_out: Left, pictures: z.number().int().describe('Pictures from outside that were not loaded.'),
  not_here: z.string().nullable().describe('Why the words are not here.'), text_from: z.number().int().describe('Where in the text this answer begins. 0: at its beginning.'),
  from_the_mail: z.object({
    from: z.string(), to: People, cc: People, answers_go_to: People, warning: z.string().nullable().describe('Why Email warns of the sender. It repeats names and addresses out of the mail.'), text: z.string(), files: z.array(FileShape.extend({ file: z.string().nullable().describe('For "read_file". Null: the mail is still on its way out.') })),
    invitation: z.object({ title: z.string(), start: Time, end: Time, all_day: z.boolean(), place: z.string(), from: z.string(), repeats: z.string().nullable(), kind: z.string(), answer: z.string().nullable() }).nullable(),
  }),
});
const WHY: Record<Unseen['why'], (letters: number) => string> = {
  hidden: (n) => `${n} letters that the mail itself hides`, colour: (n) => `${n} letters in the colour of what lies under them`, small: (n) => `${n} letters that are too small to be read`, beside: (n) => `${n} letters that stand beside the page`,
  signs: (n) => `${n} signs that nobody sees and that can stand for letters`, some: (n) => `${n} letters that a person sees only in some windows, or after a press. They stand in the text.`, perhaps: () => 'Nothing for certain. But the mail has rules for its looks that can not be checked, so some of the words that stand in the text may be hidden from a person.',
};

/** A colleague by name, as the person of this agent is told of them. */
function hasIt({ store }: Pick<Deps, 'store'>, who: Agent, { owner }: ThreadRow): string | null {
  if (owner === null) return null;
  const one = store.db.prepare('SELECT id, name FROM people WHERE deft = ? AND workspace = ? AND person = ?').get(who.person.deft, who.person.workspace, owner) as { id: string; name: string } | undefined;
  return !one ? 'a colleague' : one.id === who.person.id ? 'me' : words(one.name, 300);
}

// ── Rows ────────────────────────────────────────────────────────
/** What is in the row of a thread and no word of a stranger. */
function rowOf(deps: Pick<Deps, 'store'>, who: Agent, row: ThreadRow): z.input<typeof ThreadShape> {
  const { store } = deps, labels = new Map(store.labels(row.mailbox).map((one) => [one.id, one.name])), own = store.db.prepare('SELECT id FROM drafts WHERE thread = ? AND agent = ? AND sent_at IS NULL ORDER BY saved_at DESC').pluck().get(row.id, who.agent) as string | undefined;
  return {
    thread: row.id, version: row.version, mailbox: row.mailbox, at: time(row.at), unread: row.unread, starred: row.starred, mails: row.count, files: row.files, places: row.places, group: row.group, due: row.due === null ? null : time(row.due), snoozed_until: row.snoozedUntil === null ? null : time(row.snoozedUntil),
    labels: row.labels.map((label) => ({ label, name: words(labels.get(label) ?? '') })), waits_for_answer: row.waits ? { since: time(row.waits.since), until: time(row.waits.until), over: row.waits.back !== null } : null,
    who_has_it: hasIt(deps, who, row),
    draft: own ? { draft: own, yours: true } : row.draft ? { draft: null, yours: false } : null,
  };
}
const headOf = (row: ThreadRow): z.input<typeof Head> => ({ subject: words(row.subject), people: row.people.slice(-10).map((one) => (one.me ? 'me' : named(one))) });

/** For a list nobody waits long for one mail. What was not looked at by then is not said. */
const QUICK = 1000;
/** So many letters are remembered, for all mails together, and so long that a mail could not be looked through in time. */
const REMEMBERED = 10_000_000, RESTS = 10 * 60_000;
type Seen = { words: Promise<SeenWords>; letters: number; /** It took too long. Until then nobody tries it again. */ failed: number | null };
const seen = new WeakMap<object, { all: Map<string, Seen>; letters: number }>();
/**
 * The words that a person sees of this HTML, and what is left out of them. They are remembered, also for a whole mail: a list and a search ask for many at once, and an assistant can read the same thread again and again, while everybody else waits for the one place where mail is looked through.
 * `quick`: not all of it is needed. What was looked through whole serves for that too, and not the other way round.
 */
export function look({ store }: Pick<Deps, 'store'>, html: string, quick = false): Promise<SeenWords> {
  if (!html) return Promise.resolve({ text: '', left: [] });
  const here = seen.get(store) ?? { all: new Map<string, Seen>(), letters: 0 }, { all } = here, whole = createHash('sha256').update(html).digest('base64url'), key = quick ? `${whole} quick` : whole;
  seen.set(store, here);
  const known = (name: string, failed: boolean) => { const one = all.get(name); if (!one || (one.failed !== null && (!failed || store.now() - one.failed > RESTS))) return undefined; all.delete(name); all.set(name, one); return one; };
  const there = known(key, true) ?? (quick ? known(whole, false) : undefined);
  if (there) return there.words;
  const drop = (name: string) => { here.letters -= all.get(name)?.letters ?? 0; all.delete(name); };
  drop(key);
  const made: Seen = { letters: 0, failed: null, words: seenWordsApart(html, ...quick ? [QUICK] : []) };
  made.words.then(({ text }) => { made.letters = text.length; }, () => { made.failed = store.now(); }).finally(() => {
    if (all.get(key) !== made) return;
    here.letters += made.letters;
    while (here.letters > REMEMBERED || all.size > 2000) drop(all.keys().next().value!);
  });
  all.set(key, made);
  return made.words;
}
/** The words of a mail in the store, for a list. Nothing, when it could not be looked through. */
const wordsIn = (deps: Pick<Deps, 'store'>, mail: string): Promise<SeenWords> => look(deps, deps.store.mail(mailboxOf(mail)).part<View>(mail, 'view')?.html ?? '', true).catch(() => ({ text: '', left: [] }));
/** The first words of a mail as a person sees them. The ones in a row of the page can hold words that are only hidden by their colour. */
const beginsOf = ({ text }: SeenWords): string => words(snippet(text));
export const said = (left: Unseen[]): string[] => left.map(({ why, letters }) => WHY[why](letters));
/** One after the other: so an assistant has one mail in the line of everybody and not fifty. */
export async function listed(deps: Pick<Deps, 'store'>, who: Agent, rows: ThreadRow[]): Promise<z.input<typeof ListedShape>[]> {
  const out: z.input<typeof ListedShape>[] = [];
  for (const row of rows) {
    const last = sql(deps.store.mail(row.mailbox), 'SELECT name FROM messages WHERE thread = ? ORDER BY at DESC, name DESC LIMIT 1').pluck().get(row.id) as string | undefined, seen = last === undefined ? { text: '', left: [] } : await wordsIn(deps, last);
    out.push({ ...rowOf(deps, who, row), left_out: said(seen.left), from_the_mail: { ...headOf(row), why: row.why === null ? null : words(row.why), begins: beginsOf(seen) } });
  }
  return out;
}
/** `text`: about one line around what was found, with marks around the words. It is given out only when a person sees it too. */
export async function found(deps: Pick<Deps, 'store'>, who: Agent, hits: { thread: ThreadRow; message: string; text: string }[]): Promise<z.input<typeof FoundShape>[]> {
  const tight = (text: string) => text.replace(/\s+/g, ''), out: z.input<typeof FoundShape>[] = [];
  for (const { thread, message, text } of hits) {
    const line = words(text.replace(/[\u0001\u0002]/g, '')), core = tight(line.replace(/^… | …$|…$/g, ''));
    const seen = await wordsIn(deps, message), files = deps.store.mail(mailboxOf(message)).message(message)?.files ?? [];
    const shown = tight(seen.text).includes(core) || files.some((one) => tight(words(one.name)).includes(core)) ? line : beginsOf(seen);
    out.push({ ...rowOf(deps, who, thread), mail: message, left_out: said(seen.left), from_the_mail: { ...headOf(thread), found: shown } });
  }
  return out;
}

// ── A thread ────────────────────────────────────────────────────
/** Where an answer goes on: at this mail, and at this letter of its text. `before`: the version of the thread when it was read the time before. `version`: the one it had when the first part was given. What came since then was in no part. */
export type Point = { mail: string; at: number; before: number; version: number };
export const pointOf = (cursor: string | undefined): Point | null => {
  try { const [mail, at, before, version] = JSON.parse(Buffer.from(cursor ?? '', 'base64url').toString('utf8')) as unknown[]; return typeof mail === 'string' && [at, before, version].every(Number.isSafeInteger) ? { mail, at: Math.max(0, at as number), before: before as number, version: version as number } : null; } catch { return null; }
};
export const OneThread = ThreadShape.extend({ from_the_mail: Head, asks: z.string().nullable().describe('What you asked the person about the draft in it. They have not said anything yet.'), mails_newest_first: z.array(MailShape), more: More });
/** `before`: the version it had when this agent read it the last time. `version`: the one it has for this agent now, which in a later part is that of the first. Zero: it never has. */
export async function wholeOf(deps: Deps, who: Agent, thread: Thread, point: Point | null, before: number, version: number): Promise<z.input<typeof OneThread>> {
  const all = thread.messages.toReversed(), file = deps.store.mail(thread.mailbox), came = new Map(file.messages(thread.id).map((one) => [one.id, one.since]));
  const from = Math.max(0, point ? all.findIndex((one) => one.id === point.mail) : 0), out: z.input<typeof MailShape>[] = [];
  let room = ROOM, more: Point | null = null;
  for (let i = from; i < all.length; i++) {
    const one = all[i]!, start = i === from && point && one.id === point.mail ? point.at : 0;
    if (room < 500 || out.length === MAILS) { more = { mail: one.id, at: start, before, version }; break; }
    const { text, left, unread } = await wordsOf(deps, one, i === all.length - 1).then((it) => ({ ...it, unread: null }), () => ({ text: '', left: [], unread: 'The words of this mail could not be looked through, so they are not given out. The person can read it in Email.' })), part = piece(text, start, room);
    room -= part.length + 500;
    out.push({ ...mailOf(one, part, left, start, (came.get(one.id) ?? 0) > before, file.hasMessage(one.id)), ...(unread === null ? {} : { not_here: unread }) });
    if (start + part.length < text.length) { more = { mail: one.id, at: start + part.length, before, version }; break; }
  }
  // Filing goes by the version, so one that came between two parts stays where it is.
  return { ...rowOf(deps, who, thread), version, from_the_mail: headOf(thread), asks: deps.store.db.prepare("SELECT asked_to_send ->> 'note' FROM drafts WHERE thread = ? AND agent = ? AND sent_at IS NULL AND asked_to_send IS NOT NULL").pluck().get(thread.id, who.agent) as string | undefined ?? null, mails_newest_first: out, more: more && Buffer.from(JSON.stringify([more.mail, more.at, more.before, more.version])).toString('base64url') };
}
/** What a person sees of a mail. The older mail that is quoted under the first one of a thread stands nowhere else, so there it is given too, with a ">" before each line. */
export async function wordsOf(deps: Pick<Deps, 'store'>, { html, quoted, missing }: Message, first: boolean): Promise<SeenWords> {
  if (missing !== null) return { text: '', left: [] };
  const own = await look(deps, html), older = first && quoted ? await look(deps, quoted) : null;
  if (!older) return own;
  // Nothing of it can be left to see, and still words were left out.
  return { text: older.text ? `${own.text}\n\n${older.text.split('\n').map((line) => `> ${line}`).join('\n')}`.trim() : own.text, left: [...own.left, ...older.left] };
}
/** How it stands with a mail of ours. One that has gone needs no words. */
const sendingOf = ({ outgoing: out }: Message): string | null => (!out || out.state === 'accepted' ? null : [STATE[out.state].row, ...(out.state === 'scheduled' ? [time(out.goesAt)] : [])].join(': '));
/** `here`: it lies in the mailbox. One of ours that is still on its way has a name that opens nothing. */
const mailOf = (one: Message, text: string, left: Unseen[], start: number, fresh: boolean, here: boolean): z.input<typeof MailShape> => ({
  mail: here ? one.id : null, at: time(one.at), new: fresh, mine: one.mine, sent_by: one.sentBy?.name ?? null, written_by_agent: one.draftedBy, sending: sendingOf(one), unread: one.unread, place: sendingOf(one) !== null && !here ? 'on its way' : one.place, suspicious: one.warning !== null, left_out: said(left), pictures: one.pictures, not_here: one.missing, text_from: start,
  from_the_mail: {
    from: named(one.from), to: one.to.slice(0, 50).map(named), cc: one.cc.slice(0, 50).map(named), answers_go_to: one.replyTo.slice(0, 10).map(named), warning: one.warning === null ? null : words(one.warning), text, files: one.files.filter((file) => !file.inline).map(({ id, name, type, size }) => ({ file: here ? id : null, name: words(name), type, size })),
    invitation: one.invite && { title: words(one.invite.title), start: time(one.invite.start), end: time(one.invite.end), all_day: one.invite.allDay, place: words(one.invite.place), from: named(one.invite.organiser), repeats: one.invite.repeats, kind: one.invite.method, answer: one.invite.answer },
  },
});
