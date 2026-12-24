/** Mail for `npm run dev`: the days of a small studio, all of it made up. */
import type { FakeMail } from '../server/providers/fake/index.ts';

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const maya = { name: 'Maya Lindqvist', email: 'maya@studio.example' };
const who = {
  ines: { name: 'Ines Duarte', email: 'ines@northwind.example' }, tomas: { name: 'Tomás Reyes', email: 'tomas@papermill.example' }, bea: { name: 'Bea Oduya', email: 'bea@lanternbooks.example' },
  jonas: { name: 'Jonas Weber', email: 'jonas@studio.example' }, hanne: { name: 'Hanne Vik', email: 'hanne@studio.example' }, oscar: { name: 'Oscar Lind', email: 'oscar@harbourprint.example' },
};
/** Threads as [subject, [[from, hours ago, text], …]]. `me` answers go to Sent. */
const talks: [string, [keyof typeof who | 'me', number, string][], Partial<FakeMail>?][] = [
  ['Paper samples for the spring book', [
    ['bea', 74, 'Hi Maya,\n\nThe three samples have arrived. The uncoated one feels right, but the grey comes out a little warm. Could you ask the mill whether they have it in a cooler shade?\n\nBea'],
    ['me', 71, 'Hi Bea,\n\nI will ask Tomás today and come back to you by Thursday.\n\nMaya'], ['bea', 3, 'Perfect. One more thing: we need 1,200 copies now, not 900. Does that change the price?\n\nBea']]],
  ['Cooler grey, 120 g', [['me', 70, 'Hello Tomás,\n\nDo you have the 120 g uncoated in a cooler grey? We need about 40 sheets as a sample.\n\nMaya'], ['tomas', 27, 'Hello Maya,\n\nYes: number 14. I can send the sheets on Monday. Where should they go?\n\nTomás']], { labels: ['suppliers'] }],
  ['Can we move Thursday to 14:00?', [['ines', 1, 'Hello Maya,\n\nThe printer comes at eleven now. Would 14:00 work for the review instead?\n\nInes']]],
  ['Proof of the cover', [['oscar', 6, 'Hi,\n\nHere is the proof of the cover. Please say yes by Friday noon, then it is printed on Monday.\n\nOscar']], { starred: true }],
  ['Invoice 2026-118', [['tomas', 50, 'Dear Maya,\n\nYour invoice for November is ready. It is due on 15 January.\n\nPapermill']], { labels: ['suppliers', 'money'], unread: false }],
  ['Holiday plan', [['hanne', 30, 'Hi all,\n\nPlease write down your days off for January until Friday.\n\nHanne'], ['jonas', 28, 'I am away from the 4th to the 8th.\n\nJonas'], ['me', 26, 'I am here all of January.\n\nMaya']], { unread: false }],
  ['Größe der Etiketten – Rückfrage', [['ines', 98, 'Liebe Maya,\n\nsind die Etiketten 40 × 60 mm oder 45 × 60 mm? In der Datei steht beides.\n\nViele Grüße\nInes']], { unread: false }],
  ['A long day at the fair', [['bea', 200, 'We met eleven bookshops. Four of them want to see the spring list, and one asked for signed copies.\n\nBea'], ['me', 199, 'That is wonderful. Who should I write to first?\n\nMaya'], ['bea', 197, 'Begin with the one in Lisbon.\n\nBea']], { place: 'archive', unread: false }],
];
const letters = [['The Weekly Sheet', 'news@weeklysheet.example', 'Five papers for winter'], ['Type Notes', 'letter@typenotes.example', 'A serif with good manners'], ['City Library', 'info@library.example', 'New opening hours'], ['Harbour Trains', 'service@trains.example', 'Your trip on Friday'], ['Bindery Guild', 'list@bindery.example', 'Workshop: sewing by hand']] as const;

/** The oldest first, as it would have come. */
export function madeUpMail(now = Date.now()): FakeMail[] {
  const mails: FakeMail[] = [];
  talks.forEach(([subject, talk, more], t) => {
    const ids: string[] = [];
    talk.forEach(([from, hours, text], i) => {
      const messageId = `talk-${t}-${i}@made-up.example`, mine = from === 'me', other = talk.map(([one]) => one).find((one) => one !== 'me') as keyof typeof who;
      mails.push({
        ...more, from: mine ? maya : who[from], to: [mine ? who[other] : maya], subject: i ? `Re: ${subject}` : subject, text, at: now - hours * HOUR, messageId, answers: [...ids],
        place: mine ? 'sent' : more?.place ?? 'inbox', unread: !mine && (more?.unread ?? i === talk.length - 1),
      });
      ids.push(messageId);
    });
  });
  for (let i = 0; i < 400; i++) {
    const [name, email, subject] = letters[i % letters.length]!;
    mails.push({ from: { name, email }, to: [maya], subject: `${subject}, no. ${400 - i}`, text: `This is number ${400 - i} of ${name}.\n\nYou get this letter because you asked for it.`, html: `<h1 style="font-size:22px">${subject}</h1><p>This is number <b>${400 - i}</b> of ${name}.</p><p>You get this letter because you asked for it.</p>`,
      at: now - (5 + i * 17) * HOUR, messageId: `letter-${i}@made-up.example`, place: i % 3 === 0 ? 'inbox' : i % 41 === 0 ? 'spam' : 'archive', unread: i < 6, headers: { 'List-Unsubscribe': `<https://${email.split('@')[1]}/leave>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } });
  }
  return mails.sort((a, b) => a.at! - b.at!);
}
export const sharedMail = (now = Date.now()): FakeMail[] => [
  { from: { name: 'Ana Prado', email: 'ana@bookcorner.example' }, subject: 'Do you still sell the 2025 calendar?', text: 'Hello,\n\nI would like two of last year’s calendars. Do you have any left?\n\nAna', at: now - 5 * HOUR },
  { from: { name: 'Sam Okafor', email: 'sam@okafor.example' }, subject: 'My parcel has not come', text: 'Hi,\n\nI ordered on the 3rd and nothing has come yet. My name is on the order as S. Okafor.\n\nSam', at: now - 2 * DAY },
  { from: { name: 'Lena Holm', email: 'lena@holm.example' }, subject: 'Thank you', text: 'The notebooks are lovely. Thank you for the quick answer!\n\nLena', at: now - 4 * DAY, unread: false },
];
/** One more, for when a new mail should arrive. */
export const oneMore = (count: number): FakeMail => ({ from: who.ines, subject: `A new mail, no. ${count}`, text: `This is number ${count}. It has just arrived.\n\nInes` });
