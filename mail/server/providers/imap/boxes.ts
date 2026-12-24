/** The folders of a mailbox and what each one means to us. */
import type { ImapFlow, ListResponse, StatusObject } from 'imapflow';
import { specialUse } from 'imapflow/lib/special-use.js';
import type { Place } from '../../../shared/types.ts';
import type { Ref } from '../provider.ts';
import { sure } from './lines.ts';
import { refusal } from './load.ts';
import { Gone, Trouble } from './words.ts';

/** `all` is Gmail's All Mail. `folder` is one the person made. */
export type Role = 'inbox' | 'sent' | 'archive' | 'spam' | 'bin' | 'drafts' | 'all' | 'folder';
export type Box = { path: string; role: Role; name: string; status?: { messages: number; uidNext: number; validity: string; modseq: string; unseen: number } };
export type Boxes = { gmail: boolean; list: Box[]; /** Those whose messages we show. */ shown: Box[]; /** Whether a name is one of the mailbox itself, or a new folder with it would become one. */ belongs(name: string): boolean };

const ROLES: Record<string, Role> = { '\\Inbox': 'inbox', '\\Sent': 'sent', '\\Archive': 'archive', '\\Junk': 'spam', '\\Trash': 'bin', '\\Drafts': 'drafts', '\\All': 'all' };
export const isGmail = (line: ImapFlow) => line.capabilities.has('X-GM-EXT-1');

/**
 * Reads the folders. The library finds the special ones by what the server says and, where it says nothing, by their usual names in many languages. Gmail always says it, so there a name is only a label.
 * `status`: with the numbers of those we show. Gmail counts every label for them, so it is asked only about ours; another server that can say them with the names does so in one answer.
 */
export async function readBoxes(line: ImapFlow, status = false): Promise<Boxes> {
  const gmail = isGmail(line), open = line.mailbox ? line.mailbox.path : null;
  const query = { messages: true, uidNext: true, uidValidity: true, unseen: true, ...(line.capabilities.has('CONDSTORE') ? { highestModseq: true } : {}) }, together = status && !gmail && line.capabilities.has('LIST-STATUS');
  const all = await line.list(together ? { statusQuery: query } : {}), use = (one: ListResponse) => (gmail && one.specialUseSource !== 'extension' ? '' : one.specialUse ?? '');
  // Folders of other people and shared ones are not this mailbox.
  const foreign = [line.namespaces?.other, line.namespaces?.shared].flatMap((one) => one || []).map((one) => one.prefix).filter(Boolean);
  const list = all.filter((one) => !one.flags.has('\\Noselect') && !one.flags.has('\\NonExistent') && !foreign.some((prefix) => one.path.startsWith(prefix))).map((one): Box => ({
    path: one.path, role: one.path.toUpperCase() === 'INBOX' ? 'inbox' : ROLES[use(one)] ?? 'folder', name: nameOf(line, one),
    // The numbers of the folder that is open on this line can be old ones, so they are left out.
    ...(one.path !== open ? numbers(one.status) : {}),
  }));
  // Folders that only show mail from others again (\Flagged, \Important, and \All outside Gmail) would double everything.
  const views = new Set(all.filter((one) => use(one) === '\\Flagged' || one.flags.has('\\Important') || (!gmail && use(one) === '\\All')).map((one) => one.path));
  const order: Role[] = ['inbox', 'all', 'sent', 'archive', 'folder', 'spam', 'bin'];
  const shown = list.filter((one) => !views.has(one.path) && (gmail ? ['all', 'spam', 'bin'] : order).includes(one.role)).sort((a, b) => order.indexOf(a.role) - order.indexOf(b.role));
  if (gmail && !shown.some((one) => one.role === 'all')) throw new Trouble('no-all-mail', 'Gmail does not show us the folder “All Mail”.', 'In Gmail, open Settings, then Labels, and tick “Show in IMAP” for All Mail.');
  // A folder that does not say its numbers is opened and looked at.
  if (status && !together) for (const box of shown) if (box.path !== open) Object.assign(box, numbers(await sure(line, () => line.status(box.path, query)).catch((error) => { if ((error as { code?: string }).code !== 'NotFound') refusal(error); return undefined; })));
  // Where the server does not say which folder is meant for something, its name does. So a new folder with such a name would become it.
  const own = new Set(all.filter((one) => use(one) || views.has(one.path) || one.path.toUpperCase() === 'INBOX').map((one) => nameOf(line, one).toLowerCase())), said = new Set(all.filter((one) => one.specialUseSource === 'extension').map((one) => one.specialUse));
  const belongs = (name: string) => { const { flag } = specialUse(false, { flags: new Set(), name: name.split('/').at(-1)! }); return own.has(name.toLowerCase()) || (!gmail && !!flag && !said.has(flag)); };
  return { gmail, list: list.filter((one) => !views.has(one.path)), shown, belongs };
}
const numbers = (one: StatusObject | undefined): Pick<Box, 'status'> => one?.uidValidity === undefined ? {} : { status: { messages: one.messages ?? 0, uidNext: one.uidNext ?? 0, validity: String(one.uidValidity), modseq: String(one.highestModseq ?? ''), unseen: one.unseen ?? 0 } };

/** The name a person knows: parts joined with a slash, without the prefix some servers put before everything. */
function nameOf(line: ImapFlow, one: ListResponse): string {
  const prefix = line.namespace?.prefix ?? '';
  const path = prefix && one.path.startsWith(prefix) && one.path !== prefix ? one.path.slice(prefix.length) : one.path;
  return one.delimiter ? path.split(one.delimiter).join('/') : path;
}

const NEW: Partial<Record<Role, string>> = { archive: 'Archive', spam: 'Junk', bin: 'Trash', sent: 'Sent', drafts: 'Drafts' };
/** The folder with this meaning. A server that has none gets one. */
export async function boxFor(line: ImapFlow, boxes: Boxes, role: Role): Promise<Box> {
  const there = boxes.list.find((one) => one.role === role);
  if (there) return there;
  if (!NEW[role]) throw new Trouble('no-folder', 'Your mail server does not have this folder.', 'Look at your folders on the site of your mail provider.');
  const { path } = await line.mailboxCreate([NEW[role]]), made: Box = { path, role, name: NEW[role] };
  const same = boxes.list.find((one) => one.path === path);
  if (same) Object.assign(same, { role }); else boxes.list.push(made);
  if (!boxes.gmail && role !== 'drafts' && !same) boxes.shown.push(made);
  return same ?? made;
}

export type State = { place: Place; labels: string[]; unread: boolean; starred: boolean };
const PLACES: Record<Role, Place> = { inbox: 'inbox', sent: 'sent', archive: 'archive', spam: 'spam', bin: 'bin', folder: 'archive', all: 'archive', drafts: 'archive' };
/** Where a message is and how it looks, or null when it is not ours to show: marked as deleted, or a draft. */
export function stateOf(boxes: Boxes, box: Box, flags: Set<string>, gmailLabels?: Set<string>): State | null {
  if (flags.has('\\Deleted')) return null;
  const mine = [...gmailLabels ?? []];
  const has = (name: string) => mine.some((one) => one.toLowerCase() === name);
  if (boxes.gmail && (has('\\draft') || has('\\drafts'))) return null;
  return {
    place: box.role === 'all' ? (has('\\inbox') ? 'inbox' : has('\\sent') ? 'sent' : 'archive') : PLACES[box.role],
    labels: boxes.gmail ? mine.filter((one) => !one.startsWith('\\')).sort() : box.role === 'folder' ? [box.path] : [],
    unread: !flags.has('\\Seen'), starred: flags.has('\\Flagged'),
  };
}

export type Where = { path: string; validity: string; uid: number };
export const refOf = (path: string, validity: string, uid: number): Ref => `${validity}:${uid}:${path}`;
export function readRef(ref: Ref): Where {
  const [, validity, uid, path] = /^(\d{1,20}):([1-9]\d{0,9}):(.+)$/s.exec(ref) ?? [];
  if (!path) throw new Gone();
  return { path, validity: validity!, uid: Number(uid) };
}
