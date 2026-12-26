/** Connecting mailboxes, their settings, their addresses and their labels. What is missing here answers 501. */
import { hasName } from '../../shared/outside.ts';
import { notFound, Refusal, stillMay, type Asked, type Deps, type Routes } from '../http.ts';
import { bothNames } from '../providers/gmail/both.ts';
import { google } from '../providers/gmail/index.ts';
import { microsoft } from '../providers/graph/index.ts';
import { signInFor, type SignIn } from '../providers/imap/index.ts';
import { forPage, guess, isGoogle, MICROSOFT_GUIDE, outside } from '../providers/known.ts';
import { onThisMachine } from '../config.ts';
import type { MailProvider } from '../providers/provider.ts';
import { leaveCopies } from '../send/copies.ts';
import type { MailboxRow } from '../store/index.ts';
import { sql, whole } from '../sync/file.ts';
import { tellPages } from '../sync/changes.ts';
import { quiet } from '../sync/index.ts';
import { noteAgain, sort } from '../threads/sort.ts';
import { comeBack, giveBack, goThere, isOf, look, moveOver, sameBox, type House, type Tokens, type Way } from './away.ts';
import { changeLabel, dropLabel, makeLabel } from './labels.ts';
import { accountOf, keepAccount, wayOf, wayTables } from './way.ts';
import { inWords } from './words.ts';

/** How long a person waits for a sign-in to be tried. */
const PATIENCE = 60_000;
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const ADDRESS = /^[^\s@<>"(),;:]+@[^\s@<>"(),;:]+\.[^\s@<>"(),;:.]+$/u;

export const migrations = wayTables;

export const routes = (deps: Deps): Routes<'mailboxes'> => {
  const { store, events, inside } = deps;
  const patience = (request: Request) => AbortSignal.any([request.signal, deps.stopping, AbortSignal.timeout(PATIENCE)]);
  const row = (id: string): MailboxRow => { const one = store.mailbox(id); if (!one) throw notFound(); return one; };
  const shown = (who: Asked<'changeMailbox'>['who'], id: string) => store.mailboxFor(who.person.id, id)!;
  const tell = (id: string) => events.say({ is: 'mailbox', mailbox: store.mailboxFor(row(id).person, id)! }, { mailbox: id });
  /** A change of the row and its event, both or none. */
  const change = (id: string, what: Parameters<typeof store.changeMailbox>[1]) => store.db.transaction(() => { store.changeMailbox(id, what); tell(id); }).immediate();

  /** Signs in for reading and for sending, and says no in words when one of them does not work. Nothing is kept here. */
  const attempt = async (kind: MailboxRow['kind'], email: string, signIn: unknown, signal: AbortSignal, over?: (provider: MailProvider, it: Awaited<ReturnType<MailProvider['check']>>) => Promise<Way> | undefined) => {
    let provider: MailProvider | undefined;
    try { provider = deps.providers.attempt(kind, email, signIn); const it = await provider.check(signal); return { it, can: provider.can, largest: provider.largest ?? null, way: await over?.(provider, it) }; }
    catch (error) { throw inWords(error); }
    finally { await provider?.close(); }
  };
  type Tried = Awaited<ReturnType<typeof attempt>>;
  type Signed = Pick<Tokens, 'email' | 'account'>;
  const have = (person: string, who: Signed) => { if (store.mailboxesOf(person).some((one) => isOf(deps, one, who))) throw new Refusal(409, 'have-it', 'This mailbox is here already.', 'Look for it in the menu.'); };
  const another = (mailbox: MailboxRow, email: string) => sameBox(email, mailbox.email) ? new Refusal(409, 'another-mailbox', `This is another account than the one this mailbox was connected with, though both are called ${mailbox.email}.`, 'Connect it as a new mailbox.')
    : new Refusal(409, 'another-mailbox', `This is the mailbox of ${mailbox.email}, not of ${email}.`, `Sign in as ${mailbox.email}, or connect the other one as a new mailbox.`);
  /** At Gmail an app password opens the mailbox that the user name says, and that name is its address. With another one, somebody else's mail would come in under this address. Other servers have names of their own. */
  const byItsName = ({ imap, smtp, user, smtpUser = user }: SignIn, email: string) => {
    const other = [...(isGoogle(imap.host) ? [user] : []), ...(isGoogle(smtp.host) ? [smtpUser] : [])].find((name) => !sameBox(name, email));
    if (other !== undefined) throw new Refusal(409, 'another-mailbox', `At Gmail the user name is the address of the mailbox, here ${email}, and not ${other}.`, `Leave the user name out, or type ${email} there.`);
  };
  /** Somebody else, or the same person in another tab, was quicker. What was tried here began from what is over. */
  const sameWay = (id: string, way: number) => { if (wayOf(store, id) !== way) throw new Refusal(409, 'changed-meanwhile', 'This mailbox has got another way to sign in meanwhile.', 'Look whether it works now. If it does not, sign in once more.'); };
  /** A mailbox that let us in, kept. */
  const bringIn = (who: Asked<'connect'>['who'], kind: MailboxRow['kind'], name: string, signIn: unknown, { it, can, largest }: Tried, account: string | null = null) => {
    const id = store.db.transaction(() => {
      const made = store.addMailbox({ person: who.person.id, kind, name, email: it.email, signIn, sendAs: it.sendAs.map((one) => ({ ...one, from: 'provider' as const })), can });
      store.changeMailbox(made, { largest });
      keepAccount(store, made, account);
      tell(made);
      return made;
    }).immediate();
    inside.emit('mailbox', id);
    return { mailbox: shown(who, id) };
  };
  /**
   * A new sign-in for a mailbox that is here, and with it perhaps a new way in. Everything that is here stays, and the sync goes on where it was. The work with the old one ends first. Then, in the step that writes the new one down,
   * it is looked once more whether the person still may and whether the mailbox is as it was at the beginning (`from`). When something is not, the old one goes on.
   */
  const letBack = async (who: Asked<'reconnect'>['who'], id: string, from: number, signIn: unknown, { it, can, largest, way }: Tried, account: string | null = null) => {
    let threads: string[] = [];
    /** The sign-in of before, when nobody needs it any more. */
    const over: (Signed & { signIn: unknown })[] = [];
    await quiet(deps, id);
    try {
      whole(deps, [id], () => {
        stillMay(deps, who, 'manage', { mailbox: id });
        sameWay(id, from);
        const { kind, email, name } = row(id), before = { email, account: accountOf(store, id), signIn: store.signIn(id) };
        store.keepSignIn(id, signIn);
        keepAccount(store, id, account);
        if (way) threads = moveOver(deps, id, way);
        const known = it.sendAs.map((one) => ({ ...one, from: 'provider' as const })), filled = store.mail(id).state<{ done: number; over: boolean }>('fill');
        // The account can have got another address since.
        const called = sameBox(it.email, email) ? {} : { email: it.email, ...(name === email ? { name: it.email } : {}) };
        store.changeMailbox(id, { ...called, can, sendAs: [...known, ...row(id).sendAs.filter((one) => one.from === 'person' && !known.some((other) => same(other.email, one.email)))], cannotSend: null, largest, health: filled?.over ? { state: 'live', checkedAt: store.now() } : { state: 'filling', done: filled?.done ?? 0, total: null } });
        if (way) events.say({ is: 'labels', mailbox: id, labels: store.labels(id) }, { mailbox: id });
        tell(id);
        if (way && kind === 'gmail') over.push(before);
      });
    } catch (error) { inside.emit('mailbox', id); throw error; }
    // The open one stops with its old sign-in at once.
    void deps.providers.close(id);
    inside.emit('mailbox', id);
    for (const one of over) if (houses.google) giveBack(deps, houses.google, one, one.signIn);
    void showAgain(id, threads).catch(() => { /* The mailbox is gone, or the server stops. A page that asks again gets them. */ });
    return { mailbox: shown(who, id) };
  };
  /** Rows whose labels have other ids now, told to the pages in small pieces. */
  const showAgain = async (id: string, threads: string[]) => {
    for (let at = 0; at < threads.length && !deps.stopping.aborted && store.mailbox(id); at += 100) {
      whole(deps, [id], () => { const file = store.mail(id); tellPages(deps, id, file.refresh(threads.slice(at, at + 100).filter((one) => file.hasThread(one)))); });
      await new Promise<void>((done) => { setImmediate(done); });
    }
  };
  /** Where people sign in on a page that is not ours. */
  const houses: Record<'google' | 'microsoft', House | null> = { google: google(deps.config), microsoft: microsoft(deps.config) };
  /** The address somebody has just typed, to be there already on the page they go to. */
  const typed = new Map<string, string>();
  /** Only a password can be used where no app of ours is set up. */
  const notYet = (kind: 'google' | 'microsoft'): Refusal => kind === 'google' ? new Refusal(501, 'not-built', 'This server can not sign in with Google yet.', 'Connect your mailbox with an app password instead.')
    : new Refusal(501, 'not-built', 'This server can not sign in with Microsoft yet.', `Its app at Microsoft is missing. ${maker()} can add it, once for everybody: ${MICROSOFT_GUIDE}`);
  const maker = () => (onThisMachine(deps.config.url) ? 'You' : 'The person who runs this server');

  return {
    async guess({ who, in: { email }, request }) {
      typed.set(who.person.id, email.trim());
      let known: ReturnType<typeof forPage>;
      const house = (provider: string, way: 'google' | 'microsoft'): typeof known => ({ provider, way, alsoPassword: false, steps: [], servers: null });
      // One that is here goes on in the way it came in, whatever its address looks like by now.
      const here = deps.access.mailboxes(who, 'manage').map((id) => deps.store.mailbox(id)).find((one) => one?.email.toLowerCase() === email.trim().toLowerCase())?.kind;
      const own = here === 'graph' ? house('Microsoft', 'microsoft') : here === 'gmail' && deps.config.google ? house('Google', 'google') : null;
      // Where the address says too that it is at Google, an app password is the other way in.
      try { known = own?.way === 'microsoft' ? own : forPage(await guess(email, outside(deps.config.net), AbortSignal.any([request.signal, deps.stopping, AbortSignal.timeout(15_000)]))); if (own && known.way !== own.way) known = own; } catch (error) { if (!own) throw inWords(error); known = own; }
      if (known.way === 'microsoft' && here === 'imap') return { ...known, provider: email.trim().split('@').at(-1)!, way: 'servers', alsoPassword: false, steps: [] };
      // A way that does not work on this server is not offered.
      if (known.way === 'google' && !deps.config.google) return { ...known, way: 'password', alsoPassword: false };
      if (known.way === 'microsoft' && !deps.config.microsoft) return { ...known, steps: [
        { text: 'Microsoft takes no passwords from mail programs. It wants to know this server first, by an app that is made once at Microsoft and costs nothing. That app is missing here.', url: null },
        { text: `${maker()} can add it. The guide goes through it step by step.`, url: MICROSOFT_GUIDE },
      ] };
      return known;
    },

    async connect({ who, in: given, request }) {
      const { person } = who;
      if (given.kind !== 'password') { const house = houses[given.kind]; if (!house) throw notYet(given.kind); return goThere(deps, given.kind, house, { browser: given.browser, person: person.id, mailbox: null, email: typed.get(person.id) ?? null }); }
      const signal = patience(request), email = given.email.trim();
      have(person.id, { email, account: null });
      // Tried before it is kept: a password that does not work is said at once.
      const signIn = await signInFor({ ...given, email, name: person.name }, outside(deps.config.net), signal).catch((error: unknown) => { throw inWords(error); });
      byItsName(signIn, email);
      const tried = await attempt('imap', email, signIn, signal);
      // The same press twice takes some seconds each time.
      have(person.id, { email, account: null });
      deps.auth.still(who);
      return bringIn(who, 'imap', given.name?.trim() || email, signIn, tried);
    },

    /** The person comes back from the page of the house. Tried like a password, and kept only then. */
    async connectFinish({ who, in: given, request }) {
      const signal = patience(request), { house, tokens, mailbox: id, way } = await comeBack(deps, houses, { ...given, person: who.person.id }, signal).catch((error: unknown) => { throw inWords(error); });
      const signed = { email: tokens.email, account: tokens.account };
      /** Whether this is the right one, as far as it is known by now who signed in. A number that was known and is not said now is no small thing: the address alone can belong to somebody else by now. */
      const fits = (mailbox: MailboxRow | null) => {
        if (!mailbox) return have(who.person.id, signed);
        if (signed.account === null && accountOf(store, mailbox.id) !== null) throw new Refusal(409, 'another-mailbox', `${house.name} did not say which account this is, so it can not be taken for the one of this mailbox.`, `Sign in with ${house.name} once more.`);
        if (!isOf(deps, mailbox, signed)) throw another(mailbox, signed.email ?? 'another account');
      };
      try {
        // The trade took a while. Before anything of the mailbox is used: is it still theirs, and as it was when they went there?
        const now = deps.auth.still(who), mailbox = id === null ? null : row(id);
        if (mailbox) { deps.access.must(now, 'manage', { mailbox: mailbox.id }); sameWay(mailbox.id, way); }
        if (signed.email !== null || (mailbox && accountOf(store, mailbox.id) !== null)) fits(mailbox);
        const change = mailbox && mailbox.kind !== house.kind, before = change ? store.signIn(mailbox.id) as SignIn : null;
        const tried = await attempt(house.kind, tokens.email ?? '', tokens.signIn, signal, (provider, it) => {
          // The address the mailbox itself says is the one that counts, also when the permission goes back because of what comes after this.
          signed.email = it.email;
          return change ? look(provider, it.labels, (stop) => bothNames(before!, deps.config.net, stop), signal) : undefined;
        });
        fits(mailbox);
        const still = deps.auth.still(who), keep = house.keeps(tokens.signIn);
        return mailbox ? await letBack(still, mailbox.id, way, keep, tried, tokens.account) : bringIn(still, house.kind, tried.it.email, keep, tried, tokens.account);
      } catch (error) { giveBack(deps, house, signed, tokens.signIn); throw error; }
    },

    /** A new way in to the same mailbox. Everything that is here stays, and the sync goes on where it was. */
    async reconnect({ who, params: { id }, in: given, request }) {
      const mailbox = row(id), from = wayOf(store, id), signal = patience(request), atGoogle = mailbox.kind === 'gmail' || (mailbox.kind === 'imap' && (store.signIn(id) as SignIn).gmail);
      if (given.kind !== 'password') {
        const house = houses[given.kind];
        if (!house) throw notYet(given.kind);
        if (!(given.kind === 'google' ? atGoogle : mailbox.kind === 'graph')) throw new Refusal(409, 'other-way', `This mailbox is not at ${house.name}.`, 'Sign in the same way as the first time.');
        return goThere(deps, given.kind, house, { browser: given.browser, person: who.person.id, mailbox: id, email: mailbox.email, ...(given.alsoFor ? { alsoFor: given.alsoFor } : {}) });
      }
      if (!sameBox(given.email, mailbox.email)) throw another(mailbox, given.email.trim());
      if (mailbox.kind === 'fake') { const signIn = store.signIn(id); return letBack(who, id, from, signIn, await attempt('fake', mailbox.email, signIn, signal)); }
      if (mailbox.kind === 'graph') throw new Refusal(409, 'other-way', 'This mailbox was not connected with a password.', 'Sign in the same way as the first time.');
      const again = async (known: Partial<SignIn>) => {
        // Servers a person typed once are not asked for again.
        const { imap, smtp, user, smtpUser, filesSent, name = who.person.name } = known, servers = given.servers ?? (imap && smtp ? { imap, smtp } : undefined);
        const signIn = await signInFor({ ...given, email: mailbox.email, name, ...(servers ? { servers } : {}) }, outside(deps.config.net), signal).catch((error: unknown) => { throw inWords(error); });
        if (!imap || !smtp || !same(imap.host, signIn.imap.host) || !same(smtp.host, signIn.smtp.host)) return signIn;
        // The same servers: what is known of them stays, and so do the names for reading and for sending, unless the person typed one now. At Gmail there is only one name.
        const named = !given.servers?.user?.trim();
        return { ...signIn, ...(user && named && !isGoogle(imap.host) ? { user } : {}), ...(user && named && !isGoogle(smtp.host) ? { smtpUser: smtpUser ?? user } : {}), ...(filesSent && signIn.filesSent === 'maybe' ? { filesSent } : {}) };
      };
      if (mailbox.kind === 'imap') { const signIn = await again(store.signIn(id) as SignIn); byItsName(signIn, mailbox.email); return letBack(who, id, from, signIn, await attempt('imap', mailbox.email, signIn, signal)); }
      // From Google's page back to an app password.
      const signIn = await again({});
      if (!signIn.gmail) throw new Refusal(409, 'other-way', 'These are not the servers of Gmail.', 'Leave the servers out. They are known.');
      byItsName(signIn, mailbox.email);
      return letBack(who, id, from, signIn, await attempt('imap', mailbox.email, signIn, signal, (provider, it) => look(provider, it.labels, async (stop) => new Map([...await bothNames(signIn, deps.config.net, stop)].map(([a, b]) => [b, a])), signal)));
    },

    changeMailbox({ who, params: { id }, in: { name, signature, names } }) {
      const box = row(id);
      if (name !== undefined && !name.trim()) throw new Refusal(400, 'no-name', 'A mailbox needs a name.', 'Give it one.');
      if ((names ?? (box.shared ? box.names : null)) === 'mailbox' && !hasName({ name: name ?? box.name })) throw new Refusal(409, 'no-name', 'This mailbox has no name yet, only its address.', 'Give it a name first.');
      change(id, { ...(names !== undefined ? { names } : {}), ...(name !== undefined ? { name: name.trim() } : {}), ...(signature !== undefined ? { signature } : {}) });
      return shown(who, id);
    },

    removeMailbox({ params: { id }, in: { sure } }) {
      const mailbox = row(id), { db } = store, out = db.prepare("SELECT count(*) FROM outgoing WHERE mailbox = ? AND closed_at IS NULL AND state IN ('held', 'scheduled', 'queued', 'sending')").pluck().get(id) as number;
      if (out) throw new Refusal(409, 'on-its-way', `${out === 1 ? 'A mail is' : `${out} mails are`} still on ${out === 1 ? 'its' : 'their'} way out of this mailbox.`, `Wait until ${out === 1 ? 'it has' : 'they have'} gone, or take ${out === 1 ? 'it' : 'them'} back.`);
      const count = (query: string) => db.prepare(`SELECT count(*) FROM ${query}`).pluck().get(id) as number, some = (n: number, one: string, many: string) => (n ? [n === 1 ? one : `${n} ${many}`] : []);
      const lost = [...some(count('drafts WHERE mailbox = ? AND sent_at IS NULL'), 'a draft', 'drafts'), ...some(count("outgoing WHERE mailbox = ? AND closed_at IS NULL AND state IN ('unsure', 'on-hold')"), 'a mail nobody is sure about', 'mails nobody is sure about')];
      if (lost.length && sure !== 'yes') throw new Refusal(409, 'has-writing', `${lost.join(' and ').replace(/^a/, 'A')} would go with this mailbox.`, 'Look at them first, or disconnect it all the same.');
      const people = new Set([mailbox.person, ...db.prepare('SELECT person FROM access WHERE mailbox = ?').pluck().all(id) as string[]]);
      const house = houses.google?.kind === mailbox.kind ? houses.google : null, signIn = house && store.signIn(id), account = accountOf(store, id);
      const tellWaiting = db.transaction(() => { const its = leaveCopies(deps, id); store.removeMailbox(id); for (const person of people) events.say({ is: 'mailbox-gone', id }, { person }); return its; }).immediate();
      tellWaiting();
      inside.emit('mailbox-gone', id);
      if (house) giveBack(deps, house, { email: mailbox.email, account }, signIn);
      return { ok: true };
    },

    async addSendAs({ who, params: { id }, in: { address } }) {
      const { kind, sendAs } = row(id), email = address.email.trim();
      if (!ADDRESS.test(email)) throw new Refusal(400, 'bad-address', 'This is not a mail address.', 'Write it like ana@studio.example.');
      if (kind === 'gmail' || kind === 'graph' || sendAs.filter((one) => one.from === 'provider').length > 1) throw new Refusal(409, 'provider-decides', 'Your mail provider has a list of the addresses you can send from.', 'Add it there. It shows up here by itself.');
      if (sendAs.some((one) => same(one.email, email))) throw new Refusal(409, 'have-it', 'This address is here already.');
      if (sendAs.length >= 50) throw new Refusal(409, 'too-many', 'There are 50 addresses here already.', 'Take one away first.');
      change(id, { sendAs: [...sendAs, { name: address.name.trim(), email, from: 'person' }] });
      await ours(id, email, true);
      row(id);
      return shown(who, id);
    },
    async dropSendAs({ who, params: { id, email } }) {
      const { sendAs } = row(id), one = sendAs.find((address) => same(address.email, email));
      // Taken away already: that is what was wanted.
      if (!one) return shown(who, id);
      if (one.from === 'provider') throw new Refusal(409, 'provider-decides', 'This address comes from your mail provider.', 'Take it away there.');
      change(id, { sendAs: sendAs.filter((address) => address !== one) });
      await ours(id, one.email, false);
      row(id);
      return shown(who, id);
    },

    makeLabel: ({ who, params, in: given, request }) => makeLabel(deps, who, row(params.id), given, patience(request)),
    changeLabel: ({ who, params, in: given, request }) => changeLabel(deps, who, params.id, given, patience(request)),
    dropLabel: async ({ who, params, request }) => { await dropLabel(deps, who, params.id, patience(request)); return { ok: true }; },

    checkNow({ params }) {
      row(params.id);
      inside.emit('check', params.id, true);
      return { ok: true };
    },
  };

  /** Mail from an address that is ours now, or not any more: who wrote last decides about the groups. That can be half of a mailbox, so it is done in pieces, and others have their turn between them. */
  async function ours(id: string, email: string, mine: boolean): Promise<void> {
    const address = email.trim().toLowerCase(), still = () => (store.mailbox(id)?.sendAs.some((one) => same(one.email, address)) ?? !mine) === mine;
    for (let more = true; more && still(); await new Promise<void>((done) => { setImmediate(done); })) more = whole(deps, [id], () => {
      const file = store.mail(id), some = sql(file, `SELECT m.id, m.name, m.thread FROM message_people p JOIN messages m ON m.id = p.message JOIN core_signs s ON s.message = m.id WHERE p.email = ? AND s.sender = ? AND m.mine <> ? AND m.place <> 'sent' LIMIT 50`).all(address, address, Number(mine)) as { id: number; name: string; thread: string }[];
      if (!some.length) return false;
      for (const one of some) { sql(file, 'DELETE FROM core_signs WHERE message = ?').run(one.id); sql(file, 'UPDATE messages SET mine = ? WHERE id = ?').run(Number(mine), one.id); }
      noteAgain(deps, id, some.map((one) => one.name));
      const threads = [...new Set(some.map((one) => one.thread))], changed = file.refresh(threads);
      sort(deps, id, threads);
      tellPages(deps, id, changed);
      return true;
    });
  }
};
