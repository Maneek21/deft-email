/**
 * What has changed, out of Google's history. https://developers.google.com/workspace/gmail/api/guides/sync: an id is good for a week or more, sometimes for hours only, and then the answer is 404.
 * A state is the history id from which on nothing was told yet. When there is more new mail than fits into one answer, it also says how many of the new ones were told: `<id>/<count>`.
 * The history is always read to its end first, and only then the new state is its last id. It tells which mails changed, and how they stand is asked now: so nothing depends on the order of two answers.
 */
import type { RemoteChange } from '../provider.ts';
import { isGone, No, type Api } from './api.ts';
import { getting, isHidden, several, stateOf, states, type Mail } from './mails.ts';

/** So many new mails in one answer. From so many changed ones on it is cheaper to list the labels than to ask for each. */
const NEW = 100, MANY = 250;
/** A change of nothing but these is none for us. */
const SILENT = /^(IMPORTANT|CATEGORY_[A-Z]+)$/;

type Told = { message: Mail; labelIds?: string[] };
type Page = { history?: { messagesAdded?: Told[]; messagesDeleted?: Told[]; labelsAdded?: Told[]; labelsRemoved?: Told[] }[]; nextPageToken?: string; historyId: string };

export const now = async (api: Api, signal: AbortSignal): Promise<string> => (await api.ask<{ historyId: string }>({ is: 'profile', path: 'profile' }, 'news', signal)).historyId;

export async function changes(api: Api, state: string | null, signal: AbortSignal): Promise<{ changes: RemoteChange[]; state: string; more: boolean; lost: boolean }> {
  const start = async (lost: boolean) => ({ changes: [], state: await now(api, signal), more: false, lost });
  if (state === null) return start(false);
  const [, from, told = '0'] = /^(\d{1,20})(?:\/(\d{1,9}))?$/.exec(state) ?? [];
  if (!from) return start(true);

  const added = new Set<string>(), gone = new Set<string>(), touched = new Set<string>(), sent = new Set<string>();
  let newest = from;
  for (let pageToken: string | undefined; ;) {
    let page: Page;
    try { page = await api.ask<Page>({ is: 'history', path: 'history', query: { startHistoryId: from, maxResults: 500, pageToken }, most: 16 * 1024 * 1024 }, 'news', signal); }
    catch (error) { if (isGone(error)) return start(true); throw error; }
    for (const one of page.history ?? []) {
      // A draft that is being written makes a new mail with every pause. When Google says that it is one, nobody has to ask.
      for (const { message } of one.messagesAdded ?? []) if (!isHidden(message.labelIds ?? [])) added.add(message.id);
      for (const { message } of one.messagesDeleted ?? []) gone.add(message.id);
      for (const { message, labelIds = [] } of [...one.labelsAdded ?? [], ...one.labelsRemoved ?? []]) if (!labelIds.length || labelIds.some((label) => !SILENT.test(label))) touched.add(message.id);
      for (const { message, labelIds = [] } of one.labelsRemoved ?? []) if (isHidden(labelIds)) sent.add(message.id);
    }
    newest = page.historyId;
    if (!page.nextPageToken) break;
    pageToken = page.nextPageToken;
  }
  // What was a draft and is one no more is new to us. It stands at the end, so that the count of those before stays true.
  const all = [...added, ...[...sent].filter((id) => !added.has(id))], at = Number(told), some = all.slice(at, at + NEW), wanted = some.filter((id) => !gone.has(id));
  const { messages, done } = await several(api, wanted, 'news', signal, () => false), found: RemoteChange[] = messages.map((message) => ({ is: 'new', message }));
  if (done < wanted.length) return { changes: found, state: `${from}/${all.indexOf(wanted[done - 1]!) + 1}`, more: true, lost: false };
  if (at + NEW < all.length) return { changes: found, state: `${from}/${at + NEW}`, more: true, lost: false };

  const here = new Set(messages.map((one) => one.ref)), changed = [...touched].filter((id) => !gone.has(id) && !here.has(id));
  // Whoever was new here and is gone by now was never told about, and is passed over.
  for (const [id, labels] of await standing(api, changed, signal)) found.push(labels && !isHidden(labels) ? { is: 'changed', ref: id, ...stateOf(labels) } : { is: 'gone', ref: id });
  for (const id of gone) found.push({ is: 'gone', ref: id });
  return { changes: found, state: newest, more: false, lost: false };
}

/** The labels of these mails as they are now. Null: it is not there any more. */
async function standing(api: Api, ids: string[], signal: AbortSignal): Promise<[string, string[] | null][]> {
  if (!ids.length) return [];
  let alone = ids, known: [string, string[] | null][] = [];
  if (ids.length > MANY) {
    const all = await states(api, 'news', signal);
    // Without any label it can be in the archive, a draft, or gone. That is asked.
    known = ids.flatMap((id): [string, string[]][] => { const labels = all.get(id); return labels ? [[id, labels]] : []; });
    alone = ids.filter((id) => !all.has(id));
  }
  const answers = await api.many<Mail>(alone.map((id) => getting(id, 'minimal')), 'news', signal);
  return [...known, ...answers.flatMap((one, i): [string, string[] | null][] => {
    if (!(one instanceof No)) return [[alone[i]!, one.labelIds ?? []]];
    if (one.status === 404) return [[alone[i]!, null]];
    throw one;
  })];
}
