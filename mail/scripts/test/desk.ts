/** What the tests of whole starts have in common: the world outside, a version that is put together, and windows that are closed afterwards. */
import { afterAll, afterEach, beforeAll, expect } from 'vitest';
import { computerWith, putTogether, root, signIn, world, type Computer, type Started, type World } from './computer.ts';

export const OPEN = /Open Email here: (http:\/\/127\.0\.0\.1:\d+)/;
export function desk() {
  let count = 0;
  const open: Started[] = [], it = {
    outside: null as unknown as World, made: '', open,
    /** A computer where Email is put together and its Deft is known. */
    computer: (name = `né ू ${++count}`) => computerWith(it.outside, it.made, name),
    start: (on: Computer, ...words: string[]) => { const one = on.start(root, ...words); open.push(one); return one; },
    quit: async (one: Started) => { one.type('q'); expect(await one.ended).toBe(0); },
    connect: async (base: string, address = 'maya@home.example') => {
      const page = await signIn(base), answer = await page.ask('connect', { in: { kind: 'password', email: address, password: 'made up', servers: it.outside.servers } });
      expect(answer.status).toBe(200);
      return { page, mailbox: answer.body.mailbox.id as string };
    },
  };
  beforeAll(async () => { it.outside = await world(); it.made = await putTogether(it.outside); }, 60_000);
  afterAll(() => it.outside.stop());
  afterEach(async () => {
    await Promise.all(open.splice(0).map((one) => { one.type('q'); one.process.stdin!.end(); return one.ended; }));
    const { imap, smtp } = it.outside;
    for (const one of [...imap.letters]) imap.relabel(one, () => one.labels.clear());
    smtp.plan = {};
    smtp.taken.length = 0;
  }, 30_000);
  return it;
}
