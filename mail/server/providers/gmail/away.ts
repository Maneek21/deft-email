/**
 * The vacation responder: `users.settings.getVacation` and `updateVacation`. Read on 26 December 2026 in Google's own description of the API (the package @googleapis/gmail 22.2.0):
 * reading takes the permission that the mailbox has anyway, changing takes `gmail.settings.basic`. Times are milliseconds since 1970 as text. Of two texts Gmail takes the one in HTML. It wants words or a subject before it answers.
 */
import type { Away } from '../../../shared/types.ts';
import { wordsIn } from '../../away/words.ts';
import type { Api } from './api.ts';

type Vacation = { enableAutoReply?: boolean; responseSubject?: string; responseBodyPlainText?: string; responseBodyHtml?: string; restrictToContacts?: boolean; restrictToDomain?: boolean; startTime?: string; endTime?: string };
const PATH = 'settings/vacation', time = (text: string | undefined): number | null => (Number(text) > 0 ? Number(text) : null);

const now = (api: Api, signal: AbortSignal) => api.ask<Vacation>({ is: 'vacation', path: PATH }, 'person', signal);
const wordsOf = ({ responseBodyHtml: html, responseBodyPlainText: text }: Vacation): string => (html ? wordsIn(html) : (text ?? '').trim());
const inOurs = (it: Vacation): Away => ({ on: it.enableAutoReply === true, from: time(it.startTime), until: time(it.endTime), text: wordsOf(it), outside: null, who: it.restrictToDomain ? 'team' : it.restrictToContacts ? 'known' : 'everybody' });

export const read = async (api: Api, signal: AbortSignal): Promise<Away> => inOurs(await now(api, signal));
/** All of it goes there, so what is not on our page stays as it was: the subject, looks of words that say the same, and that only a company gets it. */
export async function set(api: Api, { on, from, until, text, who }: Away, signal: AbortSignal): Promise<Away> {
  const was = await now(api, signal), same = text.trim() === wordsOf(was);
  const next: Vacation = {
    enableAutoReply: on, responseSubject: was.responseSubject ?? '', ...(same ? { responseBodyPlainText: was.responseBodyPlainText ?? '', responseBodyHtml: was.responseBodyHtml ?? '' } : { responseBodyPlainText: text.trim(), responseBodyHtml: '' }),
    restrictToContacts: who === 'known' || (who === 'team' && was.restrictToContacts === true), restrictToDomain: who === 'team', ...(from === null ? {} : { startTime: String(from) }), ...(until === null ? {} : { endTime: String(until) }),
  };
  return inOurs(await api.ask<Vacation>({ is: 'changeVacation', method: 'PUT', path: PATH, json: next, wide: true }, 'person', signal));
}
