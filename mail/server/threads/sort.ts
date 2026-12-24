/** Puts threads into their groups with what is known of their mails. The rules are in groups.ts and signs.ts. */
import { bareSubject, type View } from '../content/index.ts';
import type { Deps } from '../http.ts';
import type { Changed, Guess, MailFile, ReadMail, StoredMessage } from '../store/mailbox.ts';
import { together } from '../sync/changes.ts';
import { fileOf, sql } from '../sync/file.ts';
import { groupOf, REST, type Mail } from './groups.ts';
import { FORM, signsOf, type Said, type Signs } from './signs.ts';

const low = (email: string) => email.trim().toLowerCase();
export const ownOf = ({ store }: Pick<Deps, 'store'>, mailbox: string): Set<string> => { const row = store.mailbox(mailbox); return new Set(row ? [low(row.email), ...row.sendAs.map((one) => low(one.email))] : []); };
/** The first names somebody may be called by in this mailbox. */
export function calledOf({ store }: Pick<Deps, 'store'>, mailbox: string): string[] {
  const row = store.mailbox(mailbox);
  if (!row) return [];
  const person = store.db.prepare('SELECT name FROM people WHERE id = ?').pluck().get(row.person) as string | undefined;
  return [...new Set([person ?? '', row.name, ...row.sendAs.map((one) => one.name)].map((name) => (name.includes('@') ? '' : name.trim().split(/\s+/)[0]!)).filter((name) => name.length > 1))];
}

/** Keeps what a mail says about itself. */
export function note(file: MailFile, message: number, said: Said): void {
  // Taken away first, so that the people in it are not counted twice.
  sql(file, 'DELETE FROM core_signs WHERE message = ?').run(message);
  sql(file, 'INSERT INTO core_signs VALUES (?, ?, ?, ?)').run(message, Number(said.robot), said.sender, JSON.stringify(said.signs));
}
export const saidBy = (mail: Pick<StoredMessage, 'from' | 'at' | 'mine' | 'whole'>, view: Pick<View, 'text' | 'list' | 'automatic' | 'invite'> | null, called: string[]): Said =>
  signsOf({ from: mail.from, at: mail.at, mine: mail.mine, whole: mail.whole, text: view?.text ?? '', list: view?.list ?? false, automatic: view?.automatic ?? false, invite: view?.invite ?? null }, called);

/** What the server thinks of these threads now. Only what is different is written down. Call it inside `whole`. */
export function sort(deps: Pick<Deps, 'store'>, mailbox: string, threads: Iterable<string>): Changed {
  const file = fileOf(deps, mailbox), { db, now } = deps.store, own = ownOf(deps, mailbox), all: Changed[] = [];
  let called: string[] | undefined;
  const kept = sql(file, 'SELECT m.id, s.robot, s.signs FROM messages m LEFT JOIN core_signs s ON s.message = m.id WHERE m.name = ?'), before = sql(file, 'SELECT guess FROM threads WHERE id = ?');
  const answered = db.prepare("SELECT 1 FROM outgoing WHERE answers = ? AND kind = 'invite-answer' AND closed_at IS NULL"), nameOf = sql(file, 'SELECT name FROM addresses WHERE email = ?');
  for (const thread of new Set(threads)) {
    const mails: Mail[] = file.messages(thread).map((one) => {
      const row = kept.get(one.id) as { id: number; robot: number | null; signs: string | null };
      let signs = row.signs === null ? null : JSON.parse(row.signs) as Signs, robot = row.robot === 1;
      if (!signs || signs.form !== FORM || signs.whole !== one.whole) {
        const said = saidBy(one, file.part<View>(one.id, 'view'), called ??= calledOf(deps, mailbox));
        note(file, row.id, said);
        ({ robot, signs } = said);
      }
      return { from: one.from, to: one.to, cc: one.cc, place: one.place, mine: one.mine || own.has(low(one.from.email)), robot, signs, answered: signs.invite !== null && answered.get(one.id) !== undefined };
    });
    const guess = groupOf(mails, own, now(), (email) => (nameOf.get(email) as { name: string } | undefined)?.name ?? ''), was = JSON.parse((before.get(thread) as { guess: string | null } | undefined)?.guess ?? 'null') as Guess | null;
    if (JSON.stringify(was ?? REST) !== JSON.stringify(guess)) all.push(file.guess(thread, guess));
  }
  return together(all);
}

// ── Mail that names no mail it answers ──────────────────────────
const NEAR = 60 * 86_400_000;
type Loose = { read: Pick<ReadMail, 'subject' | 'from' | 'to' | 'cc'>; at: number };
const peopleOf = ({ from, to, cc }: Pick<ReadMail, 'from' | 'to' | 'cc'>, own: ReadonlySet<string>) => [from, ...to, ...cc].map((one) => low(one.email)).filter((email) => email && !own.has(email));
/** "Re: Plan" without a word about which mail it answers. A mail that was only passed on begins something of its own. */
export const isAnswer = (subject: string): boolean => /^[^:：]{1,20}[:：]/.test(subject.trim()) && bareSubject(subject) !== subject.replace(/\s+/g, ' ').trim() && !/^\s*(?:fwd?|wg|tr|rv|enc|vb|pd|doorst|i)\s*[:：]/i.test(subject);
export const looseKey = (subject: string): string => bareSubject(subject).toLowerCase();

/** The thread such a mail belongs to by its subject, when somebody in it is the same and it is not too long ago. For a mail that no other mail and no provider puts anywhere. */
export function kinOf(file: MailFile, { read, at }: Loose, own: ReadonlySet<string>): string | null {
  const key = looseKey(read.subject), people = new Set(peopleOf(read, own));
  if (!people.size || !/[\p{L}\p{N}]/u.test(key)) return null;
  const match = (one: StoredMessage) => Math.abs(one.at - at) <= NEAR && looseKey(one.subject) === key && peopleOf(one, own).some((email) => people.has(email));
  if (isAnswer(read.subject)) {
    const near = file.find(`subject : "${key.replace(/"/g, ' ')}"`, { before: at + NEAR, limit: 50 }).filter(match);
    // The newest one before it, or an answer after it that has no beginning either.
    return (near.find((one) => one.at <= at) ?? near.findLast((one) => isAnswer(one.subject)))?.thread ?? null;
  }
  // The first mail of a talk comes after its answers, because a mailbox is filled backwards. It belongs to the answers that have no beginning yet.
  const waiting = sql(file, 'SELECT m.name FROM core_loose l JOIN messages m ON m.id = l.message WHERE l.subject = ? AND m.at >= ? ORDER BY m.at LIMIT 20').all(key, at) as { name: string }[];
  const first = waiting.map((one) => file.message(one.name)!).find(match);
  return first && file.messages(first.thread)[0]!.id === first.id ? first.thread : null;
}
