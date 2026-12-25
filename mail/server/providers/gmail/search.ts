/**
 * Search in all of the mailbox, in the words of Gmail: https://support.google.com/mail/answer/7190, and for times https://developers.google.com/workspace/gmail/api/guides/filtering, where a day alone means midnight
 * in California and a number of seconds is exact. What a person types is read by the same reader as in the search here (server/search/query.ts), so the two never understand it in two ways.
 */
import { readQuery, type Term } from '../../search/query.ts';
import type { Ref } from '../provider.ts';
import type { Api } from './api.ts';
import { list } from './mails.ts';

type Label = { id: string; name: string; type?: string };
const PLACES = { inbox: 'in:inbox', archive: 'in:archive', sent: 'in:sent', spam: 'in:spam', bin: 'in:trash', anywhere: '', snoozed: '' } as const;
const quote = (text: string, exact: boolean) => { const clean = text.replace(/"/g, ' ').trim(); return exact || /[^\p{L}\p{N}@._+-]/u.test(clean) ? `"${clean}"` : clean; };

/** Null: nothing can be found. A label goes by its id beside the words, because its name can hold anything. `not`: labels that must not be on it, which only the words can say. */
function inGmail(terms: Term[], labels: Label[]): { q: string; labelIds: string[] } | null {
  const words: string[] = [], labelIds: string[] = [];
  for (const one of terms) {
    const add = (text: string) => { if (text) words.push(`${one.not ? '-' : ''}${text}`); };
    switch (one.is) {
      case 'words': add(quote(one.text, one.exact)); break;
      case 'from': case 'to': case 'cc': case 'subject': add(`${one.is}:${quote(one.text, one.exact)}`); break;
      case 'file': add('has:attachment'); break;
      case 'unread': add(one.on ? 'is:unread' : 'is:read'); break;
      case 'starred': add('is:starred'); break;
      // Snoozed is a word of ours: at Gmail such a mail lies in the inbox or in the archive, and only the search here knows it.
      case 'place': add(PLACES[one.place]); break;
      case 'before': case 'after': add(`${one.is}:${Math.floor(one.at / 1000)}`); break;
      case 'label': {
        const low = one.name.toLowerCase(), label = labels.find((it) => it.name.toLowerCase() === low) ?? labels.find((it) => it.name.toLowerCase().split('/').at(-1) === low);
        if (!label) { if (one.not) break; return null; }
        if (one.not) add(`label:${label.name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '-')}`); else labelIds.push(label.id);
      }
    }
  }
  return words.length || labelIds.length ? { q: [...words, '-in:draft'].join(' '), labelIds } : null;
}

/** The newest that fit, spam and the bin included. */
export async function search(api: Api, query: string, limit: number, signal: AbortSignal): Promise<Ref[]> {
  const terms = readQuery(query, api.time.now());
  if (!terms.length || limit < 1) return [];
  const labels = terms.some((one) => one.is === 'label') ? (await api.ask<{ labels?: Label[] }>({ is: 'labels', path: 'labels' }, 'person', signal)).labels?.filter((one) => one.type === 'user') ?? [] : [], asked = inGmail(terms, labels);
  return asked ? (await list(api, { ...asked, maxResults: Math.min(500, limit) }, 'person', signal, limit)).slice(0, limit) : [];
}
