/** The sentence of a rule, what it begins with, and what a thread says of it. */
import { expect, test } from 'vitest';
import type { Label, Mailbox, RuleThen, RuleWhen, ThreadRow } from '../../../shared/types.ts';
import { before } from '../data/rows.ts';
import { didWhat, domainOf, doneWith, inOne, isWhole, namedIn, sentence, typedFrom } from './words.ts';

const BEA = { name: 'Bea Oduya', email: 'bea@northwind.example' }, STUDIO: Label = { id: 'm.studio', mailbox: 'm', kind: 'label', name: 'Studio', color: null, unread: 0 }, BILLS: Label = { ...STUDIO, id: 'm.bills', kind: 'folder', name: 'Bills' };
const says = (when: RuleWhen, then: RuleThen, label: Label | null = null) => inOne(sentence({ when, then }, label));

test('a rule is one sentence, whatever stands in it', () => {
  expect(says({ from: BEA }, { label: STUDIO.id, place: 'out' }, STUDIO)).toBe('Mail from Bea Oduya goes to the label Studio and leaves the inbox.');
  // Mail in a folder has left the inbox, and the sentence says so.
  expect(says({ from: { domain: 'northwind.example' } }, { label: BILLS.id }, BILLS)).toBe('Mail from everybody at northwind.example goes to the folder Bills and leaves the inbox.');
  expect(says({ from: BEA, to: 'hello@studio.example', subject: 'invoice', file: true, list: true }, { place: 'needs', star: true, read: true })).toBe('Mail from Bea Oduya to hello@studio.example with a file and “invoice” in the subject that came over a mailing list stands under Needs you, gets a star and is marked read.');
  expect([says({ subject: 'invoice' }, { place: 'rest' }), says({ list: true }, { read: true })]).toEqual(['Mail with “invoice” in the subject stands under Everything else.', 'Mail that came over a mailing list is marked read.']);
  expect(inOne(sentence({ when: { from: BEA }, then: { place: 'needs', give: 'u_ada', star: true } }, null, 'Ada Weber'))).toBe('Mail from Bea Oduya stands under Needs you, is given to Ada Weber and gets a star.');
  // What is missing stands there to be pressed.
  expect([says({}, {}), isWhole({ when: {}, then: { star: true } }), isWhole({ when: { file: true }, then: {} }), isWhole({ when: { file: true }, then: { star: true } })]).toEqual(['Mail from whom? does what?', false, false, true]);
});
test('what is gone is called by its old name, and what its mailbox has', () => {
  const rule = { then: { label: 'm.gone' }, labelName: 'Bills' }, can = (labels: boolean) => ({ can: { labels } }) as Mailbox;
  expect([namedIn([STUDIO], rule, can(true)), namedIn([STUDIO], rule, can(false)), namedIn([{ ...BILLS, id: 'm.gone', name: 'Bills 2' }], rule, can(false)), namedIn([], { then: { star: true }, labelName: null }, can(false))])
    .toMatchObject([{ name: 'Bills', kind: 'label' }, { name: 'Bills', kind: 'folder' }, { name: 'Bills 2' }, null]);
});
test('an address or a domain is known by how it is written, and nobody means everybody at a large provider', () => {
  expect(['Ana@Studio.example', 'Ana Ruiz <ana@studio.example>', '@studio.example', 'studio.example', 'ana', 'ana@studio', 'a b.example'].map(typedFrom)).toEqual([{ name: '', email: 'ana@studio.example' }, { name: '', email: 'ana@studio.example' }, { domain: 'studio.example' }, { domain: 'studio.example' }, null, null, null]);
  expect([domainOf(BEA), domainOf({ name: '', email: 'someone@gmail.example' }), domainOf({ name: '', email: 'someone@yahoo.example' })]).toEqual(['northwind.example', null, null]);
});
test('it begins with what was done to the thread, and else with what the thread shows', () => {
  const was = { id: 'm.t', mailbox: 'm', places: ['inbox'], labels: [], starred: false, unread: true, group: 'rest', owner: null } as unknown as ThreadRow, now = (more: Partial<ThreadRow>, from: ThreadRow | null = was) => doneWith({ ...was, ...more }, from ? before(from) : undefined, [STUDIO, BILLS]);
  expect(now({ places: ['archive'] })).toEqual({ place: 'out' });
  expect(now({ places: ['archive'], labels: [STUDIO.id], unread: false })).toEqual({ label: STUDIO.id, place: 'out' });
  expect(now({ places: ['archive'], labels: [BILLS.id] })).toEqual({ label: BILLS.id });
  expect([now({ starred: true }), now({ group: 'needs' })]).toEqual([{ star: true }, { place: 'needs' }]);
  // Whom it was given to in this visit. One that a colleague had before says nothing.
  expect([now({ owner: 'u_ada', starred: true }), now({ owner: 'u_ada' }, { ...was, owner: 'u_ada' }), now({ owner: null }, { ...was, owner: 'u_ada' })]).toEqual([{ give: 'u_ada', star: true }, { place: 'out' }, { place: 'out' }]);
  // To read a mail is not to file it, and neither is throwing it away.
  expect([now({ unread: false }), now({ places: ['bin'] })]).toEqual([{ place: 'out' }, { place: 'out' }]);
  // A label that was there before is what such mail gets.
  expect([now({ labels: [STUDIO.id] }, { ...was, labels: [STUDIO.id] }), now({ labels: [STUDIO.id], places: ['archive'] }, null)]).toEqual([{ label: STUDIO.id }, { label: STUDIO.id, place: 'out' }]);
});
test('a thread says what rules did with it', () => {
  expect(didWhat({ rules: ['r'], did: { place: 'out', label: STUDIO.id, read: true } }, STUDIO)).toBe('A rule took this out of the inbox, gave it the label Studio and marked it read.');
  expect(didWhat({ rules: ['r'], did: { place: 'out', star: true } }, null, true)).toBe('A rule took a mail of this out of the inbox and gave it a star.');
  expect(didWhat({ rules: ['r', 's'], did: { star: true, place: 'needs' } }, null)).toBe('Rules put this under Needs you and gave it a star.');
  expect(didWhat({ rules: [], did: { read: true } }, null)).toBe('A rule marked this read.');
  expect([didWhat({ rules: ['r'], did: { give: 'u_ada' } }, null, true, 'Ada Weber'), didWhat({ rules: ['r'], did: { give: 'u_ines', star: true } }, null, true, 'you')]).toEqual(['A rule gave this to Ada Weber.', 'A rule gave this to you and gave it a star.']);
});
