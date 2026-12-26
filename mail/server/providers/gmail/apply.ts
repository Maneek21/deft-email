/**
 * Changing mails: marks, labels and places. Only the mails that are named, never their thread. Doing it twice is harmless.
 * https://developers.google.com/workspace/gmail/api/guides/labels: INBOX, SPAM, UNREAD and STARRED can be put on and taken off, SENT stays with our own mail for good. The bin has its own calls.
 */
import type { Change, ChangeResult, Ref } from '../provider.ts';
import { Gone } from '../imap/words.ts';
import { isGone, No, type Api, type Call } from './api.ts';
import { getting, isId, list, type Mail } from './mails.ts';
import { UNITS } from './meter.ts';

/** One call for each mail gives a sure answer for each. From so many on, one call for all of them costs less, and then it is looked which of them are there. */
const FEW = UNITS.batchModify / UNITS.modify, MOST = 1000;

export async function apply(api: Api, refs: Ref[], change: Change, signal: AbortSignal): Promise<ChangeResult[]> {
  const { place, unread, starred, addLabels = [], removeLabels = [] } = change, no = new Map<Ref, string>(), all = [...new Set(refs)];
  const add = [...addLabels, ...(unread ? ['UNREAD'] : []), ...(starred ? ['STARRED'] : []), ...(place === 'inbox' ? ['INBOX'] : place === 'spam' ? ['SPAM'] : [])];
  const remove = [...removeLabels, ...(unread === false ? ['UNREAD'] : []), ...(starred === false ? ['STARRED'] : []), ...(place && place !== 'inbox' && place !== 'bin' ? ['INBOX'] : []), ...(place && place !== 'spam' && place !== 'bin' ? ['SPAM'] : [])].filter((one) => !add.includes(one));
  const left = () => all.filter((ref) => !no.has(ref)), binned = new Set<Ref>();
  /** The same call for each of them. A no is the answer of this one mail. */
  const each = async (some: Ref[], call: (ref: string) => Call, done: (ref: Ref, mail: Mail) => void = () => {}) => {
    const answers = await api.many<Mail>(some.map((ref) => call(encodeURIComponent(ref))), 'person', signal);
    answers.forEach((answer, i) => { if (!(answer instanceof No)) done(some[i]!, answer); else if (answer.status < 500) no.set(some[i]!, isGone(answer) ? new Gone().text : answer.text); else throw answer; });
  };
  for (const ref of all) if (!isId(ref)) no.set(ref, new Gone().text);

  if (add.length || remove.length) {
    const json = { ...(add.length ? { addLabelIds: add } : {}), ...(remove.length ? { removeLabelIds: remove } : {}) }, noteBin = (ref: Ref, { labelIds = [] }: Mail) => { if (labelIds.includes('TRASH')) binned.add(ref); };
    const alone = (some: Ref[]) => each(some, (ref) => ({ is: 'modify', method: 'POST', path: `messages/${ref}/modify`, json }), noteBin);
    const some = left();
    if (some.length <= FEW) await alone(some);
    else {
      for (let at = 0; at < some.length; at += MOST) {
        const ids = some.slice(at, at + MOST);
        try { await api.ask({ is: 'batchModify', method: 'POST', path: 'messages/batchModify', json: { ids, ...json } }, 'person', signal); }
        // Refused for all of them, perhaps because of one: each is asked alone.
        catch (error) { if (!(error instanceof No) || error.status >= 500) throw error; await alone(ids); }
      }
      // That call says nothing about mail that is not there.
      const there = await whichAreThere(api, left(), signal);
      for (const ref of left()) if (!there.has(ref)) no.set(ref, new Gone().text);
      if (place && place !== 'bin') for (const ref of await list(api, { labelIds: 'TRASH' }, 'person', signal)) binned.add(ref);
    }
  }
  if (place === 'bin') await each(left(), (ref) => ({ is: 'trash', method: 'POST', path: `messages/${ref}/trash` }));
  else if (place) await each(left().filter((ref) => binned.has(ref)), (ref) => ({ is: 'untrash', method: 'POST', path: `messages/${ref}/untrash` }));
  return refs.map((ref) => ({ ref, newRef: null, ok: !no.has(ref), text: no.get(ref) ?? null }));
}

/** People mostly work with new mail, so the first pages of the list have it. When going on would cost more than asking for each of the others, those are asked for. */
async function whichAreThere(api: Api, refs: Ref[], signal: AbortSignal): Promise<Set<Ref>> {
  const missing = new Set(refs), there = new Set<Ref>();
  let used = 0, pageToken: string | undefined;
  do {
    const page = await api.ask<{ messages?: { id: string }[]; nextPageToken?: string }>({ is: 'list', path: 'messages', query: { includeSpamTrash: true, maxResults: 500, pageToken } }, 'person', signal);
    for (const { id } of page.messages ?? []) if (missing.delete(id)) there.add(id);
    used += UNITS.list; pageToken = page.nextPageToken;
  } while (pageToken && missing.size && used + UNITS.list < missing.size * UNITS.minimal);
  const some = [...missing], answers = await api.many<Mail>(some.map((ref) => getting(ref, 'minimal')), 'person', signal);
  answers.forEach((answer, i) => { if (!(answer instanceof No)) there.add(some[i]!); else if (!isGone(answer)) throw answer; });
  return there;
}
