/**
 * One mailbox, kept in rounds. Each round: is its person still let in, tell the provider what people did, fetch what is older (at the first time), look what is new.
 * All of it is done one after the other, so nothing here can overtake anything else. Between the rounds it waits for a word of the provider, of a person, or of the clock.
 * Only waking what sleeps has a clock of its own: it touches nothing but our own files, and it must not wait for a slow mail server.
 */
import type { MailboxHealth } from '../../shared/types.ts';
import { DeftAway } from '../auth/deft.ts';
import { lookAway } from '../away/index.ts';
import { Refusal, type Deps } from '../http.ts';
import { wayOf } from '../mailboxes/way.ts';
import { NotNow, SignedOut, SlowDown, type MailProvider, type Ref } from '../providers/provider.ts';
import type { MailboxRow } from '../store/index.ts';
import { FORM } from '../threads/signs.ts';
import { remindDue } from '../threads/remind.ts';
import { nextToWake, wakeDue } from '../threads/snooze.ts';
import { noteAgain, sort } from '../threads/sort.ts';
import { askLater, compare, fetchAll, insist, look, mustCompare, noteLater, put, step, tellNumbers, tellPages, together, tryLeft, waitsForNamed, type Here } from './changes.ts';
import { behind, fileOf, isDamaged, isSick, LARGE, whole } from './file.ts';
import { door } from './gate.ts';
import { lay, PAUSE, struck, tell, type Asked, type Told } from './wishes.ts';

export { PAUSE };

/** A question to the provider: it is on its way, all that was found is here, or it could not be asked. */
export type Search = 'asking' | 'known' | 'broke';
export type Keeper = {
  /** `asked`: somebody wants to know, so the pages are told also when nothing is new. `byHand`: a person pressed "Check now", and then a sign-in that was refused is tried once more. */
  wake(asked?: boolean, byHand?: boolean): void;
  /** Asks the provider for mail that is not here yet. `asking` until it has answered, `known` when all it found is here. */
  find(query: string): Search;
  stop(): Promise<void>;
};

const SECOND = 1000, MINUTE = 60 * SECOND, CLOCK = MINUTE;
/** A provider that calls nobody is asked this often, so that new mail is on the screen within half a minute. Tests make it shorter. */
export const LOOK = { ms: 25 * SECOND };
/** A page shows when a mailbox was last looked at. It is told so at least this often. */
const SAID = 5 * MINUTE;
/** The first screen: small pages until so many threads are here. After that the pages are larger. */
const SCREEN = 50, FIRST = 50, PAGE = 100;
/** Labels and addresses are asked for again after this long, and sooner when a mail shows that they have changed. */
const MEET = 60 * MINUTE;
/** So much of it is fetched at once. */
const ROOM = 12 * 1024 * 1024;
type Filled = { cursor: string | null; done: number; over: boolean };

export function keep(deps: Deps, mailbox: string): Keeper {
  const { store, events } = deps, stop = new AbortController(), signal = AbortSignal.any([stop.signal, deps.stopping]);
  let rung = true, asked = false, wake = () => {}, watching = false, met = 0, said = 0, failed = 0, slow = 0, alarm: NodeJS.Timeout | undefined;
  /** The sign-in was refused. Then nobody signs in here any more, not the clock and not a ring: some providers lock a mailbox after a few wrong tries. Only a person ends it. */
  let shut = store.mailbox(mailbox)?.health.state === 'signed-out', byHand = false, refusedAt: SignedOut | null = null;
  /** The provider that was watched last. What an older one says is not true any more. */
  let used: MailProvider | null = null;
  let thrownAway: number[] = [];
  /** Whether the last look came to its end. While it did not, nobody can say that a mail is gone. */
  let looked = false, lookedAt = 0;
  const queries = new Map<string, Search>(), tooLong = new Set<string>(), /** Of these the provider said nothing. They are asked for again after this time. */ unsaid = new Map<string, number>(), strangers = new Set<string>(), notStored = new Set<string>(), askedFor: Asked = new Map();
  let looks = 0, /** How often in a row the provider has lost the thread of the changes, and until when nothing is compared again. */ lost = 0, rests = 0;
  const wait = (ms: number, bell = true) => new Promise<void>((done) => {
    if (signal.aborted || (bell && rung)) return done();
    const end = () => { clearTimeout(timer); signal.removeEventListener('abort', end); wake = () => {}; done(); }, timer = setTimeout(end, ms);
    signal.addEventListener('abort', end, { once: true });
    if (bell) wake = end;
  });
  const ring = () => { rung = true; wake(); };
  const health = (next: MailboxHealth, loud: boolean) => {
    const before = store.mailbox(mailbox);
    // What an ended keeper still learns says nothing about the one that comes after it.
    if (!before || signal.aborted) return;
    store.db.transaction(() => {
      store.changeMailbox(mailbox, { health: next });
      if (loud || before.health.state !== next.state || store.now() - said > SAID) { said = store.now(); events.say({ is: 'mailbox', mailbox: store.mailboxFor(before.person, mailbox)! }, { mailbox }); }
    })();
  };
  const filled = () => fileOf(deps, mailbox).state<Filled>('fill')?.over === true;

  // ── What sleeps ───────────────────────────────────────────────
  /** Until then the round was asked to see to whoever waits for an answer: it looks at the provider first. */
  let seen = 0;
  /** Looks at least once a minute, so that a clock that was set or a machine that slept does no harm. */
  const sleepers = () => {
    clearTimeout(alarm);
    if (signal.aborted) return;
    let wait: number | null = MINUTE;
    // Whatever is wrong with the files now, it is looked at again.
    try { const next = store.mailbox(mailbox) ? nextToWake(deps, mailbox, seen = Math.min(seen, store.now())) : null; wait = next === null ? null : Math.min(MINUTE, Math.max(0, next - store.now())); } catch { /* see above */ }
    if (wait !== null) alarm = setTimeout(() => void wakeUp(), wait);
  };
  const wakeUp = async () => {
    let retry = 0;
    try {
      const row = store.mailbox(mailbox), next = nextToWake(deps, mailbox, seen), at = store.now();
      if (!row || signal.aborted || next === null || next > at) return;
      await deps.auth.check(row.person, 'work');
      if (signal.aborted) return;
      seen = at;
      wakeDue(deps, mailbox);
      ring();
    } catch { retry = 15 * SECOND; /* Deft does not say yes right now, or the file is broken: the round deals with it */ }
    finally { if (retry && !signal.aborted) alarm = setTimeout(() => void wakeUp(), retry); else sleepers(); }
  };

  // ── The steps of a round ──────────────────────────────────────
  /** Every open file keeps some megabytes of itself at hand. Whoever has nothing to do gives them back, so that fifty mailboxes need little more than one. Reading them again takes no time worth naming. */
  const rest = (here: Here) => { here.file.db.pragma('shrink_memory'); };
  type Labels = Awaited<ReturnType<NonNullable<MailProvider['labels']>>>;
  /** Asks for the labels, alone or with something else, and writes them down. Somebody may make or rename one while the answer is on its way: then the answer is older than that, and it is asked for once more. */
  const labelsBy = async <T extends { labels: Labels }>(here: Here, ask: () => Promise<T>, also: (it: T) => void, again = false): Promise<void> => {
    const { file, provider } = here;
    const listed = () => JSON.stringify(file.db.prepare('SELECT ref, name FROM labels ORDER BY ref').all()), before = listed(), it = await ask();
    if (listed() !== before && !again) return labelsBy(here, ask, also, true);
    step(here, () => {
      const shown = JSON.stringify(file.labels());
      if (listed() === before) file.setLabels(it.labels, provider.can.labels ? 'label' : 'folder');
      for (const { ref } of it.labels) strangers.delete(ref);
      also(it);
      file.setState('met', true);
      if (JSON.stringify(file.labels()) !== shown) events.say({ is: 'labels', mailbox, labels: file.labels() }, { mailbox });
    });
  };
  /** Only the labels, over the line that is open. */
  const relabel = async (here: Here): Promise<void> => {
    here.relabel = false;
    if (!here.provider.labels) return meet(here);
    await here.may();
    await labelsBy(here, async () => ({ labels: await here.provider.labels!(signal) }), () => {});
  };
  const change = (what: Partial<Pick<MailboxRow, 'can' | 'sendAs' | 'cannotSend' | 'largest'>>) => {
    const { can, sendAs, cannotSend, largest } = store.mailbox(mailbox)!, was = { can, sendAs, cannotSend, largest };
    if (JSON.stringify({ ...was, ...what }) === JSON.stringify(was)) return;
    store.db.transaction(() => { store.changeMailbox(mailbox, what); events.say({ is: 'mailbox', mailbox: store.mailboxFor(store.mailbox(mailbox)!.person, mailbox)! }, { mailbox }); })();
  };
  /** Who is this, and what can it do. This signs in anew, so it is done now and then only. While the server that sends refuses us it is not asked again by itself. */
  const meet = async (here: Here, hand = false): Promise<void> => {
    const { file, provider } = here, known = file.state<boolean>('met') === true, low = (email: string) => email.toLowerCase();
    if (store.mailbox(mailbox)!.cannotSend && !hand) { if (provider.labels) await relabel(here); await lookAway(deps, mailbox, provider, signal); met = store.now(); return; }
    await here.may();
    try {
      await labelsBy(here, () => provider.check(signal), (it) => {
        // Read now and not before: a person may have added an address meanwhile.
        const own = store.mailbox(mailbox)!.sendAs.filter((one) => one.from === 'person' && !it.sendAs.some((other) => low(other.email) === low(one.email)));
        change({ can: provider.can, sendAs: [...it.sendAs.map((one) => ({ ...one, from: 'provider' as const })), ...own], cannotSend: null, ...(provider.largest ? { largest: provider.largest } : {}) });
      });
      here.relabel = false;
    } catch (error) {
      // Reading works. The person is told that sending does not, and mail goes on coming in.
      if (error instanceof SignedOut && error.only === 'sending') { change({ cannotSend: { text: error.text, fix: error.fix } }); if (provider.labels) await relabel(here); }
      // The server for sending can be away while mail still comes in.
      else if (error instanceof SignedOut || error instanceof SlowDown || signal.aborted || isDamaged(error) || !known) throw error;
    }
    await lookAway(deps, mailbox, provider, signal);
    met = store.now();
  };
  const hear = async (here: Here): Promise<Told> => {
    const told = await tell(here, looked && filled() && !mustCompare(here.file), askedFor);
    if (told.again) rung = true;
    return told;
  };
  /** Brings what a search found at the provider. The search here finds it then, and the page is told that it can look again. */
  const search = async (here: Here) => {
    for (const [query, state] of queries) {
      if (state !== 'asking') continue;
      let broke = false;
      try {
        await here.may();
        const refs = await here.provider.search?.(query, 100, signal) ?? [];
        await fetchAll(here, refs.filter((ref) => here.file.byRef(ref) === null), { old: true }, 'first');
      } catch (error) { if (error instanceof SignedOut || error instanceof SlowDown || signal.aborted || isDamaged(error)) throw error; broke = true; }
      queries.set(query, broke ? 'broke' : 'known');
      events.say({ is: 'searched', mailbox }, { mailbox });
    }
  };
  const lookNow = async (here: Here): Promise<boolean> => { looked = false; const times = here.file.state('compare'), news = await look(here); looked = true; if (here.file.state('compare') === times) { lost = 0; rests = 0; } lookedAt = Date.now(); looks = here.looks; if (news) tellNumbers(deps, mailbox, false); return news; };
  /** Between two long steps: what people did, what is new, what somebody looks for. */
  const between = async (here: Here) => {
    await hear(here);
    await search(here);
    if (rung || Date.now() - lookedAt > (watching ? CLOCK : LOOK.ms)) { rung = false; const news = await lookNow(here); if (filled()) health({ state: 'live', checkedAt: store.now() }, news); }
  };
  /** After the provider has lost the thread. A folder may have come, gone or changed its name, so the folders are asked for first. When that happens again meanwhile, it is all done once more, after a pause that is longer each time: a provider that loses it at every question would be read without an end. */
  const catchUp = async (here: Here): Promise<boolean> => {
    // With refs of another way in nothing else can be done before that.
    if (!mustCompare(here.file) || (Date.now() < rests && here.file.state('renamed') !== 1)) return false;
    rests = Date.now() + Math.min(30 * MINUTE, PAUSE.ms * 2 ** Math.min(lost++, 12));
    await relabel(here);
    const news = await compare(here, filled(), () => between(here));
    looks = here.looks;
    return news;
  };
  /** The point from which changes count. It is taken before the first page, so that nothing falls between the two. */
  const begin = async (here: Here) => {
    const { file, provider, may } = here;
    if (file.state('changes') !== null) return;
    if (!file.refs().length) file.setState('signs', FORM);
    await may();
    const { state } = await provider.changes(null, signal);
    step(here, () => { file.setState('changes', state); });
    lookedAt = Date.now();
  };
  /**
   * The file says which way in its refs, its point and its cursor belong to. When that is another one than the workspace file says, the server was stopped between the two in the middle of a change. Then nothing of it is read by
   * the new way: a new point is taken, and everything is compared once, so that every mail is found again by what is in it.
   */
  const sameWay = (here: Here) => {
    const { file, way } = here, its = file.state<number>('way');
    if ((its ?? 0) === way) return;
    step(here, () => {
      if (its !== null || file.refs().length || file.state('changes') !== null) {
        for (const [key, value] of Object.entries({ changes: null, compare: (file.state<number>('compare') ?? 0) + 1, renamed: 1 })) file.setState(key, value);
        file.db.prepare('DELETE FROM core_later').run(); file.db.prepare('DELETE FROM core_left').run();
      }
      file.setState('way', way);
    });
  };
  /** The mailbox from the newest backwards. It goes on where it was. */
  const fill = async (here: Here) => {
    const { file, provider } = here;
    const count = file.db.prepare('SELECT count(*) FROM (SELECT 1 FROM threads LIMIT ?)').pluck();
    while (!signal.aborted) {
      // A comparison brings everything, so nothing is left to fill after it.
      await catchUp(here);
      const at = file.state<Filled>('fill') ?? { cursor: null, done: 0, over: false };
      if (at.over) return;
      const first = (count.get(SCREEN) as number) < SCREEN, end = await door(store, first ? 'first' : 'rest').turn(signal);
      let page: Awaited<ReturnType<MailProvider['page']>>;
      try {
        await here.may();
        page = await provider.page(at.cursor, first ? FIRST : PAGE, signal);
        await put(here, page.messages, { old: true });
      } finally { end(); }
      const left = await insist(here, page.later ?? [], { old: true }), now = { cursor: page.cursor, done: at.done + page.messages.length, over: page.cursor === null };
      step(here, () => { noteLater(here, left, true); file.setState('fill', now); });
      if (!now.over) health({ state: 'filling', done: now.done, total: page.total }, true);
      tellNumbers(deps, mailbox, false);
      rest(here);
      slow = 0;
      await between(here);
    }
  };
  /** Mail that came with its head only gets its text, the newest first, so that search finds it and opening it does not wait. */
  const deepen = async (here: Here) => {
    const { file } = here, next = file.db.prepare(`SELECT ref, size FROM messages WHERE whole = 0 AND size <= ${LARGE} AND ref NOT IN (SELECT value FROM json_each(?)) ORDER BY at DESC LIMIT 50`);
    for (;;) {
      const refs: string[] = [];
      const withheld = new Set<Ref>();
      let size = 0, said = true;
      const left = [...tooLong, ...[...unsaid].flatMap(([ref, until]) => (until > store.now() ? [ref] : []))];
      for (const one of next.all(JSON.stringify(left)) as { ref: string; size: number }[]) { if (refs.length && size + one.size > ROOM) break; refs.push(one.ref); size += one.size; }
      if (!refs.length || signal.aborted) return;
      // What did not come whole now is fetched when somebody opens it.
      try { await fetchAll(here, refs, { old: true, withheld }); } catch (error) { if (!(error instanceof NotNow)) throw error; said = false; }
      for (const ref of refs) { unsaid.delete(ref); if (file.byRef(ref)?.whole === false) { if (said && !withheld.has(ref)) tooLong.add(ref); else unsaid.set(ref, store.now() + 60 * MINUTE); } }
      slow = 0;
      await between(here);
    }
  };
  /** Mail that was read by older rules, or before there were any, gets its signs and its group anew. Once for each file and each set of rules. */
  const renew = async (here: Here) => {
    const { file } = here;
    if (file.state<number>('signs') === FORM) return;
    const next = file.db.prepare("SELECT m.id, m.name, m.thread FROM messages m LEFT JOIN core_signs s ON s.message = m.id WHERE m.id > ? AND (s.message IS NULL OR json_extract(s.signs, '$.form') <> ?) ORDER BY m.id LIMIT 25");
    for (let last = 0; !signal.aborted;) {
      const some = next.all(last, FORM) as { id: number; name: string; thread: string }[];
      if (!some.length) { file.setState('signs', FORM); return; }
      last = some.at(-1)!.id;
      whole(deps, [mailbox], () => { noteAgain(deps, mailbox, some.map((one) => one.name)); tellPages(deps, mailbox, sort(deps, mailbox, some.map((one) => one.thread))); });
      await new Promise<void>((done) => { setImmediate(done); });
      if (deps.store.mail(mailbox) !== file) return;
    }
  };
  const watch = (provider: MailProvider) => {
    if (watching || !provider.watch) return;
    const began = Date.now();
    watching = true;
    used = provider;
    // When it ends by itself the next round says why, and begins it again.
    provider.watch(ring, signal).catch((error: unknown) => { if (error instanceof SignedOut && provider === used) { refusedAt = error; ring(); } }).finally(() => { watching = false; if (!signal.aborted && Date.now() - began > MINUTE / 2) ring(); });
  };

  const round = async () => {
    const loud = asked, hand = byHand;
    // Taken back before anything can go wrong, so that a round that breaks off is followed by a pause. What is pressed from now on counts for the next one.
    rung = false; asked = false; byHand = false;
    console.error('DBG', new Date().toISOString().slice(17), 'round begins', loud, hand, 'watching', watching, 'met', met);
    const row = store.mailbox(mailbox);
    if (!row) return;
    let checked = 0;
    // Deft's yes counts for minutes, so this costs nothing most of the time.
    const may = async () => { signal.throwIfAborted(); if (Date.now() - checked < SECOND) return; await deps.auth.check(row.person, 'work'); checked = Date.now(); signal.throwIfAborted(); };
    await may();
    const file = fileOf(deps, mailbox), provider = deps.providers.of(mailbox, hand), here: Here = { deps, mailbox, provider, signal, file, way: wayOf(store, mailbox), may, relabel: false, strangers, failed: notStored, looks };
    // When that does not work now, it waits for the next round like everything else.
    here.hear = async () => { if ((await hear(here)).broke) delete here.hear; };
    sameWay(here);
    if (loud) for (const [query, state] of queries) if (state !== 'asking') queries.delete(query);
    if (!met || store.now() - met > MEET || (hand && (store.mailbox(mailbox)!.cannotSend || store.now() - met > MINUTE))) await meet(here, hand);
    const told = await hear(here);
    await search(here);
    await begin(here);
    // A large mailbox fills for a long time, and new mail comes in meanwhile.
    console.error('DBG', new Date().toISOString().slice(17), 'met, heard, begun');
    watch(provider);
    await fill(here);
    const began = store.now(), fresh = await lookNow(here), news = await catchUp(here) || fresh;
    // Only now it can be said that nobody has answered: all that was there is here. A mail that is named and can not be had yet may be the answer.
    if (filled() && !mustCompare(file) && !waitsForNamed(file)) remindDue(deps, mailbox, began);
    // Everything else was answered, so it is this one thing that does not work.
    if (told.broke) await struck(here, told.broke);
    if (here.relabel) await relabel(here);
    const well = (loud: boolean) => health({ state: 'live', checkedAt: store.now() }, loud);
    // New mail is here. After a round that broke off it is said only when the rest works too.
    if (!failed) well(news || loud);
    await deepen(here);
    await tryLeft(here);
    await askLater(here);
    await renew(here);
    rest(here);
    if (failed) well(news || loud);
    failed = 0; slow = 0;
    console.error('DBG', new Date().toISOString().slice(17), 'round ends', 'rung', rung, 'news', news);
  };
  /** Until the next look, or sooner when something is to be told once more. */
  const pauseNow = (): number => {
    const clock = watching ? CLOCK : LOOK.ms;
    // Of what was done to one mail only the first is due. The others come after it.
    const next = store.db.prepare('SELECT min(next_at) FROM wishes AS w WHERE mailbox = ? AND NOT EXISTS (SELECT 1 FROM wishes WHERE mailbox = w.mailbox AND message = w.message AND id < w.id)').pluck().get(mailbox) as number | null;
    return Math.min(clock, next === null ? clock : Math.max(PAUSE.ms, next - store.now()), mustCompare(fileOf(deps, mailbox)) ? Math.max(PAUSE.ms, rests - Date.now()) : clock);
  };
  /** What went wrong, said once in words, and how long to wait. */
  const wrong = async (error: unknown) => {
    console.error('DBG', new Date().toISOString().slice(17), 'wrong', (error as Error)?.name, (error as { code?: string })?.code, (error as { text?: string })?.text, (error as Error)?.message, 'failed', failed);
    const row = store.mailbox(mailbox);
    if (!row) return;
    const since = row.health.state === 'signed-out' || row.health.state === 'trouble' ? row.health.since : store.now();
    if (isDamaged(error)) {
      if (mend(error)) return;
      error = Object.assign(new Error('damaged'), { text: 'The files of this server are damaged.', fix: 'Ask the person who runs this server to look at its disk.' });
    }
    if (error instanceof SlowDown) {
      // Asked again and again to slow down: each time it waits twice as long as it was told.
      const pause = Math.min(30 * MINUTE, error.waitMs * 2 ** slow++), { text, fix } = error as { text?: string; fix?: string };
      if (pause > 2 * MINUTE) health({ state: 'trouble', since, text: text ?? 'Your mail provider asks us to slow down.', fix: fix ?? 'Nothing to do. It goes on by itself.', retryAt: store.now() + pause }, false);
      return wait(pause, false);
    }
    // Deft must say yes first. `allowed` wakes us when it does.
    if (error instanceof Refusal || error instanceof DeftAway) { rung = false; return wait(error instanceof DeftAway ? MINUTE / 2 : 5 * MINUTE); }
    if (error instanceof SignedOut) {
      shut = true; met = 0; used = null;
      health({ state: 'signed-out', since, text: error.text, fix: error.fix }, false);
      // The lines that are still open would sign in anew by themselves.
      return deps.providers.close(mailbox);
    }
    // What rang while it went wrong does not make it go wrong faster. Whoever rings from now on is heard.
    rung = false;
    const pause = Math.min(5 * MINUTE, PAUSE.ms * 2 ** failed++), { text, fix } = error as { text?: unknown; fix?: unknown };
    if (typeof text !== 'string') deps.log(`sync: a round of one mailbox failed: ${(error as Error)?.name} ${(error as { code?: string })?.code ?? ''} ${((error as Error)?.stack ?? '').split('\n').filter((line) => line.startsWith('    at ')).slice(0, 3).map((line) => line.trim()).join(' | ')}`);
    // Once is nothing: most of it passes by itself.
    if (failed > 2) health({ state: 'trouble', since, text: typeof text === 'string' ? text : 'New mail could not be fetched.', fix: typeof fix === 'string' ? fix : 'It is tried again by itself.', retryAt: store.now() + pause }, false);
    return wait(pause);
  };
  /** The file of this mailbox is damaged. It holds nothing that cannot be fetched again, so it is thrown away. What people did lies in the other file. */
  const mend = (error: unknown): boolean => {
    thrownAway = [...thrownAway.filter((at) => Date.now() - at < 60 * MINUTE), Date.now()];
    // Again and again means that the disk is broken.
    if (thrownAway.length > 3 || !isSick(store, mailbox, error)) return false;
    deps.log('The file of one mailbox was damaged. It was thrown away and is filled again.');
    store.emptyMailbox(mailbox);
    met = 0; looked = false; tooLong.clear(); unsaid.clear();
    health({ state: 'filling', done: 0, total: null }, true);
    return true;
  };

  /** The first thing, without asking anybody: what a person did right before the server stopped may be missing in the file, or be too much in it. */
  const repair = () => {
    if (!store.mailbox(mailbox)) return;
    const file = fileOf(deps, mailbox), missed = behind(deps, mailbox);
    whole(deps, [mailbox], () => tellPages(deps, mailbox, together([file.refresh(missed.filter((thread) => file.hasThread(thread))), lay(deps, mailbox)])));
  };
  /** Whether a round may begin. After a refused sign-in only a person can say so. */
  const locked = async (): Promise<boolean> => {
    if (refusedAt && !byHand) { const error = refusedAt; refusedAt = null; throw error; }
    refusedAt = null;
    if (!shut || byHand) { shut = false; return false; }
    rung = false;
    await wait(30 * MINUTE);
    return true;
  };
  const running = (async () => {
    try { repair(); } catch (error) { try { if (isDamaged(error)) mend(error); } catch { /* the first round says what is wrong */ } }
    sleepers();
    for (;;) {
      try { if (signal.aborted || !store.mailbox(mailbox)) break; if (await locked()) continue; await round(); await wait(pauseNow()); }
      catch (error) {
        if (signal.aborted) break;
        // Even the words for what went wrong may not get written, for example when the disk is full. One mailbox must never end the server or hold it up.
        try { await wrong(error); } catch (worse) { rung = false; if (failed++ % 20 === 0) deps.log(`sync: what went wrong in one mailbox could not be written down: ${(worse as { code?: string })?.code ?? (worse as Error)?.name}`); await wait(Math.min(5 * MINUTE, PAUSE.ms * 2 ** Math.min(failed, 10)), false); }
      }
    }
    clearTimeout(alarm);
  })();
  return {
    wake(ask = false, hand = false) { asked ||= ask; byHand ||= hand; sleepers(); ring(); },
    find(query) {
      const state = queries.get(query);
      // Said once. Whoever looks again asks again.
      if (state === 'broke') queries.delete(query);
      if (state) return state;
      if (queries.size > 100) queries.delete(queries.keys().next().value!);
      queries.set(query, 'asking');
      ring();
      return 'asking';
    },
    stop: () => { stop.abort(new Error('stopped')); clearTimeout(alarm); return running; },
  };
}
