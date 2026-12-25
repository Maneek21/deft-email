/** The rules for the three groups, on the made-up threads whose right answers were written down before. A wrong one is printed and counted, never corrected in the list. */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { rig, type Rig } from '../../test/help/server.ts';
import { cases, me, type Case } from './groups.cases.ts';
import { mailsOf } from './groups.help.ts';
import { cases as unseen } from './groups.unseen.ts';
import { dayIn, signsOf } from './signs.ts';

let one: Rig;
beforeAll(async () => { one = await rig(); await one.signIn('u_maya'); });
afterAll(async () => { await one.stop(); });

/** Through the whole server: the mailbox is filled, and the group is read from the inbox as a page gets it. */
async function sorted(all: Case[], name: string, style: 'labels' | 'folders') {
  const { box, id } = one.connect('u_maya', `${name}@studio.example`, { style, sendAs: [me] }), now = Date.now();
  // The newest last mail of a thread is some days old, and an invitation is still ahead.
  all.forEach((it, i) => { for (const mail of mailsOf(it, `${name}-${i}`, now - it[2].length * 86_400_000)) box.deliver(mail); });
  await one.live(id);
  const file = one.store.mail(id);
  return all.map((it, i) => { const row = file.row(file.byMessageId(`${name}-${i}-0@made-up.example`)[0]!.thread)!; return { right: it[0], got: row.group, why: row.why, subject: it[1], count: row.count, mails: it[2].length }; });
}

describe.each(['labels', 'folders'] as const)('the three groups in a mailbox with %s', (style) => {
  test(`${cases.length} made-up threads, and ${unseen.length} more the rules were not made for`, async () => {
    const all = await sorted(cases, `known-${style}`, style), more = await sorted(unseen, `unseen-${style}`, style), right = (some: typeof all) => some.filter((it) => it.got === it.right).length;
    for (const it of [...all, ...more]) expect(it.count, it.subject).toBe(it.mails);
    console.log([`${right(all)} of ${all.length} threads are in the right group, and ${right(more)} of ${more.length} the rules were not made for`, ...[...all, ...more].filter((it) => it.got !== it.right).map((it) => `  “${it.subject}” is in ${it.got} and belongs to ${it.right}`)].join('\n'));
    expect(all.length).toBeGreaterThanOrEqual(120);
    expect(right(all)).toBeGreaterThanOrEqual(134);
    // Seen for the first time it were 35.
    expect(right(more)).toBeGreaterThanOrEqual(38);
    // What asks for something says why, in a few words. The rest shows its own words instead.
    for (const it of [...all, ...more]) if (it.got === 'rest') expect(it.why).toBeNull(); else expect(it.why, it.subject).toMatch(/^.{5,80}$/);
  });
});

test('the words say who and what', async () => {
  const all = await sorted(cases, 'words', 'labels'), why = (subject: string) => all.find((it) => it.subject === subject)!.why;
  expect([why('Can we move Thursday to 14:00?'), why('Contract for the spring'), why('Cooler grey'), why('Contract'), why('Review of the text'), why('Question about your order 5511')]).toEqual([
    'Ines asks you a question', 'Bea asks you for something', 'You asked Tomás a question', 'You asked Ines for something', 'You asked Hanne and Jonas a question', 'Ana from Lumen Support asks you a question',
  ]);
  expect(why('Invitation: Review of the spring list')).toMatch(/^Invitation for \d{1,2} \p{L}+$/u);
});

test('a last day is found in many ways of writing it, and an absence is not one', () => {
  // A Monday.
  const at = Date.UTC(2026, 11, 14, 9), day = (text: string) => { const due = signsOf({ from: { name: '', email: 'a@x.example' }, at, mine: false, text, list: false, automatic: false, invite: null, whole: true }, []).signs.due; return due === null ? null : new Date(due).toISOString().slice(0, 10); };
  for (const [text, right] of [
    ['Please say yes by Friday noon.', '2026-12-18'], ['It is due on 15 January.', '2027-01-15'], ['We need it before January 3rd.', '2027-01-03'], ['no later than 2027-02-01', '2027-02-01'], ['bis zum 20.12.', '2026-12-20'], ['Bitte bis Freitag.', '2026-12-18'], ['avant le 5 janvier', '2027-01-05'],
    ['antes del 7 de enero', '2027-01-07'], ['by tomorrow', '2026-12-15'], ['by the 20th', '2026-12-20'], ['by the 3rd', '2027-01-03'], ['On Monday at the latest.', '2026-12-21'], ['senast fredag', '2026-12-18'],
    ['Our office is closed until 2 January.', null], ['I am away until Friday.', null], ['See you on Friday!', null], ['by far the best', null], ['by 45 January', null], ['It may be late.', null],
  ] as const) expect([text, day(text)]).toEqual([text, right]);
  expect(dayIn('31 February', at)).toBeNull();
});
