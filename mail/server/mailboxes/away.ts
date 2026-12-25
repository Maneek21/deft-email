/**
 * Signing in to a mailbox at another company: over to its page, and back with a code that is traded for a way in. Google is the first such house; Microsoft can be the next.
 * What is the same for all of them stands here: one state for this browser and this person that works once, a secret of our own beside it (PKCE), and what is said when something does not fit.
 */
import { createHash } from 'node:crypto';
import type { ProviderKind } from '../../shared/types.ts';
import { Refusal, type Deps } from '../http.ts';
import type { MailProvider, Ref } from '../providers/provider.ts';
import { secret } from '../store/cipher.ts';
import { labelName } from '../store/names.ts';
import { fileOf, keepNames } from '../sync/file.ts';
import { labelRefs } from '../sync/wishes.ts';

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
export async function comeBack(deps: Pick<Deps, 'auth' | 'config' | 'store'>, houses: Record<string, House | null>, it: { code: string; state: string; browser: string; person: string }, signal: AbortSignal): Promise<{ house: House; tokens: Tokens; mailbox: string | null }> {
  const { auth, config } = deps;
  const { person, data } = auth.end<Begun>({ purpose: PURPOSE, browser: it.browser, state: it.state }), house = houses[data.house];
  if (person !== it.person || !house) throw new Refusal(400, 'sign-in-over', 'This sign-in was begun by somebody else.', 'Begin again from the start.');
  const tokens = await house.trade({ back: backTo(config.url), code: it.code, verifier: data.verifier }, signal);
  const no = house.needs.some((one) => !tokens.scopes.includes(one)) ? new Refusal(403, 'permission-missing', `${house.name} did not give us all we need for your mail.`, `Sign in again and leave every box on the page of ${house.name} ticked.`)
    : !tokens.signIn ? new Refusal(502, 'no-way-back', `${house.name} let us in only for an hour, so nothing was kept.`, `Take the access of this app away in your ${house.name} account, then sign in again.`) : null;
  if (no) { giveBack(deps, house, tokens.email, tokens.access); throw no; }
  return { house, tokens, mailbox: data.mailbox };
}

/**
 * Nobody needs this permission any more. The house ends it for the person and this server as a whole, so it stays when another mailbox here is the same one. It is asked once, and nobody waits for the answer.
 */
export function giveBack({ store }: Pick<Deps, 'store'>, house: House, email: string | null, token: unknown): void {
  const others = store.db.prepare('SELECT email FROM mailboxes WHERE kind = ?').pluck().all(house.kind) as string[];
  if (email !== null && !others.some((one) => sameBox(one, email))) void house.giveBack?.(token).catch(() => { /* The person can also end it in their account there. */ });
}

/** The same mailbox, also when somebody writes the address in another way: at Gmail dots and capitals count for nothing, and googlemail.com is gmail.com. https://support.google.com/mail/answer/7436150 */
export const sameBox = (a: string, b: string): boolean => plain(a) === plain(b);
function plain(email: string): string {
  const low = email.trim().toLowerCase(), at = low.lastIndexOf('@'), host = low.slice(at + 1);
  return host === 'gmail.com' || host === 'googlemail.com' ? `${low.slice(0, at).replace(/\./g, '')}@gmail.com` : low;
}

// ── The same mailbox by another way in ──────────────────────────
/** What must be known before a mailbox changes its way in: from which point on changes count, and what each mail and each draft is called there. */
export type Way = { kind: ProviderKind; point: string; refs: Map<Ref, Ref>; drafts: Map<string, Ref | null>; labels: Known[] };
type Known = { ref: string; name: string; color: string | null };

/** `names`: the refs of now with those of the new way. When nobody can say them, the sync finds every mail again by what is in it, and fetches it for that. */
export async function look({ store }: Pick<Deps, 'store'>, mailbox: string, provider: MailProvider, labels: Known[], names: () => Promise<Map<Ref, Ref>>, signal: AbortSignal): Promise<Way> {
  const { state: point } = await provider.changes(null, signal), refs = await names().catch(() => { signal.throwIfAborted(); return new Map<Ref, Ref>(); }), drafts = new Map<string, Ref | null>();
  for (const draft of store.db.prepare('SELECT draft FROM draft_copies WHERE mailbox = ? AND ref IS NOT NULL').pluck().all(mailbox) as string[]) drafts.set(draft, await provider.findDraft?.(draft, signal) ?? null);
  return { kind: provider.kind, point, refs, drafts, labels };
}

/**
 * Everything that is here stays the same mail under its new ref, and so everything that hangs on it stays too. Labels are found by their names. Then the sync compares all of it once, which brings what is missing.
 * Call it in the step that writes the new sign-in down.
 */
export function moveOver(deps: Pick<Deps, 'store'>, mailbox: string, { kind, point, refs, drafts, labels }: Way): void {
  const { store } = deps, { db } = store, file = fileOf(deps, mailbox), old = file.db.prepare('SELECT ref, name FROM labels').all() as { ref: string; name: string }[];
  db.prepare('UPDATE mailboxes SET kind = ? WHERE id = ?').run(kind, mailbox);
  const now = new Map(old.flatMap(({ ref, name }) => { const there = labels.find((one) => one.name.toLowerCase() === name.toLowerCase()); return there ? [[ref, there.ref] as const] : []; })), renamed = (some: string[]) => some.flatMap((ref) => now.get(ref) ?? []);
  const carrying = (file.db.prepare("SELECT ref, labels FROM messages WHERE labels <> '[]'").all() as { ref: Ref; labels: string }[]).map((one) => ({ ref: refs.get(one.ref) ?? one.ref, labels: renamed(labelRefs(file, { labels: JSON.parse(one.labels) as string[] })) }));

  const moves = file.refs().flatMap((ref) => { const newRef = refs.get(ref); return newRef ? [{ ref, newRef }] : []; });
  keepNames(deps, file, moves.flatMap((one) => [one.ref, one.newRef]), () => file.moved(moves));
  // The colours a person chose go along.
  const colours = db.prepare('UPDATE OR REPLACE label_colors SET label = ? WHERE label = ?');
  for (const [from, to] of now) colours.run(labelName(mailbox, to), labelName(mailbox, from));
  file.setLabels(labels, 'label');
  file.change(carrying);
  // What the provider was not told yet, and what an undo would put back, name labels in the old way.
  for (const [table, column, key] of [['wishes', 'change', 'id'], ['action_messages', 'before', 'action']] as const) {
    for (const row of db.prepare(`SELECT ${key} AS key, message, ${column} AS text FROM ${table} WHERE mailbox = ? AND ${column} LIKE '%abels"%'`).all(mailbox) as { key: string | number; message: string; text: string }[]) {
      const it = JSON.parse(row.text) as Record<string, unknown>;
      for (const name of ['addLabels', 'removeLabels', 'labels']) if (Array.isArray(it[name])) it[name] = renamed(it[name] as string[]);
      db.prepare(`UPDATE ${table} SET ${column} = ? WHERE ${key} = ? AND message = ?`).run(JSON.stringify(it), row.key, row.message);
    }
  }
  // Without its place there, the copy of a draft is made anew the next time.
  for (const [draft, ref] of drafts) db.prepare('UPDATE draft_copies SET ref = ?, mark = CASE WHEN ? IS NULL THEN NULL ELSE mark END WHERE draft = ?').run(ref, ref, draft);
  file.setState('changes', point);
  file.setState('compare', (file.state<number>('compare') ?? 0) + 1);
}
