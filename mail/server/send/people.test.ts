/** Who an answer goes to, for every kind of mail that has gone wrong in some mail program before. */
import { describe, expect, test } from 'vitest';
import type { Address } from '../../shared/types.ts';
import { answersAs, startOf } from './people.ts';

const who = (email: string, name = ''): Address => ({ name, email });
const own = [who('maya@studio.example', 'Maya'), who('hello@studio.example', 'Studio')];
const ines = who('ines@northwind.example', 'Ines'), bea = who('bea@lanternbooks.example', 'Bea'), club = who('club@lists.example', 'Club');
type Mail = Parameters<typeof startOf>[1];
const mail = (more: Partial<Mail> = {}): Mail => ({ from: ines, to: [own[0]!], cc: [], bcc: [], replyTo: [], mine: false, list: false, subject: 'Samples', ...more });
const short = ({ from, to, cc }: ReturnType<typeof startOf>) => [from, to.map((one) => one.email), cc.map((one) => one.email)];
const reply = (more?: Partial<Mail>) => short(startOf('reply', mail(more), own)), all = (more?: Partial<Mail>) => short(startOf('all', mail(more), own));
const MAYA = 'maya@studio.example', HELLO = 'hello@studio.example', INES = 'ines@northwind.example', BEA = 'bea@lanternbooks.example', CLUB = 'club@lists.example';

describe('reply', () => {
  test('to the one who wrote, and with "all" to everybody else once, never to ourselves', () => {
    expect(reply({ cc: [bea] })).toEqual([MAYA, [INES], []]);
    expect(all({ to: [own[0]!, bea, who('BEA@LanternBooks.example')], cc: [own[1]!, ines, bea, who('')] })).toEqual([MAYA, [INES], [BEA]]);
  });
  test('to where the writer asks for it', () => {
    expect(reply({ replyTo: [who('orders@northwind.example')] })).toEqual([MAYA, ['orders@northwind.example'], []]);
    expect(reply({ replyTo: [who('a@x.example'), who('b@x.example'), who('A@x.example')] })).toEqual([MAYA, ['a@x.example', 'b@x.example'], []]);
    // One of our own addresses in Reply-To would only bring the answer back to us.
    expect(reply({ replyTo: [own[1]!] })).toEqual([MAYA, [INES], []]);
  });
  test('from the address the mail came to', () => {
    expect(reply({ to: [own[1]!] })).toEqual([HELLO, [INES], []]);
    expect(reply({ to: [bea], cc: [who('Hello@Studio.example')] })).toEqual([HELLO, [INES], []]);
    expect(reply({ to: [who('hello+shop@studio.example')] })).toEqual([HELLO, [INES], []]);
    expect(reply({ to: [bea], bcc: [own[1]!] })[0]).toBe(HELLO);
    // The exact one counts before the one that only looks like it, and without any the main one answers.
    expect(answersAs(mail({ to: [who('hello+x@studio.example'), own[0]!] }), own)).toBe(MAYA);
    expect(reply({ to: [who('undisclosed')] })[0]).toBe(MAYA);
    expect(answersAs(mail(), [])).toBe('');
  });
  test('to our own mail: on to the people it was for', () => {
    const ours = { from: own[1]!, to: [ines, own[0]!], cc: [bea], mine: true };
    expect(reply(ours)).toEqual([HELLO, [INES], []]);
    expect(all(ours)).toEqual([HELLO, [INES], [BEA]]);
    // Everybody was in Cc.
    expect(reply({ ...ours, to: [] })).toEqual([HELLO, [BEA], []]);
  });
  test('to a mail from ourselves to ourselves', () => {
    expect(reply({ from: own[0]!, to: [own[0]!], mine: true })).toEqual([MAYA, [MAYA], []]);
    expect(all({ from: own[0]!, to: [own[1]!], cc: [own[0]!], mine: true })).toEqual([MAYA, [HELLO], []]);
    expect(reply({ from: own[0]!, to: [], mine: true })).toEqual([MAYA, [MAYA], []]);
  });
  test('to a list: "reply" is for the writer alone, "all" is for the list too', () => {
    const list = { to: [club], replyTo: [club], list: true };
    expect(reply(list)).toEqual([MAYA, [INES], []]);
    expect(all(list)).toEqual([MAYA, [INES], [CLUB]]);
    // Some lists write from their own address and put the writer into Reply-To.
    expect(reply({ from: who(CLUB, 'Ines via Club'), to: [club], replyTo: [ines], list: true })).toEqual([MAYA, [INES], []]);
    expect(all({ from: who(CLUB, 'Ines via Club'), to: [club], replyTo: [ines, club], list: true })).toEqual([MAYA, [INES], [CLUB]]);
    // Without the marks of a list the wish of the writer counts.
    expect(reply({ ...list, list: false })).toEqual([MAYA, [CLUB], []]);
  });
});
test('the subject, and a forwarded mail that goes to nobody yet', () => {
  expect(startOf('reply', mail({ subject: 'AW: Re: Samples' }), own).subject).toBe('Re: Samples');
  expect(startOf('forward', mail({ to: [own[1]!], subject: 'Re: Samples' }), own)).toEqual({ from: HELLO, to: [], cc: [], subject: 'Fwd: Samples' });
});
