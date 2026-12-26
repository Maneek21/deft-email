/**
 * Out of office. The provider answers, so that it works while this server is off, and what is set there is what counts, whoever has set it. Here is only the way to it: read it, set it, and remember until when it is on,
 * so that the page can say so. Mailboxes with a password have no common way to it: for them the page names the place at the provider.
 */
import type { Away } from '../../shared/types.ts';
import { notFound, Refusal, stillMay, type Answer, type Deps, type Routes } from '../http.ts';
import { accountOf } from '../mailboxes/way.ts';
import { inWords } from '../mailboxes/words.ts';
import { answersAt } from '../providers/known.ts';
import { NotAllowed, type MailProvider } from '../providers/provider.ts';
import type { SignIn } from '../providers/imap/index.ts';

const PATIENCE = 60_000;
/** The directory of all personal accounts at Microsoft. They have no company, so nobody is inside of it. */
const PERSONAL = '9188040d-6c67-4c5b-b112-36a304b66dad';
type Has = Pick<Deps, 'store' | 'events'>;

/** How often somebody has begun or ended to set it, for each mailbox. An answer to a question from before that is old. */
const sets = new WeakMap<object, Map<string, number>>();
const countOf = ({ store }: Pick<Deps, 'store'>, mailbox: string): number => sets.get(store)?.get(mailbox) ?? 0;
const count = (deps: Pick<Deps, 'store'>, mailbox: string): void => { const all = sets.get(deps.store) ?? new Map<string, number>(); sets.set(deps.store, all.set(mailbox, countOf(deps, mailbox) + 1)); };

/** Writes down what the provider has said, and tells the pages when it is something else than before. Everybody who reads the mailbox hears from when until when, and nothing more. */
export function noteAway({ store, events }: Has, mailbox: string, now: Away | null): void {
  const file = store.mail(mailbox), next = now?.on ? { from: now.from, until: now.until } : null;
  if (JSON.stringify(file.state('away')) === JSON.stringify(next)) return;
  store.db.transaction(() => { file.setState('away', next); events.say({ is: 'mailbox', mailbox: store.mailboxFor(store.mailbox(mailbox)!.person, mailbox)! }, { mailbox }); })();
}
/** For the round that looks after a mailbox. What can not be asked now is asked with the next one. */
export async function lookAway(deps: Has, mailbox: string, provider: MailProvider, signal: AbortSignal): Promise<void> {
  if (!provider.away) return;
  const before = countOf(deps, mailbox);
  try { const now = await provider.away.read(signal); if (countOf(deps, mailbox) === before) noteAway(deps, mailbox, now); } catch (error) { signal.throwIfAborted(); if (error instanceof NotAllowed) noteAway(deps, mailbox, null); }
}

export const routes = (deps: Deps): Routes<'away'> => {
  const { store } = deps;
  const patience = (request: Request) => AbortSignal.any([request.signal, deps.stopping, AbortSignal.timeout(PATIENCE)]);
  const ask = async (id: string, work: (away: NonNullable<MailProvider['away']>, two: boolean) => Promise<Away>, changes = false): Promise<Answer<'away'>> => {
    const box = store.mailbox(id);
    if (!box) throw notFound();
    const name = { gmail: 'Google', graph: 'Microsoft', imap: '', fake: 'your provider' }[box.kind], two = box.kind === 'graph' && !accountOf(store, id)?.startsWith(PERSONAL);
    if (box.kind === 'imap') { const { provider, url } = answersAt((store.signIn(id) as SignIn).imap.host); return { at: 'there', provider, url, needs: false, two: false, away: null }; }
    await deps.auth.check(box.person, 'work');
    const { away } = deps.providers.of(id);
    if (!away) return { at: 'there', provider: name, url: null, needs: false, two: false, away: null };
    if (changes) count(deps, id);
    const before = countOf(deps, id);
    // Where nobody has a company there is one text. What stands beside it at the provider is not to be seen on the page, so it is not sent there.
    try { const now = await work(away, two); if (changes) count(deps, id); if (changes || countOf(deps, id) === before) noteAway(deps, id, now); return { at: 'here', provider: name, url: null, needs: false, two, away: two ? now : { ...now, outside: null } }; }
    catch (error) { if (error instanceof NotAllowed) return { at: 'here', provider: name, url: null, needs: true, two, away: null }; throw inWords(error); }
  };
  return {
    // The provider can take a while. Whoever has lost the mailbox meanwhile does not get the words.
    async away({ who, params: { id }, request }) {
      let before = countOf(deps, id), now = await ask(id, (away, two) => away.read(patience(request), two));
      // Somebody has set it meanwhile. What is shown is what the next press goes on from, so it is read once more.
      for (let n = 0; n < 2 && countOf(deps, id) !== before; n++) { before = countOf(deps, id); now = await ask(id, (away, two) => away.read(patience(request), two)); }
      stillMay(deps, who, 'manage', { mailbox: id });
      return now;
    },
    async setAway({ who, params: { id }, in: given, request }) {
      const { on, from, until, text } = given, now = store.now();
      const noText = (two: boolean) => { if (on && !text.trim() && !(two && given.outside?.trim())) throw new Refusal(400, 'no-text', 'There are no words to answer with.', 'Write some first.'); };
      noText(true);
      if (on && until !== null && until <= Math.max(now, from ?? 0)) throw new Refusal(400, 'no-days', from !== null && until <= from ? 'It would end before it begins.' : 'This end has passed already.', 'Choose a later day.');
      const signal = patience(request), done = await ask(id, async (away, two) => { noText(two); stillMay(deps, who, 'manage', { mailbox: id }); return away.set({ ...given, outside: two ? given.outside : null }, signal, two); }, true);
      if (done.needs) throw new Refusal(409, 'needs-away', `${done.provider} has to allow this server first to change your automatic reply.`, `Allow it on the page of ${done.provider}. What you wrote stays here.`);
      if (done.at === 'there') throw new Refusal(409, 'not-there', 'This provider does not let us set an automatic reply.', 'Set it on the site of your mail provider.');
      return done;
    },
  };
};
