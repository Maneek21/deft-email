import { expect, test } from 'vitest';
import type { Address } from '../../../shared/types.ts';
import { whoGets } from './who.ts';

const at = (email: string): Address => ({ name: '', email }), INES = at('ines@northwind.example'), BEA = at('bea@northwind.example'), CLUB = at('club@lists.example'), ME = at('maya@studio.example');
const mail = (more: Partial<Parameters<typeof whoGets>[0]> = {}) => ({ from: INES, to: [ME], cc: [], replyTo: [], mine: false, ...more }), mine = (who: Address) => who.email === ME.email;
const gets = (mode: 'reply' | 'all', more?: Parameters<typeof mail>[0]) => { const { to, cc } = whoGets(mail(more), mode, mine); return [to, cc].map((all) => all.map((one) => one.email)); };

test('to whoever wrote it, or where they want it', () => {
  expect([gets('reply'), gets('reply', { replyTo: [BEA] })]).toEqual([[[INES.email], []], [[BEA.email], []]]);
  expect(gets('all', { to: [ME, BEA], cc: [CLUB, INES] })).toEqual([[INES.email, BEA.email], [CLUB.email]]);
});
test('to a list that writes itself into Reply-To: "reply" is for the writer alone, "all" is for the list too', () => {
  const list = { to: [CLUB], replyTo: [CLUB], list: true as const };
  expect([gets('reply', list), gets('all', list)]).toEqual([[[INES.email], []], [[INES.email, CLUB.email], []]]);
  // Some lists write from their own address and put the writer into Reply-To.
  expect(gets('reply', { from: CLUB, to: [CLUB], replyTo: [INES], list: true })).toEqual([[INES.email], []]);
  // Without the marks of a list the wish of the writer counts.
  expect(gets('reply', { to: [CLUB], replyTo: [CLUB] })).toEqual([[CLUB.email], []]);
  // A letter to many, with an address of its own for answers.
  expect(gets('reply', { replyTo: [BEA], list: true })).toEqual([[BEA.email], []]);
});
test('our own mail goes on to the people it was for', () => { expect(gets('all', { from: ME, to: [BEA], cc: [CLUB], mine: true })).toEqual([[BEA.email], [CLUB.email]]); });
