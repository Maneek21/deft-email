/** Connecting mailboxes, their settings, their addresses and their labels. What is missing here answers 501. */
import { notFound, Refusal, stillMay, type Asked, type Deps, type Routes } from '../http.ts';
import { open as gmail } from '../providers/gmail/index.ts';
import { open as graph } from '../providers/graph/index.ts';
import { signInFor, type SignIn } from '../providers/imap/index.ts';
import { forPage, guess, outside } from '../providers/known.ts';
import type { MailProvider } from '../providers/provider.ts';
import type { MailboxRow } from '../store/index.ts';
import { sql, whole } from '../sync/file.ts';
import { tellPages } from '../sync/changes.ts';
import { sort } from '../threads/sort.ts';
import { changeLabel, dropLabel, makeLabel } from './labels.ts';
import { inWords } from './words.ts';

/** How long a person waits for a sign-in to be tried. */
const PATIENCE = 60_000;
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const ADDRESS = /^[^\s@<>"(),;:]+@[^\s@<>"(),;:]+\.[^\s@<>"(),;:.]+$/u;

export const routes = (deps: Deps): Routes<'mailboxes'> => {
  const { store, events, inside } = deps;
  const patience = (request: Request) => AbortSignal.any([request.signal, deps.stopping, AbortSignal.timeout(PATIENCE)]);
  const row = (id: string): MailboxRow => { const one = store.mailbox(id); if (!one) throw notFound(); return one; };
  const shown = (who: Asked<'changeMailbox'>['who'], id: string) => store.mailboxFor(who.person.id, id)!;
  const tell = (id: string) => events.say({ is: 'mailbox', mailbox: store.mailboxFor(row(id).person, id)! }, { mailbox: id });
  /** A change of the row and its event, both or none. */
  const change = (id: string, what: Parameters<typeof store.changeMailbox>[1]) => store.db.transaction(() => { store.changeMailbox(id, what); tell(id); }).immediate();

  /** Signs in for reading and for sending, and says no in words when one of them does not work. Nothing is kept here. */
  const attempt = async (kind: 'imap' | 'fake', email: string, signIn: unknown, signal: AbortSignal) => {
    let provider: MailProvider | undefined;
    try { provider = deps.providers.attempt(kind, email, signIn); return { it: await provider.check(signal), can: provider.can }; }
    catch (error) { throw inWords(error); }
    finally { await provider?.close(); }
  };
  /** Only a password can be used until the sign-ins at Google and Microsoft are built and set up. */
  const notYet = (kind: 'google' | 'microsoft'): Refusal => kind === 'google' ? new Refusal(501, 'not-built', 'This server can not sign in with Google yet.', 'Connect your mailbox with an app password instead.')
    : new Refusal(501, 'not-built', 'This server can not sign in with Microsoft yet.', 'Ask the person who runs this server.');

  return {
    async guess({ in: { email }, request }) {
      let known: ReturnType<typeof forPage>;
      try { known = forPage(await guess(email, outside(deps.config.net), AbortSignal.any([request.signal, deps.stopping, AbortSignal.timeout(15_000)]))); } catch (error) { throw inWords(error); }
      // A way that does not work on this server is not offered.
      if (known.way === 'google' && !(gmail && deps.config.google)) return { ...known, way: 'password', alsoPassword: false };
      if (known.way === 'microsoft' && !(graph && deps.config.microsoft)) return { ...known, steps: [{ text: 'This server can not sign in with Microsoft yet, and Microsoft takes no passwords from mail programs. Ask the person who runs this server.', url: null }] };
      return known;
    },

    async connect({ who, in: given, request }) {
      if (given.kind !== 'password') throw notYet(given.kind);
      const signal = patience(request), email = given.email.trim(), { person } = who;
      const have = () => { if (store.mailboxesOf(person.id).some((one) => same(one.email, email))) throw new Refusal(409, 'have-it', 'This mailbox is here already.', 'Look for it in the menu.'); };
      have();
      // Tried before it is kept: a password that does not work is said at once.
      const signIn = await signInFor({ ...given, email, name: person.name }, outside(deps.config.net), signal).catch((error: unknown) => { throw inWords(error); }), { it, can } = await attempt('imap', email, signIn, signal);
      // The same press twice takes some seconds each time.
      have();
      deps.auth.still(who);
      const id = store.db.transaction(() => {
        const made = store.addMailbox({ person: person.id, kind: 'imap', name: given.name?.trim() || email, email: it.email, signIn, sendAs: it.sendAs.map((one) => ({ ...one, from: 'provider' as const })), can });
        tell(made);
        return made;
      }).immediate();
      inside.emit('mailbox', id);
      return { mailbox: shown(who, id) };
    },

    /** A new way in to the same mailbox. Everything that is here stays, and the sync goes on where it was. */
    async reconnect({ who, params: { id }, in: given, request }) {
      if (given.kind !== 'password') throw notYet(given.kind);
      const mailbox = row(id), signal = patience(request);
      if (!same(given.email, mailbox.email)) throw new Refusal(409, 'another-mailbox', `This is the mailbox of ${mailbox.email}, not of ${given.email.trim()}.`, `Sign in as ${mailbox.email}, or connect the other one as a new mailbox.`);
      let signIn: unknown;
      if (mailbox.kind === 'fake') signIn = store.signIn(id);
      else if (mailbox.kind === 'imap') {
        // Servers a person typed once are not asked for again.
        const { imap, smtp, user, name } = store.signIn(id) as SignIn, servers = given.servers ?? { imap, smtp, ...(user === mailbox.email ? {} : { user }) };
        signIn = await signInFor({ ...given, email: mailbox.email, name, servers }, outside(deps.config.net), signal).catch((error: unknown) => { throw inWords(error); });
      } else throw new Refusal(409, 'other-way', 'This mailbox was not connected with a password.', 'Sign in the same way as the first time.');
      const { it, can } = await attempt(mailbox.kind, mailbox.email, signIn, signal), now = row(id);
      stillMay(deps, who, 'manage', { mailbox: id });
      store.db.transaction(() => {
        store.keepSignIn(id, signIn);
        const known = it.sendAs.map((one) => ({ ...one, from: 'provider' as const })), filled = store.mail(id).state<{ done: number; over: boolean }>('fill');
        store.changeMailbox(id, { can, sendAs: [...known, ...now.sendAs.filter((one) => one.from === 'person' && !known.some((other) => same(other.email, one.email)))], health: filled?.over ? { state: 'live', checkedAt: store.now() } : { state: 'filling', done: filled?.done ?? 0, total: null } });
        tell(id);
      }).immediate();
      inside.emit('mailbox', id);
      return { mailbox: shown(who, id) };
    },

    changeMailbox({ who, params: { id }, in: { name, signature } }) {
      row(id);
      if (name !== undefined && !name.trim()) throw new Refusal(400, 'no-name', 'A mailbox needs a name.', 'Give it one.');
      change(id, { ...(name !== undefined ? { name: name.trim() } : {}), ...(signature !== undefined ? { signature } : {}) });
      return shown(who, id);
    },

    removeMailbox({ params: { id }, in: { sure } }) {
      const mailbox = row(id), { db } = store, out = db.prepare("SELECT count(*) FROM outgoing WHERE mailbox = ? AND closed_at IS NULL AND state IN ('held', 'scheduled', 'queued', 'sending')").pluck().get(id) as number;
      if (out) throw new Refusal(409, 'on-its-way', `${out === 1 ? 'A mail is' : `${out} mails are`} still on ${out === 1 ? 'its' : 'their'} way out of this mailbox.`, `Wait until ${out === 1 ? 'it has' : 'they have'} gone, or take ${out === 1 ? 'it' : 'them'} back.`);
      const count = (query: string) => db.prepare(`SELECT count(*) FROM ${query}`).pluck().get(id) as number, some = (n: number, one: string, many: string) => (n ? [n === 1 ? one : `${n} ${many}`] : []);
      const lost = [...some(count('drafts WHERE mailbox = ? AND sent_at IS NULL'), 'a draft', 'drafts'), ...some(count("outgoing WHERE mailbox = ? AND closed_at IS NULL AND state IN ('unsure', 'on-hold')"), 'a mail nobody is sure about', 'mails nobody is sure about')];
      if (lost.length && sure !== 'yes') throw new Refusal(409, 'has-writing', `${lost.join(' and ').replace(/^a/, 'A')} would go with this mailbox.`, 'Look at them first, or disconnect it all the same.');
      const people = new Set([mailbox.person, ...db.prepare('SELECT person FROM access WHERE mailbox = ?').pluck().all(id) as string[]]);
      db.transaction(() => { store.removeMailbox(id); for (const person of people) events.say({ is: 'mailbox-gone', id }, { person }); }).immediate();
      inside.emit('mailbox-gone', id);
      return { ok: true };
    },

    addSendAs({ who, params: { id }, in: { address } }) {
      const { kind, sendAs } = row(id), email = address.email.trim();
      if (!ADDRESS.test(email)) throw new Refusal(400, 'bad-address', 'This is not a mail address.', 'Write it like ana@studio.example.');
      if (kind === 'gmail' || kind === 'graph' || sendAs.filter((one) => one.from === 'provider').length > 1) throw new Refusal(409, 'provider-decides', 'Your mail provider has a list of the addresses you can send from.', 'Add it there. It shows up here by itself.');
      if (sendAs.some((one) => same(one.email, email))) throw new Refusal(409, 'have-it', 'This address is here already.');
      if (sendAs.length >= 50) throw new Refusal(409, 'too-many', 'There are 50 addresses here already.', 'Take one away first.');
      change(id, { sendAs: [...sendAs, { name: address.name.trim(), email, from: 'person' }] });
      ours(id, email, true);
      return shown(who, id);
    },
    dropSendAs({ who, params: { id, email } }) {
      const { sendAs } = row(id), one = sendAs.find((address) => same(address.email, email));
      // Taken away already: that is what was wanted.
      if (!one) return shown(who, id);
      if (one.from === 'provider') throw new Refusal(409, 'provider-decides', 'This address comes from your mail provider.', 'Take it away there.');
      change(id, { sendAs: sendAs.filter((address) => address !== one) });
      ours(id, one.email, false);
      return shown(who, id);
    },

    makeLabel: ({ who, params, in: given, request }) => makeLabel(deps, who, row(params.id), given, patience(request)),
    changeLabel: ({ who, params, in: given, request }) => changeLabel(deps, who, params.id, given, patience(request)),
    dropLabel: async ({ who, params, request }) => { await dropLabel(deps, who, params.id, patience(request)); return { ok: true }; },

    checkNow({ params }) {
      row(params.id);
      inside.emit('check', params.id);
      return { ok: true };
    },
  };

  /** Mail from an address that is ours now, or not any more: who wrote last decides about the groups. */
  function ours(id: string, email: string, mine: boolean): void {
    const address = email.trim().toLowerCase();
    whole(deps, [id], () => {
      const file = store.mail(id), some = sql(file, `SELECT m.id, m.thread FROM message_people p JOIN messages m ON m.id = p.message JOIN core_signs s ON s.message = m.id WHERE p.email = ? AND s.sender = ? AND m.mine <> ? AND m.place <> 'sent'`).all(address, address, Number(mine)) as { id: number; thread: string }[];
      for (const one of some) { sql(file, 'DELETE FROM core_signs WHERE message = ?').run(one.id); sql(file, 'UPDATE messages SET mine = ? WHERE id = ?').run(Number(mine), one.id); }
      const threads = [...new Set(some.map((one) => one.thread))];
      if (threads.length) { const changed = file.refresh(threads); sort(deps, id, threads); tellPages(deps, id, changed); }
    });
  }
};
