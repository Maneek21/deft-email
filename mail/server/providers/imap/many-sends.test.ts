import { afterAll, beforeAll, expect, it } from 'vitest';
import type { FrozenMail } from '../provider.ts';
import { send } from './send.ts';
import { dice } from './test/dice.ts';
import { CUTS, fakeSmtp, type FakeSmtp, type Plan } from './test/fake-smtp.ts';
import { HOST, testNet } from './test/rig.ts';

let fake: FakeSmtp;
beforeAll(async () => { fake = await fakeSmtp(); });
afterAll(() => fake.close());

/** The answer to every person is held against what the server really did. */
it('300 sends with the line cut at every step: nothing is taken twice, and no word is wrong', async () => {
  const { one, below, chance } = dice(), count = { accepted: 0, refused: 0, unsure: 0, nothing: 0 }, cuts = new Map<string, number>();
  for (let i = 0; i < 300; i++) {
    const to = Array.from({ length: 1 + below(5) }, (_, n) => `p${n}@far.example`), people = Object.fromEntries(to.filter(() => chance(0.25)).map((person) => [person, one(['550 5.1.1 unknown', '450 4.2.1 busy', '554 5.7.1 no'])]));
    // Every step has its turn, again and again, and some mails go through.
    const cut = i % (CUTS.length + 3) < CUTS.length ? CUTS[i % (CUTS.length + 3)] : undefined;
    const plan: Plan = { people, pipelining: chance(0.5), tls: chance(0.2) ? 'starttls' : 'tls', ...(cut ? { cut } : {}), ...(!cut && chance(0.3) ? { end: one(['554 5.7.1 no', '451 4.3.0 later']) } : {}) };
    Object.assign(fake, { plan, taken: [], opened: 0 });
    const operation = `many-${i}`, wire = Buffer.from(`From: ana@home.example\r\nMessage-ID: <${operation}@home.example>\r\n\r\n${'text of the mail\r\n'.repeat(1 + below(12_000))}`);
    const mail: FrozenMail = { operation, draft: `d${i}`, messageId: `<${operation}@home.example>`, from: { name: '', email: 'ana@home.example' }, to, wire, copy: wire, utf8: false, thread: { threadRef: null, answers: null } };
    const result = await send(mail, { server: { host: HOST, port: fake.port, tls: plan.tls === 'starttls' ? 'starttls' : 'tls' }, user: 'ana', password: 'x', net: testNet(), waits: { before: 5000, answer: 5000 } }, new AbortController().signal);
    // Let the server finish what it has.
    await new Promise((done) => setTimeout(done, 3));
    const what = `send ${i}, cut at ${cut}, ${JSON.stringify(plan)}: ${JSON.stringify(result)}`;
    cuts.set(cut ?? 'none', (cuts.get(cut ?? 'none') ?? 0) + 1);
    expect(fake.taken.length, `taken twice: ${what}`).toBeLessThanOrEqual(1);
    expect(fake.opened, `tried again by itself: ${what}`).toBe(1);
    const got = new Set(fake.taken[0]?.to);
    if (fake.taken[0]) expect(fake.taken[0].body, `another text: ${what}`).toBe(wire.toString());
    if (result.is === 'nothing-went') { count.nothing++; expect(got.size, what).toBe(0); continue; }
    expect(result.people.map((person) => person.email), what).toEqual(to);
    for (const person of result.people) {
      count[person.is]++;
      if (person.is === 'accepted') expect(got.has(person.email), what).toBe(true);
      if (person.is === 'refused') expect(got.has(person.email), what).toBe(false);
      // Not knowing is only right when the body had begun to leave and no whole answer came.
      if (person.is === 'unsure') { expect(['then-data', 'body-begins', 'body-half', 'taken-no-answer', 'refused-no-answer', 'taken-half-answer', 'refused-half-answer', 'taken-half-lines'], what).toContain(cut); expect(people[person.email], what).toBeUndefined(); }
    }
  }
  expect([...cuts.keys()].sort()).toEqual([...CUTS, 'none'].sort());
  for (const [word, times] of Object.entries(count)) expect(times, word).toBeGreaterThan(20);
}, 60_000);
