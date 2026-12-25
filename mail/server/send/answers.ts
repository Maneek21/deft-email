/** Mail that a person sends with one press and never writes: the answer to an invitation, and the mail that leaves a list. It goes the same way as every other mail, with the same time to take it back. */
import type { Invite, Outgoing } from '../../shared/types.ts';
import type { Who } from '../auth/access.ts';
import { buildMailApart, inviteAnswer, mailInviteApart, mailWayOutApart, messageIdFor, plainDraft, pressOut, rawOf, readOptionsFor, type Answer as Said, type MailToBuild, type View } from '../content/index.ts';
import { notFound, Refusal, stillMay, type Answer, type Deps } from '../http.ts';
import { newId } from '../store/cipher.ts';
import type { StoredMessage } from '../store/mailbox.ts';
import { mailboxOf } from '../store/names.ts';
import { outgoingOf } from '../store/outgoing.ts';
import { tellPages, together } from '../sync/changes.ts';
import { whole } from '../sync/file.ts';
import { sort } from '../threads/sort.ts';
import { begin, inWords, pressedBefore, sameMail, tellOutgoing, undoMs, type OutgoingRow } from './outgoing.ts';
import { answersAs } from './people.ts';

export const answerTables = `
-- What the person answered to an invitation, and what stood in it before.
CREATE TABLE invite_answers (outgoing TEXT PRIMARY KEY REFERENCES outgoing ON DELETE CASCADE, answer TEXT NOT NULL CHECK (answer IN ('yes', 'maybe', 'no')), before TEXT) WITHOUT ROWID, STRICT;
-- Lists that were left by one press. It is done once for each message.
CREATE TABLE left_lists (message TEXT PRIMARY KEY, mailbox TEXT NOT NULL REFERENCES mailboxes ON DELETE CASCADE, at INTEGER NOT NULL) WITHOUT ROWID, STRICT;`;

/** Tests give their own. */
export const doors = { pressOut };
/** Taken back, a clear no, or the person said that it did not go: then it may be pressed again. */
const NOT_GONE = "(state = 'refused' OR (closed_at IS NOT NULL AND state IN ('held', 'scheduled', 'queued', 'on-hold', 'unsure')))";
/** The mail that went for this message before, or is about to. */
const before = ({ store }: Pick<Deps, 'store'>, message: string, kind: Outgoing['kind']) =>
  store.db.prepare(`SELECT * FROM outgoing WHERE answers = ? AND kind = ? AND NOT ${NOT_GONE} ORDER BY made_at DESC, rowid DESC LIMIT 1`).get(message, kind) as OutgoingRow | undefined;

function messageOf(deps: Deps, id: string): { message: StoredMessage; mailbox: NonNullable<ReturnType<Deps['store']['mailbox']>> } {
  const message = deps.store.mail(mailboxOf(id)).message(id), mailbox = deps.store.mailbox(mailboxOf(id));
  if (!message || !mailbox) throw notFound();
  return { message, mailbox };
}
/** One mail of this kind, from the address the message came to. */
async function mailFor(deps: Deps, who: Who, it: { key: string; kind: 'invite-answer' | 'unsubscribe'; message: StoredMessage; from: { name: string; email: string }; draft: MailToBuild['draft']; calendar?: string; answer?: Said }, also: (id: string, at: number) => { instead: string } | {}): Promise<Outgoing> {
  const id = newId('o'), draftId = newId('d'), date = deps.store.now() + undoMs(deps, who.person.id), { name, email } = it.from;
  try {
    const built = await buildMailApart({ draft: it.draft, from: { name, email }, messageId: messageIdFor(id, email), operation: id, draftId, date, ...(it.calendar ? { calendar: it.calendar } : {}) });
    return await begin(deps, {
      // It is no part of the thread of the message: it goes to the organiser or to a machine, and its copy in Sent stands alone.
      id, person: who.person.id, mailbox: mailboxOf(it.message.id), key: it.key, kind: it.kind, draft: draftId, revision: 1, thread: null, answers: it.message.id, subject: it.draft.subject,
      messageId: built.messageId, sender: email, bytes: built.copy, wireAt: built.copy.length - built.wire.length, people: built.people,
    }, { kind: it.kind, answers: it.message.id, ...(it.answer ? { answer: it.answer } : {}) }, (at) => { stillMay(deps, who, 'reply', { mailbox: mailboxOf(it.message.id) }); return also(id, at); });
  } catch (error) { throw inWords(error); }
}

// ── Leaving a list ──────────────────────────────────────────────
const pressing = new Map<string, Promise<Answer<'unsubscribe'>>>();
export async function unsubscribe(deps: Deps, who: Who, id: string, { key, to }: { key: string; to: string }): Promise<Answer<'unsubscribe'>> {
  const { store } = deps, known = pressedBefore(deps, who.person.id, key, { kind: 'unsubscribe', answers: id }), left = () => store.db.prepare('SELECT 1 FROM left_lists WHERE message = ?').get(id) !== undefined;
  if (known) return { outgoing: known };
  if (left()) return { done: true };
  const { message, mailbox } = messageOf(deps, id), way = await mailWayOutApart(await rawOf(deps, message)).catch((error: unknown) => { throw inWords(error); });
  stillMay(deps, who, 'reply', { mailbox: mailbox.id });
  if (!way) throw new Refusal(409, 'no-way-out', 'This mail names no way to leave its list.', 'Block the sender instead.');
  if (way.to !== to) throw new Refusal(409, 'another-address', 'This is not the address you were shown, so nothing was done.', 'Look at it again, then press once more.');
  if (way.way === 'page') return { goTo: way.url! };
  if (way.way === 'mail') {
    const { mail } = way, from = mailbox.sendAs.find((one) => one.email === answersAs(message, mailbox.sendAs)) ?? { name: '', email: mailbox.email };
    const one = before(deps, id, 'unsubscribe');
    if (one) return { outgoing: sameMail(deps, who.person.id, key, one.id) };
    return { outgoing: await mailFor(deps, who, { key, kind: 'unsubscribe', message, from: { name: '', email: from.email }, draft: plainDraft({ name: '', email: mail!.to }, mail!.subject, mail!.text) }, () => {
      const there = before(deps, id, 'unsubscribe');
      return there ? { instead: there.id } : {};
    }) };
  }
  // One press, however often it is asked for.
  const running = pressing.get(id);
  if (running) return running;
  // Another press may have been through while this one read the mail.
  if (left()) return { done: true };
  const one = (async (): Promise<Answer<'unsubscribe'>> => {
    const answer = await doors.pressOut(way.url!);
    if (answer.done) { store.db.prepare('INSERT OR IGNORE INTO left_lists VALUES (?, ?, ?)').run(id, mailbox.id, store.now()); return { done: true }; }
    if (answer.page) return { goTo: answer.page };
    throw new Refusal(502, 'list-said-no', answer.text, answer.fix);
  })().finally(() => pressing.delete(id));
  pressing.set(id, one);
  return one;
}

// ── Answering an invitation ─────────────────────────────────────
export async function answerInvite(deps: Deps, who: Who, id: string, { key, answer }: { key: string; answer: Said }): Promise<Outgoing> {
  const { store } = deps, { db } = store, known = pressedBefore(deps, who.person.id, key, { kind: 'invite-answer', answers: id, answer });
  if (known) return known;
  // The same answer twice is one mail.
  const same = () => { const last = before(deps, id, 'invite-answer'); return last && db.prepare('SELECT answer FROM invite_answers WHERE outgoing = ?').pluck().get(last.id) === answer ? last.id : null; }, there = same();
  if (there) return sameMail(deps, who.person.id, key, there);
  const { message, mailbox } = messageOf(deps, id), invite = await mailInviteApart(await rawOf(deps, message), readOptionsFor(deps, mailbox.id)).catch((error: unknown) => { throw inWords(error); });
  const me = mailbox.sendAs.find((one) => one.email === answersAs(message, mailbox.sendAs)) ?? { name: mailbox.name, email: mailbox.email }, mail = invite && inviteAnswer(invite, answer, { name: me.name, email: me.email }, store.now());
  if (!mail) throw new Refusal(409, 'no-answer', 'There is nobody to answer here.', 'Write to the person who invited you.');
  const stood = store.mail(mailbox.id).part<View>(id, 'view')?.invite?.answer ?? null, closed: string[] = [];
  const out = await mailFor(deps, who, { key, kind: 'invite-answer', message, from: { name: me.name, email: me.email }, draft: plainDraft(mail.to, mail.subject, mail.text), calendar: mail.calendar, answer }, (outgoing, at) => {
    // Another press may have given it while this one was built.
    const instead = same();
    if (instead) return { instead };
    // An answer that was changed within the time to take it back: only the last one goes.
    closed.push(...db.prepare("UPDATE outgoing SET closed_at = ? WHERE answers = ? AND kind = 'invite-answer' AND closed_at IS NULL AND state IN ('held', 'queued') RETURNING id").pluck().all(at, id) as string[]);
    // The row of the operation comes right after this, in the same transaction.
    db.pragma('defer_foreign_keys = ON');
    db.prepare('INSERT INTO invite_answers VALUES (?, ?, ?)').run(outgoing, answer, stood);
    return {};
  });
  for (const one of closed) tellOutgoing(deps, one);
  showAnswer(deps, id);
  return out;
}

/** The invitation shows the answer that went last, or what stood in it before any was given. The mailbox file only keeps a copy of that: see `Asks for` in the report. */
export function showAnswer(deps: Pick<Deps, 'store' | 'events'>, id: string): void {
  const { store } = deps, mailbox = mailboxOf(id), file = store.mailbox(mailbox) && store.mail(mailbox), message = file && file.message(id), view = file && file.part<View>(id, 'view');
  if (!file || !message || !view?.invite) return;
  const last = before(deps, id, 'invite-answer'), row = store.db.prepare('SELECT a.answer, a.before FROM invite_answers a JOIN outgoing o ON o.id = a.outgoing WHERE o.answers = ? ORDER BY o.id = ? DESC, o.made_at, o.rowid LIMIT 1').get(id, last?.id ?? '') as { answer: Said; before: Invite['answer'] } | undefined;
  if (!row) return;
  // Once it is answered nobody waits for the person any more, so its group may be another one too.
  whole(deps, [mailbox], () => {
    file.setPart(id, 'view', { ...view, invite: { ...view.invite, answer: last ? row.answer : row.before } });
    tellPages(deps, mailbox, together([file.refresh([message.thread]), sort(deps, mailbox, [message.thread])]));
  });
}
