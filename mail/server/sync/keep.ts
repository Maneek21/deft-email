/**
 * One mailbox, kept in rounds. Each round: is its person still let in, tell the provider what people did, fetch what is older (at the first time), look what is new.
 * All of it is done one after the other, so nothing here can overtake anything else. Between the rounds it waits for a word of the provider, of a person, or of the clock.
 */
import type { MailboxHealth } from '../../shared/types.ts';
import { DeftAway } from '../auth/deft.ts';
import { Refusal, type Deps } from '../http.ts';
import { SignedOut, SlowDown, type MailProvider } from '../providers/provider.ts';
import { look, put, tellPages, type Here } from './changes.ts';
import { tell } from './wishes.ts';

export type Keeper = { /** `asked`: a person wants to know, so the pages are told also when nothing is new. */ wake(asked?: boolean): void; stop(): Promise<void> };

const MINUTE = 60_000, CLOCK = MINUTE;
/** A page shows when a mailbox was last looked at. It is told so at least this often. */
const SAID = 5 * MINUTE;
const FIRST = 40, PAGE = 100;
/** After something went wrong it waits this long, and twice as long each time after. Tests make it shorter. */
export const PAUSE = { ms: 1000 };

export function keep(deps: Deps, mailbox: string): Keeper {
  const { store, events } = deps, stop = new AbortController(), signal = AbortSignal.any([stop.signal, deps.stopping]);
  let rung = true, asked = false, wake = () => {}, watching = false, met = false, said = 0, failed = 0;
  const wait = (ms: number, bell = true) => new Promise<void>((done) => {
    if (signal.aborted || (bell && rung)) return done();
    const end = () => { clearTimeout(timer); signal.removeEventListener('abort', end); wake = () => {}; done(); }, timer = setTimeout(end, ms);
    signal.addEventListener('abort', end, { once: true });
    if (bell) wake = end;
  });
  const health = (next: MailboxHealth, loud: boolean) => {
    const before = store.mailbox(mailbox);
    if (!before) return;
    store.changeMailbox(mailbox, { health: next });
    if (loud || before.health.state !== next.state || store.now() - said > SAID) { said = store.now(); events.say({ is: 'mailbox', mailbox: store.mailboxFor(before.person, mailbox)! }, { mailbox }); }
  };

  /** Who is this, and what can it do. Asked once for each time the server starts. */
  const meet = async (provider: MailProvider) => {
    const file = store.mail(mailbox), row = store.mailbox(mailbox)!, known = file.state<boolean>('met') === true;
    try {
      const it = await provider.check(signal), before = JSON.stringify(file.labels());
      file.setLabels(it.labels, provider.can.labels ? 'label' : 'folder');
      store.changeMailbox(mailbox, { can: provider.can, sendAs: [...it.sendAs.map((one) => ({ ...one, from: 'provider' as const })), ...row.sendAs.filter((one) => one.from === 'person' && !it.sendAs.some((other) => other.email.toLowerCase() === one.email.toLowerCase()))] });
      file.setState('met', true);
      if (JSON.stringify(file.labels()) !== before) events.say({ is: 'labels', mailbox, labels: file.labels() }, { mailbox });
    } catch (error) {
      // The server for sending can be away while mail still comes in.
      if (error instanceof SignedOut || !known) throw error;
    }
    met = true;
  };
  /** The mailbox from the newest backwards. It goes on where it was, and what the person does meanwhile is told between two pages. */
  const fill = async (here: Here) => {
    const file = store.mail(mailbox);
    let at = file.state<{ cursor: string | null; done: number; over: boolean }>('fill') ?? { cursor: null, done: 0, over: false };
    // The point from which changes count is taken before the first page, so that nothing falls between the two.
    if (file.state('changes') === null) file.setState('changes', (await here.provider.changes(null, signal)).state);
    while (!at.over && !signal.aborted) {
      const page = await here.provider.page(at.cursor, at.cursor === null ? FIRST : PAGE, signal);
      tellPages(deps, mailbox, await put(here, page.messages, true));
      at = { cursor: page.cursor, done: at.done + page.messages.length, over: page.cursor === null };
      file.setState('fill', at);
      if (!at.over) health({ state: 'filling', done: at.done, total: page.total }, true);
      await tell(deps, mailbox, here.provider, signal);
      if (rung && !at.over) { rung = false; await look(here); }
    }
  };
  const watch = (provider: MailProvider) => {
    if (watching || !provider.watch) return;
    watching = true;
    provider.watch(() => { rung = true; wake(); }, signal).catch(() => { /* the next round says why */ }).finally(() => { watching = false; });
  };

  const round = async () => {
    const row = store.mailbox(mailbox);
    if (!row) return;
    await deps.auth.check(row.person, 'work');
    const provider = deps.providers.of(mailbox), here: Here = { deps, mailbox, provider, signal }, loud = asked;
    rung = false; asked = false;
    if (!met) await meet(provider);
    await tell(deps, mailbox, provider, signal);
    await fill(here);
    watch(provider);
    const news = await look(here);
    failed = 0;
    health({ state: 'live', checkedAt: store.now() }, news || loud);
  };
  /** What went wrong, said once in words, and how long to wait. */
  const wrong = async (error: unknown) => {
    const row = store.mailbox(mailbox), since = row && (row.health.state === 'signed-out' || row.health.state === 'trouble') ? row.health.since : store.now();
    if (!row) return;
    if (error instanceof SlowDown) return wait(error.waitMs, false);
    // Deft must say yes first. `allowed` wakes us when it does.
    if (error instanceof Refusal || error instanceof DeftAway) { rung = false; return wait(error instanceof DeftAway ? MINUTE / 2 : 5 * MINUTE); }
    if (error instanceof SignedOut) { rung = false; health({ state: 'signed-out', since, text: error.text, fix: error.fix }, false); return wait(30 * MINUTE); }
    const pause = Math.min(5 * MINUTE, PAUSE.ms * 2 ** failed++), { text, fix } = error as { text?: unknown; fix?: unknown };
    if (typeof text !== 'string') deps.log(`sync: a round of one mailbox failed: ${(error as Error)?.name} ${((error as Error)?.stack ?? '').split('\n').filter((line) => line.startsWith('    at ')).slice(0, 3).map((line) => line.trim()).join(' | ')}`);
    // Once is nothing: most of it passes by itself.
    if (failed > 2) health({ state: 'trouble', since, text: typeof text === 'string' ? text : 'New mail could not be fetched.', fix: typeof fix === 'string' ? fix : 'It is tried again by itself.', retryAt: store.now() + pause }, false);
    return wait(pause);
  };
  const running = (async () => {
    while (!signal.aborted && store.mailbox(mailbox)) {
      try { await round(); await wait(CLOCK); }
      catch (error) { if (signal.aborted) return; await wrong(error); }
    }
  })();
  return { wake(ask = false) { rung = true; asked ||= ask; wake(); }, stop: () => { stop.abort(new Error('stopped')); return running; } };
}
