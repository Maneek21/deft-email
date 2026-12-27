/**
 * The device of a person who is told of new mail: the worker of the page, and what it shows.
 * The push service is the made-up one of the tests, on this machine. The browser asks it in place of the one of its maker, and what it takes is handed to the worker as a browser does it. The page, the worker, the notices and the server are the true ones.
 */
import type { Browser, BrowserContext, CDPSession, Page, Worker } from '@playwright/test';
import { pushService, type MadeUpBrowser, type PushService } from '../../server/push/test/push-service.ts';
import type { Rig } from '../help/server.ts';
import { Hand } from './hand.ts';
import { showDevice, type Shown } from './window.ts';
import { DESK, until } from './world.ts';

/** How the table of the server names a device. Its address and its keys are sealed there. */
export type Row = { person: string; name: string; says: 'that' | 'who'; which: 'needs' | 'all'; quiet: string | null };
export const devices = (one: Rig) => one.store.db.prepare('SELECT people.name AS person, push_devices.name, says, which, quiet FROM push_devices JOIN people ON people.id = push_devices.person ORDER BY made_at').all() as Row[];
export const inWords = ({ name, says, which, quiet }: Row) => `${name}. It hears ${says === 'that' ? 'only that there is mail' : 'who wrote and what about'}, ${which === 'needs' ? 'when it needs her' : 'for all in the inbox'}${quiet ? ', with quiet hours' : ''}.`;

/** What stands in place of the way from the browser to its push service. A subscription is kept with the page, as a browser keeps it. */
const SUBSCRIBE = ({ endpoint, keys }: Pick<MadeUpBrowser, 'endpoint' | 'keys'>) => `if ('PushManager' in window) {
  const KEY = 'made-up push', kept = () => JSON.parse(localStorage.getItem(KEY) ?? 'null');
  const made = (key) => ({ endpoint: ${JSON.stringify(endpoint)}, options: { applicationServerKey: Uint8Array.from(key).buffer }, toJSON: () => (${JSON.stringify({ endpoint, keys })}), unsubscribe: async () => { localStorage.removeItem(KEY); return true; } });
  Object.assign(PushManager.prototype, {
    getSubscription: async () => { const key = kept(); return key && made(key); },
    subscribe: async ({ applicationServerKey }) => { const key = [...applicationServerKey]; localStorage.setItem(KEY, JSON.stringify(key)); return made(key); },
  });
}`;

/** One made-up push service for this server. */
export async function startPush(one: Rig): Promise<PushService> { const service = await pushService(); one.config.push = service.config.push; return service; }

export class Device {
  readonly browser: MadeUpBrowser; readonly #context: BrowserContext; readonly #url: string; readonly #line: CDPSession; readonly #clock: ReturnType<typeof setInterval>;
  #id: string | null = null; #sent = 0;
  private constructor(browser: MadeUpBrowser, context: BrowserContext, url: string, line: CDPSession) {
    this.browser = browser; this.#context = context; this.#url = url; this.#line = line;
    line.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => { for (const it of registrations) if (it.scopeURL.startsWith(url)) this.#id = it.isDeleted ? null : it.registrationId; });
    this.#clock = setInterval(() => { while (this.#id !== null && this.#sent < browser.got.length) void line.send('ServiceWorker.deliverPushMessage', { origin: url, registrationId: this.#id, data: browser.got[this.#sent++]!.text }).catch(() => {}); }, 30);
  }
  /** Every page that is opened in this browser from now on asks the made-up push service. */
  static async of(service: PushService, context: BrowserContext, url: string): Promise<Device> {
    const browser = service.browser();
    await context.addInitScript(SUBSCRIBE(browser));
    const front = context.pages().at(-1), aside = await context.newPage(), line = await context.newCDPSession(aside), one = new Device(browser, context, url, line);
    await line.send('ServiceWorker.enable');
    await front?.bringToFront();
    return one;
  }
  worker(): Promise<Worker> { return until(() => this.#context.serviceWorkers().find((one) => one.url().startsWith(this.#url)), 'there is no worker'); }
  /** What stands on the screen of the device now, as the browser answers its worker. */
  async shown(): Promise<Shown[]> { return (await this.worker()).evaluate("self.registration.getNotifications().then((all) => all.map(({ title, body }) => ({ title, body })))"); }
  /** The windows of Email that are open, as the worker counts them. */
  async windows(): Promise<number> { return (await this.worker()).evaluate("self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((all) => all.length)"); }
  /**
   * Presses a notice. A browser lets a worker open a window or bring one to the front only after a true press on a true notice, which a browser without a screen does not have: so the worker hears of the press from here, and the window it asks for is opened by whoever called this.
   * Gives back the address of that window, or null when one that is open has taken it.
   */
  async press(title: string): Promise<string | null> {
    return (await this.worker()).evaluate(`(async () => {
      const notification = (await self.registration.getNotifications()).find((one) => one.title === ${JSON.stringify(title)});
      let opened = null, work = Promise.resolve();
      Object.defineProperty(self.clients, 'openWindow', { configurable: true, value: async (url) => { opened = url; return null; } });
      const event = new NotificationEvent('notificationclick', { notification });
      Object.defineProperty(event, 'waitUntil', { value: (one) => { work = one; } });
      self.dispatchEvent(event);
      await work;
      return opened;
    })()`);
  }
  stop(): void { clearInterval(this.#clock); }
}

/** A narrow page beside Email. What it shows is looked at again all the time. */
export async function besides<T>(browser: Browser, ask: () => Promise<T>, show: (page: Page, now: T) => Promise<void>): Promise<{ hand: Hand; stop(): Promise<void> }> {
  const context = await browser.newContext({ ...DESK, viewport: { width: 480, height: DESK.viewport!.height } }), page = await context.newPage();
  let over = false, was = '';
  const look = async () => { const now = await ask(), said = JSON.stringify(now); if (said !== was && !over) { was = said; await show(page, now); } };
  await look();
  const work = (async () => { while (!over) { await new Promise((go) => setTimeout(go, 100)); await look().catch(() => { /* a window or a worker that was just put away: the next look goes better */ }); } })();
  return { hand: new Hand(page), async stop() { over = true; await work; await context.close(); } };
}
/** What stands on the screen of the device, how many windows of Email are open, and what the server has in its table of devices. */
export const beside = (browser: Browser, device: Device, one: Rig) => besides(browser, async () => ({ notices: await device.shown(), windows: await device.windows(), devices: devices(one).map(inWords) }), showDevice);
