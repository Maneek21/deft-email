import { expect, test } from 'vitest';
import type { Address, Message } from '../../../shared/types.ts';
import * as api from '../../../shared/api.ts';
import { MANY_PEOPLE, stops, type ToCheck } from './check.ts';

const one = (email: string, name = ''): Address => ({ name, email }), amara = one('amara@brightwell.example', 'Amara Oduya'), felix = one('felix@northgate.example', 'Felix Brandt'), me = one('ines@saltmarsh.example');
const message = (from: Address, to: Address[], cc: Address[] = []): Pick<Message, 'from' | 'to' | 'cc' | 'bcc' | 'replyTo'> => ({ from, to, cc, bcc: [], replyTo: [] });
const mail = (more: Partial<ToCheck> = {}): ToCheck => ({ mode: 'reply', to: [amara], cc: [], bcc: [], subject: 'Re: Homepage', text: 'Good, thank you.', files: 0, thread: [message(amara, [me])], mine: [me.email], writer: null, bytes: 0, largest: null, counted: null, remindAt: null, goesAt: 1000, mayHaveGone: null, failed: null, ...more });
const says = (more?: Partial<ToCheck>) => stops(mail(more)).map((x) => x.id);

test('nothing stands in the way of a plain answer', () => { expect(says()).toEqual([]); });
test('somebody must get it, and every address must be one', () => {
  expect(stops(mail({ to: [] }))[0]).toEqual({ id: 'nobody', text: 'Add someone to send this to.', anyway: false });
  expect(stops(mail({ cc: [one('felix')] }))[0]).toEqual({ id: 'wrong', text: '"felix" is not an email address.', anyway: false });
});
test('the text speaks of a file and none is there', () => {
  for (const text of ['I have attached the plan.', 'See the attachment', 'Please find enclosed the offer', 'im Anhang findest du', 'Anbei die Rechnung', 'en pièce jointe', 'Adjunto la factura', 'In allegato il file', 'zie bijlage']) expect(says({ text }), text).toEqual(['no-file']);
  expect(says({ text: 'I have attached the plan.', files: 1 })).toEqual([]);
  for (const text of ['No strings.', 'She is very detached', 'the unattached one', 'I will send it tomorrow.']) expect(says({ text }), text).toEqual([]);
});
test('an answer to someone who was not in the thread is said, with the name', () => {
  expect(stops(mail({ cc: [felix] }))[0]).toEqual({ id: 'new-people', text: 'Felix Brandt was not in this thread, and gets the mail quoted below too.', anyway: true });
  expect(stops(mail({ cc: [felix, one('gita@northgate.example')] }))[0]!.text).toBe('Felix Brandt and gita@northgate.example were not in this thread, and get the mail quoted below too.');
  // Known from an earlier message, one of our own addresses, or written with other capitals.
  expect(says({ to: [one('AMARA@brightwell.example')], cc: [felix, me], thread: [message(amara, [me], [felix]), message(amara, [me])] })).toEqual([]);
  // Passing it on is what a forward is for.
  expect(says({ mode: 'forward', to: [felix] })).toEqual([]);
});
test('in a draft of an assistant everybody is named with their address, because it chose the name', () => {
  const false_ = one('x@evil.example', 'Ana Reed');
  expect(stops(mail({ cc: [false_, one('gita@northgate.example')], whole: true }))[0]!.text).toBe('Ana Reed (x@evil.example) and gita@northgate.example were not in this thread, and get the mail quoted below too.');
});
test('an empty answer is asked about, passing something on without a word is not', () => {
  expect(says({ text: ' ' })).toEqual(['empty']);
  expect(says({ text: ' ', files: 1 })).toEqual([]);
  expect(says({ mode: 'forward', text: '' })).toEqual([]);
});
test('a new message without a subject, a gap in the text, a colleague who answers too', () => {
  expect(says({ mode: 'new', subject: ' ', thread: [] })).toEqual(['no-subject']);
  expect(says({ text: 'We can do it for [Your answer].' })).toEqual(['gap']);
  expect(stops(mail({ writer: 'Tomás' }))[0]!.text).toBe('Tomás is writing a reply to this too.');
});
test('what may have gone already asks first, whatever else there is to say', () => {
  const all = stops(mail({ mayHaveGone: 'This may have gone out already. Look in Sent before you send it.', text: 'attached' }));
  expect(all.map((x) => x.id)).toEqual(['may-have-gone', 'no-file']);
  expect(all[0]!.anyway).toBe(true);
});
test('a file that did not go up keeps the mail here', () => { expect(stops(mail({ failed: 'plan.pdf' }))[0]).toEqual({ id: 'file-failed', text: 'plan.pdf is not uploaded yet. Try again, or take it out.', anyway: false }); });

test('a mail that is too large for its mailbox is said with both sizes, before anything is sent', () => {
  const MB = 1024 * 1024;
  expect(stops(mail({ files: 1, bytes: 20 * MB, largest: 25 * MB }))[0]).toEqual({ id: 'too-big', text: 'This mail is too big: with its files it is about 27 MB on its way, and this mailbox takes 25 MB at the most. Take a file out, or put it online and send a link.', anyway: false });
  expect([says({ files: 1, bytes: 18 * MB, largest: 25 * MB }), says({ files: 1, bytes: 90 * MB })]).toEqual([[], []]);
});
test('a reminder for a day before the mail goes asks for another day, and nothing goes until then', () => {
  expect(stops(mail({ remindAt: 1000 }))).toEqual([{ id: 'early', text: 'The day of your reminder comes before this mail goes.', anyway: false }]);
  expect(stops(mail({ remindAt: 1001 }))).toEqual([]);
});
test('many people are asked about once, with their number: each counts once, and what the server counted counts more', () => {
  const some = (count: number) => Array.from({ length: count }, (_, i) => one(`p${i}@northgate.example`));
  expect(says({ mode: 'new', to: some(MANY_PEOPLE), cc: [one('P1@northgate.example')] })).toEqual([]);
  expect(stops(mail({ mode: 'new', to: some(30), bcc: some(51) }))).toEqual([{ id: 'many', text: 'This goes to 51 people.', anyway: true }]);
  expect(stops(mail({ mode: 'new', to: some(51), counted: 52 }))[0]!.text).toBe('This goes to 52 people.');
  expect(MANY_PEOPLE).toBe(api.MANY_PEOPLE);
});
