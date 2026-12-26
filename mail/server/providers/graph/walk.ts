/**
 * Every mail that is there, by its name, its time and how it stands, and for each folder the point from which its changes count.
 * Microsoft tells changes folder by folder, and it gives the point only at the end of a whole list of the folder: https://learn.microsoft.com/en-us/graph/delta-query-messages. The list says very little of each mail, so
 * a thousand mails are a few questions. A walk can be stopped and goes on where it was. Of a mail that moves from one folder to another meanwhile the last word counts, and what the lists have missed stands among the changes since then.
 */
import { isGone, isLost, No, part, pool, type Api } from './api.ts';
import type { Folder, Folders, Role, State } from './folders.ts';
import { MARKS, timeOf, type Mail } from './mails.ts';
import type { Rank } from './meter.ts';

/** Microsoft gives as many together as it likes, up to this. */
const PAGE = 500, AT_ONCE = 3;
export type Delta = { value?: Mail[]; '@odata.nextLink'?: string; '@odata.deltaLink'?: string };
/** The first question about the changes of a folder: everything in it, the newest first. */
export const deltaOf = (folder: string): string => `mailFolders/${part(folder)}/messages/delta`;
export const FIRST = { $select: MARKS, $orderby: 'receivedDateTime desc' };
/** From where the changes of a folder count, and what the folder was when that was said. */
export type Point = [path: string, role: Role];

/** `folder`: where it was said to lie, as far as that was said: more than one folder can mean the same place. `told`: whoever asks for the mailbox has it already. */
export type Item = { id: string; at: number; state: State; told: boolean; folder?: string };
export type Place = { at: number; id: string };
/** The newest first, and of the same time by name. It never changes for a mail, so a place in this order stays one whatever comes and goes. */
export const isBefore = (a: Place, b: Place): boolean => (a.at !== b.at ? a.at > b.at : a.id < b.id);

const isSame = (a: State, b: Pick<State, 'place' | 'labels'> | null): boolean => a.place === b?.place && a.labels[0] === b.labels[0];

export class Walk {
  readonly items = new Map<string, Item>();
  /** Where the changes of each folder count from. */
  readonly points = new Map<string, Point>();
  #left: { folder: Folder; link: string | null; tries: number }[] | null = null; #order: string[] | null = null;
  /** How many of the order have been looked at by the filling. */
  passed = 0;
  get done(): boolean { return this.#left?.length === 0; }

  /** Goes on until everything is known or nobody wants to wait any more. */
  async go(api: Api, folders: Folders, rank: Rank, signal: AbortSignal, enough: () => boolean = () => false): Promise<boolean> {
    this.#left ??= (await folders.now(rank, signal)).map((folder) => ({ folder, link: null, tries: 0 }));
    const some = [...this.#left], over = new Set<(typeof some)[number]>();
    try {
      await pool(some, AT_ONCE, async (one) => {
        while (!enough()) {
          let page: Delta;
          try { page = await api.ask<Delta>({ path: deltaOf(one.folder.id), query: FIRST, page: PAGE, most: 16 * 1024 * 1024, ...(one.link === null ? {} : { link: one.link }) }, rank, signal); }
          catch (error) {
            // The folder went away in this moment, or Microsoft wants to begin with it once more.
            if (isGone(error)) { this.#empty(one.folder.id, folders); over.add(one); return; }
            if (isLost(error) && one.tries++ < 3) { this.#empty(one.folder.id, folders); one.link = null; continue; }
            throw error;
          }
          for (const mail of page.value ?? []) this.#take(mail, one.folder.id, folders);
          const next = page['@odata.nextLink'], end = page['@odata.deltaLink'];
          if (next) { one.link = api.linkTo(next); continue; }
          if (!end) throw new No('odd-answer', 'We could not read what Microsoft answered.', 'It is tried again by itself.', 502);
          this.points.set(one.folder.id, [api.linkTo(end), one.folder.role]); over.add(one);
          return;
        }
      });
    } finally { this.#left = this.#left.filter((one) => !over.has(one)); }
    return this.done;
  }
  /** What was listed of a folder does not count. When it went somewhere else, that one says so, or the changes do. */
  #empty(folder: string, folders: Folders): void { const its = folders.stateOf({ parentFolderId: folder }) ?? { place: 'archive', labels: [folder] }; for (const [id, item] of this.items) if (item.folder === undefined ? isSame(item.state, its) : item.folder === folder) this.items.delete(id); }
  /** A mail that went away while its folder was listed may lie in another one by now. That one says so, or the changes do. */
  #take(mail: Mail, folder: string, folders: Folders): void {
    const state = mail['@removed'] ? null : folders.stateOf(mail), there = this.items.get(mail.id);
    if (state) this.items.set(mail.id, { id: mail.id, at: timeOf(mail), state, told: false, folder: mail.parentFolderId });
    else if (there && (there.folder === undefined ? isSame(there.state, folders.stateOf({ parentFolderId: folder })) : there.folder === folder)) this.items.delete(mail.id);
  }

  /** What was told of a mail since then. So the list says the same as whoever has heard all of it. Gives back what takes that away again. */
  note(id: string, state: State | null, at: number, whole: boolean): () => void {
    const item = this.items.get(id);
    if (!state) this.items.delete(id); else this.items.set(id, { id, at: item?.at ?? at, state, told: !item || item.told || whole });
    return () => { if (item) this.items.set(id, item); else this.items.delete(id); };
  }
  /** What we did to a mail ourselves, when it is in the list already. */
  correct(id: string, state: State | null, folder?: string): void { const item = this.items.get(id); if (item && state) Object.assign(item, { state, folder }); }
  /** All of it, the newest first. What came to it later was told already, and does not stand in here. */
  get order(): readonly string[] { return this.#order ??= [...this.items.values()].sort((a, b) => (isBefore(a, b) ? -1 : 1)).map((one) => one.id); }
}
