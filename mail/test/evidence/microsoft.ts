/**
 * A server with a made-up Microsoft beside it, on this machine: the one of the tests.
 * The server finds out whose mail an address is by asking the name service where the mail of its domain goes. For the two domains here this file answers, in the way Microsoft has it for the domains of its customers. All others are asked for as always.
 */
import dns from 'node:dns/promises';
import { syncBuiltinESMExports } from 'node:module';
import type { Letter } from './letters.ts';
import { MAYA, raw, studio } from './letters.ts';
import { startFakeMicrosoft, type MicrosoftMailbox } from '../fake-microsoft/index.ts';
import { rig, type Rig } from '../help/server.ts';
import { PAGE } from './world.ts';

/** Her own mailbox, and the domain in which it lies. */
export const HER = { name: MAYA.name, email: 'maya.lindqvist@outlook.example' };
const AT_MICROSOFT = ['outlook.example', 'studio.example'], ask = dns.resolveMx;
/** So many of these servers are open. Another part can run in this process afterwards, and there the studio is not at Microsoft. */
let open = 0;
dns.resolveMx = async (domain) => (open > 0 && AT_MICROSOFT.includes(domain) ? [{ exchange: `${domain.replace('.', '-')}.mail.protection.outlook.com`, priority: 10 }] : ask(domain));
syncBuiltinESMExports();

/** The mail of the last days, as if it had been written to this address. */
export const letters = (now = Date.now()): Letter[] => {
  const own = <T extends { email: string }>(one: T): T => (one.email === MAYA.email ? { ...one, email: HER.email } : one);
  return studio(now).filter((one) => /^(move|lunch|paper|proof|grey|trip|parcel|walls)-/.test(one.id)).map((one) => ({ ...one, from: own(one.from), to: (one.to ?? [MAYA]).map(own) }));
};
export const fill = async (box: MicrosoftMailbox, some = letters()): Promise<void> => { for (const one of some) box.deliver({ raw: await raw(one), at: one.at, unread: one.unread ?? false, place: one.folder === 'Sent' ? 'sent' : 'inbox' }); };

export type Beside = Awaited<ReturnType<typeof besideMicrosoft>>;
/** `app`: whether this server has its app at Microsoft. */
export async function besideMicrosoft(port: number, { app = true } = {}) {
  open++;
  const url = `http://localhost:${port}`, microsoft = await startFakeMicrosoft({ back: `${url}/signed-in` }), one: Rig = await rig({ page: PAGE, config: { port, url, microsoft: app ? microsoft.config : null } }), maya = await one.signIn('u_maya');
  await maya.ask('settings', { in: { undoSeconds: 5 } });
  return { url, microsoft, one, maya, boxes: () => one.store.db.prepare('SELECT count(*) FROM mailboxes').pluck().get() as number, async close() { open--; await one.stop(); await microsoft.stop(); } };
}
