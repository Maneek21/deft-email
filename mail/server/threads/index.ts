/** Lists, threads, and what a person does to them. */
import type { Message, Thread } from '../../shared/types.ts';
import { messageFor, wholeMessage } from '../content/index.ts';
import { notFound, type Deps, type Routes } from '../http.ts';
import { onTheirWay } from '../send/index.ts';
import { labelList, listName, listPage, rowFor, teamOf } from '../store/lists.ts';
import { mailboxOf } from '../store/names.ts';
import type { Person } from '../auth/access.ts';
import { act, undo } from './actions.ts';

export const routes = (deps: Deps): Routes<'threads'> => {
  const { store, access } = deps;
  return {
    threads({ who, in: { where, mailbox, label, group, cursor, limit } }) {
      const list = label ? labelList(label) : listName(where, who.person.id), team = teamOf(store, who.person);
      const found = listPage(store, { mailboxes: label ? [mailboxOf(label)] : mailbox ? [mailbox] : access.mailboxes(who), list, group, cursor, limit });
      return { threads: found.rows.map((row) => rowFor(row, who.person.id, team)), cursor: found.cursor, total: found.total, groups: where === 'inbox' && !label ? found.groups : null };
    },
    async thread({ who, params }) {
      const one = await wholeThread(deps, who.person, params.id);
      if (!one) throw notFound();
      return one;
    },
    /** What cannot be had whole right now is left out. The page asks for it when somebody opens it. */
    async threadsById({ who, in: { ids } }) { return { threads: (await Promise.all(ids.map((id) => wholeThread(deps, who.person, id).catch(() => null)))).filter((one) => one !== null) }; },
    act: ({ who, in: action, missing }) => act(deps, who, action, missing),
    undo: ({ who, params }) => undo(deps, who, params.id),
  };
};

/** A thread with its messages, the oldest first, and with our own that is still on its way. */
export async function wholeThread(deps: Deps, person: Person, id: string): Promise<Thread | null> {
  const { store } = deps, file = store.mail(mailboxOf(id));
  const messages: Message[] = await Promise.all(file.messages(id).map((one) => (one.whole ? messageFor(deps, one) : wholeMessage(deps, one.id))));
  // Read after the messages: fetching one whole changes the row.
  const row = file.row(id);
  return row && { ...rowFor(row, person.id, teamOf(store, person)), messages: [...messages, ...onTheirWay(deps, id)].sort((a, b) => a.at - b.at) };
}
