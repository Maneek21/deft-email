/** Puts threads into their groups with what is known of their mails. The rules are in groups.ts and signs.ts. */
import type { View } from '../content/index.ts';
import type { Deps } from '../http.ts';
import type { Changed, Guess, MailFile, StoredMessage } from '../store/mailbox.ts';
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
  const answered = db.prepare("SELECT 1 FROM outgoing WHERE answers = ? AND kind = 'invite-answer' AND state <> 'refused' AND (closed_at IS NULL OR state IN ('accepted', 'partly'))"), over = db.prepare('SELECT at, ended_by AS "by" FROM groups WHERE thread = ? AND ended_at IS NOT NULL'), nameOf = sql(file, 'SELECT name FROM addresses WHERE email = ?');
  for (const thread of new Set(threads)) {
    // A person chose a group, and that is over: only what came in after the choice says something new. After the file was filled again that is known of the mail that ended it.
    const choice = over.get(thread) as { at: number; by: string | null } | undefined, all_ = file.messages(thread), first = choice && all_.find((one) => one.id === choice.by);
    const mails: Mail[] = (choice ? all_.filter((one) => one.since > choice.at || one === first || (first && one.at > first.at)) : all_).map((one) => {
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
