/**
 * Changing mails: read, the flag, and the folder. Only the mails that are named. Doing it twice is harmless.
 * https://learn.microsoft.com/en-us/graph/api/message-update and https://learn.microsoft.com/en-us/graph/api/message-move. A mail keeps its name when it is moved.
 */
import type { Place } from '../../../shared/types.ts';
import { Gone, Trouble } from '../imap/words.ts';
import type { Change, ChangeResult, Ref } from '../provider.ts';
import { isGone, isTrouble, No, part, pool, type Api } from './api.ts';
import type { Folder, Folders } from './folders.ts';
import { AT_ONCE, isId, marks, MARKS, type Mail } from './mails.ts';

/** So often a mail is looked at and moved again, when nobody said what became of it. */
const TRIES = 3;

/** `did`: hears how each mail stands after it. */
export async function apply(api: Api, folders: Folders, refs: Ref[], change: Change, signal: AbortSignal, did: (mail: Mail) => void = () => {}): Promise<ChangeResult[]> {
  const { place, unread, starred, addLabels = [], removeLabels = [] } = change, all = [...new Set(refs)], done = new Map<Ref, ChangeResult>(), folder = addLabels.at(-1);
  const patch = { ...(unread === undefined ? {} : { isRead: !unread }), ...(starred === undefined ? {} : { flag: { flagStatus: starred ? 'flagged' : 'notFlagged' } }) };
  // Somebody may have thrown the folder away in Outlook a moment ago, and mail that is put into it would lie in the bin.
  await (folder === undefined ? folders.known('person', signal) : folders.now('person', signal));
  /** Where a mail must go, or null when it can stay. A mail that lies in a folder is out of the inbox already. */
  const goal = async (now: Folder | undefined): Promise<Folder | null> => {
    const leaves = now?.role === 'folder' && removeLabels.includes(now.id), to = async (role: Parameters<Folders['forRole']>[0]) => { const there = await folders.forRole(role, signal); return there.id === now?.id ? null : there; };
    if (place === 'bin' || place === 'spam') return now?.role === place ? null : to(place);
    if (folder !== undefined) {
      const there = folders.of(folder);
      // One that was thrown away takes no mail with it.
      if (there?.role !== 'folder') throw new Trouble('no-folder', 'This folder is not there any more.', 'Choose another folder.');
      return there.id === now?.id ? null : there;
    }
    if (place === 'inbox' || place === 'sent') return to(place);
    if (place === 'archive') return now?.role === 'folder' && !leaves ? null : to('archive');
    return leaves ? to('inbox') : null;
  };
  const moves = place !== undefined || addLabels.length > 0 || removeLabels.length > 0;
  const one = async (ref: Ref): Promise<void> => {
    if (!isId(ref)) throw new Gone();
    const path = `messages/${part(ref)}`;
    let mail: Mail | null = Object.keys(patch).length ? await api.ask<Mail>({ method: 'PATCH', path, query: { $select: MARKS }, json: patch }, 'person', signal) : null;
    // Deleted for good it can still be had by its name for some weeks. For a person it is gone.
    if (mail && !folders.stateOf(mail)) { if (!folders.of(mail.parentFolderId)) await folders.now('person', signal); if (!folders.stateOf(mail)) throw new Gone(); }
    if (moves) for (let tries = 1; ; tries++) {
      // Where it lies decides whether it has to go at all, and says after a lost answer whether it went.
      if (mail?.parentFolderId === undefined) mail = await marks(api, ref, 'person', signal);
      if (!folders.of(mail.parentFolderId)) await folders.now('person', signal);
      if (!folders.stateOf(mail)) throw new Gone();
      const there = await goal(folders.of(mail.parentFolderId));
      if (!there) break;
      try { mail = await api.ask<Mail>({ method: 'POST', path: `${path}/move`, json: { destinationId: there.id }, single: true }, 'person', signal); break; }
      catch (error) { if (tries >= TRIES || !isTrouble(error) || signal.aborted) throw error; mail = null; }
    }
    if (mail) did(mail);
    // One that lies in a folder of its own stays there when it is archived, or taken out of another one. Whoever asked thinks that it lies elsewhere now, so they hear it with the answer: nothing has changed that a later look could tell.
    const lies = moves && mail ? folders.stateOf(mail) : null, asked = place ? { place, labels: [] } : folder === undefined ? { place: 'inbox', labels: [] } : { place: 'archive', labels: [folder] };
    const other = lies && (lies.place !== asked.place || lies.labels[0] !== asked.labels[0]) ? { place: lies.place as Exclude<Place, 'snoozed'>, labels: lies.labels } : {};
    done.set(ref, { ref, newRef: mail && mail.id !== ref && isId(mail.id) ? mail.id : null, ok: true, text: null, ...other });
  };
  await pool(all, AT_ONCE + 1, async (ref) => {
    try { await one(ref); }
    catch (error) {
      // A no is the answer of this one mail. Everything else says that nobody could be asked, and then the same call comes again.
      if (error instanceof No && error.status < 500) { done.set(ref, { ref, newRef: null, ok: false, text: isGone(error) ? new Gone().text : error.text }); return; }
      if (error instanceof Gone || (error instanceof Trouble && error.code === 'no-folder')) { done.set(ref, { ref, newRef: null, ok: false, text: error.text }); return; }
      throw error;
    }
  });
  return refs.map((ref) => done.get(ref)!);
}
