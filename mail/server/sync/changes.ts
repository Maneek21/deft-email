/** What the provider tells, put into the mailbox file and told to the pages. */
import { readForStore, readOptionsFor } from '../content/index.ts';
import type { Deps } from '../http.ts';
import type { MailProvider, RemoteChange, RemoteMessage } from '../providers/provider.ts';
import type { Changed, NewMail } from '../store/mailbox.ts';
import { marksOf } from '../store/names.ts';
import { lay } from './wishes.ts';

export type Here = { deps: Deps; mailbox: string; provider: MailProvider; signal: AbortSignal };
/** The server does nothing else while mail is read and stored, so it is done in small pieces. */
const PIECE = 25;
const breathe = () => new Promise<void>((done) => { setImmediate(done); });

/** Puts mail in and says which rows it changed. `old`: mail that is not new to the person. */
export async function put({ deps, mailbox }: Pick<Here, 'deps' | 'mailbox'>, messages: RemoteMessage[], old = false): Promise<Changed> {
  const file = deps.store.mail(mailbox), options = readOptionsFor(deps, mailbox), all: Changed[] = [];
  for (let at = 0; at < messages.length; at += PIECE) {
    const fresh: NewMail[] = [], known: NewMail[] = [];
    // A mail that cannot be taken in is named in the log and left out. It never holds up the others.
    for (const remote of messages.slice(at, at + PIECE)) try {
      const { messageId } = marksOf(remote), mail = { remote, read: readForStore(remote, options) };
      // A mail that was moved in another program comes under a new ref. It is not a new mail, and nobody is told that it has arrived.
      (old || (messageId !== null && file.byMessageId(messageId).length > 0) ? known : fresh).push(mail);
    } catch (error) { deps.log(`sync: one mail could not be taken in: ${(error as Error)?.name}`); }
    if (known.length) all.push(file.put(known, { filling: true }));
    if (fresh.length) all.push(file.put(fresh));
    await breathe();
  }
  return together(all);
}

/** Everything that happened since the last look. False when nothing did. */
export async function look(here: Here): Promise<boolean> {
  const { deps, mailbox, provider, signal } = here, file = deps.store.mail(mailbox), all: Changed[] = [];
  for (;;) {
    const next = await provider.changes(file.state<string>('changes'), signal);
    all.push(...(next.lost ? await compare(here) : await take(here, next.changes)));
    // Written down last: when the server stops before this, the same is read once more and changes nothing.
    file.setState('changes', next.state);
    if (!next.more) break;
  }
  const changed = together([...all, lay(deps, mailbox)]);
  tellPages(deps, mailbox, changed);
  return changed.threads.length + changed.gone.length > 0;
}

/** New mail first and what is gone last: a mail that was moved is there again before it goes, and stays the same mail. */
async function take({ deps, mailbox }: Here, changes: RemoteChange[]): Promise<Changed[]> {
  const file = deps.store.mail(mailbox), news = changes.flatMap((one) => (one.is === 'new' ? [one.message] : []));
  const states = changes.flatMap((one) => (one.is === 'changed' ? [one] : [])), gone = changes.flatMap((one) => (one.is === 'gone' ? [one.ref] : []));
  return [...(news.length ? [await put({ deps, mailbox }, news)] : []), ...(states.length ? [file.change(states)] : []), ...(gone.length ? [file.drop(gone)] : [])];
}

/** The provider lost the thread of the changes. Everything it has is compared with everything here, and nothing is dropped before that is done. */
async function compare({ deps, mailbox, provider, signal }: Here): Promise<Changed[]> {
  const file = deps.store.mail(mailbox), here = new Set(file.refs()), there = new Set<string>(), missing: string[] = [], all: Changed[] = [];
  for await (const some of provider.all(signal)) {
    for (const { ref } of some) { there.add(ref); if (!here.has(ref)) missing.push(ref); }
    all.push(file.change(some.filter((one) => here.has(one.ref))));
    await breathe();
  }
  for (let at = 0; at < missing.length; at += 50) all.push(await put({ deps, mailbox }, await provider.get(missing.slice(at, at + 50), signal)));
  all.push(file.drop([...here].filter((ref) => !there.has(ref))));
  return all;
}

export function together(all: Changed[]): Changed {
  const set = (name: keyof Changed) => [...new Set(all.flatMap((one) => one[name]))];
  return { threads: set('threads'), gone: set('gone'), arrived: set('arrived') };
}
/** Tells every open page about rows that are new or changed, as they are now. */
export function tellPages(deps: Pick<Deps, 'store' | 'events'>, mailbox: string, changed: Changed): void {
  const file = deps.store.mail(mailbox), ids = [...new Set([...changed.threads, ...changed.gone])], rows = ids.flatMap((id) => file.row(id) ?? []), here = new Set(rows.map((row) => row.id));
  if (ids.length) deps.events.say({ is: 'threads', rows, gone: ids.filter((id) => !here.has(id)), arrived: changed.arrived.filter((id) => here.has(id)) }, { mailbox });
}
