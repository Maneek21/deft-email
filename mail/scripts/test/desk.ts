/** What the tests of whole starts have in common: the world outside, a version that is put together, and windows that are closed afterwards. */
import { execFileSync } from 'node:child_process';
import { afterAll, afterEach, beforeAll, expect } from 'vitest';
import type { Page } from '../../test/help/server.ts';
import { computerWith, putTogether, root, signIn, windows, world, type Computer, type Started, type World } from './computer.ts';
import { readSettings } from '../own/settings.ts';

export const OPEN = /Open Email here: (http:\/\/127\.0\.0\.1:\d+)/;
export function desk() {
  let count = 0;
  const open: Started[] = [], it = {
    outside: null as unknown as World, made: '', open,
    /** A computer where Email is put together and its Deft is known. */
    computer: (name = `né ू ${++count}`, more: { is?: 'used' | 'new'; made?: string; env?: NodeJS.ProcessEnv } = {}) => computerWith(it.outside, more.made ?? it.made, name, more.is, more.env),
    start: (on: Computer, ...words: string[]) => it.from(root, on, ...words),
    /** From the folder of another version. */
    from: (folder: string, on: Computer, ...words: string[]) => { const one = on.start(folder, ...words); open.push(one); return one; },
    quit: async (one: Started) => { one.type('q'); expect(await one.ended).toBe(0); },
    /** The window is gone at once, with all that belongs to it. */
    kill: async (one: Started) => { if (windows) execFileSync('taskkill', ['/pid', String(one.process.pid), '/t', '/f']); else one.process.kill('SIGKILL'); await one.ended; },
    connect: async (base: string, address = 'maya@home.example') => {
      const page = await signIn(base), answer = await page.ask('connect', { in: { kind: 'password', email: address, password: 'made up', servers: it.outside.servers } });
      expect(answer.status).toBe(200);
      return { page, mailbox: answer.body.mailbox.id as string };
    },
  };
  /** Mail that waits for tomorrow, in a mailbox that is connected. */
  const waiting = async (page: Page, mailbox: string, subject = 'Tomorrow') => {
    const draft = (await page.ask('newDraft', { in: { key: crypto.randomUUID(), mode: 'new', mailbox, to: [{ name: '', email: 'bea@lanternbooks.example' }], subject, html: '<p>Hello.</p>' } })).body;
    expect((await page.ask('send', { params: { id: draft.id }, in: { revision: draft.revision, key: crypto.randomUUID(), at: Date.now() + 86_400_000 } })).status).toBe(200);
  };
  /** How the mail stands that has not gone out, after a new sign-in when that is needed. */
  const waits = async (page: Page) => { if ((await page.ask('me')).status !== 200) await signIn(page.base, 'u_maya', page); return ((await page.ask('outgoing')).body.outgoing as { state: string; hold: string | null }[]).map((one) => [one.state, one.hold]); };
  /** A computer in use, with a mail that waits for tomorrow. `old`: the version that was in use there. */
  const inUse = async () => {
    const on = await it.computer(), one = it.start(on), { page, mailbox } = await it.connect((await one.shows(OPEN))[1]!);
    await waiting(page, mailbox);
    await it.quit(one);
    return { it: on, page, mailbox, old: readSettings(on.places).version! };
  };
  beforeAll(async () => { it.outside = await world(); it.made = await putTogether(it.outside); }, 120_000);
  afterAll(() => it.outside.stop());
  afterEach(async () => {
    await Promise.all(open.splice(0).map((one) => { one.type('q'); one.process.stdin!.end(); return one.ended; }));
    const { imap, smtp } = it.outside;
    for (const one of [...imap.letters]) imap.relabel(one, () => one.labels.clear());
    smtp.plan = {};
    smtp.taken.length = 0;
  }, 30_000);
  return Object.assign(it, { waiting, waits, inUse });
}
