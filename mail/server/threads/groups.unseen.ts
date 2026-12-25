/**
 * More made-up threads. They were written after the rules, with their answers, and before the rules had ever seen them. They show how good the rules are on mail nobody thought of.
 * They stay as they are: a rule may get better, an answer here may not change.
 */
import type { Case } from './groups.cases.ts';

const list = { 'List-Unsubscribe': '<https://letters.example/leave>' }, away = { 'Auto-Submitted': 'auto-replied' };
export const cases: Case[] = [
  ['needs', 'Kitchen', [['jonas', 'Somebody left the window open again. Was it you? Please close it when you go, the rain comes in.']]],
  ['needs', 'Numbers for the board', [['hanne', 'Morning Maya,\n\nthe board meets on Thursday and I have no numbers from you.\n\nHanne']]],
  ['needs', 'Re: Edition of 300', [['me', 'We would like 300 copies.'], ['oscar', 'Happy to do that. Matte or gloss?']]],
  ['needs', 'Damage on delivery', [['sam', 'Good evening,\n\nthe lamp arrived today and the glass is broken. I would like a new one or my money back.\n\nS. Okafor']]],
  ['needs', 'Kurze Frage', [['bea', 'Hallo Maya,\n\nich weiß nicht mehr, wer das Plakat gemacht hat. Weißt du das noch?\n\nLG Bea']]],
  ['needs', 'Rappel', [['ines', 'Bonjour Maya,\n\nsauf erreur de ma part, je n’ai pas encore reçu votre réponse au sujet du contrat.\n\nCordialement\nInes']]],
  ['needs', 'Panel on small presses', [['lena', 'Dear Maya,\n\nWe are putting together a panel on small presses and thought of you. It would be on 9 February in Porto, and we pay for the train. Interested?\n\nLena']]],
  ['needs', 'Re: Lease', [['me', 'I have read the lease. Paragraph 7 is not clear to me.'], ['office', 'Dear Ms Lindqvist,\n\nparagraph 7 means that you pay for the heating. Please sign on page 9 and bring it to our office.\n\nCity office']]],
  ['needs', 'Cover text', [['bea', 'Hi! The cover text is 20 words too long. Can you cut it, or shall I?']]],
  ['needs', 'Thursday', [['mum', 'I can pick up the children on Thursday but I need the car seat. Where is it?']]],
  ['needs', 'Re: Price list', [['tomas', 'The new price list is attached. The prices go up by 4 % in February. If you order before the end of January you still get the old price. Shall I put you down for the usual amount?\n\nTomás']]],
  ['needs', 'Passwort', [['jonas', 'Maya, wie war nochmal das Passwort fürs WLAN im Lager']]],
  ['needs', 'Draft agreement', [['ines', 'Dear Maya,\n\nplease find attached the draft agreement. We look forward to your comments.\n\nBest regards\nInes']]],
  ['needs', 'Appointment on Tuesday', [['dentist', 'Dear Ms Lindqvist,\n\nyou have an appointment on Tuesday at 9:30. Please tell us if you cannot come.\n\nThe practice']]],
  ['needs', 'Invitation: Studio dinner', [['hanne', 'Dinner!', { invite: { title: 'Studio dinner', days: 6, from: 'hanne' }, to: ['me', 'jonas'] }]]],
  ['needs', 'Re: Shelf', [['sam', 'Is the shelf still for sale?'], ['me', 'Yes, it is.'], ['sam', 'Wonderful, I take it. When can I come by?']]],

  ['waiting', 'Keys for the storage room', [['me', 'Hello,\n\nwe have lost one of the keys for the storage room. What does a new one cost?\n\nMaya Lindqvist', { to: ['office'] }]]],
  ['waiting', 'Re: Portrait', [['lena', 'The portrait is ready.'], ['me', 'It is beautiful! Would you mind sending me the large file as well?']]],
  ['waiting', 'Re: Delivery', [['tomas', 'The driver will be there between 8 and 12.'], ['me', 'Nobody is here before 10. Can he come after that?']]],
  ['waiting', 'Skiss', [['me', 'Hej Oscar,\n\nhär är skissen. Kan du titta på den i veckan?\n\nMaya', { to: ['oscar'] }]]],
  ['waiting', 'Application for the grant', [['me', 'Dear Ms Holm,\n\nplease find our application attached. I would be happy to hear from you.\n\nMaya Lindqvist', { to: ['lena'] }]]],
  ['waiting', 'Re: Two boxes', [['shop', 'Your two boxes have left us.'], ['me', 'Only one box has arrived. Please look into it.\n\nMaya']]],
  ['waiting', 'Meeting room', [['me', 'Is the meeting room free on Monday?', { to: ['hanne'] }], ['hanne', 'I am out of the office until Thursday.', { headers: away }]]],
  ['waiting', 'Quote for the sign', [['me', 'Hi Oscar, I am looking for somebody to make a sign, 80 × 60 cm, painted by hand. Do you do that kind of work, or do you know somebody who does?', { to: ['oscar'] }]]],

  ['rest', 'Re: Shelf, sold', [['sam', 'When can I come by?'], ['me', 'Tomorrow after five. The door is open.']]],
  ['rest', 'Sheet music', [['mum', 'I found your old sheet music in the attic. It is on your bed.']]],
  ['rest', 'Re: Cover text', [['bea', 'Can you cut it, or shall I?'], ['me', 'I have cut it, see attached.'], ['bea', 'Much better. Off it goes!']]],
  ['rest', 'Your subscription', [['sheet', 'Your subscription goes on for another year. You do not have to do anything. If you want to stop it, tell us before 1 March.', { headers: list }]]],
  ['rest', 'Monday', [['hanne', 'Reminder: the office is closed on Monday because of the holiday.', { to: ['jonas', 'me'] }]]],
  ['rest', 'Re: Print run', [['oscar', 'Do we start tomorrow?'], ['me', 'Yes, please start.'], ['oscar', 'Done. Finished at 11.']]],
  ['rest', 'Your invoice from Webhost', [['host', 'Your invoice for December is attached. We take 12.00 from your card on 2 January.']]],
  ['rest', 'Nice to meet you', [['lena', 'Dear Maya,\n\nit was very nice to meet you at the fair. I am still thinking about your handmade paper.\n\nWarm greetings\nLena']]],
  ['rest', 'Fwd: Article about us', [['jonas', 'Look, we are in the paper!\n\n---------- Forwarded message ----------\nFrom: Lena Holm <lena@holm.example>\n\nIs this not a lovely picture?', { to: ['hanne', 'me'] }]]],
  ['rest', 'Re: Two boxes, found', [['me', 'Only one box has arrived. Where is the other?'], ['desk', 'Dear Maya,\n\nthe second box came back to us. We sent it again today, it will be with you on Friday. We are sorry for the trouble.\n\nAna']]],
  ['rest', 'Weather and trains', [['noreply', 'Because of the snow some trains are late on Sunday. Is your train one of them? See the list on our page.']]],
  ['rest', 'Re: Dinner', [['hanne', 'Are you bringing the wine?', { to: ['me', 'jonas'] }], ['me', 'I bring two bottles of red.', { to: ['hanne', 'jonas'] }], ['jonas', 'And I bring the bread.', { to: ['hanne', 'me'] }]]],
  ['rest', 'Obrigado', [['tomas', 'Maya, recebi o pagamento. Muito obrigado e bom fim de semana!\n\nTomás']]],
  ['rest', 'New colours in the shop', [['shop', 'Hello Maya,\n\nthree new colours are here: moss, clay and night. Which one is yours?\n\nTo unsubscribe, write to leave@paperandpen.example.']]],
  ['rest', 'Table for eight', [['noreply', 'Your table for 8 people is booked for Saturday at 19:30. Do you want to change something? Use the link.']]],
  ['rest', 'Re: Numbers for the board', [['hanne', 'I have no numbers from you.'], ['me', 'Here they are, in the table on page 2.\n\nMaya']]],
];
