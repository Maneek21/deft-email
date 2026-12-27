/**
 * The one way out. A mail leaves only here, and only like this: its time has come, Deft still lets the person in, `sending` is on the disk before the first byte,
 * one try, and the answer is written down as it was given. A missing answer is `unsure` and never a reason to send again.
 */
import { DeftAway } from '../auth/deft.ts';
import { needsUtf8 } from '../content/index.ts';
import { Refusal, type Deps } from '../http.ts';
import { SignedOut, SlowDown, type FrozenMail, type MailProvider, type SendResult } from '../providers/provider.ts';
import { readKept, sweepFiles } from '../store/files.ts';
import { archiveAllAnswered } from '../threads/mute.ts';
import { answeredBy } from '../store/owners.ts';
import { hanging } from '../threads/remind.ts';
import { wayOf } from '../mailboxes/way.ts';
import { showAnswer } from './answers.ts';
import { clearToSend, copyElsewhere, hasCopies, NotAskedThere } from './copies.ts';
import { bringBack, tellDraft } from './drafts.ts';
import { BY_WORD, startLooking } from './look.ts';
import { copyInSent } from './ours.ts';
import { ASK_THEM, COPY_SHUT, MAY_HAVE_GONE, NOT_TO_WHOM, outgoingRow, peopleOf, QUIETLY, tellOutgoing, UNDO, WHOM_CHANGED, type OutgoingRow } from './outgoing.ts';

const SECOND = 1000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
/** A mail that could not leave is tried again by itself for this long. Then it is a draft again. */
const PATIENCE = DAY;
/** After so many tries the page says that the copy for Sent is missing. It is tried on, less and less often. */
const COPIES = 10;
/** So long a mail that has just been sent waits for the copy of its draft to be taken away. It counts as that for a minute after its time: then nobody has had the copy for longer than it takes to press Send. */
const QUICK = 10 * SECOND, JUST = MINUTE;
/** Said while the copy can not be looked at. */
const COPY_WAITS = 'Its copy in your Drafts can not be looked at, so this waits.';
/** From this size on a no to a mail is most likely one to its size. */
const LARGE = 5 * 1024 * 1024;
/** When the server stops, a mail that is leaving gets this long to hear its answer. Cut off at once, nobody would know what became of it. */
export const GRACE = { ms: 8 * SECOND };
/** What is due: a mail whose time has come, or a copy for Sent that is still missing. */
const DUE = `((closed_at IS NULL AND state IN ('held', 'scheduled', 'queued')) OR (state IN ('accepted', 'partly') AND copy <> 'filed' AND mail IS NOT NULL))`, WHEN = 'max(goes_at, coalesce(next_at, 0))';

/** Mailboxes whose provider asked us to wait, since when and until when. */
type Rests = Map<string, { asked: number; until: number }>;

export function start(deps: Deps): () => Promise<void> {
  const { store, inside, stopping } = deps, { db, now } = store, busy = new Map<string, Promise<void>>(), rests: Rests = new Map(), told = new Set<string>(), leaving = new AbortController();
  let timer: NodeJS.Timeout | undefined, over = false;

  // The server ended while these were leaving. The answer is lost, so nobody can say what became of them.
  for (const id of db.prepare("SELECT id FROM outgoing WHERE state = 'sending' AND closed_at IS NULL").pluck().all() as string[]) unsure(deps, id, 'The server stopped while this was going out.');
  for (const id of hanging(deps)) tellOutgoing(deps, id);
  archiveAllAnswered(deps);
  tidy(deps);

  /** The clock of the machine was set back: what was counted from the old one would wait for as long as the difference. A mail for a later hour keeps its hour. */
  const setBack = [
    // One that was made long ago and was then told to go now has the time to take it back once more, and no longer than that.
    db.prepare(`UPDATE outgoing SET goes_at = min(goes_at - made_at, ${UNDO}) + @now, made_at = @now WHERE state = 'held' AND closed_at IS NULL AND (made_at > @now + 1000 OR goes_at > @now + ${UNDO} + 1000)`),
    db.prepare('UPDATE outgoing SET next_at = NULL, waits_since = NULL WHERE next_at IS NOT NULL AND waits_since > @now + 1000'),
    // Its time had come already. One for a chosen hour waits for that hour once more, any other goes now.
    db.prepare(`UPDATE outgoing SET state = 'scheduled' WHERE state = 'queued' AND closed_at IS NULL AND goes_at > @now + 1000 AND goes_at > made_at + ${UNDO}`),
    db.prepare("UPDATE outgoing SET goes_at = @now, made_at = @now WHERE state = 'queued' AND closed_at IS NULL AND goes_at > @now + 1000"),
  ];
  /** Until when a mailbox was asked to wait. A clock that was set back does not make it longer. */
  const restsUntil = (mailbox: string): number => { const one = rests.get(mailbox); return one && one.asked <= now() + SECOND && one.until > now() ? one.until : 0; };
  /** One mail after the other in each mailbox, and the mailboxes beside each other. */
  const look = () => {
    clearTimeout(timer);
    // From the first word that the server stops, nothing is begun. A mail that is due would be looked at and left alone again and again, and nothing else would ever get a turn.
    if (over || stopping.aborted) return;
    for (const one of setBack) one.run({ now: now() });
    for (const mailbox of db.prepare(`SELECT DISTINCT mailbox FROM outgoing WHERE ${DUE} AND ${WHEN} <= ?`).pluck().all(now()) as string[]) {
      if (!busy.has(mailbox) && !restsUntil(mailbox)) busy.set(mailbox, work(mailbox).catch((error: unknown) => { deps.log(`send: ${(error as Error)?.name} ${((error as Error)?.stack ?? '').split('\n')[1]?.trim() ?? ''}`); return pause(5 * SECOND); }).finally(() => { busy.delete(mailbox); look(); }));
    }
    const slow = (db.prepare("SELECT id, goes_at FROM outgoing WHERE state = 'queued' AND closed_at IS NULL AND text IS NOT NULL").all() as Pick<OutgoingRow, 'id' | 'goes_at'>[]).filter((one) => !told.has(one.id));
    for (const { id } of slow.filter((one) => now() - one.goes_at >= QUIETLY)) { told.add(id); tellOutgoing(deps, id); }
    const waiting = db.prepare(`SELECT mailbox, min(${WHEN}) AS at FROM outgoing WHERE ${DUE} GROUP BY mailbox`).all() as { mailbox: string; at: number }[];
    const next = Math.min(...waiting.filter((one) => !busy.has(one.mailbox)).map((one) => Math.max(one.at, restsUntil(one.mailbox))), ...slow.filter((one) => !told.has(one.id)).map((one) => one.goes_at + QUIETLY));
    if (Number.isFinite(next)) timer = setTimeout(look, Math.min(MINUTE, Math.max(0, next - now())));
  };
  const pause = (ms: number) => new Promise<void>((done) => { const end = () => { clearTimeout(clock); stopping.removeEventListener('abort', end); done(); }, clock = setTimeout(end, ms); stopping.addEventListener('abort', end, { once: true }); });
  const work = async (mailbox: string) => {
    for (;;) {
      const row = db.prepare(`SELECT * FROM outgoing WHERE mailbox = ? AND ${DUE} AND ${WHEN} <= ? ORDER BY state IN ('accepted', 'partly'), ${WHEN} LIMIT 1`).get(mailbox, now()) as OutgoingRow | undefined;
      if (!row || over || stopping.aborted || restsUntil(mailbox)) return;
      if (row.state === 'accepted' || row.state === 'partly') await file(deps, row, rests); else await dispatch(deps, row, leaving.signal, pause, rests);
    }
  };
  const allowed = (person: string) => { db.prepare("UPDATE outgoing SET next_at = NULL WHERE person = ? AND state = 'queued' AND closed_at IS NULL").run(person); look(); };
  /** Connected again: whatever was in the way before does not count any more. */
  const fresh = (mailbox: string) => { rests.delete(mailbox); db.prepare("UPDATE outgoing SET next_at = NULL WHERE mailbox = ? AND ((closed_at IS NULL AND state = 'queued') OR state IN ('accepted', 'partly'))").run(mailbox); look(); };
  inside.on('outgoing', look).on('allowed', allowed).on('mailbox', fresh);
  const tidying = setInterval(() => { noticed(deps); archiveAllAnswered(deps); tidy(deps); }, 5 * MINUTE), stopLooking = startLooking(deps);
  look();
  return async () => {
    over = true; clearTimeout(timer); clearInterval(tidying); inside.off('outgoing', look).off('allowed', allowed).off('mailbox', fresh);
    let grace: NodeJS.Timeout | undefined;
    // A line that does not even end when it is cut keeps nobody waiting. That mail is unsure at the next start.
    const enough = new Promise<void>((done) => { grace = setTimeout(() => { leaving.abort(new Error('stopped')); grace = setTimeout(done, 2 * SECOND); }, GRACE.ms); });
    await Promise.race([Promise.all([...busy.values(), stopLooking()]), enough]);
    clearTimeout(grace);
  };
}

async function frozen(deps: Deps, row: OutgoingRow): Promise<FrozenMail | null> {
  const { store } = deps, file = store.mail(row.mailbox), to = peopleOf(deps, row.id).map((one) => one.email), copy = row.mail && await readKept(deps, row.mail);
  return copy ? {
    operation: row.id, draft: row.draft, messageId: row.message_id, from: { name: '', email: row.sender }, to, wire: copy.subarray(row.wire_at), copy, utf8: needsUtf8([row.sender, ...to]),
    thread: { threadRef: row.thread && file.threadRef(row.thread), answers: row.answers && (file.message(row.answers)?.ref ?? null) },
    // An answer to an invitation is a new draft each time, so there it is the message that both answer.
    over: store.db.prepare("SELECT id FROM outgoing WHERE (draft = ? OR (kind = ? AND kind <> 'mail' AND answers = ?)) AND id <> ? AND state = 'unsure' AND closed_at IS NOT NULL").pluck().all(row.draft, row.kind, row.answers, row.id) as string[],
  } : null;
}

const WAITS: OutgoingRow['state'][] = ['held', 'scheduled', 'queued'];
async function dispatch(deps: Deps, row: OutgoingRow, signal: AbortSignal, pause: (ms: number) => Promise<void>, rests: Rests): Promise<void> {
  const { store, auth, access } = deps, { db, now } = store;
  const wait = (ms: number, text: string, fix: string) => { if (db.prepare("UPDATE outgoing SET state = 'queued', next_at = ?, waits_since = ?, text = ?, fix = ? WHERE id = ? AND closed_at IS NULL AND state IN ('held', 'scheduled', 'queued') AND goes_at <= ?").run(now() + ms, now(), text, fix, row.id, now()).changes) tellOutgoing(deps, row.id); };
  if (row.kind === 'mail' && !await cleared(deps, row, signal, wait)) return;
  // Read first, so that nothing takes time between the yes of Deft, the look at the rights and the mail.
  const mail = await frozen(deps, row);
  try {
    // Asked right now, and not believed from before.
    await auth.check(row.person, 'send');
    const owner = store.mailbox(row.mailbox)?.person;
    if (owner && owner !== row.person) await auth.check(owner, 'work');
  } catch (error) {
    if (error instanceof DeftAway) return wait(MINUTE / 2, 'Deft can not be reached, so this waits.', 'It goes out by itself when Deft answers.');
    if (error instanceof Refusal) return wait(5 * MINUTE, error.text, error.fix ?? '');
    throw error;
  }
  const person = auth.person(row.person);
  // Removed while Deft was asked, with all that was in it.
  if (!store.mailbox(row.mailbox)) return;
  if (!person || !access.may({ is: 'person', person, session: '' }, 'reply', { mailbox: row.mailbox })) return refuse(deps, row.id, 'You may not send from this mailbox any more.', 'Ask the person who manages it.', WAITS);
  const { sendAs, cannotSend } = store.mailbox(row.mailbox)!;
  if (!sendAs.some((one) => one.email.toLowerCase() === row.sender.toLowerCase())) return refuse(deps, row.id, `You can not send as ${row.sender} from this mailbox any more.`, 'Choose another address to send from.', WAITS);
  if (now() - row.goes_at > PATIENCE) {
    // Nobody could say whether its copy was sent from there. So the draft warns.
    if (row.state === 'queued' && (row.text === COPY_WAITS || row.text === COPY_SHUT)) return refuse(deps, row.id, 'Its copy in your Drafts could not be looked at for a whole day, so this did not go.', 'Look in Sent whether it was sent from another mail program. If it was not, send it again.', ['queued'], () => { db.prepare('UPDATE drafts SET may_have_gone = ? WHERE id = ?').run(MAY_HAVE_GONE, row.draft); });
    if (row.state === 'queued') return refuse(deps, row.id, row.text ?? 'It could not be sent for a whole day.', 'Try again, or send it from another mailbox.', ['queued']);
    // Nobody was here to send it when it was time. So long after that the person looks at it first.
    db.prepare("UPDATE outgoing SET state = 'on-hold', hold = 'late', text = 'The server was not running when this should have gone out.', fix = 'Look at it again, then send it.' WHERE id = ? AND closed_at IS NULL AND state IN ('held', 'scheduled')").run(row.id);
    return tellOutgoing(deps, row.id);
  }

  // The server that sends refuses us. A press of a person tries it once more, the clock does not.
  if (cannotSend && row.state !== 'held') return refuse(deps, row.id, cannotSend.text, cannotSend.fix, WAITS);
  let provider: MailProvider;
  if (!mail) return refuse(deps, row.id, 'The finished mail is not here any more.', 'Look at it, then send it again.', WAITS);
  try { provider = deps.providers.of(row.mailbox); }
  catch (error) { if (error instanceof SignedOut) return refuse(deps, row.id, error.text, error.fix, WAITS); throw error; }
  // From here on it can not be taken back. When this line returns, the word is on the disk.
  if (db.prepare("UPDATE outgoing SET state = 'sending', started_at = ?, tries = tries + 1, next_at = NULL, text = NULL, fix = NULL WHERE id = ? AND closed_at IS NULL AND state IN ('held', 'scheduled', 'queued') AND goes_at <= ?").run(now(), row.id, now()).changes === 0) return;
  // Nothing may stand between the word and the mail. When the pages can not be told now, they hear the answer.
  try { tellOutgoing(deps, row.id); } catch { /* As said. */ }
  const way = wayOf(store, row.mailbox);
  let result: SendResult, waitMs = 0, heard = true;
  try { result = await provider.send(mail, signal); }
  catch (error) {
    // Both are said at the door, before anything leaves. Whatever else is thrown says nothing about the mail.
    if (error instanceof SlowDown) waitMs = error.waitMs;
    heard = false;
    result = error instanceof SignedOut ? { is: 'nothing-went', code: 'signed-out', text: error.text, fix: error.fix, later: false }
      : error instanceof SlowDown ? { is: 'nothing-went', code: 'slow-down', text: 'Your mail provider asks us to wait.', fix: 'It is tried again by itself.', later: true }
        : { is: 'answered', ref: null, people: mail.to.map((email) => ({ email, is: 'unsure', text: null })) };
  }
  // What was answered is only known here. When the disk has no room for it, it is written as soon as there is some.
  for (;;) {
    try { write(deps, row.id, provider, result, { size: mail.wire.length, waitMs, heard, way }, rests); return; }
    catch (error) {
      if (outgoingRow(deps, row.id)?.state !== 'sending') throw error;
      deps.log(`send: an answer could not be written down: ${(error as { code?: string }).code ?? (error as Error).name}`);
      if (signal.aborted || deps.stopping.aborted) return;
      await pause(SECOND);
    }
  }
}

/**
 * A copy of the draft may still lie in Drafts, and somebody may have sent it from there. So it is taken away before the mail goes, or it is known what became of it. When that can not be asked, a mail that has waited waits on.
 * One that was sent a moment ago goes: in these seconds the copy may lie there. One that has waited for an hour of its own and is told to go now is not that, and neither is one whose provider asks us to wait. Not when it lies in another mailbox that does not answer: it may have been sent from there long ago, so its draft comes back and warns, unless the person was told so and is sure. After a day nothing goes any more, so nothing has to be looked at, and the steps after this one say so to the person.
 */
async function cleared(deps: Deps, row: OutgoingRow, signal: AbortSignal, wait: (ms: number, text: string, fix: string) => void): Promise<boolean> {
  const late = deps.store.now() - row.goes_at;
  if (late > PATIENCE || !hasCopies(deps, row.draft)) return true;
  const just = row.state === 'held' && late < JUST && row.goes_at - row.made_at <= UNDO, stop = AbortSignal.any([signal, ...(just ? [AbortSignal.timeout(QUICK)] : [])]);
  try {
    return await Promise.race([clearToSend(deps, row.draft, row.mailbox, stop), new Promise<never>((_, fail) => { stop.addEventListener('abort', () => fail(stop.reason as Error), { once: true }); })]);
  } catch (error) {
    // The server stops. The mail is as it was, and goes after the next start.
    if (signal.aborted) return false;
    // What is wrong with the person or the sign-in of its own mailbox is said by the steps after this one. They know nothing of another mailbox, where its copy may have been sent long ago.
    const { db } = deps.store, email = error instanceof NotAskedThere ? error.email : stop.aborted ? copyElsewhere(deps, row.draft, row.mailbox) : null, why = error instanceof NotAskedThere ? error.why : error, closed = email !== null && (why instanceof SignedOut || why instanceof Refusal), warn = db.prepare('UPDATE drafts SET may_have_gone = ? WHERE id = ?');
    if (email !== null && db.prepare('SELECT 1 FROM drafts WHERE id = ? AND may_have_gone IS NOT NULL').get(row.draft)) return true;
    if (email !== null && just) {
      refuse(deps, row.id, `A copy of this lies in the Drafts of ${email}, which can not be opened now, and nobody can say whether it was sent from there. So this did not go.`, 'Look in Sent of that mailbox. If it was not sent, send it again.', ['held'], () => { warn.run(MAY_HAVE_GONE, row.draft); });
      return false;
    }
    // Where one brake is for reading and sending, this mail would not be taken now either, so its copy is looked at first after all.
    const rests = just ? restsOf(deps, row.mailbox) : 0;
    if ((just && !rests) || error instanceof Refusal || error instanceof DeftAway || error instanceof SignedOut) return true;
    wait(rests || (why instanceof SlowDown ? why.waitMs : closed ? 5 * MINUTE : MINUTE / 2), closed ? COPY_SHUT : COPY_WAITS, closed ? `It lies in ${email}. Sign in there again. Or look in Sent of that mailbox, press “Stop and edit” and send it once more.` : 'It goes out by itself when your mail provider answers.');
    return false;
  }
}

const restsOf = (deps: Deps, mailbox: string): number => { try { return deps.providers.of(mailbox).rests ?? 0; } catch { return 0; } };

/** Writes down what the provider said, all of it at once. */
function write(deps: Deps, id: string, provider: MailProvider, result: SendResult, { size, waitMs, heard, way }: { size: number; waitMs: number; heard: boolean; way: number }, rests: Rests): void {
  const { db, now } = deps.store, { tries, mailbox } = outgoingRow(deps, id)!, { largest, largestAt, cannotSend } = deps.store.mailbox(mailbox)!;
  // What this one learned of the way in, and where it put the mail, says nothing about another way in that the mailbox may have by now.
  const same = wayOf(deps.store, mailbox) === way, ref = result.is === 'answered' && same ? result.ref : null;
  const learn = (what: { largest?: number | null; largestAt?: number; cannotSend?: { text: string; fix: string } | null }) => { if (!same) return; deps.store.changeMailbox(mailbox, what); deps.events.say({ is: 'mailbox', mailbox: deps.store.mailboxFor(deps.store.mailbox(mailbox)!.person, mailbox)! }, { mailbox }); };
  if (result.is === 'answered' && heard && cannotSend) learn({ cannotSend: null });
  if (result.is === 'nothing-went') {
    // A plain no to a small mail can have another reason, and then it would stand in the way of all that is larger. What was learned like this counts for a day.
    if (result.code === 'too-big' && (result.certain || size > LARGE) && (largest === null || size <= largest)) learn({ largest: size - 1, largestAt: now() });
    // When this was thrown, reading does not work either, and the sync says so.
    if (result.code === 'signed-out' && heard) learn({ cannotSend: { text: result.text, fix: result.fix } });
    if (!result.later) return refuse(deps, id, result.text, result.fix, ['sending']);
    const next = now() + Math.max(waitMs, Math.min(10 * MINUTE, 5 * SECOND * 2 ** Math.min(tries, 10)));
    db.prepare("UPDATE outgoing SET state = 'queued', next_at = ?, waits_since = ?, text = ?, fix = ? WHERE id = ? AND state = 'sending'").run(next, now(), result.text, result.fix, id);
    // Who is asked to wait does not knock with another mail either, also with one that is only pressed now.
    if (result.code === 'slow-down') rests.set(mailbox, { asked: now(), until: next });
    return tellOutgoing(deps, id);
  }
  // Somebody the provider said nothing about is not known either.
  const answers = new Map(result.people.map((one) => [one.email, one])), people = peopleOf(deps, id).map(({ email }) => answers.get(email) ?? { email, is: 'unsure' as const, text: null });
  const said = new Set(people.map((one) => one.is)), state = said.has('unsure') ? 'unsure' : !said.has('refused') ? 'accepted' : said.has('accepted') ? 'partly' : 'refused';
  const note = () => { const answer = db.prepare('UPDATE outgoing_people SET state = ?, text = ? WHERE outgoing = ? AND email = ?'); for (const one of people) answer.run(one.is, one.text, id, one.email); };
  if (state === 'refused') return refuse(deps, id, people.find((one) => one.text)?.text ?? 'The mail server did not take it.', 'Correct it, then send it again.', ['sending'], note);
  db.transaction(() => {
    note();
    // A larger one was taken, so the no of before had another reason, or is over.
    if (said.has('accepted') && largestAt !== null && largest !== null && size > largest) learn({ largest: null });
    // Of somebody who was left out of the answer nobody can say anything, also when the mail lies in Sent.
    if (!heard || people.some((one) => !answers.has(one.email))) db.prepare('INSERT OR IGNORE INTO unheard VALUES (?)').run(id);
    // A provider that files by itself says where. When it does not, it is looked for (`file`).
    db.prepare("UPDATE outgoing SET state = ?, settled_at = ?, tries = 0, copy = ?, copy_ref = ?, text = ?, fix = ? WHERE id = ? AND state = 'sending'").run(state, now(), state !== 'unsure' && provider.filesSent && ref !== null ? 'filed' : 'waiting', ref,
      state !== 'unsure' ? null : !result.others ? 'The line was cut while it went out.' : ref === null ? WHOM_CHANGED : NOT_TO_WHOM, state !== 'unsure' ? null : result.others && ref !== null ? ASK_THEM : SAY, id);
    answeredBy(db, id, now());
  }).immediate();
  tellOutgoing(deps, id);
  // The copy in Sent takes the place of ours in the thread as soon as it is here. An unsure one may lie there too.
  deps.inside.emit('check', mailbox);
}
const SAY = 'Look in Sent, or ask the person. Then say what is true.';

/** Certainly nothing went out. The draft is back, and the thread says why. */
function refuse(deps: Deps, id: string, text: string, fix: string, states: OutgoingRow['state'][], also = () => {}): void {
  const { db, now } = deps.store, row = outgoingRow(deps, id)!, done = db.transaction(() => {
    if (!db.prepare(`UPDATE outgoing SET state = 'refused', settled_at = ?, text = ?, fix = ?, next_at = NULL WHERE id = ? AND closed_at IS NULL AND state IN (${states.map(() => '?').join(', ')})`).run(now(), text, fix, id, ...states).changes) return false;
    also();
    // An answer to an invitation or to a list was never a draft. The person presses it again.
    if (row.kind === 'mail') bringBack(deps, row.draft);
    return true;
  }).immediate();
  if (!done) return;
  tellOutgoing(deps, id);
  if (row.kind === 'mail') tellDraft(deps, row.draft); else if (row.answers) showAnswer(deps, row.answers);
}
function unsure(deps: Deps, id: string, text: string): void {
  const { db, now } = deps.store;
  db.transaction(() => {
    db.prepare("UPDATE outgoing_people SET state = 'unsure' WHERE outgoing = ? AND state = 'waiting'").run(id);
    db.prepare('INSERT OR IGNORE INTO unheard VALUES (?)').run(id);
    db.prepare("UPDATE outgoing SET state = 'unsure', settled_at = ?, text = ?, fix = ? WHERE id = ? AND state = 'sending'").run(now(), text, SAY, id);
  }).immediate();
  tellOutgoing(deps, id);
}

/** So long after this try the next one comes: some seconds, then hours, and once a day for as long as it takes. */
const nextCopy = (tries: number): number => (tries + 1 < COPIES ? Math.min(2 * HOUR, 5 * SECOND * 4 ** tries) : Math.min(DAY, 2 * HOUR * 2 ** Math.min(tries + 1 - COPIES, 10)));
/** Puts the copy into Sent, where the provider does not do it. Where it does, the copy is looked for: nothing is called filed that nobody saw. A copy that is missing never means that the mail did not go. */
async function file(deps: Deps, row: OutgoingRow, rests: Rests): Promise<void> {
  const { db, now } = deps.store, done = db.prepare("UPDATE outgoing SET copy = ?, copy_ref = coalesce(?, copy_ref), tries = tries + 1, next_at = ?, waits_since = ? WHERE id = ? AND copy <> 'filed'");
  try {
    await deps.auth.check(deps.store.mailbox(row.mailbox)!.person, 'work');
    const way = wayOf(deps.store, row.mailbox), provider = deps.providers.of(row.mailbox), mail = await frozen(deps, row);
    // Nobody but the person says that this one went. Its copy carries that along, so that it is never taken for the word of the mail server (look.ts).
    if (mail && peopleOf(deps, row.id).some((one) => one.state === 'unsure' || one.state === 'waiting')) mail.copy = Buffer.concat([Buffer.from(`${BY_WORD}: person\r\n`), mail.copy]);
    if (!mail) return void db.transaction(() => { db.prepare("UPDATE outgoing SET copy = 'failed', mail = NULL WHERE id = ?").run(row.id); tellOutgoing(deps, row.id); })();
    const there = provider.fileCopy ? { is: 'found' as const, ref: await provider.fileCopy(mail, deps.stopping) } : await provider.findSent({ operation: row.id, messageId: row.message_id }, row.made_at - DAY, deps.stopping);
    if (there.is !== 'found') throw new Error('the copy is not there yet');
    done.run('filed', wayOf(deps.store, row.mailbox) === way ? there.ref : null, null, null, row.id);
    deps.inside.emit('check', row.mailbox);
  } catch (error) {
    if (deps.stopping.aborted) return;
    if (error instanceof SlowDown) rests.set(row.mailbox, { asked: now(), until: now() + error.waitMs });
    // Deft must say yes first, or the person must sign in to the mailbox again. That is no try.
    if ((error instanceof Refusal || error instanceof SignedOut || error instanceof SlowDown) && now() - (row.settled_at ?? 0) < DAY) { db.prepare('UPDATE outgoing SET next_at = ?, waits_since = ? WHERE id = ?').run(now() + 5 * MINUTE, now(), row.id); return; }
    done.run(row.tries + 1 >= COPIES ? 'failed' : 'waiting', null, now() + nextCopy(row.tries), now(), row.id);
  }
  tellOutgoing(deps, row.id);
}

/** A copy that nobody could put there, or that the provider did not name, lies in Sent after all. */
export function noticed(deps: Deps): void {
  const { store } = deps, rows = store.db.prepare("SELECT * FROM outgoing WHERE state IN ('accepted', 'partly') AND copy <> 'filed' AND mail IS NOT NULL").all() as OutgoingRow[];
  for (const row of rows) {
    const { id } = row, there = copyInSent(deps, row);
    if (there && store.db.prepare("UPDATE outgoing SET copy = 'filed', copy_ref = ?, next_at = NULL WHERE id = ? AND copy <> 'filed'").run(there.ref, id).changes) tellOutgoing(deps, id);
  }
}
/**
 * What nobody needs any more goes. The finished bytes stand for a mail that is nowhere else: they stay until it was accepted and its copy lies in Sent, and then until that one is here too, or for a day.
 * The files of its draft stay for as long as the draft can come back.
 */
export function tidy(deps: Pick<Deps, 'store' | 'config'>): void {
  const { store } = deps, { db, now } = store, old = now() - DAY;
  const done = (db.prepare(`SELECT * FROM outgoing WHERE mail IS NOT NULL AND copy = 'filed' AND (state = 'accepted' OR closed_at IS NOT NULL)`).all() as OutgoingRow[])
    .filter((row) => (row.closed_at ?? row.settled_at ?? 0) < old || copyInSent(deps, row) !== null);
  db.transaction(() => {
    const drop = db.prepare('UPDATE outgoing SET mail = NULL, words = CASE WHEN thread IS NULL THEN words END WHERE id = ?');
    for (const { id } of done) drop.run(id);
    // Its draft is back, or it was settled a day ago.
    db.prepare(`UPDATE outgoing SET mail = NULL WHERE mail IS NOT NULL AND ((closed_at IS NOT NULL AND (state NOT IN ('accepted', 'partly') OR (closed_at < @old AND copy = 'filed'))) OR (state = 'refused' AND settled_at < @old))`).run({ old });
    db.prepare(`DELETE FROM draft_files WHERE draft IN (SELECT id FROM drafts WHERE sent_at IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM outgoing o WHERE o.draft = draft_files.draft AND o.closed_at IS NULL AND o.state <> 'accepted')`).run();
  }).immediate();
  sweepFiles(deps);
}
