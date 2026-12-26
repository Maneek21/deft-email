/**
 * The folders of a mailbox and what each one means to us. https://learn.microsoft.com/en-us/graph/api/resources/mailfolder names those that every mailbox has; their names in this mailbox are in the person's own language, so they are known by their ids.
 * A list of the top is asked for, and one more for each folder that has others in it.
 */
import type { Place } from '../../../shared/types.ts';
import { Trouble } from '../imap/words.ts';
import { isGone, No, part, pool, type Api } from './api.ts';
import type { Rank } from './meter.ts';

/** `folder` is one the person made. `hidden`: nothing in it is mail that has come or gone. */
export type Role = 'inbox' | 'sent' | 'archive' | 'spam' | 'bin' | 'folder' | 'hidden';
export type Folder = { id: string; name: string; /** Its own name, without those it lies in. */ own: string; parent: string; role: Role; total: number; unread: number };
type Raw = { id: string; displayName?: string; parentFolderId?: string; childFolderCount?: number; totalItemCount?: number; unreadItemCount?: number; '@odata.type'?: string };

/** `true`: every mailbox has it. */
const KNOWN: Record<string, { role: Role; always: boolean }> = {
  // The one above all others. It stands in no list.
  msgfolderroot: { role: 'hidden', always: true },
  inbox: { role: 'inbox', always: true }, sentitems: { role: 'sent', always: true }, junkemail: { role: 'spam', always: true }, deleteditems: { role: 'bin', always: true }, drafts: { role: 'hidden', always: true },
  archive: { role: 'archive', always: false }, outbox: { role: 'hidden', always: false }, conversationhistory: { role: 'hidden', always: false }, syncissues: { role: 'hidden', always: false },
};
const ORDER: Role[] = ['inbox', 'sent', 'archive', 'folder', 'spam', 'bin'];
const PLACES = { inbox: 'inbox', sent: 'sent', archive: 'archive', spam: 'spam', bin: 'bin', folder: 'archive' } as const;
const FIELDS = 'id,displayName,parentFolderId,childFolderCount,totalItemCount,unreadItemCount', MANY = 200;

type Label = { ref: string; name: string; color: null };
export type State = { place: Place; labels: string[]; unread: boolean; starred: boolean };

export class Folders {
  readonly #api: Api;
  /** The ids of those that every mailbox has, by the name Microsoft gives them. They never change. */
  #own: Map<string, string> | null = null;
  #all = new Map<string, Folder>(); #read = false; #given = '';
  constructor(api: Api) { this.#api = api; }

  /** The folders as they are now. */
  async now(rank: Rank, signal: AbortSignal): Promise<Folder[]> {
    const own = this.#own ??= await this.#known(rank, signal), names = new Map([...own].map(([name, id]) => [id, name])), all = new Map<string, Folder>(), root = own.get('msgfolderroot')!;
    const list = (path: string) => this.#api.list<Raw>({ path, query: { $select: FIELDS, $top: MANY } }, rank, signal);
    const add = (raw: Raw, above: Folder | null): Folder | null => {
      // A folder that only shows mail from others again would double everything.
      if (all.has(raw.id) || /mailSearchFolder/i.test(raw['@odata.type'] ?? '')) return null;
      const known = KNOWN[names.get(raw.id) ?? '']?.role, name = raw.displayName ?? '';
      // Whatever lies in a folder that was thrown away, or that is hidden, goes with it.
      const role: Role = known ?? (above && (above.role === 'bin' || above.role === 'spam' || above.role === 'hidden') ? above.role : 'folder');
      const folder: Folder = { id: raw.id, own: name, name: above ? `${above.name}/${name}` : name, parent: raw.parentFolderId ?? '', role, total: raw.totalItemCount ?? 0, unread: raw.unreadItemCount ?? 0 };
      all.set(raw.id, folder);
      return folder;
    };
    let level: { raw: Raw; above: Folder | null }[] = (await list('mailFolders')).map((raw) => ({ raw, above: null }));
    while (level.length) {
      const parents = level.flatMap(({ raw, above }) => { const folder = add(raw, above); return folder && raw.childFolderCount ? [{ folder, raw }] : []; });
      // One that went away in this moment has nothing in it for us.
      level = (await pool(parents, 3, async ({ folder, raw }) => (await list(`mailFolders/${part(raw.id)}/childFolders`).catch((error: unknown) => { if (isGone(error)) return []; throw error; })).map((one) => ({ raw: one, above: folder })))).flat();
    }
    // A long list comes in pages, and when a folder goes between two of them, another one can fall between the two. So one that is missing is asked for by its name before anybody believes that it is gone. Those above come first.
    const missing = [...this.#all.values()].filter((one) => !all.has(one.id)).sort((a, b) => a.name.split('/').length - b.name.split('/').length);
    for (const { id } of missing) {
      const raw = await this.#api.ask<Raw>({ path: `mailFolders/${part(id)}`, query: { $select: FIELDS } }, rank, signal).catch((error: unknown) => { if (isGone(error)) return null; throw error; }), above = raw?.parentFolderId === undefined ? undefined : raw.parentFolderId === root ? null : all.get(raw.parentFolderId);
      if (raw && above !== undefined) add(raw, above);
    }
    // A mailbox in which nobody has pressed Archive yet may have no such folder. Then one of that name is taken for it.
    if (!own.has('archive')) { const one = [...all.values()].find((it) => it.role === 'folder' && !it.name.includes('/') && it.own.toLowerCase() === 'archive'); if (one) one.role = 'archive'; }
    this.#all = all; this.#read = true;
    return this.shown;
  }
  async #known(rank: Rank, signal: AbortSignal): Promise<Map<string, string>> {
    const found = await pool(Object.keys(KNOWN), 3, async (name) => { try { return [name, (await this.#api.ask<{ id: string }>({ path: `mailFolders/${name}`, query: { $select: 'id' } }, rank, signal)).id] as const; } catch (error) { if (isGone(error) && !KNOWN[name]!.always) return null; throw error; } });
    return new Map(found.filter((one) => one !== null));
  }
  /** Those whose mail we show, the inbox first. */
  get shown(): Folder[] { return [...this.#all.values()].filter((one) => one.role !== 'hidden').sort((a, b) => ORDER.indexOf(a.role) - ORDER.indexOf(b.role)); }
  async known(rank: Rank, signal: AbortSignal): Promise<Folder[]> { return this.#read ? this.shown : this.now(rank, signal); }
  of(id: string | undefined): Folder | undefined { return id === undefined ? undefined : this.#all.get(id); }
  /** What a person calls a folder: each that they made, with its path. */
  #labels(): Label[] { return this.shown.filter((one) => one.role === 'folder').map((one) => ({ ref: one.id, name: one.name, color: null })); }
  /** Microsoft may give them in another order each time. That is no news. */
  #seen(all = this.#labels()): string { return JSON.stringify(all.map(({ ref, name }) => [ref, name]).sort()); }
  /** The same for whoever shows them, and remembered: from now on they know these. */
  give(): Label[] { const all = this.#labels(); this.#given = this.#seen(all); return all; }
  /** Somebody made, renamed, moved or deleted one since they were given. A folder can also have been in the bin for just that moment. */
  get areOthers(): boolean { return this.#read && this.#given !== this.#seen(); }

  /** Where a mail is and how it looks, or null when it is not ours to show: a draft, or mail that lies nowhere a person sees. */
  stateOf({ parentFolderId, isDraft, isRead, flag }: { parentFolderId?: string; isDraft?: boolean; isRead?: boolean; flag?: { flagStatus?: string } }): State | null {
    const folder = this.of(parentFolderId);
    return isDraft || !folder || folder.role === 'hidden' ? null : { place: PLACES[folder.role], labels: folder.role === 'folder' ? [folder.id] : [], unread: isRead === false, starred: flag?.flagStatus === 'flagged' };
  }
  /** The folder with this meaning. */
  async forRole(role: Exclude<Role, 'folder' | 'hidden'>, signal: AbortSignal): Promise<Folder> {
    const find = () => this.shown.find((one) => one.role === role);
    await this.known('person', signal);
    if (!find()) { this.#own = null; await this.now('person', signal); }
    if (!find() && role === 'archive') { await this.#api.ask({ method: 'POST', path: 'mailFolders', json: { displayName: 'Archive' }, single: true }, 'person', signal).catch((error: unknown) => { if (!(error instanceof No && error.status < 500)) throw error; }); await this.now('person', signal); }
    const there = find();
    if (!there) throw new Trouble('no-folder', 'Your mailbox does not have this folder.', 'Look at your folders in Outlook.');
    return there;
  }

  // ── Made, renamed and deleted ─────────────────────────────────
  #taken(path: string, not?: string): boolean { return [...this.#all.values()].some((one) => one.id !== not && one.name.toLowerCase() === path.toLowerCase()); }
  /** The folder that a path leads to, and the parts of it that are not there yet. */
  #along(path: string): { there: Folder | null; left: string[] } {
    const parts = path.split('/').map((one) => one.trim()).filter(Boolean);
    for (let at = parts.length; at > 0; at--) { const name = parts.slice(0, at).join('/').toLowerCase(), there = [...this.#all.values()].find((one) => one.name.toLowerCase() === name); if (there) return { there, left: parts.slice(at) }; }
    return { there: null, left: parts };
  }
  async #make(names: string[], above: Folder | null, signal: AbortSignal): Promise<string> {
    let id = above?.id ?? null;
    for (const displayName of names) id = (await this.#api.ask<Raw>({ method: 'POST', path: id === null ? 'mailFolders' : `mailFolders/${part(id)}/childFolders`, json: { displayName }, single: true }, 'person', signal)).id;
    return id!;
  }
  async make(name: string, signal: AbortSignal): Promise<{ ref: string; name: string }> {
    await this.now('person', signal);
    const { there, left } = this.#along(name);
    if (!left.length) throw taken(name);
    if (there && there.role !== 'folder' && there.role !== 'inbox' && there.role !== 'archive' && there.role !== 'sent') throw new Trouble('taken', `A folder in ${there.name} would not be shown.`, 'Choose another place for it.');
    try { const ref = await this.#make(left, there, signal); await this.now('person', signal); return { ref, name: this.of(ref)?.name ?? name }; } catch (error) { throw words(error, name); }
  }
  /** A name with another path is another place too. Folders inside of it go along by themselves, and so does the mail. */
  async rename(ref: string, name: string, signal: AbortSignal): Promise<{ ref: string; name: string }> {
    await this.now('person', signal);
    const old = this.of(ref);
    if (!old || old.role !== 'folder') throw gone();
    if (old.name === name) return { ref, name };
    if (this.#taken(name, ref)) throw taken(name);
    const parts = name.split('/').map((one) => one.trim()).filter(Boolean), own = parts.pop(), above = parts.join('/'), was = old.name.slice(0, Math.max(0, old.name.length - old.own.length - 1));
    if (!own || `${above}/`.toLowerCase().startsWith(`${old.name}/`.toLowerCase())) throw new Trouble('taken', `“${name}” can not be the name of this folder.`, 'Choose another name.');
    let named = own === old.own;
    const call = async () => { named = true; await this.#api.ask({ method: 'PATCH', path: `mailFolders/${part(ref)}`, json: { displayName: own } }, 'person', signal); };
    try {
      if (above.toLowerCase() !== was.toLowerCase()) {
        const { there, left } = above ? this.#along(above) : { there: null, left: [] };
        if (there && there.role !== 'folder' && there.role !== 'inbox' && there.role !== 'archive' && there.role !== 'sent') throw new Trouble('taken', `A folder in ${there.name} would not be shown.`, 'Choose another place for it.');
        const destinationId = left.length ? await this.#make(left, there, signal) : there?.id ?? 'msgfolderroot';
        // Its old name can be taken in the other place.
        if (!named && this.#taken(above ? `${above}/${old.own}` : old.own)) await call();
        await this.#api.ask({ method: 'POST', path: `mailFolders/${part(ref)}/move`, json: { destinationId } }, 'person', signal);
      }
      if (!named) await call();
      await this.now('person', signal);
      return { ref, name: this.of(ref)?.name ?? name };
    } catch (error) { throw words(error, name); }
  }
  /** Only an empty one goes, and into the bin, as Outlook does it: a mail that comes into it in this very moment lies there too. */
  async drop(ref: string, signal: AbortSignal): Promise<{ ok: true } | { ok: false; text: string }> {
    await this.now('person', signal);
    const old = this.of(ref);
    if (!old) return { ok: true };
    if (old.role !== 'folder') return { ok: false, text: 'This folder belongs to the mailbox and cannot be deleted.' };
    if ([...this.#all.values()].some((one) => one.parent === ref)) return { ok: false, text: 'There are other folders in this one. Move or delete them first.' };
    if (old.total) return { ok: false, text: `There ${old.total === 1 ? 'is a mail' : `are ${old.total} mails`} in this folder. Move ${old.total === 1 ? 'it' : 'them'} somewhere else first.` };
    const path = `mailFolders/${part(ref)}`;
    // When one of this name lies in the bin already, it gets a number.
    for (let n = 1; ; n++) try {
      if (n > 1) await this.#api.ask({ method: 'PATCH', path, json: { displayName: `${old.own} (${n})` } }, 'person', signal);
      await this.#api.ask({ method: 'POST', path: `${path}/move`, json: { destinationId: 'deleteditems' } }, 'person', signal);
      break;
    } catch (error) { if (isGone(error)) break; if (!isTaken(error) || n === 99) throw error; }
    await this.now('person', signal);
    return { ok: true };
  }
}
const gone = () => new Trouble('no-folder', 'This folder is not there any more.', 'Nothing to do.');
const isTaken = (error: unknown): boolean => error instanceof No && (error.status === 409 || error.reasons.includes('ErrorFolderExists'));
const taken = (name: string) => new Trouble('taken', `There is a folder “${name}” already.`, 'Choose another name.');
const words = (error: unknown, name: string): unknown => {
  if (!(error instanceof No)) return error;
  if (isTaken(error)) return taken(name);
  if (isGone(error)) return gone();
  return error.status === 400 ? new Trouble('taken', `Microsoft does not take “${name}” as the name of a folder.`, 'Choose another name.') : error;
};
