import { expect, test } from 'vitest';
import type { Label, Message, Thread, ThreadRow } from '../../../shared/types.ts';
import { readQuery } from '../../../server/search/query.ts';
import { readTerms, searchHere } from './here.ts';

const NOW = Date.UTC(2026, 11, 8, 9), DAY = 86_400_000;
const who = (name: string) => ({ name, email: `${name.split(' ')[0]!.toLowerCase()}@kestrel.example` }), ME = { name: 'Ines Marlow', email: 'ines@saltmarsh.example' };
const row = (id: string, more: Partial<ThreadRow>): ThreadRow => ({ id, mailbox: 'ines', subject: '', snippet: '', at: NOW - DAY, people: [], count: 1, unread: false, starred: false, files: 0, places: ['inbox'], labels: [], group: 'rest', why: null, due: null, snoozedUntil: null, owner: null, draft: null, sending: null, links: 0, notes: 0, version: 1, ...more });
const mail = (id: string, more: Partial<Message>): Message => ({ id, thread: '', place: 'inbox', unread: false, from: who('Marcus Hale'), to: [ME], cc: [], bcc: [], replyTo: [], at: NOW - DAY, html: '', quoted: null, text: '', files: [], invite: null, pictures: 0, unsubscribe: null, warning: null, mine: false, draftedBy: null, outgoing: null, missing: null, copies: 1, ...more });
const rows = [
  row('report', { subject: 'Annual report', people: [{ ...who('Marcus Hale'), team: false, me: false }], unread: true, labels: ['l1'], at: NOW - DAY }),
  row('sent', { subject: 'Benches', people: [{ ...ME, team: true, me: true }], places: ['sent'], at: NOW - 20 * DAY }),
  row('old', { subject: 'Old report', people: [{ ...who('Ruth Ade'), team: false, me: false }], places: ['archive'], at: NOW - 200 * DAY, starred: true, muted: true }),
  row('junk', { subject: 'Report your prize', people: [{ ...who('Prize Desk'), team: false, me: false }], places: ['spam'], at: NOW - 2 * DAY }),
];
/** Of a mailbox that Ines shares with Ada. */
const team = [row('hers', { mailbox: 'hello', subject: 'Opening hours', owner: 'u_ada' }), row('mine', { mailbox: 'hello', subject: 'Signs', owner: 'u_ines', at: NOW - 2 * DAY }), row('free', { mailbox: 'hello', subject: 'Prices', at: NOW - 3 * DAY })];
const texts = new Map<string, Thread>([
  ['report', { ...rows[0]!, messages: [mail('r1', { text: 'The proof came in from the printer. Café at noon?', unread: true, cc: [who('Lena Quist')] })] }],
  ['sent', { ...rows[1]!, messages: [mail('s1', { from: ME, mine: true, to: [who('Felix Brandt')], place: 'sent', text: 'Two benches, please.', at: NOW - 20 * DAY })] }],
]);
const labels: Label[] = [{ id: 'l1', mailbox: 'ines', kind: 'label', name: 'Clients', color: null, unread: 0 }];
const look = (typed: string, all = rows) => { const { found, unsure } = searchHere(readTerms(typed, NOW), { rows: all, texts: (id) => texts.get(id), labels, mine: new Set([ME.email]), me: 'u_ines', team: new Map([['hello', [{ id: 'u_ines', ...ME }, { id: 'u_ada', name: 'Ada Weber', email: 'ada@saltmarsh.example' }]]]) }); return { ids: found.map((one) => one.row.id), unsure }; };

test('the words are read as the server reads them', () => {
  for (const typed of ['spring plan', '"spring plan" -draft', 'from:amara to:felix cc:"Lena Quist"', '-to:felix', 'with:me -with:"Ada Weber" with:Nobody with:', 'in:archive -in:inbox in:clients label:Clients', 'before:2026-12-01 after:2026-11 before:1.12.2026', 'newer_than:2w -older_than:6m older:1y newer:3h', 'is:unread is:read is:starred is:muted -is:muted in:muted has:file has:stars in:trash', 'before:tomorrow larger:5m from: is:odd', 'from: "Marcus Hale" 12:30', '„so“ -', 'subject:invoice subject:"-"']) expect(readTerms(typed, NOW).map(({ typed: _, ...one }) => one), typed).toEqual(readQuery(typed, NOW));
});
test('places, people, labels and dates work on what is here', () => {
  expect(look('report').ids).toEqual(['report', 'old']);
  expect(look('in:archive').ids).toEqual(['old']);
  expect(look('report in:spam').ids).toEqual(['junk']);
  expect(look('in:anywhere report').ids).toEqual(['report', 'junk', 'old']);
  expect(look('label:clients').ids).toEqual(['report']);
  expect(look('in:clients').ids).toEqual(['report']);
  expect(look('label:nothing').ids).toEqual([]);
  expect(look('before:2026-12-01').ids).toEqual(['sent', 'old']);
  expect(look('newer_than:1w').ids).toEqual(['report']);
  expect(look('after:2026-11-01 is:read').ids).toEqual(['sent']);
  expect(look('from:me').ids).toEqual(['sent']);
  expect(look('is:starred').ids).toEqual(['old']);
  expect(look('is:muted').ids).toEqual(['old']);
  expect(look('report -is:muted').ids).toEqual(['report']);
});
test('the text of the mail is looked at, by the beginnings of words and without accents', () => {
  expect(look('printer').ids).toEqual(['report']);
  expect(look('cafe').ids).toEqual(['report']);
  expect(look('"proof came"').ids).toEqual(['report']);
  expect(look('"came proof"').ids).toEqual([]);
  expect(look('inter').ids).toEqual([]);
});
test('a minus means "not", and never "nothing at all"', () => {
  expect(look('-report').ids).toEqual(['sent']);
  expect(look('-in:inbox').ids).toEqual(['sent', 'old']);
  expect(look('-label:clients').ids).toEqual(['sent', 'old']);
  expect(look('-before:2026-12-01').ids).toEqual(['report']);
  expect(look('-label:nothing').ids).toEqual(['report', 'sent', 'old']);
});
test('what can not be looked for where only the row is here is named', () => {
  expect(look('to:felix')).toEqual({ ids: ['sent'], unsure: ['to:felix'] });
  expect(look('-to:felix')).toEqual({ ids: ['report', 'old'], unsure: ['-to:felix'] });
  expect(look('in:inbox cc:lena')).toEqual({ ids: ['report'], unsure: [] });
  expect(look('to:me in:inbox')).toEqual({ ids: ['report'], unsure: [] });
});
test('who has a thread is known without a line too, and in one’s own mailbox nobody has anything', () => {
  const all = [...rows, ...team];
  expect([look('with:me', all).ids, look('with:ada', all).ids, look('with:"Ada Weber"', all).ids, look('with:ada@saltmarsh.example', all).ids, look('with:da', all).ids, look('with:nobody', all).ids]).toEqual([['mine'], ['hers'], ['hers'], ['hers'], [], ['free']]);
  // It can not be said of one's own mail that nobody has it, whichever way it is asked.
  expect([look('-with:me in:inbox', all).ids, look('-with:nobody in:inbox', all).ids]).toEqual([['report', 'hers', 'free'], ['hers', 'mine']]);
});
