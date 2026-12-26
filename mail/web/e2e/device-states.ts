/** What the settings say about this device: as an app, for addresses of other programs, and for new mail while Email is closed. */
import { expect, type Page } from '@playwright/test';
import { openSettings } from './hand.ts';
import type { State } from './states.ts';

/** How the browser of a state is. No test asks a true push service. */
export type Browser = { /** What the person said to notices, and what they say when they are asked. */ says?: 'default' | 'granted' | 'denied'; answers?: 'granted' | 'denied'; /** Safari on an iPhone, before Email is on the Home Screen. */ iphone?: true; /** Email has a window of its own. */ installed?: true; /** Its push service does not answer. */ silent?: true; /** It asks its push service for an address, and that takes until the test says so. */ slow?: true };
export async function browserIs(page: Page, how: Browser = {}): Promise<void> {
  await page.addInitScript((how) => {
    let now: PermissionState | 'default' = how.says ?? 'default', kept: unknown = null;
    const endpoint = 'https://push.example/this', sub = { endpoint, options: { applicationServerKey: null }, toJSON: () => ({ endpoint, keys: { p256dh: 'x', auth: 'y' } }), unsubscribe: async () => { kept = null; return true; } };
    const subscribe = async () => { if (how.silent) throw new DOMException('push service error', 'AbortError'); if (how.slow) await new Promise<void>((go) => { Object.assign(window, { goOn: go }); }); return (kept = sub); };
    const at = { pushManager: { getSubscription: async () => kept, subscribe }, getNotifications: async () => [], update: async () => {}, addEventListener() {} };
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { ready: Promise.resolve(at), getRegistration: async () => at, register: async () => at, addEventListener() {}, startMessages() {} } });
    Object.defineProperty(window, 'Notification', { configurable: true, value: class { static get permission() { return now; } static requestPermission = async () => (now = how.answers ?? 'granted'); close() {} } });
    if (how.iphone) { for (const name of ['PushManager', 'Notification']) delete (window as unknown as Record<string, unknown>)[name]; Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1' }); delete (Navigator.prototype as unknown as Record<string, unknown>).registerProtocolHandler; }
    if (how.installed) { const real = window.matchMedia.bind(window); window.matchMedia = (query) => (query.includes('standalone') ? Object.assign(real('all'), {}) : real(query)); }
  }, how);
  await page.reload();
  await expect(page.locator('.row[data-row]').first()).toBeVisible();
}
/** The part of the settings, at the top of the page. */
export async function atDevice(page: Page): Promise<void> { await openSettings(page); await page.locator('#set-here').evaluate((el) => { const body = el.closest('.settings-body')!; body.scrollTop += el.getBoundingClientRect().top - body.getBoundingClientRect().top - 12; }); }
export const CLOSED = 'Tell me also while Email is closed';
export const pick = async (page: Page, of: string, name: string) => { await page.getByRole('group', { name: of, exact: true }).getByText(name, { exact: true }).click(); };
/** Two more devices of the same person. */
export const others = (page: Page, more = 0) => page.evaluate((more) => { window.standIn.devices.push({ id: 'd1', root: 'x', name: 'Safari on iPhone', says: 'who', which: 'all', quiet: null, madeAt: 1, saidAt: null }, { id: 'd2', root: 'y', name: 'Firefox on Linux', says: 'that', which: 'needs', quiet: { from: '20:00', to: '08:00', zone: 'Europe/Berlin' }, madeAt: 2, saidAt: 3 }, ...Array.from({ length: more }, (_, i) => ({ id: `d${i + 3}`, root: `z${i}`, name: `Chrome on Windows`, says: 'that' as const, which: 'needs' as const, quiet: null, madeAt: i + 3, saidAt: null }))); }, more);
export const switchOn = async (page: Page) => { await pick(page, CLOSED, 'Yes'); await expect(page.getByRole('group', { name: 'What it says' })).toBeVisible(); };
const seen = async (page: Page, what: string) => { await page.getByText(what).first().evaluate((el) => el.scrollIntoView({ block: 'center' })); };

export const DEVICE_STATES: State[] = [
  { name: '270-device', go: async (page) => { await browserIs(page); await atDevice(page); } },
  { name: '271-device-told', go: async (page) => { await browserIs(page); await others(page); await atDevice(page); await switchOn(page); await pick(page, 'What it says', 'Who and what about'); await pick(page, 'Quiet hours', 'Every day'); await expect(page.getByLabel('From', { exact: true })).toBeVisible(); await expect(page.getByRole('listitem').filter({ hasText: 'This device' })).toContainText('quiet from 10:00 PM'); } },
  { name: '272-device-list', on: 'phone', go: async (page) => { await browserIs(page); await others(page); await atDevice(page); await switchOn(page); await seen(page, 'Devices that hear of new mail'); } },
  { name: '273-device-asks', go: async (page) => { await browserIs(page, { slow: true }); await atDevice(page); await pick(page, CLOSED, 'Yes'); await expect(page.getByText('Asking your browser')).toBeVisible(); } },
  { name: '274-device-not-allowed', go: async (page) => { await browserIs(page, { says: 'denied' }); await atDevice(page); await expect(page.getByRole('group', { name: CLOSED })).toContainText('Your browser does not allow it.'); } },
  { name: '275-device-cannot', go: async (page) => { await browserIs(page, { silent: true }); await atDevice(page); await pick(page, CLOSED, 'Yes'); await expect(page.getByRole('alert')).toContainText('Your browser did not set this up.'); } },
  { name: '276-device-too-many', go: async (page) => { await browserIs(page); await others(page, 8); await atDevice(page); await pick(page, CLOSED, 'Yes'); await expect(page.getByRole('alert')).toContainText('You have 10 devices already.'); } },
  { name: '277-device-hours', go: async (page) => { await browserIs(page); await atDevice(page); await switchOn(page); await pick(page, 'Quiet hours', 'Every day'); await page.getByLabel('To', { exact: true }).fill('22:00'); await expect(page.getByRole('alert')).toContainText('Choose two different times.'); await seen(page, 'Quiet hours'); } },
  { name: '278-device-iphone', on: 'phone', go: async (page) => { await browserIs(page, { iphone: true }); await atDevice(page); await expect(page.getByText('then “Add to Home Screen”')).toBeVisible(); await expect(page.getByText('Email addresses on other pages')).toHaveCount(0); } },
  { name: '279-device-installs', go: async (page) => { await browserIs(page); await atDevice(page); await page.evaluate(() => { window.dispatchEvent(Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt: async () => {}, userChoice: Promise.resolve({ outcome: 'dismissed' }) })); }); await expect(page.getByRole('button', { name: 'Install Email' })).toBeVisible(); } },
  { name: '280-device-installed', go: async (page) => { await browserIs(page, { installed: true }); await atDevice(page); await expect(page.getByText('Email is an app on this device.')).toBeVisible(); } },
  { name: '281-device-addresses', on: 'desk', go: async (page) => { await browserIs(page); await page.evaluate(() => { Object.defineProperty(navigator, 'registerProtocolHandler', { value: () => {} }); }); await atDevice(page); await page.getByRole('button', { name: 'Open them in Email' }).click(); await expect(page.getByText('Your browser asks you once')).toBeVisible(); } },
];
