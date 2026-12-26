/** What is told while no page is open, on this device: switching it on and off, and seeing that it stays as it was chosen. */
import type { Notices, Device } from '../../../shared/api.ts';
import { Trouble } from '../data/client.ts';
import { nameOf } from '../data/copy.ts';
import { framed, mail } from '../lib/store.ts';
import { deviceName, onHome, system } from './device.ts';
import { kept } from './early.ts';

export type Can = 'yes' | 'no' | 'home' | 'denied';
/** Whether this browser can do it. `home`: only when Email was opened from the home screen of the iPhone or iPad. `denied`: the person, or their device, has said no to notices. */
export function can(): Can {
  if (framed || !('serviceWorker' in navigator)) return 'no';
  if (!('PushManager' in window) || !('Notification' in window)) return system() === 'iOS' && !onHome() ? 'home' : 'no';
  return Notification.permission === 'denied' ? 'denied' : 'yes';
}
/** The worker that shows the notices. Null when there is none. */
export const worker = async (): Promise<ServiceWorkerRegistration | null> => ('serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration('/').catch(() => undefined) ?? null : null);
const mine = async (): Promise<PushSubscription | null> => await (await worker())?.pushManager?.getSubscription().catch(() => null) ?? null;

const bytes = (text: string) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (letter) => letter.charCodeAt(0));
const same = (a: ArrayBuffer | null, b: Uint8Array) => a !== null && a.byteLength === b.length && new Uint8Array(a).every((one, i) => one === b[i]);
const NOT = () => new Trouble('no-push', 'Your browser did not set this up.', 'Load the page again, or try it in another browser.');
/** An address for this browser from its push service. */
async function subscribe(): Promise<PushSubscription> {
  // It can still be on its way when the page has just been opened.
  const at = await Promise.race([navigator.serviceWorker.ready, new Promise<null>((late) => { setTimeout(late, 8000, null); })]);
  if (!at) throw NOT();
  const key = bytes((await mail.call('deviceKey')).key);
  const old = await at.pushManager.getSubscription();
  if (old && same(old.options.applicationServerKey, key)) return old;
  // One for another server at this address: it is of no use here.
  await old?.unsubscribe();
  try { return await at.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }); } catch { throw NOT(); }
}
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
/** Switches it on, or gives the server the address anew. Throws `Trouble` with words when that does not work. `before`: the address it had, when nobody has pressed anything here. */
export async function switchOn({ says, which, quiet }: Notices, before?: string): Promise<Device> {
  const { visit } = mail, who = mail.session?.who, one = await subscribe(), { endpoint = '', keys = {} } = one.toJSON();
  const device = await mail.call('addDevice', { in: { says, which, quiet: quiet && { ...quiet, zone: zone() }, name: deviceName(), endpoint, keys: { p256dh: keys.p256dh ?? '', auth: keys.auth ?? '' }, clears: 'userAgentData' in navigator, ...(before !== undefined && { before }) } });
  if (who && visit === mail.visit) { kept.set({ who: nameOf(who), endpoint, says, which, quiet }); mail.changed(); }
  return device;
}
/** The browser forgets its address, also when the server cannot be asked now: nothing comes here until it has another one. */
export async function silence(): Promise<void> { await (await mine())?.unsubscribe().catch(() => {}); }
/** Nothing is told here any more. */
export async function forget(): Promise<void> {
  if (kept.get()) { kept.set(null); mail.changed(); }
  await silence();
}
/** What a notice speaks of. `back`: those of the threads that came back by themselves, and can have been read long ago. `drafts`: new mails that an agent asks to have sent, which stand in no thread. */
export type Told = { threads: string[]; back: string[]; drafts: string[] };
/** Notices of ours that still stand on this device go away. `these`: only those it says yes to. */
export async function takeAway(these: (told: Told) => boolean = () => true): Promise<void> {
  for (const one of await (await worker())?.getNotifications().catch(() => []) ?? []) { const { threads = [], back = [], drafts = [] } = one.data as Partial<Told> | null ?? {}; if (these({ threads, back, drafts })) one.close(); }
}

/** Once for each visit: is it still as it was chosen here? */
export async function upkeep(): Promise<void> {
  const one = kept.get(), who = mail.session?.who;
  if (!one || !who || mail.phase !== 'in') return;
  // It goes on when there is a mailbox again.
  if (mail.me?.mailboxes.length === 0) return;
  // Somebody else is signed in here now, or notices are not allowed any more.
  if (one.who !== nameOf(who) || can() !== 'yes' || Notification.permission !== 'granted') {
    if (one.who === nameOf(who)) for (const device of (await mail.call('devices')).devices) if (device.here) await mail.call('dropDevice', { at: { id: device.id } });
    return forget();
  }
  const { devices } = await mail.call('devices'), here = devices.find((it) => it.here), now = await mine();
  // The sign-in was another one, the push service has given the browser another address, or the server has thrown the old one away. What was ended on another device stays so: the server knows it. And the quiet hours go by the clock of the place the device is in now.
  if (one.again || !here || now?.endpoint !== one.endpoint || (here.quiet && here.quiet.zone !== zone())) {
    // An address that the server has thrown away can be one that its push service does not know any more.
    if (!here) await silence();
    try { await switchOn(one, one.endpoint); } catch (error) { if (!(error instanceof Trouble) || error.code !== 'ended') throw error; await forget(); }
    return;
  }
  kept.set({ ...one, says: here.says, which: here.which, quiet: here.quiet });
}
