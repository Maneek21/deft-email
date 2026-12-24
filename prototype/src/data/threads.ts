import type { Attachment, Message, Thread } from '../lib/types';
import { at } from '../lib/time';
import { md } from '../lib/html';
import { NEWSLETTERS } from './newsletters';

type More = Partial<Pick<Message, 'cc' | 'quoted' | 'files' | 'invite' | 'page' | 'delivery'>>;
const file = (id: string, name: string, kb: number, kind: Attachment['kind'], preview?: string): Attachment => ({ id, name, size: kb * 1024, kind, preview });
type Seed = Omit<Thread, 'msgs' | 'place' | 'unread' | 'box' | 'group'> & Partial<Pick<Thread, 'place' | 'unread' | 'box' | 'group'>> & { m: [from: string, when: number, text: string, more?: More & { to?: string[] }][] };

const BOX_PERSON: Record<string, string> = { ines: 'ines', hello: 'hello@saltmarsh.example', accounts: 'accounts@saltmarsh.example' };

function build(seed: Seed): Thread {
  const { m, ...rest } = seed;
  const box = rest.box ?? 'ines';
  const outsiders = [...new Set(m.map((one) => one[0]).filter((id) => !['ines', 'tomas', 'priya', 'jonas', 'hanne', 'oscar', 'bea'].includes(id)))];
  return {
    group: 'rest', place: 'inbox', unread: false, ...rest, box,
    msgs: m.map(([from, when, text, more = {}], i) => ({
      id: `${seed.id}-${i + 1}`, from, at: when, html: md(text),
      to: more.to ?? (outsiders.includes(from) ? [BOX_PERSON[box]] : outsiders.length ? outsiders : ['ines']),
      ...more,
    })),
  };
}

const seeds: Seed[] = [
  // ── Needs you ─────────────────────────────────────────────────
  {
    id: 'home', subject: 'Homepage, round 3', group: 'needs', unread: true, client: 'brightwell', why: 'Amara asks for your OK on an extra half day', due: at(3, '12:00'),
    ask: { title: 'Approve the extra half day for the Brightwell homepage', who: 'ines' },
    keep: { title: 'Brightwell homepage: what was agreed', text: 'Green stays at #1F6F5C on buttons, never on text.\nOne booking button per screen, and it says "Book a visit".\nTeam photo instead of stock pictures. Lena Quist takes it on December 15.\nDr. Fisk signs off the final page.' },
    defty: {
      draft: 'Hi Amara,\n\nThe extra half day is fine, and the price stays at €38,400.\n\nThe booking button moves to the top on phones. You will have the page by Thursday evening, in time for Dr. Fisk on Friday.\n\nThe team photo cannot be in it yet: Lena takes it on December 15. Could Dr. Fisk approve the page on Friday with the old photo, and we put the new one in on December 16?',
      short: 'Hi Amara,\n\nThe half day is fine, at no extra cost. The button moves to the top by Thursday evening. The team photo follows after the shoot on December 15. Is that OK for Dr. Fisk?',
      warm: 'Hi Amara,\n\nThank you for going through it so carefully. The extra half day is on us, the price stays at €38,400.\n\nThe booking button moves to the top on phones. You will have the page by Thursday evening, so Dr. Fisk can look at it in peace on Friday.\n\nThe team photo has to wait a few days: Lena takes it on December 15. Would it be all right if Dr. Fisk approves the page with the old photo, and we put yours in on December 16?',
      read: [{ label: '12 messages in this thread', kind: 'messages' }, { label: 'BRW-31 Homepage build', kind: 'task', ref: 'BRW-31' }, { label: 'Brightwell Dental', kind: 'record', ref: 'brightwell' }, { label: 'What a fixed price covers', kind: 'knowledge', ref: 'k-fixed' }, { label: 'Priya\'s private note', kind: 'note' }],
      open: [{ text: 'Is the extra half day OK, and does it change the price?', msg: 12 }, { text: 'The final page is due by Friday noon.', msg: 12 }, { text: 'Amara wants the team photo in it, but the shoot is on December 15.', msg: 10 }],
      agreed: [{ text: 'Green stays at #1F6F5C, on buttons only.', msg: 5 }, { text: 'One booking button per screen: "Book a visit".', msg: 7 }, { text: 'Team photo instead of stock pictures, shoot on December 15.', msg: 10 }],
    },
    m: [
      ['priya', at(-20, '09:40'), 'Hi Amara,\n\nThe first homepage is ready. Two directions, both on the attached page. The left one leads with booking, the right one with the team.\n\nWhich feels more like you?\n\nPriya', { cc: ['ines'], files: [file('f-home1', 'homepage-directions.png', 1840, 'image', 'home-two')] }],
      ['amara', at(-19, '15:22'), 'Hi Priya,\n\nThe left one. People come to us to book, not to read about us.\n\nDr. Fisk likes the photo on the right though. Could we have both?', { to: ['priya'], cc: ['ines'] }],
      ['priya', at(-18, '10:05'), 'We can. Booking stays on top and the team comes right under it. New version on Monday.', { cc: ['ines'] }],
      ['priya', at(-15, '16:48'), 'Round 2 is here. The green is darker so white text can be read on it.', { cc: ['ines'], files: [file('f-home2', 'homepage-round-2.png', 2210, 'image', 'home-one')] }],
      ['amara', at(-14, '11:12'), 'Much better. The green is right now, please keep exactly that one (#1F6F5C) and only on buttons.\n\nOne thing: there are three booking buttons on the first screen. It feels pushy.', { to: ['priya'], cc: ['ines', 'fisk'] }],
      ['bea', at(-13, '09:15'), 'Agree on the buttons. I would keep one, and call it "Book a visit". "Book now" sounds like an airline.', { cc: ['priya', 'ines'] }],
      ['amara', at(-13, '09:50'), '"Book a visit" it is. One per screen.', { to: ['bea'], cc: ['priya', 'ines'] }],
      ['fisk', at(-12, '20:31'), 'Hello all,\n\nI looked at this on my phone tonight. Are these our own people in the photo? They look like models.\n\nL. Fisk', { to: ['priya'], cc: ['amara', 'ines'] }],
      ['priya', at(-11, '08:58'), 'You are right, that is a stock picture. I would rather show your team. Lena Quist took the photos for two other clients of ours and has December 15 free.', { to: ['fisk', 'amara'], cc: ['ines'] }],
      ['amara', at(-11, '13:20'), 'December 15 works for all four practices. I will ask people to be there at 9.', { to: ['priya'], cc: ['ines', 'fisk'] }],
      ['priya', at(-4, '17:30'), 'Round 3. One button, new text from Bea, and a place for the team photo.\n\nThis is the page we would build.', { cc: ['ines'], files: [file('f-home3', 'homepage-round-3.png', 2350, 'image', 'home-one'), file('f-home3n', 'notes-round-3.pdf', 184, 'pdf', 'notes')] }],
      ['amara', at(-1, '16:42'), 'Hi Ines, hi Priya,\n\nWe are nearly there. Two things before I can say yes:\n\n- On a phone the booking button is below the photo. It has to be the first thing people see.\n- The team photo should be in the final page, not added later.\n\nPriya says this is about half a day more. Are you OK with that, Ines, and does it change the price?\n\nDr. Fisk wants to see the final page by Friday noon, before he flies out.\n\nThank you,\nAmara', { to: ['ines', 'priya'], cc: ['fisk'], quoted: 'On Fri, Dec 4, Priya Nair wrote:\nRound 3. One button, new text from Bea, and a place for the team photo. This is the page we would build.' }],
    ],
  },
  {
    id: 'po', subject: 'Invoice 2041 has no PO number', box: 'accounts', group: 'needs', unread: true, client: 'northgate', why: 'Gita cannot pay until the PO number is on it',
    replying: { who: 'tomas', since: at(0, '10:22'), text: 'Hi Gita,\n\nSorry about that. Here is invoice 2041 again with PO 88213 on it. The amount and the due date' },
    ask: { title: 'Send Northgate invoice 2041 with PO 88213', who: 'tomas' },
    keep: { title: 'Northgate: how to invoice', text: 'Every invoice needs a PO number, or their system sends it back.\nThe PO for the spring campaign is 88213.\nInvoices go to finance@northgatecycles.example, not to Felix.' },
    defty: { draft: 'Hi Gita,\n\nSorry about that. Invoice 2041 is attached again, now with PO 88213 on it. The amount (€4,800) and the due date (December 15) stay the same.\n\nWe will put the PO number on every invoice from now on.', short: 'Hi Gita,\n\nHere is invoice 2041 again with PO 88213. Amount and due date stay the same.', read: [{ label: '2 messages in this thread', kind: 'messages' }, { label: 'Invoice 2041.pdf', kind: 'file', ref: 'f-2041' }, { label: 'Northgate Cycles', kind: 'record', ref: 'northgate' }], open: [{ text: 'A new copy of invoice 2041 with PO 88213 on it.', msg: 2 }], agreed: [{ text: 'Invoice 2041 is €4,800, due December 15.', msg: 1 }] },
    m: [
      ['tomas', at(-6, '09:02'), 'Hi Gita,\n\nInvoice 2041 for the spring campaign is attached: €4,800, due December 15.\n\nTomás\nSaltmarsh Studio, Accounts', { files: [file('f-2041', 'Invoice 2041.pdf', 96, 'pdf', 'invoice')] }],
      ['gita', at(0, '08:55'), 'Good morning,\n\nInvoice 2041 has come back to me. There is no PO number on it, so our system will not take it. The PO for the spring campaign is **88213**.\n\nCould you send a new copy today? Our last payment run this year is on Thursday.\n\nKind regards,\nGita Rao'],
    ],
  },
  {
    id: 'proof', subject: 'Annual report: printer\'s proof for sign-off', group: 'needs', unread: true, client: 'kestrel', why: 'Sign-off needed before the press slot', due: at(1, '15:00'),
    ask: { title: 'Sign off the Kestrel annual report proof', who: 'hanne' },
    keep: { title: 'Kestrel annual report: print details', text: '4,000 copies, 48 pages, uncoated 120 g.\nPressworks prints on December 10. The slot is lost without sign-off by 3 PM the day before.' },
    defty: { draft: 'Hi Marcus,\n\nThe proof is good to print from our side. We checked the two pages you asked about: the figure on page 12 now reads 2,300 homes, and Ruth\'s name is spelled right on page 3.\n\nWe will tell Pressworks today, so the Thursday slot is safe.', short: 'Hi Marcus,\n\nGood to print from our side. We will tell Pressworks today.', read: [{ label: '3 messages in this thread', kind: 'messages' }, { label: 'KES-12 Print the annual report', kind: 'task', ref: 'KES-12' }, { label: 'report-proof-v4.pdf', kind: 'file', ref: 'f-proof' }], open: [{ text: 'Is the proof good to print?', msg: 3 }], agreed: [{ text: '4,000 copies on uncoated paper.', msg: 1 }] },
    m: [
      ['hanne', at(-5, '14:10'), 'Hi Marcus,\n\nPressworks has the files. 4,000 copies on uncoated paper, as agreed. You will get a proof early next week.'],
      ['marcus', at(-5, '15:02'), 'Thank you Hanne. Please look at page 12 again, I think the number of homes is last year\'s. And Ruth is Adeyemi with an i at the end.', { to: ['hanne'], cc: ['ines'] }],
      ['marcus', at(0, '09:31'), 'Morning both,\n\nThe proof came in from Pressworks. Ruth and I have read it and we are happy.\n\nCan you check it once more and tell us if it is good to print? They need a yes by tomorrow at 3 PM or we lose the Thursday slot.\n\nMarcus', { to: ['ines', 'hanne'], files: [file('f-proof', 'report-proof-v4.pdf', 6420, 'pdf', 'report')] }],
    ],
  },
  {
    id: 'walk', subject: 'Invitation: Salt and Light walkthrough', group: 'needs', unread: true, client: 'tidewater', why: 'Invitation for Thursday, 2 PM', due: at(2, '14:00'),
    ask: { title: 'Prepare for the Salt and Light walkthrough', who: 'hanne' },
    defty: { draft: 'Hi Sofia,\n\nThursday at 2 PM works. Hanne and I will both come.\n\nWe will bring the two poster sizes, so we can hold them up in the room.', read: [{ label: '1 message in this thread', kind: 'messages' }, { label: 'Your calendar for Thursday', kind: 'record', ref: 'tidewater' }], open: [{ text: 'Can you come on Thursday at 2 PM?', msg: 1 }] },
    m: [['sofia', at(0, '07:48'), 'Dear Ines,\n\nThe walls in gallery 2 are painted, so this is a good moment to see the room before the posters are final. Can you and Hanne come on Thursday?\n\nBring comfortable shoes, the lift is out.\n\nSofia', { to: ['ines', 'hanne'], invite: { title: 'Salt and Light walkthrough', start: at(2, '14:00'), end: at(2, '14:45'), place: 'Tidewater Museum, gallery 2', organiser: 'sofia' } }]],
  },
  {
    id: 'lead', subject: 'New website for a law firm', box: 'hello', group: 'needs', unread: true, client: 'palisade', why: 'New enquiry, asks for a call this week',
    ask: { title: 'Call Henrik Stone about a new website', who: 'ines' },
    defty: { draft: 'Dear Mr. Stone,\n\nThank you for writing. A site for a firm of nine is the size of work we do most.\n\nOur website projects start at €18,000 and take ten to twelve weeks. Moving your old articles is part of that.\n\nWould Wednesday at 2 PM or Thursday at 10 AM suit you for a call of half an hour?', short: 'Dear Mr. Stone,\n\nYes, this is work we do. Projects like yours start at €18,000. Does Thursday at 10 AM suit you for a short call?', warm: 'Dear Mr. Stone,\n\nThank you for writing, and please thank Ms. Oduya for passing on our name.\n\nA site for a firm of nine is the size of work we enjoy most. Projects like this start at €18,000 and take ten to twelve weeks, and moving your old articles is part of that.\n\nWould Wednesday at 2 PM or Thursday at 10 AM suit you for a call?', read: [{ label: '1 message in this thread', kind: 'messages' }, { label: 'Price guide for new websites', kind: 'knowledge', ref: 'k-price' }, { label: 'Your calendar this week', kind: 'record', ref: 'palisade' }], open: [{ text: 'A call this week.', msg: 1 }, { text: 'A rough price, before the partners meet on December 17.', msg: 1 }] },
    m: [['henrik', at(0, '08:12'), 'Dear Saltmarsh team,\n\nAmara Oduya at Brightwell Dental gave me your name. We are nine lawyers, and our website is ten years old. It works on nothing smaller than a desk.\n\nWe would like:\n\n- a plain site that people can read\n- a page for each lawyer\n- a way to move about 140 old articles\n\nCould we speak this week? A rough price would help me, our partners meet on December 17.\n\nHenrik Stone\nPalisade Legal']],
  },
  {
    id: 'labels', subject: 'Final label files', group: 'needs', client: 'lumen', why: 'Your reply was not sent',
    ask: { title: 'Get the label files to Colette', who: 'priya' },
    m: [
      ['colette', at(-1, '11:20'), 'Bonjour Ines,\n\nThe printer starts on Wednesday. Can you send me the final label files, the big ones please, not the small previews?\n\nColette'],
      ['ines', at(-1, '17:55'), 'Hi Colette,\n\nHere they are: six labels, print size, with the bleed you asked for.\n\nInes', { files: [file('f-labels', 'labels-print.zip', 48200, 'zip')], delivery: { state: 'failed', why: 'The attachment is 47 MB. lumenandrye.example takes mail up to 25 MB.', fix: 'Send a link to the file instead' } }],
    ],
  },
  {
    id: 'ravi', subject: 'Rate for the museum drawings', group: 'needs', client: 'tidewater', why: 'Ravi asks you to confirm €1,450',
    ask: { title: 'Confirm Ravi\'s rate for the museum drawings', who: 'ines' },
    defty: { draft: 'Hi Ravi,\n\nYes, €1,450 for the six drawings is confirmed, with two rounds of changes.\n\nPlease send the first two by December 18. The purchase order comes from Tomás today.', read: [{ label: '3 messages in this thread', kind: 'messages' }, { label: 'TID-7 Drawings for Salt and Light', kind: 'task', ref: 'TID-7' }], open: [{ text: 'Is €1,450 for six drawings confirmed?', msg: 3 }], agreed: [{ text: 'Six drawings, two rounds of changes.', msg: 2 }] },
    m: [
      ['hanne', at(-7, '13:30'), 'Hi Ravi,\n\nWe need six small drawings for Salt and Light: nets, ropes, lamps, that world. What would you charge?', { cc: ['ines'] }],
      ['ravi', at(-6, '10:45'), 'Hi Hanne, I would love that. €1,450 for all six, with two rounds of changes.', { to: ['hanne'], cc: ['ines'] }],
      ['ravi', at(-1, '14:05'), 'Hi Ines,\n\nHanne says you have the last word on money. Is €1,450 confirmed? I can start on Thursday and send the first two on December 18.\n\nRavi'],
    ],
  },

  // ── Waiting on others ─────────────────────────────────────────
  {
    id: 'three', subject: 'Spring campaign: three directions', group: 'waiting', client: 'northgate', why: 'You asked Felix to choose, 4 days ago',
    m: [
      ['felix', at(-8, '16:14'), 'Hi Ines, looking forward to the ideas. Keep in mind that e-bikes are 60% of what we sell now.'],
      ['ines', at(-4, '12:30'), 'Hi Felix,\n\nThree directions for spring, one page each:\n\n- **First ride**: people who have not been on a bike for years\n- **Shorter than you think**: real trips across town, with real times\n- **Mud season**: the honest one\n\nWe like the second one best. Which one should we work out? If we hear by December 11, the first ads can run on February 1.\n\nInes', { files: [file('f-dir', 'spring-directions.pdf', 3120, 'pdf', 'directions')] }],
    ],
  },
  { id: 'agreement', subject: 'Agreement for brand and signs', group: 'waiting', client: 'maplerow', why: 'Not signed yet, sent 6 days ago', m: [['wren', at(-7, '09:10'), 'Hello Ines, we said yes! Please send over the paperwork and we will get going in January.'], ['ines', at(-6, '10:00'), 'Hi Wren,\n\nThat is good news. The agreement is attached: €7,800, starting January 11. Sign it whenever you are ready and we will plan the first visit.\n\nInes', { files: [file('f-agree', 'Agreement Maple Row.pdf', 210, 'pdf', 'agreement')] }]] },
  { id: 'quote', subject: 'Price for 4,000 annual reports', group: 'waiting', client: 'kestrel', why: 'You asked Petra for a price, yesterday', m: [['ines', at(-1, '09:25'), 'Hi Petra,\n\nWhat would 500 more copies cost if we add them to the same run? Marcus asked this morning.\n\nInes', { to: ['petra'] }]] },
  { id: 'harbour', subject: 'Permission for the harbour photographs', group: 'waiting', client: 'tidewater', why: 'The archive answers within 10 days, 5 left', m: [['ines', at(-5, '11:40'), 'Hello,\n\nWe would like to use photographs 1911-044 and 1911-052 on posters for Salt and Light. Print only, 300 copies, March to June.\n\nInes Marlow'], ['archive', at(-5, '11:41'), 'Thank you for your request. We have received it and will answer within 10 working days.']] },
  { id: 'treat', subject: 'Text for the five treatment pages', group: 'waiting', client: 'brightwell', why: 'Bea asked Dr. Fisk to check the facts, 3 days ago', m: [['bea', at(-3, '15:20'), 'Dear Dr. Fisk,\n\nHere is the text for the five treatment pages. Could you check the medical facts? Two sentences are marked in yellow, I was not sure about them.\n\nBea', { to: ['fisk'], cc: ['amara', 'ines'], files: [file('f-treat', 'treatment-pages.docx', 88, 'doc', 'treatment')] }]] },
  { id: 'names', subject: 'Tenant stories: names and consent', group: 'waiting', client: 'kestrel', why: 'Marcus collects the forms, 2 of 5 are in', m: [['hanne', at(-9, '10:15'), 'Hi Marcus, we need a signed form from each of the five tenants before their photos can be printed.', { cc: ['ines'] }], ['marcus', at(-2, '16:30'), 'Two are in, attached. The other three have promised theirs this week.', { to: ['hanne'], cc: ['ines'], files: [file('f-consent', 'consent-forms-1-2.pdf', 540, 'pdf', 'forms')] }]] },

  // ── Everything else ───────────────────────────────────────────
  { id: 'gutter', subject: 'The page that got shorter', unread: true, m: [['gutter', at(0, '10:02'), 'Issue 118. A museum cut its opening page from 900 words to 40, and more people came. Also: three good footers.', { page: NEWSLETTERS.gutter }]] },
  { id: 'cloudinv', subject: 'Your invoice for December', box: 'accounts', unread: true, m: [['cloudbarn', at(0, '06:00'), 'Your invoice for December is €86.40. It will be taken from the card ending in 0019 on December 12.', { page: NEWSLETTERS.receipt, files: [file('f-cloud', 'cloudbarn-2026-12.pdf', 61, 'pdf', 'cloud')] }]] },
  { id: 'lena', subject: 'December 15: what to wear', unread: true, client: 'brightwell', m: [['lena', at(0, '09:12'), 'Hi Ines,\n\nFor the photos at Brightwell: plain colours, no small stripes, and please no white coats for everyone. Two or three coats are enough.\n\nI will be there at 8 to set up the lights.\n\nLena']] },
  { id: 'fennel', subject: 'Thank you, and a small thing', box: 'hello', unread: true, m: [['dana', at(-1, '21:40'), 'Hi all,\n\nThe new menu is up and people keep taking it home. Best money we spent this year.\n\nSmall thing: the phone number on the back has two digits the wrong way round. No rush, we have 300 left.\n\nDana']] },
  { id: 'numbers', subject: 'Raise your prices in January, not in June', m: [['numbers', at(-1, '07:00'), 'Clients expect a new price with a new year. Here is a letter you can copy, and the three sentences to leave out.', { page: NEWSLETTERS.numbers }]] },
  { id: 'rail', subject: 'Your tickets for Friday', m: [['rail', at(-1, '13:15'), 'Two tickets, Friday, December 11. Out at 8:04 AM, back at 5:32 PM. Seats 41 and 42 in coach C. Show the code on your phone.', { files: [file('f-rail', 'tickets.pdf', 72, 'pdf', 'ticket')] }]] },
  { id: 'coffee', subject: 'Your order is on its way', m: [['morrow', at(-1, '10:20'), 'Four bags of the house blend left our roastery this morning. They should be with you tomorrow.']] },
  { id: 'noor', subject: 'Portfolio, junior designer', box: 'hello', m: [['noor', at(-1, '18:02'), 'Hello,\n\nI saw that you are looking for a junior designer. My portfolio is attached. The library project on page 6 is the one I am proud of.\n\nI can start in February.\n\nNoor Haddad', { files: [file('f-noor', 'noor-haddad-portfolio.pdf', 8900, 'pdf', 'portfolio')] }]] },
  { id: 'idris', subject: 'Question about the internship', box: 'hello', m: [['idris', at(-2, '12:08'), 'Hi, is the internship for the summer paid, and could I do it four days a week? I have a class on Wednesdays.\n\nIdris'], ['oscar', at(-1, '09:30'), 'Hi Idris, yes, it is paid, and four days is fine. Send us two or three things you have made.\n\nOscar']] },
  { id: 'board', subject: 'From the board', client: 'kestrel', m: [['ruth', at(-1, '15:18'), 'Dear Ines,\n\nThe board saw the annual report last night. One member said it was the first one she had read to the end.\n\nThank you to everyone who worked on it.\n\nRuth Adeyemi']] },
  { id: 'ledger', subject: '3 payments have no receipt', box: 'accounts', m: [['ledger', at(-1, '08:00'), 'Three card payments from November have no receipt yet: Morrow Coffee €64.00, Coastline Rail €112.50, Typehaus €240.00.']] },
  { id: 'lift', subject: 'Lift out of service on Wednesday', m: [['building', at(-1, '08:45'), 'Dear tenants, the lift will be serviced on Wednesday, December 9, from 8 AM to noon. Please use the stairs on the yard side.']] },
  { id: 'typerec', subject: 'Receipt: Orrin, 5 desktop licences', box: 'accounts', m: [['typehaus', at(-2, '11:32'), 'Thank you. You bought Orrin, five desktop licences and one web licence, for €240.00. The files are in your account.', { files: [file('f-type', 'typehaus-receipt.pdf', 44, 'pdf', 'type-receipt')] }]] },
  { id: 'gclass', subject: 'Photos of the Fernside store', client: 'northgate', m: [['felix', at(-2, '14:26'), 'Hi Oscar, the photos of the new store are in the zip. The one with the blue door is my favourite.', { to: ['oscar'], cc: ['ines'], files: [file('f-store', 'fernside-photos.zip', 22100, 'zip'), file('f-door', 'blue-door.jpg', 3100, 'image', 'photo-door')] }], ['oscar', at(-2, '14:50'), 'Got them, thank you. The blue door it is.']] },
  { id: 'crumb', subject: 'New bread, new label?', client: 'lumen', m: [['colette', at(-2, '08:31'), 'We are testing a walnut loaf. If it stays, we need a seventh label in January. I will know after Christmas.\n\nColette'], ['priya', at(-2, '09:04'), 'Happy to. The set was made to grow, so this is a small job.']] },
  { id: 'northlight', subject: 'The programme is here', m: [['northlight', at(-2, '10:00'), 'Sixty talks, four stages and one very long table. Early tickets until December 31.', { page: NEWSLETTERS.festival }]] },
  { id: 'status', subject: 'Resolved: slow backups', box: 'hello', m: [['cloudstatus', at(-3, '04:12'), 'Backups were slower than usual between 1 AM and 3 AM. No data was lost. Everything is back to normal.']] },
  { id: 'grant', subject: 'Small business grant: dates for 2027', m: [['council', at(-3, '09:00'), 'Applications for the 2027 small business grant open on January 18 and close on February 26. The form is shorter this year.']] },
  { id: 'signed', subject: 'Signed: packaging refresh', client: 'lumen', m: [['colette', at(-4, '10:11'), 'Signed! Let us make something people keep on the shelf.', { files: [file('f-signed', 'Agreement Lumen and Rye, signed.pdf', 230, 'pdf', 'agreement')] }]] },
  { id: 'parcel', subject: 'Delivered to your front desk', m: [['courier', at(-4, '12:44'), 'Your parcel from Pressworks was delivered at 12:41 PM and signed for by O. Lind.']] },
  { id: 'insure', subject: 'Your cover renews on January 1', box: 'accounts', m: [['mutual', at(-4, '07:30'), 'Your business cover renews on January 1 for €1,284.00 a year. You do not have to do anything. To change your cover, write to us before December 20.', { files: [file('f-cover', 'cover-2027.pdf', 320, 'pdf', 'cover')] }]] },
  { id: 'college', subject: 'Can two students visit?', box: 'hello', m: [['college', at(-4, '15:02'), 'Hello, two of our second-year students would like to spend a morning at a studio in January. Would you have them?'], ['bea', at(-3, '09:40'), 'With pleasure. January 21 in the morning? We will give them something real to do.'], ['college', at(-3, '10:15'), 'January 21 is perfect. Thank you, they will be thrilled.']] },
  { id: 'fonts', subject: 'New from Typehaus: Orrin Text', m: [['typehaus', at(-5, '09:00'), 'Orrin now has a cut for small sizes. If you own the desktop licence, the first weight is free.', { page: NEWSLETTERS.type }]] },
  { id: 'asp', subject: 'Do you still do signs?', box: 'hello', m: [['viktor', at(-5, '13:12'), 'Hello, you made a sign for my brother in 2023. Do you still do that? I have two vans.'], ['oscar', at(-5, '16:00'), 'Hi Viktor, we do. Send us a photo of the vans and tell us when you need them.'], ['viktor', at(-5, '16:20'), 'Photos next week. No hurry before spring.']] },
  { id: 'paid', subject: 'Paid: invoice 2037', box: 'accounts', client: 'kestrel', m: [['tomas', at(-20, '10:00'), 'Invoice 2037 for the annual report is attached: €8,450, due December 4.', { to: ['marcus'], files: [file('f-2037', 'Invoice 2037.pdf', 94, 'pdf', 'invoice-2037')] }], ['marcus', at(-7, '09:50'), 'Paid this morning.']] },
  { id: 'hosting', subject: 'Moving the Brightwell site', client: 'brightwell', m: [['jonas', at(-7, '11:05'), 'Hi Amara, the new site can live on the same host as the old one. I only need the login of whoever set it up.', { cc: ['ines'] }], ['amara', at(-6, '16:40'), 'That was my cousin. I will get it from him this weekend and be very nice about it.', { to: ['jonas'], cc: ['ines'] }]] },
  { id: 'xmas', subject: 'We close from December 24 to January 3', m: [['petra', at(-7, '08:20'), 'Dear customers, our presses stop on December 24 and start again on January 4. Last files for this year: December 17.']] },
  { id: 'posters', subject: 'Poster sizes for the tram stops', client: 'tidewater', m: [['sofia', at(-8, '14:00'), 'The tram company takes 119 x 175 cm only. No exceptions, I asked twice.', { to: ['hanne'], cc: ['ines'] }], ['hanne', at(-8, '14:25'), 'Good to know before we start. 119 x 175 it is, and A3 for the shops.']] },
  { id: 'lunch', subject: 'Lunch on the 17th', m: [['wren', at(-8, '12:12'), 'If you are near the nursery on the 17th, the soup is on us. The glasshouse is warm even in December.'], ['ines', at(-8, '13:00'), 'I will find a reason to be near.']] },
  { id: 'type2', subject: 'Invoice for the Brightwell shoot', box: 'accounts', client: 'brightwell', m: [['lena', at(-9, '17:00'), 'Hi Tomás, the first half for December 15 is attached, €600. The rest after the shoot.', { files: [file('f-lena', 'quist-photo-0612.pdf', 70, 'pdf', 'invoice-lena')] }], ['tomas', at(-8, '09:15'), 'Paid, thank you Lena.']] },
  { id: 'seo2', subject: 'Re: your website', box: 'hello', m: [['viktor', at(-10, '10:30'), 'Your website says you are closed on Fridays. My brother says you are not. Who is right?'], ['bea', at(-10, '10:41'), 'Your brother. We fixed it, thank you.']] },
  { id: 'gradu', subject: 'Reference for Mina', m: [['college', at(-12, '09:30'), 'Hello Ines, Mina gave your name as a reference for her master\'s. Two or three sentences are enough.'], ['ines', at(-12, '11:10'), 'Gladly. Mina asked better questions than most clients do, and then drew the answers. Take her.']] },
  { id: 'windows', subject: 'Window front, first sketch', client: 'lumen', m: [['priya', at(-14, '16:00'), 'Colette, one sketch for the window. Bread in the middle, everything else out of its way.', { cc: ['ines'], files: [file('f-window', 'window-sketch.png', 1420, 'image', 'window')] }], ['colette', at(-14, '18:45'), 'Oh, this is lovely. Yes.', { to: ['priya'], cc: ['ines'] }]] },
  { id: 'rent', subject: 'Yard party: who brings what', m: [['building', at(-15, '10:00'), 'The yard party is on December 18 from 5 PM. The bakery brings bread, the studio on the first floor has offered lights. What can you bring?'], ['oscar', at(-14, '09:00'), 'We bring the music and an extension lead that is long enough.', { to: ['building'], cc: ['ines'] }]] },
  { id: 'jan', subject: 'January numbers', client: 'northgate', m: [['felix', at(-16, '11:22'), 'Visits are up 18% since the new product pages. My boss has stopped asking what we pay you for.', { to: ['oscar'], cc: ['ines'] }], ['oscar', at(-16, '11:30'), 'We will frame that sentence.']] },

  // ── Other places ──────────────────────────────────────────────
  { id: 'snooze1', subject: 'Renew the design tool licences', place: 'snoozed', box: 'accounts', snoozedUntil: at(6, '08:00'), m: [['typehaus', at(-6, '09:00'), 'Your studio licence ends on December 31. Renew before December 20 to keep this year\'s price.']] },
  { id: 'snooze2', subject: 'Panel on small studios', place: 'snoozed', snoozedUntil: at(1, '08:00'), m: [['northlight', at(-9, '15:30'), 'Dear Ines, would you join a panel on running a small studio? It is on April 17 at 11 AM. We need to know by December 16.']] },
  { id: 'sched', subject: 'Season\'s greetings from Saltmarsh', place: 'sent', client: 'kestrel', m: [['ines', at(-1, '17:10'), 'Dear Marcus,\n\nA good year with you, and a report people read to the end. We are closed from December 24 to January 3.\n\nHave a quiet Christmas,\nInes', { to: ['marcus'], cc: ['ruth'], delivery: { state: 'scheduled', at: at(14, '09:00') } }]] },
  { id: 'arch1', subject: 'Kick-off notes, Salt and Light', place: 'archive', client: 'tidewater', m: [['hanne', at(-40, '16:00'), 'Dear Sofia, thank you for today. Three things we took home: light matters more than objects, visitors come in pairs, and nobody reads the third panel.', { cc: ['ines'] }], ['sofia', at(-39, '09:10'), 'That is exactly it. The third panel is now a bench.', { to: ['hanne'], cc: ['ines'] }]] },
  { id: 'arch2', subject: 'Brightwell: offer accepted', place: 'archive', client: 'brightwell', m: [['ines', at(-62, '10:00'), 'Dear Dr. Fisk, our offer for the new website is attached: €38,400, live on January 18.', { files: [file('f-offer', 'Offer Brightwell.pdf', 260, 'pdf', 'agreement')] }], ['fisk', at(-60, '19:22'), 'We accept. Mrs. Oduya will be your contact.\n\nL. Fisk']] },
  { id: 'arch3', subject: 'Workshop with the store managers', place: 'archive', client: 'northgate', m: [['felix', at(-45, '09:00'), 'All six managers are coming. They have opinions.'], ['oscar', at(-45, '09:20'), 'Good. We bring paper and coffee.']] },
  { id: 'arch4', subject: 'New key cards', place: 'archive', m: [['building', at(-70, '08:00'), 'New key cards for the yard are ready at the front desk. The old ones stop working on October 1.']] },
  { id: 'spam1', subject: 'You have won Studio of the Year', place: 'spam', box: 'hello', unread: true, m: [['prize', at(-1, '03:12'), 'Congratulations! To receive your trophy, a handling fee of €395 applies.']] },
  { id: 'spam2', subject: 'Number 1 in search in 7 days', place: 'spam', box: 'hello', unread: true, m: [['seo', at(-3, '02:40'), 'We looked at your website and found 47 critical errors. Reply YES for a free report.']] },
  { id: 'bin1', subject: 'Your trial has ended', place: 'bin', m: [['ledger', at(-11, '09:00'), 'Your trial of Ledgerline Plus has ended. You are back on the free plan.']] },
];

export const THREADS: Thread[] = seeds.map(build);

/** Mail that was not here when the page opened. "Check for new mail" brings the first one. */
export const ARRIVALS: Thread[] = ([
  { id: 'new1', subject: 'Re: Agreement for brand and signs', group: 'needs', unread: true, client: 'maplerow', why: 'Wren asks to start a week later', ask: { title: 'Move the Maple Row start to January 18', who: 'oscar' }, m: [['wren', at(0, '10:25'), 'Hi Ines,\n\nOne question before I sign: can we start on January 18 instead of the 11th? We are counting trees that week.\n\nWren']] },
] as Seed[]).map(build);
