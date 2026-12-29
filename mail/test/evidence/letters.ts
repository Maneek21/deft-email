/** The mail of a small studio that makes books, and of the people it works with. All people, firms and addresses are made up. */
import { deflateSync } from 'node:zlib';
import MailComposer from 'nodemailer/lib/mail-composer';
import type { Address } from '../../shared/types.ts';

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
export const MAYA = { name: 'Maya Lindqvist', email: 'maya@studio.example' }, HANNE = { name: 'Hanne Vik', email: 'hanne@studio.example' }, JONAS = { name: 'Jonas Weber', email: 'jonas@studio.example' };
/** The mailbox of the whole studio, and Maya's own one at a provider with labels. */
export const HELLO = { name: 'Studio', email: 'hello@studio.example' }, HOME = { name: 'Maya Lindqvist', email: 'maya.lindqvist@post.example' };
/** Her mailbox at the book fair, whose mail is at Microsoft, and the one of the shop, which is at Google and opened with an app password. */
export const FAIR = { name: 'Maya Lindqvist', email: 'maya@bookfair.example' }, SHOP = { name: 'Studio shop', email: 'shop@studio.example' };
/** Bea and Ivo have mailboxes on the same mail server, so what is sent to them can be looked at there. */
export const BEA = { name: 'Bea Oduya', email: 'bea@home.example' }, IVO = { name: 'Ivo Marsh', email: 'ivo@home.example' };
export const OSCAR = { name: 'Oscar Lind', email: 'oscar@harbourprint.example' }, INES = { name: 'Ines Duarte', email: 'ines@northwind.example' }, TOMAS = { name: 'Tomás Reyes', email: 'tomas@papermill.example' }, SOFIA = { name: 'Sofia Lindgren', email: 'sofia@tidewatermuseum.example' };
/** The mail server knows nobody at this address, and says so. */
export const NOBODY = { name: 'Lena Holm', email: 'lena@no.example' };

export type File = { name: string; type: string; bytes: Buffer; /** It stands in the text under this name. */ cid?: string };
export type Letter = {
  id: string; from: Address; to?: Address[]; cc?: Address[]; subject: string; text: string; html?: string; at: number; answers?: string[]; files?: File[]; calendar?: string; headers?: Record<string, string>;
  /** `INBOX`, or a folder. */ folder?: string; unread?: boolean; starred?: boolean;
};

// ── Files ───────────────────────────────────────────────────────
type Colour = readonly [number, number, number];
/** A PNG, painted point by point. */
export function png(width: number, height: number, paint: (x: number, y: number) => Colour): Buffer {
  const rows = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0, at = 0; y < height; y++) { rows[at++] = 0; for (let x = 0; x < width; x++) for (const part of paint(x, y)) rows[at++] = part; }
  const table = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  const chunk = (name: string, data: Buffer) => { const body = Buffer.concat([Buffer.from(name), data]), out = Buffer.alloc(body.length + 8); let sum = 0xffffffff; for (const one of body) sum = table[(sum ^ one) & 255]! ^ (sum >>> 8); out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE((sum ^ 0xffffffff) >>> 0, body.length + 4); return out; };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width); head.writeUInt32BE(height, 4); head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}
/** The cover of the spring book: hills under a low sun. */
export const cover = (sky: Colour = [244, 226, 196], sun: Colour = [214, 92, 54]) => png(420, 560, (x, y) => {
  const near = 430 + 40 * Math.sin(x / 70 + 1), far = 350 + 46 * Math.sin(x / 95);
  if (y > near) return [38, 70, 66];
  if (y > far) return [96, 130, 112];
  if ((x - 270) ** 2 + (y - 250) ** 2 < 78 ** 2) return sun;
  return x > 48 && x < 48 + (y < 92 ? 250 : 170) && ((y > 60 && y < 92) || (y > 108 && y < 124)) ? [38, 70, 66] : sky;
});
/** Three greys on white, the way a mill sends them. */
export const greys = () => png(600, 200, (x, y) => (y < 16 || y > 183 || x % 200 < 14 || x % 200 > 185 ? [250, 249, 246] : ([[196, 190, 182], [178, 180, 182], [160, 166, 172]] as const)[Math.floor(x / 200)]!));
/** One page with a few lines on it. */
export function pdf(...lines: string[]): Buffer {
  const words = `BT /F1 20 Tf 72 760 Td 28 TL ${lines.map((one) => `(${one.replace(/[()\\]/g, '\\$&')}) Tj T*`).join(' ')} ET`;
  const parts = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>', `<< /Length ${words.length} >>\nstream\n${words}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let out = '%PDF-1.4\n';
  const places = parts.map((part, i) => { const at = out.length; out += `${i + 1} 0 obj\n${part}\nendobj\n`; return at; }), end = out.length;
  return Buffer.from(`${out}xref\n0 ${parts.length + 1}\n0000000000 65535 f \n${places.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${parts.length + 1} /Root 1 0 R >>\nstartxref\n${end}\n%%EOF\n`);
}

/** The bytes of a mail, as they lie on a mail server. */
export const raw = (one: Letter): Promise<Buffer> => new Promise((done, fail) => {
  new MailComposer({
    messageId: `<${one.id}@made-up.example>`, date: new Date(one.at), from: { name: one.from.name, address: one.from.email }, to: (one.to ?? [MAYA]).map(({ name, email }) => ({ name, address: email })), cc: (one.cc ?? []).map(({ name, email }) => ({ name, address: email })),
    subject: one.subject, text: one.text, html: one.html, references: one.answers?.map((id) => `<${id}@made-up.example>`), inReplyTo: one.answers?.length ? `<${one.answers.at(-1)}@made-up.example>` : undefined, headers: one.headers,
    attachments: one.files?.map(({ name, type, bytes, cid }) => ({ filename: name, contentType: type, content: bytes, ...(cid ? { cid } : {}) })), ...(one.calendar ? { icalEvent: { method: 'REQUEST', content: one.calendar } } : {}),
  }).compile().build((error, bytes) => { if (error) fail(error); else done(bytes); });
});

// ── What lies there ─────────────────────────────────────────────
type Said = [from: Address, hours: number, text: string, more?: Partial<Letter>];
/** One subject and what was said about it. What Maya wrote lies in Sent. */
const talk = (id: string, subject: string, said: Said[], now: number, me: Address = MAYA): Letter[] => said.map(([from, hours, text, more], i) => {
  const mine = from.email === me.email, other = said.find(([one]) => one.email !== me.email)?.[0] ?? me;
  return { id: `${id}-${i + 1}`, from, to: mine ? [other] : [me], subject: i ? `Re: ${subject}` : subject, text, at: now - hours * HOUR, answers: said.slice(0, i).map((_, n) => `${id}-${n + 1}`), folder: mine ? 'Sent' : 'INBOX', unread: !mine && i === said.length - 1 && hours < 20, ...more };
});
const paper = (inside: string) => `<div style="background:#f3efe6;padding:24px 0;font-family:Georgia,serif;color:#2b2a27"><div style="max-width:560px;margin:0 auto;background:#fff;padding:32px">${inside}</div></div>`;
const sheet = (id: string, title: string, lead: string, points: string[], hours: number, now: number, more: Partial<Letter> = {}): Letter => ({
  id, from: { name: 'The Weekly Sheet', email: 'news@weeklysheet.example' }, subject: title, text: `${lead}\n\n${points.join('\n')}\n\nYou get this letter because you asked for it.`,
  html: paper(`<p style="letter-spacing:.14em;font-size:12px;color:#8a6d3b;margin:0">THE WEEKLY SHEET</p><h1 style="font-size:28px;line-height:1.2;margin:8px 0 16px">${title}</h1><p style="font-size:16px;line-height:1.6">${lead}</p><ul style="font-size:16px;line-height:1.7;padding-left:20px">${points.map((one) => `<li>${one}</li>`).join('')}</ul><p style="font-size:12px;color:#8b8778;border-top:1px solid #e6e1d4;padding-top:16px">You get this letter because you asked for it.</p>`),
  at: now - hours * HOUR, unread: hours < 30, headers: { 'List-Id': '<sheet.weeklysheet.example>', 'List-Unsubscribe': '<https://weeklysheet.example/leave?u=1>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' }, ...more,
});
const stamp = (t: number) => new Date(t).toISOString().replace(/[-:]|\.\d{3}/g, '');
/** The next Wednesday, ten to half past eleven in the morning, UTC. */
const wednesday = (now: number) => { const day = new Date(now), start = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate() + ((3 - day.getUTCDay() + 7) % 7 || 7), 10); return [start, start + 90 * MINUTE] as const; };

/** Maya's mailbox at the studio, the oldest first. */
export function studio(now = Date.now()): Letter[] {
  const [start, end] = wednesday(now);
  const all: Letter[] = [
    ...talk('paper', 'Paper samples for the spring book', [
      [BEA, 74, 'Hi Maya,\n\nThe three samples have arrived. The uncoated one feels right, but the grey comes out a little warm next to my drawings. Could you ask the mill whether they have it in a cooler shade?\n\nBea', { html: '<p>Hi Maya,</p><p>The three samples have arrived. The uncoated one feels right, but the grey comes out a little warm next to my drawings. Could you ask the mill whether they have it in a cooler shade?</p><p><img src="cid:greys" alt="Three greys side by side" width="420"></p><p>Bea</p>', files: [{ name: 'greys.png', type: 'image/png', bytes: greys(), cid: 'greys' }] }],
      [MAYA, 71, 'Hi Bea,\n\nI will ask Tomás today and come back to you by Thursday.\n\nMaya'],
      [BEA, 0.7, 'Perfect, thank you.\n\nOne more thing: the bookshops want more than we thought. We need 1,200 copies now, not 900. Does that change the price?\n\nBea'],
    ], now),
    { id: 'cover-1', from: BEA, to: [MAYA], cc: [IVO, OSCAR], subject: 'The cover: which of the two?', text: 'Hi all,\n\nHere are both covers for the spring book. I like the warm one more, but Ivo thinks the blue one reads better from far away.\n\nWhich one do we take? Oscar needs our answer by Friday.\n\nBea', at: now - 1.6 * HOUR, unread: true, files: [{ name: 'cover-warm.png', type: 'image/png', bytes: cover() }, { name: 'cover-blue.png', type: 'image/png', bytes: cover([206, 220, 228], [58, 96, 140]) }] },
    { id: 'move-1', from: INES, subject: 'Can we move Thursday to 14:00?', text: 'Hello Maya,\n\nThe printer comes at eleven now. Would 14:00 work for the review instead? I can come to you.\n\nInes', at: now - 0.4 * HOUR, unread: true },
    { id: 'proof-1', from: OSCAR, subject: 'Proof of the cover', text: 'Hi Maya,\n\nHere is the proof. Please say yes by Friday noon, then it is printed on Monday.\n\nOscar\nHarbour Print', at: now - 6 * HOUR, unread: true, files: [{ name: 'Proof of the cover.pdf', type: 'application/pdf', bytes: pdf('Harbour Print', 'Proof of the cover', 'Spring book, 210 x 280 mm') }] },
    { id: 'lunch-1', from: IVO, subject: 'Lunch on Thursday', text: 'Hi Maya,\n\nThe small place by the harbour is open again. Would noon suit you?\n\nIvo', at: now - 3 * HOUR, unread: true },
    { id: 'walk-1', from: SOFIA, subject: 'A walk through the new rooms', text: 'Dear Maya,\n\nThe new rooms are finished, and I would love to show them to you before we open. Do you come along?\n\nSofia', at: now - 9 * HOUR, unread: true, calendar: ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Made up//EN', 'METHOD:REQUEST', 'BEGIN:VEVENT', 'UID:walk@tidewatermuseum.example', `DTSTAMP:${stamp(now)}`, `DTSTART:${stamp(start)}`, `DTEND:${stamp(end)}`, 'SUMMARY:A walk through the new rooms', 'LOCATION:Tidewater Museum\\, main entrance', `ORGANIZER;CN=${SOFIA.name}:mailto:${SOFIA.email}`, `ATTENDEE;CN=${MAYA.name};PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${MAYA.email}`, 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n') },
    ...talk('grey', 'Cooler grey, 120 g', [
      [MAYA, 70, 'Hello Tomás,\n\nDo you have the 120 g uncoated in a cooler grey? We need about 40 sheets as a sample.\n\nMaya'],
      [TOMAS, 47, 'Hello Maya,\n\nYes: number 14. I can send the sheets on Monday.\n\nTomás'],
      [MAYA, 46, 'Hello Tomás,\n\nMonday is fine. Please send them to the studio.\n\nMaya'],
    ], now),
    ...talk('bags', '400 bags for the fair', [[MAYA, 28, 'Hello,\n\nWe need 400 cotton bags with our name on them for the fair in March. What would they cost, and how long do they take?\n\nMaya Lindqvist\nStudio', { to: [{ name: 'Clara Bright', email: 'clara@brightbags.example' }] }], [{ name: 'Clara Bright', email: 'clara@brightbags.example' }, 26, 'Hello Maya,\n\nThank you for asking. I am working on it and you have a price tomorrow.\n\nClara']], now),
    { id: 'invoice-1', from: { name: 'Papermill', email: 'invoices@papermill.example' }, subject: 'Invoice 2041', text: 'Dear Maya,\n\nyour invoice for the samples is attached. It is due in thirty days.\n\nPapermill', at: now - 50 * HOUR, files: [{ name: 'Invoice 2041.pdf', type: 'application/pdf', bytes: pdf('Papermill', 'Invoice 2041', '40 sheets, 120 g uncoated, number 14') }] },
    ...talk('off', 'Days off in January', [[HANNE, 30, 'Hi all,\n\nPlease write down your days off for January, so that somebody is always in the shop.\n\nHanne', { to: [MAYA, JONAS] }], [JONAS, 28, 'I am away from the 4th to the 8th.\n\nJonas', { to: [HANNE, MAYA] }], [MAYA, 26, 'I am here all of January.\n\nMaya', { to: [HANNE, JONAS] }]], now),
    { id: 'trip-1', from: { name: 'Harbour Trains', email: 'service@harbourtrains.example' }, subject: 'Your trip on Friday', text: 'Your train leaves at 08:12 from platform 4. Your seat is 31, by the window.\n\nHave a good trip.', at: now - 12 * HOUR, headers: { 'Auto-Submitted': 'auto-generated' } },
    { id: 'parcel-1', from: { name: 'Quick Parcel', email: 'no-reply@quickparcel.example' }, subject: 'Your parcel is on its way', text: 'A parcel from Papermill reaches you tomorrow between 9 and 12.', at: now - 15 * HOUR, headers: { 'Auto-Submitted': 'auto-generated' } },
    sheet('sheet-1', 'Five papers for winter', 'Cold light is kind to rough paper. These five hold a drawing well, and none of them is white.', ['A cotton sheet that takes pencil like a wall takes chalk', 'Two greys from a mill that has made only grey since 1911', 'A thin one for letters, and a thick one for covers'], 11, now),
    sheet('sheet-2', 'What a fold can carry', 'We folded eight sheets forty times each and wrote down which one gave up first.', ['The long fibre won, as it always does', 'A small tool that costs little and saves a cover'], 180, now),
    { id: 'type-1', from: { name: 'Type Notes', email: 'letter@typenotes.example' }, subject: 'A serif with good manners', text: 'This month: a serif that stays quiet at nine points and speaks up at ninety.\n\nYou get this letter because you asked for it.', at: now - 35 * HOUR, headers: { 'List-Id': '<notes.typenotes.example>', 'List-Unsubscribe': '<mailto:leave@typenotes.example>' } },
    { id: 'walls-1', from: IVO, subject: 'Photos from the workshop', text: 'Hi Maya,\n\nThe photos are in the shared folder. The one with the open window is my favourite.\n\nIvo', at: now - 60 * HOUR },
    { id: 'library-1', from: { name: 'City Library', email: 'info@citylibrary.example' }, subject: 'New opening hours', text: 'From January the reading room is open until 21:00 on Tuesdays and Thursdays.', at: now - 80 * HOUR },
    { id: 'fair-1', from: { name: 'Book Fair Office', email: 'office@bookfair.example' }, subject: 'Your table at the fair', text: 'Dear Maya Lindqvist,\n\nyour table is number 212, by the east door. You can set it up from seven in the morning.\n\nBook Fair Office', at: now - 100 * HOUR },
  ];
  // The months before. All of it is read, and most of it is put away.
  const before: [Address, string, string][] = [
    [TOMAS, 'Sample book for autumn', 'The new sample book is out. The greys are on page nine.'], [OSCAR, 'Printed and packed', 'All 600 are printed, dry and packed. They leave tomorrow.'], [INES, 'Notes from the review', 'I wrote down what we said. The list is short this time.'], [BEA, 'Sketches for chapter two', 'Four sketches. The second one is the one.'],
    [IVO, 'Light in the shop', 'The lamp over the table makes the grey look green. Shall I bring another one?'], [SOFIA, 'Thank you for the posters', 'They hang in the hall, and everybody asks who made them.'], [HANNE, 'Keys for the back door', 'The new keys are in the drawer under the till.'], [JONAS, 'Shop window', 'I would like to change it on Friday, before the lights come on.'],
  ];
  for (let i = 0; i < 48; i++) { const [from, subject, text] = before[i % before.length]!; all.push({ id: `before-${i}`, from, subject: i < before.length ? subject : `${subject}, ${['once more', 'part two', 'a question', 'the last one', 'for the shop'][Math.floor(i / before.length) - 1]}`, text: `Hi Maya,\n\n${text}\n\n${from.name.split(' ')[0]}`, at: now - (6 + i * 2.3) * DAY, folder: i % 6 === 5 ? 'INBOX' : 'Archive' }); }
  return all.sort((a, b) => a.at - b.at);
}
/** The mailbox that the studio shares. */
export function hello(now = Date.now()): Letter[] {
  const to = [HELLO];
  return [
    { id: 'thanks-1', from: { name: 'Rosa Bell', email: 'rosa@rosabell.example' }, to, subject: 'Thank you', text: 'The notebooks are lovely. Thank you for the quick answer!\n\nRosa', at: now - 4 * DAY },
    { id: 'calendar-1', from: { name: 'Ana Prado', email: 'ana@bookcorner.example' }, to, subject: 'Do you still sell the calendar?', text: 'Hello,\n\nI would like two of last year\'s calendars for our shop. Do you have any left?\n\nAna Prado\nBook Corner', at: now - 5 * HOUR, unread: true },
    { id: 'lost-1', from: IVO, to, subject: 'My parcel has not come', text: 'Hi,\n\nI ordered two notebooks on the 3rd, and nothing has come yet. My name is on the order as I. Marsh. Could you look where it is?\n\nIvo Marsh', at: now - 1.2 * HOUR, unread: true },
    { id: 'order-1', from: { name: 'Paul Winter', email: 'paul@winterandsons.example' }, to, subject: 'Order for twenty notebooks', text: 'Hello,\n\nplease send us twenty of the small notebooks, ten with lines and ten without.\n\nPaul Winter', at: now - 8 * HOUR, unread: true },
    { id: 'visit-1', from: { name: 'Mina Sol', email: 'mina@townschool.example' }, to, subject: 'A visit with my class', text: 'Dear studio,\n\nI would like to visit you with eighteen children in February. Is that possible?\n\nMina Sol\nTown School', at: now - 30 * HOUR },
    { id: 'press-1', from: { name: 'Lea Strand', email: 'lea@coastpaper.example' }, to, subject: 'A few lines about you in our paper', text: 'Hello,\n\nthe story about your shop is in the paper of Saturday, on page twelve.\n\nLea', at: now - 3 * DAY },
    { id: 'hours-1', from: { name: 'Ada Lowe', email: 'ada@lowe.example' }, to, subject: 'Are you open on the second?', text: 'Hello,\n\nare you open on the second of January? I would come by for the big calendar.\n\nAda', at: now - 26 * HOUR },
  ].sort((a, b) => a.at - b.at);
}
/** The mailbox of Hanne, which nobody else sees. */
export function hannes(now = Date.now()): Letter[] {
  const to = [HANNE];
  return [
    { id: 'till-1', from: { name: 'Till Service', email: 'service@tillworks.example' }, to, subject: 'Your till is checked on Tuesday', text: 'We come on Tuesday between nine and ten to look after your till.', at: now - 20 * HOUR },
    { id: 'shelf-1', from: { name: 'Karl Moss', email: 'karl@mossandoak.example' }, to, subject: 'The shelves for the shop', text: 'Hello Hanne,\n\nthe shelves are ready. When can I bring them?\n\nKarl', at: now - 3 * HOUR, unread: true },
    { id: 'tea-1', from: JONAS, to, subject: 'Tea is empty', text: 'Hi Hanne,\n\nthe tea is empty again. I bring some tomorrow.\n\nJonas', at: now - 27 * HOUR },
  ].sort((a, b) => a.at - b.at);
}
/** What Maya can answer to three people, and the mail server knows only two of them. */
export const friday = (now = Date.now()): Letter => ({ id: 'friday-1', from: BEA, to: [MAYA], cc: [OSCAR, NOBODY], subject: 'Who comes on Friday?', text: 'Hi all,\n\nwe look at the first sheets on Friday at ten. Who comes?\n\nBea', at: now - 0.9 * HOUR, unread: true });
/** Maya's own mailbox, at a provider that has labels. */
export function home(now = Date.now()): Letter[] {
  const to = [HOME];
  return [
    { id: 'boat-1', from: { name: 'Nils Berg', email: 'nils@boatclub.example' }, to, subject: 'The boat needs paint', text: 'Hi Maya,\n\nThe boat needs paint before the season. Shall we do it together one weekend in March?\n\nNils', at: now - 2 * DAY },
    { id: 'energy-1', from: { name: 'Northlight Energy', email: 'billing@northlight.example' }, to, subject: 'Your bill for November', text: 'Dear Maya Lindqvist,\n\nyour bill for November is 64.20. We take it from your account on the 5th.\n\nNorthlight Energy', at: now - 2.2 * HOUR, unread: true },
    { id: 'choir-1', from: { name: 'Greta Holst', email: 'greta@holst.example' }, to, subject: 'Choir on Sunday', text: 'Hi all,\n\nwe start at five and not at four. Bring something to eat.\n\nGreta', at: now - 3 * DAY },
  ].sort((a, b) => a.at - b.at);
}
/** Maya's mailbox at the book fair. */
export function fair(now = Date.now()): Letter[] {
  const to = [FAIR];
  return [
    { id: 'halls-1', from: { name: 'Ruben Falk', email: 'ruben@bookfair.example' }, to, subject: 'The plan of the halls', text: 'Hi Maya,\n\nthe plan of the halls is done. Your table is by the east door.\n\nRuben', at: now - 28 * HOUR },
    { id: 'badges-1', from: { name: 'Lotte Hein', email: 'lotte@heinandhart.example' }, to, subject: 'Badges for two people', text: 'Hello Maya,\n\ncan you send us two badges for the first day?\n\nLotte Hein', at: now - 5 * HOUR, unread: true },
  ].sort((a, b) => a.at - b.at);
}
/** The mailbox of the shop. */
export function shop(now = Date.now()): Letter[] {
  const to = [SHOP];
  return [
    { id: 'pens-1', from: { name: 'Finn Aas', email: 'finn@aas.example' }, to, subject: 'Do you have the red pens again?', text: 'Hello,\n\ndo you have the red pens again? I would take three.\n\nFinn', at: now - 7 * HOUR, unread: true },
    { id: 'till-2', from: { name: 'Till Service', email: 'service@tillworks.example' }, to, subject: 'Your numbers of last week', text: 'The numbers of last week are ready on your till.', at: now - 40 * HOUR },
  ].sort((a, b) => a.at - b.at);
}
