/**
 * The one way out. A mail leaves only here, and only like this: its time has come, Deft still lets the person in, `sending` is on the disk before the first byte,
 * one try, and the answer is written down as it was given. A missing answer is `unsure` and never a reason to send again.
 */
import { DeftAway } from '../auth/deft.ts';
import { needsUtf8 } from '../content/index.ts';
import { Refusal, type Deps } from '../http.ts';
import { SignedOut, SlowDown, type FrozenMail, type MailProvider, type SendResult } from '../providers/provider.ts';
import { tellDraft } from './drafts.ts';
import { outgoingRow, tellOutgoing, type OutgoingRow } from './outgoing.ts';

const SECOND = 1000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
/** A mail that could not leave is tried again by itself for this long. Then it is a draft again. */
const PATIENCE = DAY;
const COPIES = 6;
/** What is due: a mail whose time has come, or a copy for Sent that is still missing. */
const DUE = `((closed_at IS NULL AND state IN ('held', 'scheduled', 'queued')) OR (state IN ('accepted', 'partly') AND copy = 'waiting' AND filed IS NOT NULL))`, WHEN = 'max(goes_at, coalesce(next_at, 0))';

export function start(deps: Deps): () => Promise<void> {
  const { store, inside } = deps, { db, now } = store, busy = new Map<string, Promise<void>>();
  let timer: NodeJS.Timeout | undefined, over = false;

  // The server ended while these were leaving. The answer is lost, so nobody can say what became of them.
  for (const id of db.prepare("SELECT id FROM outgoing WHERE state = 'sending' AND closed_at IS NULL").pluck().all() as string[]) {
    unsure(deps, id, 'The server stopped while this was going out.');
  }
  tidy(deps);

  /** One mail after the other in each mailbox, and the mailboxes beside each other. */
  const look = () => {
    clearTimeout(timer);
    if (over) return;
    for (const mailbox of db.prepare(`SELECT DISTINCT mailbox FROM outgoing WHERE ${DUE} AND ${WHEN} <= ?`).pluck().all(now()) as string[]) {
      if (!busy.has(mailbox)) busy.set(mailbox, work(mailbox).catch((error: unknown) => { deps.log(`send: ${(error as Error)?.name} ${((error as Error)?.stack ?? '').split('\n')[1]?.trim() ?? ''}`); return pause(5 * SECOND); }).finally(() => { busy.delete(mailbox); look(); }));
    }
    const waiting = db.prepare(`SELECT mailbox, min(${WHEN}) AS at FROM outgoing WHERE ${DUE} GROUP BY mailbox`).all() as { mailbox: string; at: number }[], next = Math.min(...waiting.filter((one) => !busy.has(one.mailbox)).map((one) => one.at));
    if (Number.isFinite(next)) timer = setTimeout(look, Math.min(MINUTE, Math.max(0, next - now())));
  };
  const pause = (ms: number) => new Promise<void>((done) => { const end = () => { clearTimeout(clock); deps.stopping.removeEventListener('abort', end); done(); }, clock = setTimeout(end, ms); deps.stopping.addEventListener('abort', end, { once: true }); });
  const work = async (mailbox: string) => {
    for (;;) {
      const row = db.prepare(`SELECT * FROM outgoing WHERE mailbox = ? AND ${DUE} AND ${WHEN} <= ? ORDER BY ${WHEN} LIMIT 1`).get(mailbox, now()) as OutgoingRow | undefined;
      if (!row || over) return;
      if (row.state === 'accepted' || row.state === 'partly') await file(deps, row); else await dispatch(deps, row);
    }
  };
  const allowed = (person: string) => { db.prepare("UPDATE outgoing SET next_at = NULL WHERE person = ? AND state = 'queued' AND closed_at IS NULL").run(person); look(); };
  inside.on('outgoing', look).on('allowed', allowed);
  const tidying = setInterval(() => tidy(deps), HOUR);
  look();
  return async () => { over = true; clearTimeout(timer); clearInterval(tidying); inside.off('outgoing', look).off('allowed', allowed); await Promise.all(busy.values()); };
}

const frozen = ({ store }: Deps, row: OutgoingRow): FrozenMail => {
  const file = store.mail(row.mailbox), to = store.db.prepare('SELECT email FROM outgoing_people WHERE outgoing = ?').pluck().all(row.id) as string[];
  return {
    operation: row.id, draft: row.draft, messageId: row.message_id, from: { name: '', email: row.sender }, to, wire: row.wire!, copy: row.filed!, utf8: needsUtf8([row.sender, ...to]),
    thread: { threadRef: row.thread && file.threadRef(row.thread), answers: row.answers && (file.message(row.answers)?.ref ?? null) },
  };
};

async function dispatch(deps: Deps, row: OutgoingRow): Promise<void> {
  const { store, auth, access } = deps, { db, now } = store, person = auth.person(row.person), owner = store.mailbox(row.mailbox)!.person;
  const wait = (ms: number, text: string, fix: string) => { if (db.prepare("UPDATE outgoing SET state = 'queued', next_at = ?, text = ?, fix = ? WHERE id = ? AND closed_at IS NULL AND state IN ('held', 'scheduled', 'queued')").run(now() + ms, text, fix, row.id).changes) tellOutgoing(deps, row.id); };
  try {
    // Asked right now, and not believed from before.
    await auth.check(row.person, 'send');
    if (owner !== row.person) await auth.check(owner, 'work');
  } catch (error) {
    if (error instanceof DeftAway) return wait(MINUTE / 2, 'Deft can not be reached, so this waits.', 'It goes out by itself when Deft answers.');
    if (error instanceof Refusal) return wait(5 * MINUTE, error.text, error.fix ?? '');
    throw error;
  }
  if (!person || !access.may({ is: 'person', person, session: '' }, 'reply', { mailbox: row.mailbox })) return refuse(deps, row.id, 'You may not send from this mailbox any more.', 'Ask the person who manages it.', ['held', 'scheduled', 'queued']);
  if (now() - row.goes_at > PATIENCE) {
    if (row.state === 'queued') return refuse(deps, row.id, row.text ?? 'It could not be sent for a whole day.', 'Try again, or send it from another mailbox.', ['queued']);
    // Nobody was here to send it when it was time. So long after that the person looks at it first.
    db.prepare("UPDATE outgoing SET state = 'on-hold', hold = 'late', text = 'The server was not running when this should have gone out.', fix = 'Look at it again, then send it.' WHERE id = ? AND closed_at IS NULL AND state IN ('held', 'scheduled')").run(row.id);
    return tellOutgoing(deps, row.id);
  }

  let provider: MailProvider, mail: FrozenMail;
  try { provider = deps.providers.of(row.mailbox); mail = frozen(deps, row); }
  catch (error) { if (error instanceof SignedOut) return refuse(deps, row.id, error.text, error.fix, ['held', 'scheduled', 'queued']); throw error; }
  // From here on it can not be taken back. When this line returns, the word is on the disk.
  if (db.prepare("UPDATE outgoing SET state = 'sending', started_at = ?, tries = tries + 1, next_at = NULL, text = NULL, fix = NULL WHERE id = ? AND closed_at IS NULL AND state IN ('held', 'scheduled', 'queued') AND goes_at <= ?").run(now(), row.id, now()).changes === 0) return;
  tellOutgoing(deps, row.id);
  let result: SendResult;
  try { result = await provider.send(mail, deps.stopping); }
  catch (error) {
    // Both are said at the door, before anything leaves. Whatever else is thrown says nothing about the mail.
    result = error instanceof SignedOut ? { is: 'nothing-went', code: 'signed-out', text: error.text, fix: error.fix, later: false }
      : error instanceof SlowDown ? { is: 'nothing-went', code: 'slow-down', text: 'Your mail provider asks us to wait.', fix: 'It is tried again by itself.', later: true }
        : { is: 'answered', ref: null, people: mail.to.map((email) => ({ email, is: 'unsure', text: null })) };
  }
  write(deps, row.id, provider, result);
}

/** Writes down what the provider said, all of it at once. */
function write(deps: Deps, id: string, provider: MailProvider, result: SendResult): void {
  const { db, now } = deps.store;
  if (result.is === 'nothing-went') {
    if (!result.later) return refuse(deps, id, result.text, result.fix, ['sending']);
    const { tries } = outgoingRow(deps, id)!;
    db.prepare("UPDATE outgoing SET state = 'queued', next_at = ?, text = ?, fix = ? WHERE id = ? AND state = 'sending'").run(now() + Math.min(10 * MINUTE, 5 * SECOND * 2 ** Math.min(tries, 10)), result.text, result.fix, id);
    return tellOutgoing(deps, id);
  }
  const said = new Set(result.people.map((one) => one.is)), state = said.has('unsure') ? 'unsure' : !said.has('refused') ? 'accepted' : said.has('accepted') ? 'partly' : 'refused';
  const answer = db.prepare('UPDATE outgoing_people SET state = ?, text = ? WHERE outgoing = ? AND email = ?');
  if (state === 'refused') { for (const one of result.people) answer.run(one.is, one.text, id, one.email); return refuse(deps, id, result.people.find((one) => one.text)?.text ?? 'The mail server did not take it.', 'Correct it, then send it again.', ['sending']); }
  db.transaction(() => {
    for (const one of result.people) answer.run(one.is, one.text, id, one.email);
    db.prepare("UPDATE outgoing SET state = ?, settled_at = ?, tries = 0, copy = ?, copy_ref = ?, text = ?, fix = ? WHERE id = ? AND state = 'sending'").run(state, now(), state !== 'unsure' && provider.filesSent ? 'filed' : 'waiting', result.ref,
      state === 'unsure' ? 'The line was cut while it went out.' : null, state === 'unsure' ? 'Look in Sent, or ask the person. Then say what is true.' : null, id);
  }).immediate();
  tellOutgoing(deps, id);
  // The copy in Sent takes the place of ours in the thread as soon as it is here.
  if (provider.filesSent) deps.inside.emit('check', outgoingRow(deps, id)!.mailbox);
}

/** Certainly nothing went out. The draft is back, and the thread says why. */
function refuse(deps: Deps, id: string, text: string, fix: string, states: OutgoingRow['state'][]): void {
  const { db, now } = deps.store, row = outgoingRow(deps, id)!;
  db.transaction(() => {
    if (db.prepare(`UPDATE outgoing SET state = 'refused', settled_at = ?, text = ?, fix = ?, next_at = NULL WHERE id = ? AND closed_at IS NULL AND state IN (${states.map(() => '?').join(', ')})`).run(now(), text, fix, id, ...states).changes) db.prepare('UPDATE drafts SET sent_at = NULL WHERE id = ?').run(row.draft);
  }).immediate();
  tellOutgoing(deps, id);
  tellDraft(deps, row.draft);
}
function unsure(deps: Deps, id: string, text: string): void {
  const { db, now } = deps.store;
  db.transaction(() => {
    db.prepare("UPDATE outgoing_people SET state = 'unsure' WHERE outgoing = ? AND state = 'waiting'").run(id);
    db.prepare("UPDATE outgoing SET state = 'unsure', settled_at = ?, text = ?, fix = 'Look in Sent, or ask the person. Then say what is true.' WHERE id = ? AND state = 'sending'").run(now(), text, id);
  }).immediate();
  tellOutgoing(deps, id);
}

/** Puts the copy into Sent, where the provider does not do it. A copy that is missing never means that the mail did not go. */
async function file(deps: Deps, row: OutgoingRow): Promise<void> {
  const { db, now } = deps.store, done = db.prepare('UPDATE outgoing SET copy = ?, copy_ref = ?, tries = tries + 1, next_at = ? WHERE id = ?');
  try {
    const provider = deps.providers.of(row.mailbox), ref = provider.fileCopy ? await provider.fileCopy(frozen(deps, row), deps.stopping) : row.copy_ref;
    done.run('filed', ref, null, row.id);
    deps.inside.emit('check', row.mailbox);
  } catch {
    if (deps.stopping.aborted) return;
    done.run(row.tries + 1 >= COPIES ? 'failed' : 'waiting', null, now() + 5 * SECOND * 4 ** row.tries, row.id);
  }
  tellOutgoing(deps, row.id);
}

/** The frozen bytes are kept for as long as they stand for a mail that is nowhere else. */
function tidy({ store }: Deps): void {
  store.db.prepare("UPDATE outgoing SET wire = NULL, filed = NULL WHERE wire IS NOT NULL AND ((closed_at IS NOT NULL AND copy <> 'waiting') OR closed_at < ? OR (state = 'accepted' AND copy = 'filed' AND settled_at < ?))").run(store.now() - DAY, store.now() - DAY);
}
