/** A whole server with a made-up push service beside it, for the tests of what is said to a device. */
import { afterAll, afterEach, beforeAll } from 'vitest';
import type { Device, Notices } from '../../../shared/api.ts';
import { rig, until, type Page, type Rig } from '../../../test/help/server.ts';
import { PAUSE } from '../../sync/keep.ts';
import { PATIENCE } from '../door.ts';
import { GATHER } from '../notices.ts';
import { pushService, type MadeUpBrowser, type PushService } from './push-service.ts';

PAUSE.ms = 20;
GATHER.ms = 60; GATHER.most = 400;
export const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
export const BEA = { name: 'Bea Oduya', email: 'bea@lanternbooks.example' }, OSCAR = { name: 'Oscar Lind', email: 'oscar@harbourprint.example' };
export let service: PushService, one: Rig;
/** Call it once in each file: it begins and ends what a test needs. */
export function world(): void {
  const patience = PATIENCE.ms;
  beforeAll(async () => { service = await pushService(); });
  afterAll(() => service.stop());
  afterEach(async () => { await one.stop(); Object.assign(service.behaviour, { status: 201, more: {}, silent: false, meanwhile: null }); service.asked.length = service.all.length = 0; Object.assign(GATHER, { ms: 60, most: 400 }); PATIENCE.ms = patience; });
}
export const start = async (more: Parameters<typeof rig>[0] = {}): Promise<Rig> => (one = await rig({ ...more, config: { ...service.config, ...more.config } }));
/** Maya, signed in, with a mailbox that does not run yet. */
export const begin = async (style: 'labels' | 'folders' = 'labels', more: Parameters<typeof rig>[0] = {}) => {
  await start(more);
  const maya = await one.signIn('u_maya'), { box, id } = one.connect('u_maya', 'maya@studio.example', { style });
  return { maya, box, id };
};
/** A second browser of the same person. */
export const second = () => one.signIn('u_maya', one.page());
export const choice = (more: Partial<Notices> = {}): Notices => ({ says: 'who', which: 'all', quiet: null, ...more });
/** Switches it on in this browser. */
export const on = (page: Page, browser: MadeUpBrowser, more: Partial<Notices> & { clears?: boolean; before?: string } = {}) => page.ask('addDevice', { in: { name: browser.name, endpoint: browser.endpoint, keys: browser.keys, clears: false, ...choice(), ...more } });
/** Long enough for a notice to come that should not. */
export const quiet = async (ms = GATHER.most + 200) => { await new Promise((go) => setTimeout(go, ms)); };
export const got = (browser: MadeUpBrowser, n = 1) => until(() => browser.got.length >= n && browser.got, `${n} notices did not come, only ${JSON.stringify(browser.got.map((it) => it.said))}`);
export const devices = async (page: Page): Promise<Device[]> => (await page.ask('devices')).body.devices;
export const rows = () => one.store.db.prepare('SELECT count(*) FROM push_devices').pluck().get() as number;
