/** Who a thread is with, and what there is with them. Everything here comes from what is stored: Deft is asked afterwards. */
import type { Address, PersonPanel } from '../../shared/types.ts';
import type { Who } from '../auth/access.ts';
import type { Deps } from '../http.ts';
import { rowFor, teamOf } from '../store/lists.ts';
import type { StoredMessage, StoredRow } from '../store/mailbox.ts';
import type { View } from '../content/kept.ts';
import { mailboxOf } from '../store/names.ts';
import { isFor, linkOf, linksFor, type LinkRow } from './rows.ts';
import { later, refresh } from './state.ts';
import { isOpen } from './words.ts';

const low = (email: string) => email.trim().toLowerCase();
/** Deft lists no more people than this at once. */
const LISTED = 200;
const THREADS = 5, LINKS = 20;
/** Somebody can have written for years. Up to so many mails their threads are found all at once, and above it each thread is asked about them. */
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
  /** The threads they are in. Where that would be thousands, the threads of our links are asked one by one. */
  const theirs = new Set([thread]), often = new Map<string, { get(...of: string[]): unknown }>();
  for (const mailbox of mailboxes) {
    const file = store.mail(mailbox);
    const all = file.db.prepare('SELECT count(*) AS n FROM message_people WHERE email = ?').get(email) as { n: number };
    if (!all.n) continue;
    // Only what they wrote themselves, all of it.
    const wrote = file.db.prepare("SELECT count(*) AS n, min(at) AS first, max(at) AS last FROM messages WHERE mine = 0 AND lower(head ->> '$.from.email') = ?").get(email) as { n: number; first: number | null; last: number | null };
    if (wrote.n) { count += wrote.n; firstAt = Math.min(firstAt ?? Infinity, wrote.first!); lastAt = Math.max(lastAt ?? 0, wrote.last!); }
    if (all.n <= LOOKED_AT) for (const id of file.db.prepare('SELECT DISTINCT m.thread FROM message_people p JOIN messages m ON m.id = p.message WHERE p.email = ?').pluck().all(email) as string[]) theirs.add(id);
    else often.set(mailbox, file.db.prepare('SELECT 1 FROM messages m JOIN message_people p ON p.message = m.id WHERE m.thread = ? AND p.email = ? LIMIT 1').pluck());
    // The threads of the newest mails with them. Somebody who writes every day does not make this slow.
    const threads = file.db.prepare("SELECT m.thread FROM (SELECT message, at FROM message_people WHERE email = ? ORDER BY at DESC LIMIT 300) p JOIN messages m ON m.id = p.message WHERE m.thread <> ? AND m.place NOT IN ('spam', 'bin') GROUP BY m.thread ORDER BY max(p.at) DESC LIMIT ?").pluck().all(email, thread, THREADS) as string[];
    rows.push(...threads.flatMap((id) => file.row(id) ?? []));
  }

  const isWith = (id: string) => theirs.has(id) || often.get(mailboxOf(id))?.get(id, email) !== undefined;
  const links = linksFor(deps, me, `x.gone = 0 AND (l.person = ? OR x.private = 0) AND l.state = 'made' AND l.mailbox IN (${mailboxes.map(() => '?').join(', ')}) ORDER BY l.at DESC LIMIT 500`, me, ...mailboxes).filter((row) => isWith(row.thread) && (row.kind !== 'task' || isOpen(row.status)));
  const known = links.filter((row) => isFor(row, me)), of = (kind: LinkRow['kind']) => known.filter((row) => row.kind === kind).slice(0, LINKS), tasks = of('task'), pages = of('page'), files = of('file'), out = (rows: LinkRow[]) => rows.map((row) => linkOf(row, me));

  // What others made and nobody has asked about for this person yet comes after what they see already.
  refresh(deps, who, [...tasks, ...pages, ...links.filter((row) => !isFor(row, me))]);
  // More people than Deft lists at once: this one is looked for by their address, and known the next time.
  if (!colleague && long && email && !doubtful) later(deps, me, (ask) => ask('member_list', { query: email, include_agents: false, limit: 10 }));
  return {
    address, team: colleague && teamKnown ? { id: colleague.deftPerson, name: colleague.name, email: colleague.email, picture: auth.face(who, colleague.picture) } : null, firstAt, lastAt, count,
    threads: rows.sort((a, b) => b.at - a.at).slice(0, THREADS).map((row) => rowFor(row, me, team)), tasks: out(tasks), pages: out(pages), files: out(files), teamKnown,
  };
}
