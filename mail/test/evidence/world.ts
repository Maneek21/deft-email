/** The world of a film: Dovecot and Postfix on this machine, a small Deft, a small Google for the mailbox that has labels, and the server with the page as `npm run build` makes it. */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Browser, BrowserContextOptions, Page } from '@playwright/test';
import { otherClient } from '../../server/providers/imap/test/other.ts';
import { testNet, type Mail } from '../../server/providers/imap/test/rig.ts';
import { House } from '../e2e/ways/house.ts';
import { startFakeGoogle } from '../fake-google/index.ts';
import { rig, until, type Page as Caller } from '../help/server.ts';
import { BEA, HANNE, hannes, hello, HELLO, HOME, home, IVO, MAYA, raw, studio, type Letter } from './letters.ts';

export { until };
export const PAGE = join(import.meta.dirname, '../../dist/web');
if (!existsSync(PAGE)) throw new Error('The page is not built. Run `npm run build` first.');

/** Mail provider and people in whole hours beside UTC, so that it is ten in the morning wherever and whenever this runs. */
const ahead = ((10 - new Date().getUTCHours() + 36) % 24) - 12;
export const ZONE = `Etc/GMT${ahead > 0 ? '-' : '+'}${Math.abs(ahead)}`;
export const DESK: BrowserContextOptions = { viewport: { width: 1440, height: 960 }, deviceScaleFactor: 2, timezoneId: ZONE, locale: 'en-US', colorScheme: 'light' };
export const PHONE: BrowserContextOptions = { ...DESK, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
/** The four ways in which a state is shown: on a desk and on a phone, by day and in the dark, each picture exactly as large as the window. */
export const LOOKS = ([['desk', 'light', DESK], ['desk', 'dark', DESK], ['phone', 'light', PHONE], ['phone', 'dark', PHONE]] as const).map(([size, theme, options]) => ({ size, theme, on: `${size}, ${theme}`, name: `${size}-${theme}`, options: { ...options, deviceScaleFactor: 1, colorScheme: theme } satisfies BrowserContextOptions }));

/** Waits until a full minute is so many seconds away. */
export const beforeMinute = (seconds: number) => new Promise<void>((go) => setTimeout(go, ((60 - seconds) * 1000 - Date.now() % 60_000 + 60_000) % 60_000));

/** The mail servers with a mailbox for everyone who has one there. */
export async function mailHouse() {
  const house = await House.open([MAYA, HELLO, HANNE, BEA, IVO].map((one) => one.email));
  return {
    servers: house.servers, password: house.password, change: (email: string, password: string) => house.change(email, password), close: () => house.close(),
    /** What another firm's mail server took from ours. */
    went: () => house.box(MAYA.email, { sent: true }).went,
    /** What lies in a mailbox, read from the disk as the servers left it. */
    lies: (email: string) => house.box(email).mails(),
    /** For very many mails at once, straight to the disk of the mail server. */
    box: (email: string) => house.box(email),
    /** Puts mail into a mailbox, as another mail program does it. */
    async deliver(email: string, letters: Letter[], folders: string[] = []): Promise<void> {
      const line = await otherClient({ imaps: house.servers.imap.port, user: email, password: house.password } as Mail);
      try {
        for (const folder of [...new Set([...folders, ...letters.map((one) => one.folder ?? 'INBOX')])]) if (folder !== 'INBOX' && !(await line.list()).some((one) => one.path === folder && !one.flags.has('\\NonExistent'))) await line.mailboxCreate(folder);
        for (const one of letters) await line.append(one.folder ?? 'INBOX', await raw(one), [...(one.unread ? [] : ['\\Seen']), ...(one.starred ? ['\\Flagged'] : [])], new Date(one.at));
      } finally { await line.logout(); }
    },
  };
}
export type MailHouse = Awaited<ReturnType<typeof mailHouse>>;

type Box = 'studio' | 'hello' | 'home';
export type World = Awaited<ReturnType<typeof world>>;
/** `boxes`: which of her mailboxes Maya has connected already. `backups`: the folder for copies of the server. */
export async function world(port: number, { boxes = ['studio'], letters = studio(), backups = null }: { boxes?: Box[]; letters?: Letter[]; backups?: string | null } = {}) {
  const url = `http://localhost:${port}`, house = await mailHouse(), google = await startFakeGoogle({ back: `${url}/signed-in` }), account = google.account(HOME.email, HOME.name);
  google.behaviour.counts = false;
  for (const [name, color] of [['House', { backgroundColor: '#16a765', textColor: '#ffffff' }], ['Money', { backgroundColor: '#ffad47', textColor: '#ffffff' }]] as const) account.makeLabel(name, color);
  await house.deliver(MAYA.email, letters, ['Archive', 'Sent', 'Clients', 'Suppliers']);
  await house.deliver(HELLO.email, hello(), ['Archive', 'Sent']);
  for (const one of home()) account.deliver({ raw: await raw(one), at: one.at, unread: one.unread ?? false });
  const one = await rig({ page: PAGE, config: { port, url, net: testNet(), google: google.config, backups } });
  const maya = await one.signIn('u_maya'), id: Record<Box, string> = { studio: '', hello: '', home: '' };
  const ask = async (...it: Parameters<Caller['ask']>) => { const { status, body } = await maya.ask(...it); if (status !== 200) throw new Error(`${it[0]} was answered with ${status}: ${JSON.stringify(body)}`); return body; };
  await ask('settings', { in: { undoSeconds: 5 } });
  for (const box of boxes) {
    if (box === 'home') {
      const { goTo } = await ask('connect', { in: { kind: 'google', browser: maya.browser } }), back = await google.agree(goTo, HOME.email);
      id.home = (await ask('connectFinish', { in: { code: back.searchParams.get('code'), state: back.searchParams.get('state'), browser: maya.browser } })).mailbox.id;
      await ask('changeMailbox', { params: { id: id.home }, in: { name: 'Home' } });
    } else {
      const { name, email } = box === 'hello' ? HELLO : MAYA;
      id[box] = (await ask('connect', { in: { kind: 'password', email, password: house.password, servers: house.servers, name } })).mailbox.id;
      await ask('changeMailbox', { params: { id: id[box] }, in: { name: box === 'hello' ? 'Studio' : 'Work' } });
    }
    await one.live(id[box], 60_000);
  }
  return {
    /** Hanne signs in and connects her own mailbox. */
    async hanne(): Promise<Caller> {
      await house.deliver(HANNE.email, hannes());
      const her = await one.signIn('u_hanne'), { status, body } = await her.ask('connect', { in: { kind: 'password', email: HANNE.email, password: house.password, servers: house.servers, name: HANNE.name } });
      if (status !== 200) throw new Error(`${HANNE.email} was not connected: ${JSON.stringify(body)}`);
      await her.ask('settings', { in: { undoSeconds: 5 } });
      await one.live(body.mailbox.id, 60_000);
      return her;
    },
    /** A time as a field for date and hour wants it, where Maya is. */
    field: (at: number) => new Date(at + ahead * 3_600_000).toISOString().slice(0, 16),
    url, one, house, google, account, maya, id, ask,
    /** A row of the workspace file, for what the page cannot know. */
    row: <T>(sql: string, ...values: unknown[]) => one.store.db.prepare(sql).get(...values) as T | undefined,
    async close() { await one.stop(); await google.stop(); await house.close(); },
  };
}

/** Waits until the texts of so many threads lie on the device of this person. The page fetches them by itself. */
export async function kept(page: Page, threads: number): Promise<void> {
  await until(async () => await page.evaluate(`(async () => {
    const [one] = await indexedDB.databases(), db = await new Promise((go) => { const ask = indexedDB.open(one.name); ask.onsuccess = () => go(ask.result); });
    const n = await new Promise((go) => { const ask = db.transaction('threads').objectStore('threads').count(); ask.onsuccess = () => go(ask.result); });
    db.close();
    return n;
  })()`) as number >= threads, 'the texts did not come to this device', 20_000);
}
/** A browser of its own for one person, who signs in as a person does. */
export const enter = async (browser: Browser, url: string, name: string, options: BrowserContextOptions = DESK): Promise<Page> => signIn(await (await browser.newContext(options)).newPage(), url, name);
export async function signIn(page: Page, url: string, name: string): Promise<Page> {
  await page.goto(url);
  await page.getByRole('button', { name: 'Sign in with Deft' }).click();
  await page.getByRole('button', { name: new RegExp(`Allow as ${name}`) }).click();
  await page.waitForURL((now) => now.origin === new URL(url).origin && !now.search);
  return page;
}
/** As if the days had passed: the clock of the server, and that of a page that is open. */
export async function later(it: { one: { clock: { ahead: number } } }, page: Page, ms: number): Promise<void> {
  it.one.clock.ahead += ms;
  await page.evaluate(`(() => { const Real = window.Real ??= Date, ahead = window.ahead = (window.ahead ?? 0) + ${ms}; window.Date = class extends Real { constructor(...all) { if (all.length) super(...all); else super(Real.now() + ahead); } static now() { return Real.now() + ahead; } }; })()`);
}
