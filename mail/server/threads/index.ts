/** Lists, threads, and what a person does to them. */
import type { Message, Thread } from '../../shared/types.ts';
import { messageFor, wholeMessage, whyMissing } from '../content/index.ts';
import { notFound, Refusal, type Deps, type Routes } from '../http.ts';
import { ruledIn } from '../rules/said.ts';
import { onTheirWay } from '../send/index.ts';
import { butHad, calledTo, isWhose, labelList, listName, listPage, overInbox, rowFor, teamOf } from '../store/lists.ts';
import type { MailFile, StoredMessage } from '../store/mailbox.ts';
import { mailboxOf, plainName } from '../store/names.ts';
import { turns } from '../store/turns.ts';
import type { Person } from '../auth/access.ts';
import { sql } from '../sync/file.ts';
import { mended } from '../sync/index.ts';
import { act, undo } from './actions.ts';
import { ownOf } from './sort.ts';

const NO_LIST = { rows: [], cursor: null, total: 0, groups: { needs: { count: 0, unread: 0 }, waiting: { count: 0, unread: 0 }, rest: { count: 0, unread: 0 } } };
export const routes = (deps: Deps): Routes<'threads'> => {
  const { store, access } = deps;
  /** When one mailbox file is damaged the others are still shown. The broken one is filled again meanwhile. */
  const page = (asked: Parameters<typeof listPage>[1], tries = 0): ReturnType<typeof listPage> => {
    try { return listPage(store, asked); }
    catch (error) {
      for (const mailbox of asked.mailboxes) try { listPage(store, { ...asked, mailboxes: [mailbox] }); } catch (one) { mended(deps, mailbox, one, () => {}); }
      if (tries) throw error;
      return page(asked, 1);
    }
  };
  const blockedIn = (mailbox: string) => store.db.prepare('SELECT email FROM blocked WHERE mailbox = ? ORDER BY at DESC, email').pluck().all(mailbox) as string[];
  return {
    threads({ who, in: { where, mailbox, label, group, cursor, limit } }) {
      const list = label ? labelList(label) : listName(where, who.person.id), team = teamOf(store, who.person), mailboxes = label ? [mailboxOf(label)] : (mailbox ? [mailbox] : access.mailboxes(who)).filter((one) => !isWhose(where) || store.mailbox(one)?.shared);
      const found = mailboxes.length ? page({ mailboxes, list, ...((where === 'inbox' || where === 'nobody') && !label ? { over: overInbox(who.person.id), ...butHad(where) } : {}), group, cursor, limit }) : NO_LIST;
      return { threads: found.rows.map((row) => rowFor(row, who.person.id, team)), cursor: found.cursor, total: found.total, groups: where === 'inbox' && !label ? found.groups : null };
    },
    async thread({ who, params }) {
      try {
        const one = await wholeThread(deps, who.person, params.id);
        if (!one) throw notFound();
        return one;
      } catch (error) { if (error instanceof Refusal) throw error; return mended(deps, mailboxOf(params.id), error, () => { throw new Refusal(503, 'filling-again', 'This mailbox is being fetched again.', 'Try again in a minute.'); }); }
    },
    /** For the copy the page keeps. What cannot be had whole right now is left out: the page asks for it when somebody opens it. */
    async threadsById({ who, in: { ids } }) { return { threads: (await Promise.all(ids.map((id) => wholeThread(deps, who.person, id, true).catch(() => null)))).filter((one) => one !== null) }; },
    act: ({ who, in: action, missing }) => act(deps, who, action, missing),
    undo: ({ who, params }) => undo(deps, who, params.id),
    block({ who, params: { id }, in: { email, on } }) {
      const { db } = store, address = email.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+$/.test(address)) throw new Refusal(400, 'bad-address', 'This is not a mail address.', 'Write it like ana@studio.example.');
      if (on && ownOf(deps, id).has(address)) throw new Refusal(409, 'own-address', 'This is an address of this mailbox.', 'Choose the address of somebody else.');
      if (on) db.prepare('INSERT OR IGNORE INTO blocked (mailbox, email, person, at) VALUES (?, ?, ?, ?)').run(id, address, who.person.id, store.now());
      else db.prepare('DELETE FROM blocked WHERE mailbox = ? AND email = ?').run(id, address);
      return { blocked: blockedIn(id) };
    },
    blocked: ({ params: { id } }) => ({ blocked: blockedIn(id) }),
  };
};

const SEEN_FIRST = ['inbox', 'snoozed', 'archive', 'sent', 'spam', 'bin'];
/** True copies are one mail for whoever reads: the one that stands where it is most likely looked for, and unread as long as one of them is. `count` of the row says how many there are. */
const once = (file: MailFile, thread: string, all: StoredMessage[]): StoredMessage[] => copiesOf(file, thread, all).map((copies) => {
  const [first] = copies.toSorted((a, b) => SEEN_FIRST.indexOf(a.place) - SEEN_FIRST.indexOf(b.place) || (a.id < b.id ? -1 : 1));
  return { ...first!, unread: copies.some((one) => one.unread) };
});
/** The mails of a thread, the true copies of one together. */
export function copiesOf(file: MailFile, thread: string, all = file.messages(thread)): StoredMessage[][] {
  if (new Set(all.map((one) => plainName(one.id))).size === all.length) return all.map((one) => [one]);
  const marks = new Map((sql(file, 'SELECT name, body_mark AS body FROM messages WHERE thread = ?').all(thread) as { name: string; body: string | null }[]).map((one) => [one.name, one.body]));
  return [...Map.groupBy(all, (one) => `${plainName(one.id)} ${marks.get(one.id) ?? one.id}`).values()];
}

/** So many mails of one thread are fetched at the same time. What is here already needs no wait, so now and then the others have a turn. */
const AT_ONCE = 8;
async function some<T, R>(all: T[], work: (one: T) => Promise<R>): Promise<R[]> {
  const done: R[] = [], left = all.entries(), turn = turns();
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, all.length) }, async () => { for (const [i, one] of left) {
    if (turn.over()) await turn.others();
    done[i] = await work(one);
  } }));
  return done;
}
/** So often a thread is read once more because mail came or went while it was read. */
const TRIES = 3;

/**
 * A thread with its messages, the oldest first, and with our own that is still on its way. A mail of which only the head is here is fetched now.
 * When one can not be had right now, because Deft or the mail server is away, the others are shown and it says why in `missing`. The number of such a thread is one lower than that of its row:
 * so the page knows that there is more to fetch, and asks again. `complete`: then it throws instead. A mail whose text the provider does not hand over at all is as whole as it will ever be.
 * Mail can come and go while it is read. Then it is read once more, and when it never stands still its number is one lower too.
 */
export async function wholeThread(deps: Deps, person: Person, id: string, complete = false, tries = 1): Promise<Thread | null> {
  const { store } = deps, mailbox = mailboxOf(id), file = store.mail(mailbox), all = file.messages(id), shown = once(file, id, all);
  let missing = 0;
  const messages: Message[] = await some(shown, async (one) => {
    try { return await wholeMessage(deps, one.id, person.id); }
    catch (error) { const why = complete ? null : whyMissing(error); if (why === null) throw error; missing++; return { ...messageFor(deps, one, { person: person.id }), missing: why }; }
  });
  const still = file.messages(id).map((one) => one.ref).join() === all.map((one) => one.ref).join();
  if (!still && tries < TRIES) return wholeThread(deps, person, id, complete, tries + 1);
  // Read after the messages: fetching one whole changes the row. What changes while our own are read has a higher number, and the page asks again.
  const version = file.row(id)?.version, stands = new Map(once(file, id, file.messages(id)).map(({ id, unread, place }) => [id, { unread, place }])), own = await onTheirWay(deps, id, person.id), row = file.row(id), ruled = row && ruledIn(deps, mailbox, id);
  const team = teamOf(store, person), give = ruled?.did.give && calledTo(team.shown, ruled.did.give);
  return row && { ...(ruled ? { ruled: { ...ruled, did: { ...ruled.did, ...(give ? { give } : {}) } } } : {}), ...rowFor(row, person.id, team), version: Math.min(row.version, version ?? row.version) - Number(missing > 0 || !still), messages: [...messages.map((one) => ({ ...one, ...stands.get(one.id) })), ...own].sort((a, b) => a.at - b.at) };
}
