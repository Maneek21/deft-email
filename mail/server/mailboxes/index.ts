/** Connecting mailboxes, their settings and their labels. What is missing here answers 501. */
import { notFound, Refusal, type Deps, type Routes } from '../http.ts';
import { signInFor } from '../providers/imap/index.ts';
import { outside } from '../providers/known.ts';
import { SignedOut, SlowDown } from '../providers/provider.ts';

/** How long a person waits for a sign-in to be tried. */
const PATIENCE = 60_000;

export const routes = (deps: Deps): Routes<'mailboxes'> => ({
  async connect({ who, in: given, request }) {
    if (given.kind !== 'password') throw new Refusal(501, 'not-built', 'This is not built yet.');
    const signal = AbortSignal.any([request.signal, deps.stopping, AbortSignal.timeout(PATIENCE)]), email = given.email.trim();
    if (deps.store.mailboxesOf(who.person.id).some((one) => one.email.toLowerCase() === email.toLowerCase())) throw new Refusal(409, 'have-it', 'This mailbox is here already.', 'Look for it in the menu.');
    try {
      const signIn = await signInFor({ ...given, email, name: given.name ?? who.person.name }, outside(deps.config.net), signal), provider = deps.providers.attempt('imap', email, signIn);
      // Tried before it is kept: a password that does not work is said at once.
      try {
        const it = await provider.check(signal);
        const id = deps.store.addMailbox({ person: who.person.id, kind: 'imap', name: given.name?.trim() || email, email: it.email, signIn, sendAs: it.sendAs.map((one) => ({ ...one, from: 'provider' as const })), can: provider.can });
        deps.inside.emit('mailbox', id);
        const mailbox = deps.store.mailboxFor(who.person.id, id)!;
        deps.events.say({ is: 'mailbox', mailbox }, { mailbox: id });
        return { mailbox };
      } finally { await provider.close(); }
    } catch (error) { throw inWords(error); }
  },
  checkNow({ params }) {
    if (!deps.store.mailbox(params.id)) throw notFound();
    deps.inside.emit('check', params.id);
    return { ok: true };
  },
});

/** The mail server's no, for the person who typed the password. */
function inWords(error: unknown): unknown {
  if (error instanceof SignedOut) return new Refusal(400, 'signed-out', error.text, error.fix);
  if (error instanceof SlowDown) return new Refusal(503, 'mailbox-busy', 'The mail server asks us to wait a little.', 'Try again in a minute.');
  const { text, fix, code } = error as { text?: unknown; fix?: unknown; code?: unknown };
  return typeof text === 'string' && !(error instanceof Refusal) ? new Refusal(400, typeof code === 'string' ? code : 'mailbox-away', text, typeof fix === 'string' ? fix : null) : error;
}
