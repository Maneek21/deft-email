/** Who a thread is with, and what there is with them. Everything here comes from what is stored: Deft is asked afterwards. */
import type { Address, PersonPanel } from '../../shared/types.ts';
import type { Who } from '../auth/access.ts';
import type { Deps } from '../http.ts';
import { rowFor, teamOf } from '../store/lists.ts';
import type { StoredMessage, StoredRow } from '../store/mailbox.ts';
import type { View } from '../content/kept.ts';
import { mailboxOf } from '../store/names.ts';
import { linkOf, linksFor, type LinkRow } from './rows.ts';
import { later, MINUTE, MOST, refresh } from './state.ts';
import { open } from './words.ts';

const low = (email: string) => email.trim().toLowerCase();
/** Deft lists no more people than this at once. */
const LISTED = 200;
const THREADS = 5, LINKS = 20;
/** Somebody can have written for years. Up to so many mails their threads are found all at once, and above it the threads out of which something was made are asked about them. */
const LOOKED_AT = 2000;

/** The one from outside who wrote last. Without one: whoever wrote last, or whom we wrote to. */
function withWhom(who: Who, messages: StoredMessage[], team: Set<string>): Address {
  const others = messages.filter((one) => !one.mine), me = { name: who.person.name, email: who.person.email };
  return (others.find((one) => !team.has(low(one.from.email))) ?? others[0])?.from ?? messages.flatMap((one) => [...one.to, ...one.cc])[0] ?? me;
}

export function panel(deps: Deps, who: Who, thread: string): PersonPanel {
  const { store, access, auth } = deps, me = who.person.id, file = store.mail(mailboxOf(thread)), messages = file.messages(thread).reverse(), team = teamOf(store, who.person), address = withWhom(who, messages, team), email = low(address.email), mailboxes = access.mailboxes(who);
  const colleagues = auth.colleagues(who.person), colleague = colleagues.find((one) => one.email !== '' && low(one.email) === email), long = colleagues.length >= LISTED;
  // An address is only a claim. Where something about the sender does not add up, it says nothing about who that is.
  const doubtful = messages.some((one) => !one.mine && low(one.from.email) === email && (!one.whole || file.part<View>(one.id, 'view')?.warning != null)), teamKnown = who.person.role !== 'guest' && !doubtful && (colleague !== undefined || !long);
  let count = 0, firstAt: number | null = null, lastAt: number | null = null;
  const rows: StoredRow[] = [];
  /** The threads they are in, as far as something can have been made out of them. */
  const theirs = new Set([thread]);
  for (const mailbox of mailboxes) {
    const file = store.mail(mailbox);
    const all = file.db.prepare('SELECT count(*) AS n FROM message_people WHERE email = ?').get(email) as { n: number };
    if (!all.n) continue;
    // Only what they wrote themselves, all of it.
    const wrote = file.db.prepare("SELECT count(*) AS n, min(at) AS first, max(at) AS last FROM messages WHERE mine = 0 AND lower(head ->> '$.from.email') = ?").get(email) as { n: number; first: number | null; last: number | null };
    if (wrote.n) { count += wrote.n; firstAt = Math.min(firstAt ?? Infinity, wrote.first!); lastAt = Math.max(lastAt ?? 0, wrote.last!); }
    const threads = all.n <= LOOKED_AT ? file.db.prepare('SELECT DISTINCT m.thread FROM message_people p JOIN messages m ON m.id = p.message WHERE p.email = ?').pluck().all(email)
      : file.db.prepare('SELECT value FROM json_each(?) WHERE EXISTS (SELECT 1 FROM messages m JOIN message_people p ON p.message = m.id WHERE m.thread = value AND p.email = ?)').pluck().all(JSON.stringify(store.db.prepare('SELECT DISTINCT thread FROM links WHERE mailbox = ?').pluck().all(mailbox)), email);
    for (const id of threads as string[]) theirs.add(id);
    // The threads of the newest mails with them. Somebody who writes every day does not make this slow.
    const newest = file.db.prepare("SELECT m.thread FROM (SELECT message, at FROM message_people WHERE email = ? ORDER BY at DESC LIMIT 300) p JOIN messages m ON m.id = p.message WHERE m.thread <> ? AND m.place NOT IN ('spam', 'bin') GROUP BY m.thread ORDER BY max(p.at) DESC LIMIT ?").pluck().all(email, thread, THREADS) as string[];
    rows.push(...newest.flatMap((id) => file.row(id) ?? []));
  }

  // Everything that was made with them, however much was made with others since.
  const made = JSON.stringify(store.db.prepare("SELECT DISTINCT thread FROM links WHERE thread IN (SELECT value FROM json_each(?)) AND state = 'made'").pluck().all(JSON.stringify([...theirs])));
  const links = (where: string, most: number, ...values: unknown[]) => linksFor(deps, me, `l.thread IN (SELECT value FROM json_each(?)) AND l.state = 'made' AND ${where} ORDER BY l.at DESC LIMIT ${most}`, made, ...values);
  const of = (kind: LinkRow['kind']) => links(`l.kind = ? AND iif(l.person = ?, x.gone = 0 AND ${open('l.status')}, x.private = 0 AND s.may = 1 AND ${open('s.status')})`, LINKS, kind, me), out = (rows: LinkRow[]) => rows.map((row) => linkOf(row, me));
  const tasks = of('task'), pages = of('page'), files = of('file'), at = store.now();
  // What others made and Deft has not shown to this person yet. Of a task that is done for its maker nobody is asked here.
  const unseen = links(`l.person <> ? AND x.private = 0 AND coalesce(s.may, 0) = 0 AND ${open('l.status')} AND (s.at IS NULL OR s.at NOT BETWEEN ? AND ?)`, MOST, me, at - MINUTE + 1, at);
  // So many are asked for at once. Half of them are kept for these, also where there is much that is seen already.
  refresh(deps, who, [...unseen.slice(0, MOST / 2), ...tasks, ...pages, ...unseen.slice(MOST / 2)]);
  // More people than Deft lists at once: this one is looked for by their address, and known the next time.
  if (!colleague && long && email && !doubtful) later(deps, me, (ask) => ask('member_list', { query: email, include_agents: false, limit: 10 }));
  return {
    address, team: colleague && teamKnown ? { id: colleague.deftPerson, name: colleague.name, email: colleague.email, picture: auth.face(who, colleague.picture) } : null, firstAt, lastAt, count,
    threads: rows.sort((a, b) => b.at - a.at).slice(0, THREADS).map((row) => rowFor(row, me, team)), tasks: out(tasks), pages: out(pages), files: out(files), teamKnown,
  };
}
