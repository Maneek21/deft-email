/** New mail while no page is open: a made-up push service on this machine, and a browser that asks it in place of the one of its maker. The worker, the notices and the server are the true ones. */
import type { BrowserContext, CDPSession, Page, Worker } from '@playwright/test';
import { pushService, type MadeUpBrowser, type PushService } from '../../../server/push/test/push-service.ts';
import { GATHER } from '../../../server/push/notices.ts';
import { expect, until, type Way } from './hands.ts';

GATHER.ms = 150;
type Shown = { title: string; body: string; tag: string };
export class Told {
  /** `browsers`: the same browser with each address it can get, one after the other. An address that it has let go does not come back. */
  readonly service: PushService; readonly browsers: MadeUpBrowser[]; readonly context: BrowserContext; readonly url: string;
  private line!: CDPSession; private id: string | null = null; private sent = 0; private clock: ReturnType<typeof setInterval> | undefined;
  private constructor(service: PushService, browsers: MadeUpBrowser[], context: BrowserContext, url: string) { this.service = service; this.browsers = browsers; this.context = context; this.url = url; }

  /** In the browser of this way, or in another one that uses the same push service. */
  static async in(way: Way, context = way.page.context(), service?: PushService): Promise<Told> {
    const own = service ?? await pushService(), one = new Told(own, Array.from({ length: 9 }, () => own.browser()), context, way.url);
    way.one.config.push = own.config.push;
    if (!service) way.closes.push(() => own.stop());
    await context.addInitScript((all) => {
      if (!('PushManager' in window)) return;
      type Kept = { key: number[] } | null;
      const KEY = 'test push', read = () => JSON.parse(localStorage.getItem(KEY) ?? 'null') as Kept;
      const TURN = 'test push turn', turn = () => Number(localStorage.getItem(TURN) ?? 0);
      const made = ({ key }: NonNullable<Kept>, one = all[turn()]!, endpoint = localStorage.getItem('test push address') ?? one.endpoint) => ({ endpoint, options: { applicationServerKey: Uint8Array.from(key).buffer }, toJSON: () => ({ endpoint, keys: one.keys }), unsubscribe: async () => { localStorage.removeItem(KEY); localStorage.setItem(TURN, String(turn() + 1)); return true; } });
      Object.assign(PushManager.prototype, {
        getSubscription: async () => { const now = read(); return now && made(now); },
        subscribe: async ({ applicationServerKey }: { applicationServerKey: Uint8Array }) => { const now = { key: [...applicationServerKey] }; localStorage.setItem(KEY, JSON.stringify(now)); return made(now); },
      });
    }, one.browsers.map(({ endpoint, keys }) => ({ endpoint, keys })));
    const aside = await context.newPage();
    one.line = await context.newCDPSession(aside);
    one.line.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => { for (const it of registrations) if (it.scopeURL.startsWith(way.url)) one.id = it.isDeleted ? null : it.registrationId; });
    await one.line.send('ServiceWorker.enable');
    // A finger is not felt by a page that lies behind another one.
    if (context === way.page.context()) await way.page.bringToFront();
    // One that the browser did not take, because its worker was not there yet, is given to it again. So a push service does it too.
    let busy = false;
    const give = async () => { while (one.id !== null && one.sent < one.got.length) { await one.line.send('ServiceWorker.deliverPushMessage', { origin: way.url, registrationId: one.id, data: one.got[one.sent]!.text }); one.sent++; } };
    one.clock = setInterval(() => { if (!busy) { busy = true; void give().catch(() => {}).finally(() => { busy = false; }); } }, 30);
    way.closes.unshift(async () => clearInterval(one.clock));
    return one;
  }
  /** All that came to this browser. */
  get got() { return this.browsers.flatMap(({ got }) => got); }
  worker(): Promise<Worker> { return until(() => this.context.serviceWorkers().find((one) => one.url().startsWith(this.url)), 'there is no worker'); }
  /** Somebody looks at another tab, and the worker knows it. Before that it takes the page for looked at and says nothing. It asks as web/worker.ts does: some browsers only take the keyboard away, others hide the page. */
  async behind(other: Page): Promise<void> {
    await expect.poll(async () => { await other.bringToFront(); return (await this.worker()).evaluate(async (other) => (await (self as unknown as ServiceWorkerGlobalScope).clients.matchAll({ type: 'window', includeUncontrolled: true })).some((one) => one.url !== other && one.focused && one.visibilityState === 'visible'), other.url()); }).toBe(false);
  }
  /** What stands on the screen of the device now. */
  async notices(): Promise<Shown[]> { return (await this.worker()).evaluate(async () => { const { registration } = self as unknown as ServiceWorkerGlobalScope; return (await registration.getNotifications()).map(({ title, body, tag }) => ({ title, body, tag })); }); }
  async shows(...all: Partial<Shown>[]): Promise<void> { await expect.poll(async () => (await this.notices()).map((one, i) => Object.fromEntries(Object.keys(all[i] ?? one).map((key) => [key, one[key as keyof Shown]]))), { timeout: 10_000 }).toEqual(all); }
  /** Long enough for one that should not come. */
  async nothingMore(n: number): Promise<void> { await new Promise((go) => setTimeout(go, 1200)); expect(this.got.filter((one) => one.said.title).length).toBe(n); }
  /**
   * Presses a notice. A browser lets a worker come to the front or open a window only for a true press, which no test can make: so the test does those two for it, and one of them once, as a browser allows it.
   * Gives back the address of a new window, or null when one that was open has taken it.
   */
  async press(title: string): Promise<string | null> {
    return (await this.worker()).evaluate(async (title) => {
      const { registration, clients } = self as unknown as ServiceWorkerGlobalScope, notification = (await registration.getNotifications()).find((one) => one.title === title)!;
      let opened: string | null = null, work: Promise<unknown> = Promise.resolve(), used = false;
      const once = () => { if (used) throw new DOMException('One press, one window.', 'InvalidAccessError'); used = true; };
      Object.defineProperty(clients, 'openWindow', { configurable: true, value: async (url: string) => { once(); opened = url; return null; } });
      Object.defineProperty((self as unknown as { WindowClient: { prototype: object } }).WindowClient.prototype, 'focus', { configurable: true, value: async function (this: unknown) { once(); return this; } });
      const event = new NotificationEvent('notificationclick', { notification });
      Object.defineProperty(event, 'waitUntil', { value: (one: Promise<unknown>) => { work = one; } });
      self.dispatchEvent(event);
      await work;
      return opened;
    }, title);
  }
}
interface ServiceWorkerGlobalScope { registration: ServiceWorkerRegistration; clients: { matchAll(which: object): Promise<{ url: string; focused: boolean; visibilityState: string }[]> } }
declare class NotificationEvent extends Event { constructor(type: string, init: { notification: Notification }) }

/** The worker is there with all of its files. */
export const ready = async (page: Page): Promise<void> => { await expect.poll(() => page.evaluate(async () => { const at = await navigator.serviceWorker.getRegistration(); return Boolean(at?.active && !at.installing); }), { timeout: 15_000 }).toBe(true); };
