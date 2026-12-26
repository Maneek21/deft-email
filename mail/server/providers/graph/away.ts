/**
 * Automatic replies: `automaticRepliesSetting` of `me/mailboxSettings`. Read on 26 December 2026 in Microsoft's own description of the API (the package @microsoft/microsoft-graph-types 2.43.1): one text for the people of the company and
 * one for everybody else, both in HTML; `none`, `contactsOnly` or `all` says who of the others gets it; the two times count only when it is `scheduled`. Both reading and changing it take `MailboxSettings.ReadWrite` here.
 */
import type { Away } from '../../../shared/types.ts';
import { asHtml, wordsIn } from '../../away/words.ts';
import { asUtc, momentIn, zoneName } from '../../content/zones.ts';
import { No, type Api } from './api.ts';

type Moment = { dateTime?: string; timeZone?: string | null };
type Replies = { status?: string; externalAudience?: string; internalReplyMessage?: string; externalReplyMessage?: string; scheduledStartDateTime?: Moment | null; scheduledEndDateTime?: Moment | null };
const PATH = 'mailboxSettings/automaticRepliesSetting', WHO = { all: 'everybody', contactsOnly: 'known', none: 'team' } as const, AUDIENCE = { everybody: 'all', known: 'contactsOnly', team: 'none' } as const;

/** The clock on the wall of a zone, which Microsoft calls by the names of Windows. */
function moment(it: Moment | null | undefined): number | null {
  const [, year, month, day, hour, minute, second] = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)/.exec(it?.dateTime ?? '') ?? [];
  if (!year) return null;
  const clock = { year: Number(year), month: Number(month), day: Number(day), hour: Number(hour), minute: Number(minute), second: Number(second) }, zone = it!.timeZone && !/^utc$/i.test(it!.timeZone) ? zoneName(it!.timeZone) : null;
  return zone ? momentIn(clock, zone) : asUtc(clock);
}
const at = (time: number): Moment => ({ dateTime: new Date(time).toISOString().replace('Z', '0000'), timeZone: 'UTC' });

const now = (api: Api, signal: AbortSignal) => api.ask<Replies>({ path: PATH, wide: true }, 'person', signal);
/** `two`: a company mailbox, whose people can get other words than everybody else. A personal account has one text, and that is the one that goes out. */
function inOurs(it: Replies, two: boolean): Away {
  const set = it.status === 'scheduled', inside = wordsIn(it.internalReplyMessage ?? ''), outside = wordsIn(it.externalReplyMessage ?? '');
  // Two texts that are not the same stay two, also when there are no words for those outside. Where nobody outside gets one there is nothing to say about that.
  return { on: it.status === 'scheduled' || it.status === 'alwaysEnabled', from: set ? moment(it.scheduledStartDateTime) : null, until: set ? moment(it.scheduledEndDateTime) : null, text: two ? inside : outside || inside, outside: !two || outside === inside || (!outside && it.externalAudience === 'none') ? null : outside, who: WHO[it.externalAudience as keyof typeof WHO] ?? 'everybody' };
}
export const read = async (api: Api, signal: AbortSignal, two = true): Promise<Away> => inOurs(await now(api, signal), two);
/** `outside` null: the same words, where somebody outside gets them. Switched off, all the rest stays as it was. */
export async function set(api: Api, { on, from, until, text, outside, who }: Away, signal: AbortSignal, two = true): Promise<Away> {
  if (on && until === null && from !== null && from > api.now()) throw new No('no-end', 'Microsoft wants to know until when, too.', 'Choose a last day.', 400);
  const say = (it: object) => api.ask({ method: 'PATCH', path: 'mailboxSettings', wide: true, json: { automaticRepliesSetting: it } }, 'person', signal);
  if (!on) { await say({ status: 'disabled' }); return inOurs(await now(api, signal), two); }
  // Words that say the same keep the looks they were given there.
  const was = await now(api, signal), words = (next: string, old = '') => (next.trim() === wordsIn(old) ? old : asHtml(next.trim()));
  await say({
    status: until === null ? 'alwaysEnabled' : 'scheduled', externalAudience: AUDIENCE[who], internalReplyMessage: words(text, was.internalReplyMessage), ...(outside === null && who === 'team' ? {} : { externalReplyMessage: words(outside ?? text, was.externalReplyMessage) }),
    ...(until === null ? {} : { scheduledStartDateTime: at(from ?? api.now()), scheduledEndDateTime: at(until) }),
  });
  return inOurs(await now(api, signal), two);
}
