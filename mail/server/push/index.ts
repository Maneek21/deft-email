/** Says that new mail has come although no page is open: the devices of a person, and what is sent to them through the push service of their browser. */
import { Refusal, type Deps, type Routes } from '../http.ts';
import type { Notices } from '../../shared/api.ts';
import { add, change, deviceBy, deviceFor, DEVICES, devicesOf, end, ownKeys, rootOf, wasEnded } from './devices.ts';
import { mayKeep } from './door.ts';
import { startNotices, timeIn } from './notices.ts';
import { fitsBrowser } from './seal.ts';

export { migrations } from './devices.ts';
export { arrived, asked, cameBack, given, type Back } from './notices.ts';
export const start = startNotices;

/** A zone that nobody knows has no hours. */
const known = ({ quiet }: Partial<Notices>): void => {
  if (!quiet) return;
  if (quiet.from === quiet.to) throw new Refusal(400, 'no-hours', 'These quiet hours begin and end at the same time.', 'Choose two different times.');
  try { timeIn(quiet.zone, 0); } catch { throw new Refusal(400, 'not-understood', 'This server does not know the time zone of this device.', 'Leave out the quiet hours.'); }
};

export const routes = (deps: Deps): Routes<'push'> => ({
  devices: ({ who }) => { const here = rootOf(deps, who); return { devices: devicesOf(deps, who.person.id).map((one) => deviceFor(one, here)) }; },
  deviceKey: () => ({ key: ownKeys(deps).public }),
  async addDevice({ who, in: { endpoint, keys, before, ...given } }) {
    known(given);
    if (!deps.access.mailboxes(who).length) throw new Refusal(409, 'no-mailbox', 'There is no mailbox to tell you about.', 'Connect a mailbox first.');
    const may = fitsBrowser(keys) ? await mayKeep(deps.config, endpoint) : 'no';
    if (may === 'no') throw new Refusal(400, 'bad-address', 'This browser gave an address that cannot be used.', 'Try it in another browser.');
    if (may === 'later') throw new Refusal(503, 'not-now', 'The push service of this browser could not be found right now.', 'Try again in a moment.');
    // While the name was looked up they may have signed out, or ended it on another device.
    who = deps.auth.still(who);
    if (before !== undefined && wasEnded(deps, who.person.id, before)) throw new Refusal(409, 'ended', 'New mail is not told on this device any more.', 'Switch it on again in the settings.');
    const here = rootOf(deps, who), one = add(deps, who.person.id, here, { endpoint, keys }, given, before);
    if (!one) throw new Refusal(409, 'many-devices', `You have ${DEVICES} devices already.`, 'End one that you do not use any more, then switch it on here.');
    return deviceFor(one, here);
  },
  changeDevice({ who, params: { id }, in: given }) { known(given); change(deps, id, given); return deviceFor(deviceBy(deps, id)!, rootOf(deps, who)); },
  dropDevice({ params: { id } }) { end(deps, id); return { ok: true }; },
});
