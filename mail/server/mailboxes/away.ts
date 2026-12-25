/**
 * Signing in to a mailbox at another company: over to its page, and back with a code that is traded for a way in. Google is the first such house; Microsoft can be the next.
 * What is the same for all of them stands here: one state for this browser and this person that works once, a secret of our own beside it (PKCE), and what is said when something does not fit.
 */
import { createHash } from 'node:crypto';
import type { ProviderKind } from '../../shared/types.ts';
import { Refusal, type Deps } from '../http.ts';
import { secret } from '../store/cipher.ts';

export type Tokens = {
  /** Who signed in, as the house says it, and the permissions they gave. */
  email: string | null; scopes: string[];
  /** What opens the mailbox. Null: the house gave nothing that lasts. */
  signIn: unknown; access: string;
};
export type House = {
  /** For words to a person, and the provider that the sign-in opens. */
  name: string; kind: ProviderKind;
  /** Without one of these the mailbox can not be used. */
  needs: string[];
  page(it: { back: string; state: string; challenge: string; email: string | null }): string;
  trade(it: { back: string; code: string; verifier: string }, signal: AbortSignal): Promise<Tokens>;
  /** What of the sign-in is written down. */
  keeps(signIn: unknown): unknown;
  /** Ends the permission at the house: for a sign-in that was kept, or for the access token of one that was not. */
  giveBack?(token: unknown): Promise<unknown>;
};
type Begun = { house: string; verifier: string; mailbox: string | null };
const PURPOSE = 'mailbox';

/** The one address people come back to. The page there hands the code and the state to `connectFinish`. */
export const backTo = (url: string): string => `${url}/signed-in`;

/** The address of the page where the person signs in. `mailbox`: one that is here already and gets a new way in. */
export function goThere({ auth, config }: Pick<Deps, 'auth' | 'config'>, key: string, house: House, it: { browser: string; person: string; mailbox: string | null; email: string | null }): { goTo: string } {
  const verifier = secret(), state = auth.begin({ purpose: PURPOSE, browser: it.browser, person: it.person, data: { house: key, verifier, mailbox: it.mailbox } satisfies Begun });
  return { goTo: house.page({ back: backTo(config.url), state, challenge: createHash('sha256').update(verifier).digest('base64url'), email: it.email }) };
}

/** Only the browser and the person that began it, and once. What comes out is a sign-in that has all it needs, or a no in words. */
export async function comeBack({ auth, config }: Pick<Deps, 'auth' | 'config'>, houses: Record<string, House | null>, it: { code: string; state: string; browser: string; person: string }, signal: AbortSignal): Promise<{ house: House; tokens: Tokens; mailbox: string | null }> {
  const { person, data } = auth.end<Begun>({ purpose: PURPOSE, browser: it.browser, state: it.state }), house = houses[data.house];
  if (person !== it.person || !house) throw new Refusal(400, 'sign-in-over', 'This sign-in was begun by somebody else.', 'Begin again from the start.');
  const tokens = await house.trade({ back: backTo(config.url), code: it.code, verifier: data.verifier }, signal);
  if (house.needs.some((one) => !tokens.scopes.includes(one))) throw new Refusal(403, 'permission-missing', `${house.name} did not give us all we need for your mail.`, `Sign in again and leave every box on the page of ${house.name} ticked.`);
  if (!tokens.signIn) throw new Refusal(502, 'no-way-back', `${house.name} let us in only for an hour, so nothing was kept.`, `Take the access of this app away in your ${house.name} account, then sign in again.`);
  return { house, tokens, mailbox: data.mailbox };
}

/** The same mailbox, also when somebody writes the address in another way: at Gmail dots and capitals count for nothing, and googlemail.com is gmail.com. https://support.google.com/mail/answer/7436150 */
export const sameBox = (a: string, b: string): boolean => plain(a) === plain(b);
function plain(email: string): string {
  const low = email.trim().toLowerCase(), at = low.lastIndexOf('@'), host = low.slice(at + 1);
  return host === 'gmail.com' || host === 'googlemail.com' ? `${low.slice(0, at).replace(/\./g, '')}@gmail.com` : low;
}
