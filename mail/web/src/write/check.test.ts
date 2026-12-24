import { expect, test } from 'vitest';
import type { Address, Message } from '../../../shared/types.ts';
import { stops, type ToCheck } from './check.ts';

const one = (email: string, name = ''): Address => ({ name, email }), amara = one('amara@brightwell.example', 'Amara Oduya'), felix = one('felix@northgate.example', 'Felix Brandt'), me = one('ines@saltmarsh.example');
const message = (from: Address, to: Address[], cc: Address[] = []): Pick<Message, 'from' | 'to' | 'cc' | 'bcc' | 'replyTo'> => ({ from, to, cc, bcc: [], replyTo: [] });
const mail = (more: Partial<ToCheck> = {}): ToCheck => ({ mode: 'reply', to: [amara], cc: [], bcc: [], subject: 'Re: Homepage', text: 'Good, thank you.', files: 0, thread: [message(amara, [me])], mine: [me.email], writer: null, mayHaveGone: null, failed: null, ...more });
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
test('a file that did not go up keeps the mail here', () => { expect(stops(mail({ failed: 'plan.pdf' }))[0]).toEqual({ id: 'file-failed', text: 'plan.pdf is not up yet. Try it again, or take it out.', anyway: false }); });
