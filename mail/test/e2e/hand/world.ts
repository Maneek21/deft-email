/** A server with one page in it that can become another version, behind a line that can be slow or cut. */
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BrowserContext, Page } from '@playwright/test';
import { startFakeDeft } from '../../fake-deft/index.ts';
import { rig, type Rig } from '../../help/server.ts';
import { line, update, type Line } from './line.ts';
import { expect, isPhone, test as base } from '../site.ts';

export { expect, isPhone };

export type World = { one: Rig; line: Line; /** Their Deft, which lies on the same site. */ deft: Line; url: string; folder: string; /** Another version of the server, with its page. */ update(title: string): Promise<void>; enter(context: BrowserContext): Promise<Page>; id: string };
/** A browser looks for a newer worker a moment after a page was open, also when its test is over. So the next test has another address. */
let turn = 0;
export const test = base.extend<{ world: World }>({
  world: async ({ site, context }, use, info) => {
    const folder = join(mkdtempSync(join(tmpdir(), 'deft-email-line-')), 'page'), port = 5900 + info.parallelIndex + 20 * (turn++ % 4), url = `http://127.0.0.1:${port}`;
    cpSync(site, folder, { recursive: true });
    const small = await startFakeDeft(), deft = await line(port + 10, () => Number(new URL(small.url).port)), one = await rig({ page: folder, deft: small, config: { url, deft: { url: `http://127.0.0.1:${port + 10}`, api: small.url } } }), between = await line(port, () => Number(new URL(one.running.url).port)), maya = await one.signIn('u_maya');
    const { box, id } = one.connect('u_maya', 'maya@studio.example');
    box.deliver({ from: { name: 'Bea Oduya', email: 'bea@lanternbooks.example' }, subject: 'Paper samples', text: 'The three samples have arrived.' });
    box.deliver({ from: { name: 'Oscar Lind', email: 'oscar@harbourprint.example' }, subject: 'Proof of the cover', text: 'Here is the proof.', unread: false });
    await one.live(id);
    await context.addInitScript(([kept, port]) => { if (window === top && location.port === port && !localStorage.getItem('deft-email:session')) localStorage.setItem('deft-email:session', kept!); }, [JSON.stringify({ session: maya.session, until: Date.now() + 90 * 86_400_000, who: null, name: '' }), String(port)]);
    await use({ one, line: between, deft, url, folder, id, update: (title) => one.restart(() => update(folder, title)), enter: async (into) => { const page = await into.newPage(); await visit(page, url, between); await expect(row(page, 'Paper samples')).toBeVisible(); return page; } });
    for (const page of context.pages()) await page.goto('about:blank').catch(() => {});
    await between.stop(); await deft.stop(); await one.stop(); await small.stop();
    rmSync(join(folder, '..'), { recursive: true, force: true });
  },
});
/** The first load of a new page. Now and then Firefox does not begin with it: nobody is asked for anything, and it waits for ever. Then it is begun once more. A server that was asked has to answer. Whether the page is there is seen by its list: now and then Firefox does not tell of its `load` either, while all of it stands there. */
export async function visit(page: Page, url: string, line: Line): Promise<void> {
  // Now and then the empty page of a new tab comes to its end late, and Firefox takes that for a way to another page.
  const before = line.asked.length, late = (error: Error) => { if (!/interrupted by another navigation to "about:blank"/.test(error.message)) throw error; return page.goto(url, { waitUntil: 'domcontentloaded' }); }, load = page.goto(url, { waitUntil: 'domcontentloaded' }).catch(late).then(() => true);
  load.catch(() => {});
  const asked = async () => { for (let n = 0; n < 50 && line.asked.length === before; n++) await new Promise((go) => setTimeout(go, 100)); return line.asked.length > before; };
  if (await Promise.race([load, asked()])) { await load; return; }
  console.log(`Nobody was asked for ${url} in five seconds. It is loaded once more.`);
  await page.goto(url, { waitUntil: 'domcontentloaded' });
}
export const row = (page: Page, subject: string) => page.locator('.row[data-row]', { hasText: subject });
/** The worker has the page with this title, and it is the one that counts. */
export const stored = (page: Page, title = 'Email') => expect.poll(() => page.evaluate(async () => {
  const at = await navigator.serviceWorker.getRegistration(), names = await caches.keys();
  if (at?.active?.state !== 'activated' || at.installing || at.waiting) return null;
  for (const name of names.reverse()) { const one = await (await caches.open(name)).match('/index.html'); if (one) return /<title>(.*)<\/title>/.exec(await one.text())?.[1]; }
  return null;
}), { timeout: 15_000 }).toBe(title);
/** How often the page is loaded from now on. */
export const loads = (page: Page) => { let n = 0; page.on('domcontentloaded', () => { n++; }); return () => n; };
/** The person looks at something else, or is back. */
export const looks = (page: Page, on: boolean) => page.evaluate((state) => { Object.defineProperty(document, 'visibilityState', { configurable: true, value: state }); Object.defineProperty(document, 'hidden', { configurable: true, value: state === 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); }, on ? 'visible' : 'hidden');
