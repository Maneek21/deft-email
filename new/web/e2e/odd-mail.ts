/** Mail that no list was drawn for: no name, one word, forty people, other scripts, far too long, one picture, eleven files. All of it is made up. */
import { expect, type Page } from '@playwright/test';
import type { Address, Attachment, Invite, Message, ThreadRow } from '../../shared/types.ts';
import './page.ts';

type Odd = { id: string; subject: string; text?: string; html?: string; from: Address; /** Hours before now. */ ago?: number; row?: Partial<Pick<ThreadRow, 'group' | 'why' | 'due' | 'starred' | 'labels' | 'unread'>>; mail?: Partial<Message> };
const who = (name: string, email: string): Address => ({ name, email }), ME = who('Ines Marlow', 'ines@saltmarsh.example');
const FIRST = 'Aiko Benedikt Chiara Dmitri Élodie Farouk Greta Hugo Ingrid Jamal Katarzyna Lars Mei Nikolai Oluwaseun Pilar Quentin Rosalind Søren Tatiana'.split(' '), LAST = ['van der Meulen-Brandt', 'Okonkwo', 'Fairweather'];
/** Forty people who all have a name. */
export const FORTY: Address[] = Array.from({ length: 40 }, (_, i) => { const first = FIRST[i % FIRST.length]!, last = LAST[i % LAST.length]!; return who(`${first} ${last}`, `${first.normalize('NFD').replace(/[^a-z]/gi, '').toLowerCase()}.${i + 1}@longharbourtrust.example`); });
const file = (name: string, kb: number, type = 'application/pdf'): Attachment => ({ id: `odd-${name}`, name, type, size: kb * 1024, inline: false });
const ELEVEN = [file('Lease, signed.pdf', 812), file('Floor plan, ground floor and garden.png', 2440, 'image/png'), file('Floor plan, first floor.png', 2210, 'image/png'), file('Fire safety report of the whole building, second version with the changes of the council.pdf', 6120), file('Costs.xlsx', 44, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'), file('Letter to the neighbours.docx', 31, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'), file('photos.zip', 18_400, 'application/zip'), file('IMG_2041.jpg', 3300, 'image/jpeg'), file('IMG_2042.jpg', 3100, 'image/jpeg'), file('IMG_2043.jpg', 3420, 'image/jpeg'), file('a', 1, 'application/octet-stream')];
/** Four thousand lines, as a shop would send them. */
const NEWSLETTER = `<table width="100%" bgcolor="#f3efe6"><tr><td align="center"><table width="600" style="background:#ffffff;font-family:Georgia,serif"><tr><td style="padding:24px"><h1 style="margin:0;color:#7a3324">The Seed List</h1><p>Every seed we have this winter, in one long letter.</p></td></tr>${Array.from({ length: 1000 }, (_, i) => `<tr><td style="padding:6px 24px;border-top:1px solid #eee7d8"><strong>No. ${i + 1}</strong> Broad bean “Harbour”<br>Sow from February<br>40 seeds in a bag<br><a href="https://seeds.example/${i + 1}">See it</a></td></tr>`).join('')}</table></td></tr></table>`;
const invite = (more: Partial<Invite>): Invite => ({ uid: 'odd', title: 'Studio days by the sea', start: 0, end: 0, allDay: false, place: 'Ropewalk Yard, the large room on the second floor', organiser: who('Oscar Lind', 'oscar@saltmarsh.example'), method: 'request', answer: null, repeats: null, ...more });
const DAY = 86_400_000, LATER = Date.UTC(2026, 11, 17);

export const ODD: Odd[] = [
  { id: 'odd-no-name', subject: '', text: 'Your parcel is at the door of number 14.', from: who('', 'no-reply.delivery.notices.region-7@parcel-tracking-and-returns.example'), ago: 0.2, row: { group: 'needs', unread: true } },
  { id: 'odd-word', subject: 'Ok', text: 'Ok', from: who('Bo', 'bo@bo.example'), ago: 0.3, row: { group: 'needs' } },
  { id: 'odd-forty', subject: 'Who comes to the harbour walk on Sunday?', text: 'Dear all,\n\nWe meet at 10 at the old crane. Tell me if you come, so that there is enough soup.\n\nRosalind', from: FORTY[17]!, ago: 0.5, row: { group: 'needs', why: 'Rosalind asks who comes on Sunday', unread: true }, mail: { to: [ME, ...FORTY.slice(0, 12)], cc: FORTY.slice(12) } },
  { id: 'odd-arabic', subject: 'موعد اجتماع يوم الخميس في المتحف', text: 'مرحبا إيناس،\n\nهل يناسبك أن نلتقي يوم الخميس في الساعة 14:00 أمام المتحف؟ سأحضر النماذج الجديدة معي.\n\nمع أطيب التحيات،\nليلى حداد', from: who('ليلى حداد', 'layla.haddad@mashrabiya.example'), ago: 0.8, row: { group: 'needs', why: null, unread: true } },
  { id: 'odd-japanese', subject: '展覧会ポスターの色校正について', text: 'イネス様\n\nお世話になっております。ポスターの色校正をお送りしました。木曜日までにご確認いただけますでしょうか。青の色味が少し濃く出ておりますので、その点もご覧ください。\n\nよろしくお願いいたします。\n佐藤 美咲', from: who('佐藤 美咲', 'misaki.sato@inkroom.example'), ago: 1, row: { group: 'needs', unread: true } },
  { id: 'odd-long', subject: 'Re: Fwd: Re: AW: The very long story of the sign above the door, the council, the two neighbours and the lamp that nobody wanted to pay for in the first place', text: `Hi Ines,\n\nEverything about it is here:\nhttps://council.example/planning/applications/2026/${'signs-and-lamps-'.repeat(12)}?reference=88213\n\nBest,\nMaximiliane`, from: who('Prof. Dr. Maximiliane Schwarzenberger-Lindenthal von und zu Hohenbrunn', 'maximiliane.schwarzenberger-lindenthal@institut-fuer-stadtgeschichte.example'), ago: 1.4, row: { group: 'needs', why: 'Maximiliane wants to know who pays for the lamp, and whether the council was told before the summer', due: Date.UTC(2026, 11, 9, 12), starred: true, labels: ['clients', 'print'] }, mail: { files: ELEVEN.slice(3, 4) } },
  { id: 'odd-files', subject: 'Everything for the new studio', text: 'Hi Ines,\n\nHere is all of it.\n\nOscar', from: who('Oscar Lind', 'oscar@saltmarsh.example'), ago: 2, mail: { files: ELEVEN } },
  { id: 'odd-newsletter', subject: 'The Seed List, winter', html: NEWSLETTER, text: 'The Seed List. Every seed we have this winter, in one long letter.', from: who('The Seed List', 'letters@seeds.example'), ago: 3, mail: { unsubscribe: { way: 'page', to: 'https://seeds.example/leave' } } },
  { id: 'odd-picture', subject: 'Only this weekend', html: '<a href="https://shop.example"><img src="mail-picture:1" width="600" height="900" alt=""></a>', text: '', from: who('Tern & Tide', 'hello@ternandtide.example'), ago: 4, mail: { pictures: 1, unsubscribe: { way: 'press', to: 'ternandtide.example' } } },
  { id: 'odd-empty', subject: 'Photo', html: '', text: '', from: who('Lena Quist', 'lena@quistphoto.example'), ago: 5 },
  { id: 'odd-invite-days', subject: 'Invitation: Studio days by the sea', text: 'Three days, one house, no phones.', from: who('Oscar Lind', 'oscar@saltmarsh.example'), ago: 6, mail: { invite: invite({ allDay: true, start: LATER, end: LATER + 3 * DAY }) } },
  { id: 'odd-invite-off', subject: 'Cancelled: Studio days by the sea', text: 'The house has no heating.', from: who('Oscar Lind', 'oscar@saltmarsh.example'), ago: 7, mail: { invite: invite({ method: 'cancel', start: LATER + 9 * 3_600_000, end: LATER + 10 * 3_600_000 }) } },
  { id: 'odd-copies', subject: 'Rent for January', text: 'The rent for January is the same as before.', from: who('Ropewalk Yard', 'office@ropewalkyard.example'), ago: 8, mail: { copies: 3, replyTo: [who('Ropewalk Yard, letters', 'letters@ropewalkyard.example')], cc: [who('Tomás Rey', 'tomas@saltmarsh.example')], bcc: [ME] } },
];

type Held = { messages: Partial<Message>[] };
type World = { now: () => number; plant: (seed: object) => Held; changed: (held: Held[]) => void };
/** Puts these mails into the made-up mailbox, as if they had just come. */
export const bring = async (page: Page, ...ids: string[]): Promise<void> => {
  const all = ODD.filter((one) => !ids.length || ids.includes(one.id)).map((one) => ({ ...one, ago: one.ago ?? 1 }));
  await page.evaluate((odd) => {
    const world = window.standIn as unknown as World;
    world.changed(odd.map(({ id, subject, text = '', html, from, ago, row = {}, mail = {} }) => {
      const held = world.plant({ id, subject, group: 'rest', ...row, m: [['dana', world.now() - ago * 3_600_000, text, html === undefined ? {} : { page: html }]] }), [message] = held.messages;
      Object.assign(message!, { from, to: [{ name: 'Ines Marlow', email: 'ines@saltmarsh.example' }], ...mail });
      return held;
    }));
  }, all);
  // The page has heard of them when the newest is there. Those of the last group stand out of view.
  if (all.some((one) => one.row?.group === 'needs')) await expect(page.locator('.row[data-row^="odd-"]').first()).toBeAttached(); else await page.waitForTimeout(100);
};
/** Answers come so late that one sees what stands there until then. */
export const wait = (page: Page) => page.evaluate(() => { window.standIn.slow = 60_000; });
