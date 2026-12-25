/**
 * What has changed, out of Google's history. https://developers.google.com/workspace/gmail/api/guides/sync: an id is good for a week or more, sometimes for hours only, and then the answer is 404.
 * A state is the number of the last entry that was dealt with. The history is worked off entry by entry, in its order. When there is more new mail than fits into one answer, the answer ends with an entry and says that there is
 * more. After the last entry the state is the number that the first page of this reading named: what comes in while it is read is told the next time, some of it twice, and that does no harm.
 * The history tells which mails changed, and how they stand is asked now: so nothing depends on the order of two answers.
 */
import type { Ref, RemoteChange } from '../provider.ts';
import { isGone, No, type Api } from './api.ts';
import { answers, getting, isFull, isHidden, several, stateOf, states, type Mail } from './mails.ts';

/** After so many new mails an answer ends. From so many changed ones on it is cheaper to list the labels than to ask for each. */
const NEW = 100, MANY = 250;
/** A change of nothing but these is none for us. */
const SILENT = /^(IMPORTANT|CATEGORY_[A-Z]+)$/;

type Told = { message: Mail; labelIds?: string[] };
type Entry = { id: string; messagesAdded?: Told[]; messagesDeleted?: Told[]; labelsAdded?: Told[]; labelsRemoved?: Told[] };
type Page = { history?: Entry[]; nextPageToken?: string; historyId: string };
/** What one entry means for us: mail that is new, or was a draft and is one no more; mail that is gone; mail that stands otherwise. */
type Step = { id: string; fresh: string[]; gone: string[]; touched: string[] };
const stepOf = ({ id, messagesAdded = [], messagesDeleted = [], labelsAdded = [], labelsRemoved = [] }: Entry): Step => ({
  // A draft that is being written makes a new mail with every pause. When Google says that it is one now, nobody has to ask. When it is sent one day, a later entry says so.
  id, fresh: [...messagesAdded.flatMap(({ message }) => (isHidden(message.labelIds ?? []) ? [] : [message.id])), ...labelsRemoved.flatMap(({ message, labelIds = [] }) => (isHidden(labelIds) ? [message.id] : []))],
  gone: messagesDeleted.map(({ message }) => message.id), touched: [...labelsAdded, ...labelsRemoved].flatMap(({ message, labelIds = [] }) => (!labelIds.length || labelIds.some((label) => !SILENT.test(label)) ? [message.id] : [])),
});

export const now = async (api: Api, signal: AbortSignal): Promise<string> => (await api.ask<{ historyId: string }>({ is: 'profile', path: 'profile' }, 'news', signal)).historyId;

export async function changes(api: Api, state: string | null, signal: AbortSignal): Promise<{ changes: RemoteChange[]; state: string; more: boolean; lost: boolean; later: Ref[] }> {
  const start = async (lost: boolean) => ({ changes: [], state: await now(api, signal), more: false, lost, later: [] });
  if (state === null) return start(false);
  // An older server wrote a count behind the number. What it had counted is told once more.
  const [, from] = /^(\d{1,20})(?:\/\d{1,9})?$/.exec(state) ?? [];
  if (!from) return start(true);

  let steps: Step[] = [], named: string | null = null, over = false;
  const fresh = new Set<string>();
  for (let pageToken: string | undefined; !over && fresh.size < NEW;) {
    let page: Page;
    try { page = await api.ask<Page>({ is: 'history', path: 'history', query: { startHistoryId: from, maxResults: 500, pageToken }, most: 16 * 1024 * 1024 }, 'news', signal); }
    catch (error) { if (isGone(error)) return start(true); throw error; }
    named ??= page.historyId;
    const entries = page.history ?? [];
    let at = 0;
    for (; at < entries.length && fresh.size < NEW; at++) { const step = stepOf(entries[at]!); steps.push(step); for (const id of step.fresh) fresh.add(id); }
    over = at === entries.length && !page.nextPageToken;
    pageToken = page.nextPageToken;
  }

  // An answer ends with an entry, so at least the first one with new mail is worked off, however large it is.
  const wanted = [...fresh], first = new Set(steps.find((step) => step.fresh.length)?.fresh).size;
  const { messages, done, later, broke } = await several(api, wanted, 'news', signal, (count, bytes) => isFull(bytes) && count >= first), dealt = new Set(wanted.slice(0, done)), end = steps.findIndex((step) => step.fresh.some((id) => !dealt.has(id)));
  if (end === 0) throw broke;
  if (end > 0) { steps = steps.slice(0, end); over = false; }

  const gone = new Set(steps.flatMap((step) => step.gone)), asked = new Set([...messages.map((one) => one.ref), ...later]), found: RemoteChange[] = messages.map((message) => ({ is: 'new', message }));
  // Whoever was new here and is gone by now was never told about, and is passed over.
  const standing = await standingOf(api, [...new Set(steps.flatMap((step) => step.touched))].filter((id) => !gone.has(id) && !asked.has(id)), dealt.size > later.length, signal);
  for (const [id, labels] of standing.known) found.push(labels && !isHidden(labels) ? { is: 'changed', ref: id, ...stateOf(labels) } : { is: 'gone', ref: id });
  for (const id of gone) found.push({ is: 'gone', ref: id });
  return { changes: found, state: over ? named! : steps.at(-1)!.id, more: !over, lost: false, later: [...later, ...standing.later].filter((id) => !gone.has(id)) };
}

/** The labels of these mails as they are now. Null: it is not there any more. `heard`: Google has answered about other mail a moment ago. */
async function standingOf(api: Api, ids: string[], heard: boolean, signal: AbortSignal): Promise<{ known: [string, string[] | null][]; later: string[] }> {
  let alone = ids;
  const known: [string, string[] | null][] = [], later: string[] = [];
  if (ids.length > MANY) {
    const all = await states(api, 'news', signal);
    // Without any label it can be in the archive, a draft, or gone. That is asked.
    for (const id of ids) { const labels = all.get(id); if (labels !== undefined) known.push([id, labels]); }
    alone = ids.filter((id) => !all.has(id));
  }
  const said = await api.many<Mail>(alone.map((id) => getting(id, 'minimal')), 'news', signal);
  let no: No | undefined;
  said.forEach((one, i) => { if (!(one instanceof No)) known.push([alone[i]!, one.labelIds ?? []]); else if (isGone(one)) known.push([alone[i]!, null]); else { no = one; later.push(alone[i]!); } });
  // Nothing was answered about any mail: that is Google, and not these ones.
  if (no && !heard && later.length === alone.length && !await answers(api, later, 'news', signal)) throw no;
  return { known, later };
}
