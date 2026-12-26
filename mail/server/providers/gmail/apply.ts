/**
 * Changing mails: marks, labels and places. Only the mails that are named, never their thread. Doing it twice is harmless.
 * https://developers.google.com/workspace/gmail/api/guides/labels: INBOX, SPAM, UNREAD and STARRED can be put on and taken off, SENT stays with our own mail for good. The bin has its own calls.
 */
import type { Change, ChangeResult, Ref } from '../provider.ts';
import { Gone } from '../imap/words.ts';
import { isGone, No, type Api, type Call } from './api.ts';
import { getting, isId, list, stateOf, type Mail } from './mails.ts';
import { UNITS } from './meter.ts';

/** One call for each mail gives a sure answer for each. From so many on, one call for all of them costs less, and then it is looked which of them are there. */
const FEW = UNITS.batchModify / UNITS.modify, MOST = 1000;

export async function apply(api: Api, refs: Ref[], change: Change, signal: AbortSignal): Promise<ChangeResult[]> {
  const { place, unread, starred, addLabels = [], removeLabels = [] } = change, no = new Map<Ref, string>(), all = [...new Set(refs)];
  const add = [...addLabels, ...(unread ? ['UNREAD'] : []), ...(starred ? ['STARRED'] : []), ...(place === 'inbox' ? ['INBOX'] : place === 'spam' ? ['SPAM'] : [])];
  const remove = [...removeLabels, ...(unread === false ? ['UNREAD'] : []), ...(starred === false ? ['STARRED'] : []), ...(place && place !== 'inbox' && place !== 'bin' ? ['INBOX'] : []), ...(place && place !== 'spam' && place !== 'bin' ? ['SPAM'] : [])].filter((one) => !add.includes(one));
  const left = () => all.filter((ref) => !no.has(ref)), binned = new Set<Ref>(), /** Where Google says it lies now. */ lies = new Map<Ref, ReturnType<typeof stateOf>['place']>(), look = (ref: Ref, { labelIds = [] }: Mail) => { lies.set(ref, stateOf(labelIds).place); if (labelIds.includes('TRASH')) binned.add(ref); };
  /** The same call for each of them. A no is the answer of this one mail. */
  const each = async (some: Ref[], call: (ref: string) => Call, done: (ref: Ref, mail: Mail) => void = () => {}) => {
    const answers = await api.many<Mail>(some.map((ref) => call(encodeURIComponent(ref))), 'person', signal);
    answers.forEach((answer, i) => { if (!(answer instanceof No)) done(some[i]!, answer); else if (answer.status < 500) no.set(some[i]!, isGone(answer) ? new Gone().text : answer.text); else throw answer; });
  };
  for (const ref of all) if (!isId(ref)) no.set(ref, new Gone().text);

  if (add.length || remove.length) {
    const json = { ...(add.length ? { addLabelIds: add } : {}), ...(remove.length ? { removeLabelIds: remove } : {}) };
    const alone = (some: Ref[]) => each(some, (ref) => ({ is: 'modify', method: 'POST', path: `messages/${ref}/modify`, json }), look);
    const some = left();
    if (some.length <= FEW) await alone(some);
    else {
      for (let at = 0; at < some.length; at += MOST) {
        const ids = some.slice(at, at + MOST);
        try { await api.ask({ is: 'batchModify', method: 'POST', path: 'messages/batchModify', json: { ids, ...json } }, 'person', signal); }
        // Refused for all of them, perhaps because of one: each is asked alone.
        catch (error) { if (!(error instanceof No) || error.status >= 500) throw error; await alone(ids); }
      }
      // That call says nothing about any mail: not that one is not there, and not that our own lies in Sent now.
      const { found, rest } = await among(api, left(), {}, signal), asked = await eachOf(api, rest, signal);
      for (const ref of rest) { const mail = asked.get(ref); if (mail) look(ref, mail); else no.set(ref, new Gone().text); }
      if (place === 'archive' || place === 'sent') {
        const sent = await among(api, [...found], { labelIds: 'SENT' }, signal), others = sent.over ? new Map<Ref, Mail>() : await eachOf(api, sent.rest, signal);
        for (const ref of found) { const mail = others.get(ref); if (mail) look(ref, mail); else lies.set(ref, sent.found.has(ref) ? 'sent' : 'archive'); }
      }
      if (place && place !== 'bin') for (const ref of await list(api, { labelIds: 'TRASH' }, 'person', signal)) binned.add(ref);
    }
  }
  if (place === 'bin') await each(left(), (ref) => ({ is: 'trash', method: 'POST', path: `messages/${ref}/trash` }), look);
  else if (place) await each(left().filter((ref) => binned.has(ref)), (ref) => ({ is: 'untrash', method: 'POST', path: `messages/${ref}/untrash` }), look);
  return refs.map((ref) => { const at = lies.get(ref); return { ref, newRef: null, ok: !no.has(ref), text: no.get(ref) ?? null, ...(place && at && at !== place && !no.has(ref) ? { place: at } : {}) }; });
}

/** Which of them stand in a list, that of all mail or of one label. People mostly work with new mail, so the first pages have it. It ends when going on would cost more than asking for each of the `rest`. `over`: that was the whole list. */
async function among(api: Api, refs: Ref[], query: { labelIds?: string }, signal: AbortSignal): Promise<{ found: Set<Ref>; rest: Ref[]; over: boolean }> {
  const missing = new Set(refs), found = new Set<Ref>();
  let used = 0, pageToken: string | undefined;
  do {
    const page = await api.ask<{ messages?: { id: string }[]; nextPageToken?: string }>({ is: 'list', path: 'messages', query: { ...query, includeSpamTrash: true, maxResults: 500, pageToken } }, 'person', signal);
    for (const { id } of page.messages ?? []) if (missing.delete(id)) found.add(id);
    used += UNITS.list; pageToken = page.nextPageToken;
  } while (pageToken && missing.size && used + UNITS.list < missing.size * UNITS.minimal);
  return { found, rest: [...missing], over: !pageToken };
}
/** How each of them stands now. One that is not there is left out. */
async function eachOf(api: Api, refs: Ref[], signal: AbortSignal): Promise<Map<Ref, Mail>> {
  const answers = await api.many<Mail>(refs.map((ref) => getting(ref, 'minimal')), 'person', signal), mails = new Map<Ref, Mail>();
  answers.forEach((answer, i) => { if (!(answer instanceof No)) mails.set(refs[i]!, answer); else if (!isGone(answer)) throw answer; });
  return mails;
}
