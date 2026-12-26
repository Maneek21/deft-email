/**
 * Signing in to a mailbox at another company: over to its page, and back with a code that is traded for a way in. Google and Microsoft are such houses.
 * What is the same for all of them stands here: one state for this browser and this person that works once, a secret of our own beside it (PKCE), and what is said when something does not fit.
 */
import { createHash } from 'node:crypto';
import type { ProviderKind } from '../../shared/types.ts';
import { Refusal, type Deps } from '../http.ts';
import type { MailProvider, Ref } from '../providers/provider.ts';
import { secret } from '../store/cipher.ts';
import type { MailFile } from '../store/mailbox.ts';
import { labelName } from '../store/names.ts';
import { labelsMoved } from '../rules/kept.ts';
import { fileOf, keepNames } from '../sync/file.ts';
import { accountOf, nextWay, wayOf } from './way.ts';

export type Tokens = {
  /** Who signed in, as the house says it: the address, and the house's own number of the account, which stays when the address changes. And the permissions they gave. */
  email: string | null; account: string | null; scopes: string[];
  /** What opens the mailbox. Null: the house gave nothing that lasts. */
  signIn: unknown; access: string;
};
export type House = {
  /** For words to a person, and the provider that the sign-in opens. */
  name: string; kind: ProviderKind;
  /** Without one of these the mailbox can not be used. `lacks`: what to do then, where it is not a box to tick. */
  needs: string[]; lacks?: string;
  /** `alsoFor`: one more permission, for the automatic reply. Without a yes to that one the mailbox works as before. */
  page(it: { back: string; state: string; challenge: string; email: string | null; alsoFor?: 'away' }): string;
  trade(it: { back: string; code: string; verifier: string; alsoFor?: 'away' }, signal: AbortSignal): Promise<Tokens>;
  /** What it means when the house sends the person back with a no: its word, and what it says about it. */
  refused?(error: string, said: string): Refusal;
  /** What of the sign-in is written down. */
  keeps(signIn: unknown): unknown;
  /** Ends the permission at the house: for a sign-in that was kept, or for the access token of one that was not. */
  giveBack?(token: unknown): Promise<unknown>;
};
/** `way`: the way in the mailbox had when it was begun. */
type Begun = { house: string; verifier: string; mailbox: string | null; way: number; alsoFor?: 'away' };
const PURPOSE = 'mailbox';
/** A no stands in the place of the code (web/src/setup/arrive.ts). No house gives a code that begins like this. */
export const NO = 'error=';

/** The one address people come back to. The page there hands the code and the state to `connectFinish`. */
export const backTo = (url: string): string => `${url}/signed-in`;

/** The address of the page where the person signs in. `mailbox`: one that is here already and gets a new way in. */
export async function goThere({ auth, config, store }: Pick<Deps, 'auth' | 'config' | 'store'>, key: string, house: House, it: { browser: string; person: string; mailbox: string | null; email: string | null; alsoFor?: 'away' }): Promise<{ goTo: string }> {
  await given(store);
  const verifier = secret(), state = auth.begin({ purpose: PURPOSE, browser: it.browser, person: it.person, data: { house: key, verifier, mailbox: it.mailbox, way: it.mailbox === null ? 0 : wayOf(store, it.mailbox), ...(it.alsoFor ? { alsoFor: it.alsoFor } : {}) } satisfies Begun });
  return { goTo: house.page({ back: backTo(config.url), state, challenge: createHash('sha256').update(verifier).digest('base64url'), email: it.email, ...(it.alsoFor ? { alsoFor: it.alsoFor } : {}) }) };
}

/** Only the browser and the person that began it, and once. What comes out is a sign-in that has all it needs, or a no in words. */
export async function comeBack(deps: Pick<Deps, 'auth' | 'config' | 'store' | 'log'>, houses: Record<string, House | null>, it: { code: string; state: string; browser: string; person: string }, signal: AbortSignal): Promise<{ house: House; tokens: Tokens; mailbox: string | null; way: number }> {
  const { auth, config } = deps;
  const { person, data } = auth.end<Begun>({ purpose: PURPOSE, browser: it.browser, state: it.state }), house = houses[data.house];
  if (person !== it.person || !house) throw new Refusal(400, 'sign-in-over', 'This sign-in was begun by somebody else.', 'Begin again from the start.');
  if (it.code.startsWith(NO)) { const said = new URLSearchParams(it.code); throw house.refused?.(said.get('error') ?? '', said.get('error_description') ?? '') ?? new Refusal(403, 'said-no', `${house.name} did not let us in.`, 'Try again, or use another way to sign in.'); }
  await given(deps.store);
  const tokens = await house.trade({ back: backTo(config.url), code: it.code, verifier: data.verifier, ...(data.alsoFor ? { alsoFor: data.alsoFor } : {}) }, signal);
  const no = house.needs.some((one) => !tokens.scopes.includes(one)) ? new Refusal(403, 'permission-missing', `${house.name} did not give us all we need for your mail.`, house.lacks ?? `Sign in again and leave every box on the page of ${house.name} ticked.`)
    : !tokens.signIn ? new Refusal(502, 'no-way-back', `${house.name} let us in only for an hour, so nothing was kept.`, `Take the access of this app away in your ${house.name} account, then sign in again.`) : null;
  if (no) { giveBack(deps, house, tokens, tokens.access); throw no; }
  return { house, tokens, mailbox: data.mailbox, way: data.way };
}

/** Permissions that are being given back. The house ends them for a person as a whole, so a new sign-in is not begun before that is done: it would end with them. */
const going = new WeakMap<object, Set<Promise<unknown>>>();
const given = (store: Deps['store']): Promise<unknown> => Promise.all(going.get(store) ?? []);
type Who = Pick<Tokens, 'email' | 'account'>;
/**
 * Nobody needs this permission any more. The house ends it for the person and this server as a whole, so it stays when another mailbox here is the same one, or may be: when nobody can say who signed in, any mailbox at
 * this house may be theirs. It is asked once, and whoever wanted something else does not wait for the answer. A no is written to the log: then the person can end it in their account there.
 */
export function giveBack({ store, log }: Pick<Deps, 'store' | 'log'>, house: House, { email, account }: Who, token: unknown): void {
  const others = store.db.prepare('SELECT m.email, w.account FROM mailboxes m LEFT JOIN ways w ON w.mailbox = m.id WHERE m.kind = ?').all(house.kind) as { email: string; account: string | null }[], all = going.get(store) ?? new Set();
  if (!house.giveBack || others.some((one) => (one.account !== null && account !== null ? one.account === account : email === null || sameBox(one.email, email)))) return;
  const over = house.giveBack(token).catch((error: unknown) => { log(`mailboxes: ${house.name} did not take a permission back: ${(error as { text?: string }).text ?? (error as Error).name}`); }).finally(() => all.delete(over));
  going.set(store, all.add(over));
}
/** Whether whoever signed in may be the one this mailbox belongs to. The number of the account says it when both are known: an address can go to somebody else, and an account can get another address. */
export function isOf({ store }: Pick<Deps, 'store'>, mailbox: { id: string; email: string }, { email, account }: Who): boolean {
  const known = accountOf(store, mailbox.id);
  return known !== null && account !== null ? known === account : email !== null && sameBox(email, mailbox.email);
}

/** The same mailbox, also when somebody writes the address in another way: at Gmail dots and capitals count for nothing, and googlemail.com is gmail.com. https://support.google.com/mail/answer/7436150 */
export const sameBox = (a: string, b: string): boolean => plain(a) === plain(b);
function plain(email: string): string {
  const low = email.trim().toLowerCase(), at = low.lastIndexOf('@'), host = low.slice(at + 1);
  return host === 'gmail.com' || host === 'googlemail.com' ? `${low.slice(0, at).replace(/\./g, '')}@gmail.com` : low;
}

// ── The same mailbox by another way in ──────────────────────────
/** What must be known before a mailbox changes its way in: from which point on changes count, what each mail is called there, and the labels. */
export type Way = { kind: ProviderKind; point: string; refs: Map<Ref, Ref>; labels: Known[] };
type Known = { ref: string; name: string; color: string | null };

/** So long the names of all mails may take. Tests make it shorter. */
export const NAMES = { ms: 40_000 };
/** `names`: the refs of now with those of the new way. When nobody can say them in time, the sync finds every mail again by what is in it, and fetches it for that. */
export async function look(provider: MailProvider, labels: Known[], names: (signal: AbortSignal) => Promise<Map<Ref, Ref>>, signal: AbortSignal): Promise<Way> {
  const { state: point } = await provider.changes(null, signal), refs = await names(AbortSignal.any([signal, AbortSignal.timeout(NAMES.ms)])).catch(() => new Map<Ref, Ref>());
  signal.throwIfAborted();
  return { kind: provider.kind, point, refs, labels };
}

/**
 * Everything that is here stays the same mail under its new ref, and so everything that hangs on it stays too. Labels are found by their names, and the mails and the lists get their new ids in the same step.
 * Then the sync compares all of it once, in small pieces, and brings what is missing. Call it in the step that writes the new sign-in down. Nobody else is served meanwhile; for twenty thousand mails that is a second, and some more when most of them carry labels.
 * The threads it gives back have rows that no page has seen yet.
 */
export function moveOver(deps: Pick<Deps, 'store'>, mailbox: string, { kind, point, refs, labels }: Way): string[] {
  const { store } = deps, { db } = store, file = fileOf(deps, mailbox), old = file.db.prepare('SELECT ref, name FROM labels').all() as { ref: string; name: string }[];
  db.prepare('UPDATE mailboxes SET kind = ? WHERE id = ?').run(kind, mailbox);
  const now = new Map(old.flatMap(({ ref, name }) => { const there = labels.find((one) => one.name.toLowerCase() === name.toLowerCase()); return there ? [[ref, there.ref] as const] : []; })), renamed = (some: string[]) => some.flatMap((ref) => now.get(ref) ?? []);
  const moves = file.refs().flatMap((ref) => { const newRef = refs.get(ref); return newRef ? [{ ref, newRef }] : []; });
  const joined = keepNames(deps, file, moves.flatMap((one) => [one.ref, one.newRef]), () => file.moved(moves)).threads;
  const threads = relabel(file.db, new Map([...now].map(([from, to]) => [labelName(mailbox, from), labelName(mailbox, to)])));
  file.setLabels(labels, 'label');
  // The colours a person chose go along. In two passes, like the labels themselves.
  const colour = db.prepare('UPDATE label_colors SET label = ? WHERE label = ?'), over = db.prepare('DELETE FROM label_colors WHERE label = ?'), ids = [...now].map(([from, to]) => [labelName(mailbox, from), labelName(mailbox, to)] as const);
  for (const [from, to] of ids) colour.run(MOVING + to, from);
  for (const [, to] of ids) { over.run(to); colour.run(to, MOVING + to); }
  labelsMoved(deps, mailbox, new Map([...now].map(([from, to]) => [labelName(mailbox, from), { id: labelName(mailbox, to), name: labels.find((one) => one.ref === to)!.name }])));
  // What the provider was not told yet, and what an undo would put back, name labels in the old way.
  const swap = (it: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(Object.entries(it).map(([name, one]) => [name, Array.isArray(one) && /labels$/i.test(name) ? renamed(one as string[]) : one && typeof one === 'object' && !Array.isArray(one) ? swap(one as Record<string, unknown>) : one]));
  for (const [table, column, key] of [['wishes', 'change', 'id'], ['action_messages', 'before', 'action']] as const) {
    for (const row of db.prepare(`SELECT ${key} AS key, message, ${column} AS text FROM ${table} WHERE mailbox = ? AND ${column} LIKE '%abels"%'`).all(mailbox) as { key: string | number; message: string; text: string }[]) {
      db.prepare(`UPDATE ${table} SET ${column} = ? WHERE ${key} = ? AND message = ?`).run(JSON.stringify(swap(JSON.parse(row.text) as Record<string, unknown>)), row.key, row.message);
    }
  }
  // Where our sent mail lies. One nobody has a name for is known by its marks.
  for (const { id, copy_ref } of db.prepare('SELECT id, copy_ref FROM outgoing WHERE mailbox = ? AND copy_ref IS NOT NULL').all(mailbox) as { id: string; copy_ref: Ref }[]) db.prepare('UPDATE outgoing SET copy_ref = ? WHERE id = ?').run(refs.get(copy_ref) ?? null, id);
  // The copies of drafts have another place there. Whoever looks after them finds it, or makes them anew (send/copies.ts).
  // One that was only begun has no place to lose, and is looked for all the same.
  db.prepare('UPDATE draft_copies SET ref = NULL, seek = 1 WHERE mailbox = ? AND ref IS NOT NULL').run(mailbox);
  // What the provider said nothing about waits under its new name. One without a name is found by the comparison.
  for (const one of file.db.prepare('SELECT ref FROM core_later').pluck().all() as Ref[]) { const to = refs.get(one); if (to) file.db.prepare('UPDATE OR REPLACE core_later SET ref = ? WHERE ref = ?').run(to, one); else file.db.prepare('DELETE FROM core_later WHERE ref = ?').run(one); }
  file.db.prepare('DELETE FROM core_left').run();
  for (const [key, value] of Object.entries({ way: nextWay(store, mailbox), renamed: 1, changes: point, compare: (file.state<number>('compare') ?? 0) + 1 })) file.setState(key, value);
  return [...new Set([...threads, ...joined])];
}
/** Before an id while its label moves. */
const MOVING = 'moving:';
/**
 * Gives labels their new ids on all mails, rows and lists at once. The numbers of the lists stay as they are. Gives back the threads that carry one of them.
 * The old id of one label can be the new one of another. So all of them go to a name of their own first and only then to the new one, and a label that has no new id is over where another one takes its old one.
 */
function relabel(db: MailFile['db'], ids: Map<string, string>): string[] {
  db.exec('CREATE TEMP TABLE IF NOT EXISTS renames (was TEXT PRIMARY KEY, now TEXT NOT NULL) WITHOUT ROWID; DELETE FROM renames');
  const put = db.prepare('INSERT INTO renames VALUES (?, ?)');
  for (const one of ids) put.run(...one);
  const swap = (labels: string) => `(SELECT json_group_array(coalesce(r.now, l.value)) FROM json_each(${labels}) l LEFT JOIN renames r ON r.was = l.value WHERE r.now IS NOT NULL OR l.value NOT IN (SELECT now FROM renames))`;
  db.prepare(`UPDATE messages SET labels = ${swap('messages.labels')} WHERE labels <> '[]'`).run();
  for (const table of ['lists', 'counts']) db.prepare(`UPDATE ${table} SET list = '${MOVING}' || (SELECT now FROM renames WHERE was = substr(${table}.list, 7)) WHERE list LIKE 'label:%' AND substr(list, 7) IN (SELECT was FROM renames)`).run();
  for (const table of ['lists', 'counts']) {
    db.prepare(`DELETE FROM ${table} WHERE list IN (SELECT 'label:' || now FROM renames)`).run();
    db.prepare(`UPDATE ${table} SET list = 'label:' || substr(list, ${MOVING.length + 1}) WHERE list LIKE '${MOVING}%'`).run();
  }
  return db.prepare(`UPDATE threads SET row = json_set(row, '$.labels', json(${swap("threads.row, '$.labels'")})) WHERE row <> '' AND json_array_length(row, '$.labels') > 0 RETURNING id`).pluck().all() as string[];
}
