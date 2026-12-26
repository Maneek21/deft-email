/** Labels and folders: made, renamed and deleted at the provider first, then here. A folder with mail in it is never deleted. */
import type { Label } from '../../shared/types.ts';
import type { Right, Who } from '../auth/access.ts';
import { notFound, Refusal, stillMay, type Deps } from '../http.ts';
import type { MailProvider } from '../providers/provider.ts';
import type { MailboxRow } from '../store/index.ts';
import { labelName, mailboxOf } from '../store/names.ts';
import { tellPages } from '../sync/changes.ts';
import { fileOf, whole } from '../sync/file.ts';
import type { Change, RemoteMessage } from '../providers/provider.ts';
import { labelsMoved } from '../rules/kept.ts';
import { labelRefs, refuse, type Row } from '../sync/wishes.ts';
import { inWords } from './words.ts';

type Known = { ref: string; name: string; color: string | null };
const tidy = (name: string) => name.replace(/[\s\p{Cc}]+/gu, ' ').trim();
const known = (deps: Deps, mailbox: string): Known[] => { const file = fileOf(deps, mailbox); return file.db.prepare('SELECT ref, name, color FROM labels').all() as Known[]; };

/** Asks the provider, in the name of the person who connected the mailbox. Whoever wants it must still have the right to when it is done. */
async function ask<T>(deps: Deps, who: Who, right: Right, mailbox: MailboxRow, work: (provider: MailProvider) => Promise<T>): Promise<T> {
  await deps.auth.check(mailbox.person, 'work');
  stillMay(deps, who, right, { mailbox: mailbox.id });
  try { return await work(deps.providers.of(mailbox.id)); } catch (error) { throw inWords(error); }
}
const none = (mailbox: MailboxRow) => new Refusal(409, 'not-there', `This mail provider does not let us change ${mailbox.can.labels ? 'labels' : 'folders'}.`, 'Do it on the site of your mail provider.');
/** What the provider has now. A folder in a folder gets a new name with it, so the whole list is asked for. When that does not work, the list is changed by hand and the next round of the sync makes it right. */
const listNow = async (provider: MailProvider, signal: AbortSignal, otherwise: Known[]): Promise<Known[]> => { try { return (await provider.check(signal)).labels; } catch { return otherwise; } };

/** Writes the labels down with what comes with them, and tells the pages. */
function keep(deps: Deps, mailbox: MailboxRow, labels: Known[], also: () => void = () => {}): void {
  const { store, events } = deps;
  whole(deps, [mailbox.id], () => {
    const file = store.mail(mailbox.id);
    file.setLabels(labels, mailbox.can.labels ? 'label' : 'folder');
    also();
    events.say({ is: 'labels', mailbox: mailbox.id, labels: file.labels() }, { mailbox: mailbox.id });
  });
}
const colour = ({ store }: Deps, mailbox: string, label: string, color: string | null) => {
  if (color === null) store.db.prepare('DELETE FROM label_colors WHERE label = ?').run(label);
  else store.db.prepare('INSERT INTO label_colors (label, mailbox, color) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET color = excluded.color').run(label, mailbox, color);
};
const labelOf = (deps: Deps, id: string): Label => { const one = deps.store.labels(mailboxOf(id)).find((label) => label.id === id); if (!one) throw notFound(); return one; };
/** Mail that carries a label which has another name now, or is gone. The provider tells the same a moment later. */
function carry({ store, events }: Deps, mailbox: string, label: string, to: string | null): void {
  const file = store.mail(mailbox), threads = file.db.prepare('SELECT thread FROM lists WHERE list = ?').pluck().all(`label:${label}`) as string[];
  const mails = threads.flatMap((thread) => file.messages(thread)).filter((one) => one.labels.includes(label));
  if (mails.length) tellPages({ store, events }, mailbox, file.change(mails.map((one) => ({ ref: one.ref, labels: [...labelRefs(file, { labels: one.labels.filter((id) => id !== label) }), ...(to === null ? [] : [to])] }))));
}

/** What the provider has not heard yet, or what an undo would tell it, names the label as the provider knew it. It goes along with the new name. */
function carryWaiting({ store: { db } }: Pick<Deps, 'store'>, mailbox: string, from: string, to: string): void {
  const swap = (one: unknown): unknown => (Array.isArray(one) ? one.map((it: unknown) => (it === from ? to : it)) : one && typeof one === 'object' ? Object.fromEntries(Object.entries(one).map(([name, it]) => [name, name === 'left' || /labels$/i.test(name) ? swap(it) : it])) : one);
  for (const { id, change } of db.prepare('SELECT id, change FROM wishes WHERE mailbox = ?').all(mailbox) as { id: number; change: string }[]) if (change.includes(JSON.stringify(from))) db.prepare('UPDATE wishes SET change = ? WHERE id = ?').run(JSON.stringify(swap(JSON.parse(change))), id);
  const noted = db.prepare('SELECT n.action, n.message, n.before FROM action_messages n JOIN actions a ON a.id = n.action WHERE n.mailbox = ? AND a.undone_at IS NULL AND (a.undo_until IS NOT NULL OR a.what ->> \'do\' = \'rule\')').all(mailbox) as { action: string; message: string; before: string }[];
  for (const { action, message, before } of noted) if (before.includes(JSON.stringify(from))) db.prepare('UPDATE action_messages SET before = ? WHERE action = ? AND message = ?').run(JSON.stringify(swap(JSON.parse(before))), action, message);
}
/** What still waited for a label that is gone now. Mail that was to be put on it goes back to how the provider has it, with the reason. */
type Left = { row: Row; mail: NonNullable<ReturnType<ReturnType<typeof fileOf>['message']>> };
const waitingFor = (deps: Deps, mailbox: string, ref: string): Left[] => (deps.store.db.prepare('SELECT id, message, change, action, tries FROM wishes WHERE mailbox = ? ORDER BY id').all(mailbox) as Row[]).flatMap((row) => {
  const mail = (JSON.parse(row.change) as Change).addLabels?.includes(ref) ? fileOf(deps, mailbox).message(row.message) : null;
  return mail ? [{ row, mail }] : [];
});

export async function makeLabel(deps: Deps, who: Who, mailbox: MailboxRow, given: { name: string; color: string | null }, signal: AbortSignal): Promise<Label> {
  const name = tidy(given.name), before = known(deps, mailbox.id), there = before.find((one) => one.name.toLowerCase() === name.toLowerCase());
  if (!name) throw new Refusal(400, 'no-name', `A ${mailbox.can.labels ? 'label' : 'folder'} needs a name.`, 'Give it one.');
  // The same press once more, or somebody else was quicker: there is one, and that is what was wanted.
  const made = there ?? await ask(deps, who, 'sort', mailbox, async (provider) => { if (!provider.makeLabel) throw none(mailbox); return { ...await provider.makeLabel(name, signal), color: null }; }), id = labelName(mailbox.id, made.ref);
  keep(deps, mailbox, [...known(deps, mailbox.id).filter((one) => one.ref !== made.ref), made], () => { if (given.color !== null) colour(deps, mailbox.id, id, given.color); });
  return labelOf(deps, id);
}

export async function changeLabel(deps: Deps, who: Who, id: string, { name, color }: { name?: string; color?: string | null }, signal: AbortSignal): Promise<Label> {
  const { store } = deps, mailbox = store.mailbox(mailboxOf(id)), ref = mailbox && fileOf(deps, mailbox.id).labelRef(id), old = ref ? labelOf(deps, id) : null, wanted = name === undefined ? null : tidy(name);
  if (!mailbox || !ref || !old) throw notFound();
  if (wanted === '') throw new Refusal(400, 'no-name', `A ${old.kind} needs a name.`, 'Give it one.');
  if (wanted === null || wanted === old.name) { keep(deps, mailbox, known(deps, mailbox.id), () => { if (color !== undefined) colour(deps, mailbox.id, id, color); }); return labelOf(deps, id); }
  if (known(deps, mailbox.id).some((one) => one.ref !== ref && one.name.toLowerCase() === wanted.toLowerCase())) throw new Refusal(409, 'taken', `There is a ${old.kind} with this name already.`, 'Choose another name.');
  const { now, list } = await ask(deps, who, 'manage', mailbox, async (provider) => {
    if (!provider.renameLabel) throw none(mailbox);
    const renamed = await provider.renameLabel(ref, wanted, signal);
    return { now: renamed, list: await listNow(provider, signal, known(deps, mailbox.id).map((one) => (one.ref === ref ? { ...one, ...renamed } : one))) };
  }), next = labelName(mailbox.id, now.ref);
  // Where the name is the address of a folder, it is another one for us, and so are the folders in it. Their colours and their mail go along.
  const inside = deps.store.labels(mailbox.id).filter((one) => one.name.startsWith(`${old.name}/`)).flatMap((one) => { const there = list.find((it) => it.name === `${now.name}${one.name.slice(old.name.length)}`); return there ? [{ from: one, to: there.ref }] : []; }), refs = new Map([old, ...inside.map((one) => one.from)].map((one) => [one.id, fileOf(deps, mailbox.id).labelRef(one.id)!]));
  keep(deps, mailbox, list, () => {
    const moved = new Map<string, { id: string; name: string }>();
    for (const { from, to } of [{ from: { ...old, color: color === undefined ? old.color : color }, to: now.ref }, ...inside]) {
      const there = labelName(mailbox.id, to), named = list.find((one) => one.ref === to);
      colour(deps, mailbox.id, from.id, null);
      if (from.color !== null && from.color !== named?.color) colour(deps, mailbox.id, there, from.color);
      moved.set(from.id, { id: there, name: named?.name ?? now.name });
      if (there !== from.id) { carryWaiting(deps, mailbox.id, refs.get(from.id)!, to); carry(deps, mailbox.id, from.id, to); }
    }
    labelsMoved(deps, mailbox.id, moved);
  });
  deps.inside.emit('check', mailbox.id);
  return labelOf(deps, next);
}

export async function dropLabel(deps: Deps, who: Who, id: string, signal: AbortSignal): Promise<void> {
  const mailbox = deps.store.mailbox(mailboxOf(id)), ref = mailbox && fileOf(deps, mailbox.id).labelRef(id);
  if (!mailbox || !ref) throw notFound();
  let there = new Map<string, RemoteMessage>();
  const list = await ask(deps, who, 'manage', mailbox, async (provider) => {
    if (!provider.dropLabel) throw none(mailbox);
    const done = await provider.dropLabel(ref, signal);
    if (!done.ok) throw new Refusal(409, 'not-empty', done.text, /\b(move|delete)\b/i.test(done.text) ? null : 'Move the mail somewhere else first.');
    // When it can not be asked now, the provider refuses it later, and then it goes back too.
    there = new Map((await provider.get(waitingFor(deps, mailbox.id, ref).map((one) => one.mail.ref), signal).catch(() => [])).map((one) => [one.ref, one]));
    return known(deps, mailbox.id).filter((one) => one.ref !== ref);
  });
  const { name, kind } = labelOf(deps, id);
  keep(deps, mailbox, list, () => {
    colour(deps, mailbox.id, id, null);
    refuse({ deps, mailbox: mailbox.id, file: fileOf(deps, mailbox.id) }, waitingFor(deps, mailbox.id, ref).filter((one) => there.has(one.mail.ref)).map(({ row, mail }) => ({ ...row, mail, text: `The ${kind} ${name} was deleted before your mail provider heard of this.` })), there);
    carry(deps, mailbox.id, id, null);
  });
  deps.inside.emit('check', mailbox.id);
}
