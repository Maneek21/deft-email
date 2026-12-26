/**
 * The way out to a push service. The address came from a browser, and a browser can be told to say anything. So it is looked at when it comes in and again right before each sending, as it is done for
 * mail servers: https, a name and not a number, every address of that name a public one, and the connection goes to exactly those that were looked at.
 * Nothing leads on from there: what the other side says is its status, and no more of it is read.
 */
import type { IncomingMessage } from 'node:http';
import { request } from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import type { Config } from '../config.ts';
import { addressesOf } from '../providers/imap/net.ts';
import { Trouble } from '../providers/imap/words.ts';

/** So long one sending may take, with everything. */
export const PATIENCE = { ms: 10_000 };
const LONGEST = 2000, HOUR = 3_600_000;

/**
 * `taken`: the push service has it. `gone`: there is no such browser any more, or the address leads where it may not. `later`: surely not taken, and it can help to try again; `ms` when the service says how long to wait.
 * `no`: refused. `unsure`: it left, and no answer came. It is not sent again: one notice too few is better than two.
 */
export type Said = { is: 'taken' | 'gone' | 'no' | 'unsure' } | { is: 'later'; ms: number };

/** The address as it may be used, or null. */
export function placeOf(address: string, ports: string[] = []): URL | null {
  const url = address.length <= LONGEST ? URL.parse(address) : null;
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.hash || !(url.port === '' || ports.includes(url.port))) return null;
  // A push service has a name, with a dot in it. That keeps out every number, however it is written, and the names of this machine.
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(url.hostname) && !isIP(url.hostname) ? url : null;
}
/** The names an owner allows for mail servers in their own network are not for this. */
const netOf = ({ push }: Pick<Config, 'push'>) => push ?? { ports: [] };

/** Whether an address may be kept. It is looked up now, so that a wrong one is refused while the person is there. `later`: nobody could say. */
export async function mayKeep(config: Pick<Config, 'push'>, address: string): Promise<'yes' | 'no' | 'later'> {
  const net = netOf(config), url = placeOf(address, net.ports);
  if (!url) return 'no';
  try { await addressesOf(url.hostname, net, AbortSignal.timeout(PATIENCE.ms)); return 'yes'; } catch (error) { return error instanceof Trouble && error.code !== 'no-host' ? 'no' : 'later'; }
}

const waitOf = (said: string | undefined): number => { const seconds = Number(said), at = said ? Date.parse(said) - Date.now() : NaN; return Math.min(24 * HOUR, Math.max(0, said && Number.isFinite(seconds) ? seconds * 1000 : Number.isFinite(at) ? at : 0)); };
function read({ statusCode: status = 0, headers }: IncomingMessage): Said {
  if (status >= 200 && status < 300) return { is: 'taken' };
  if (status === 404 || status === 410) return { is: 'gone' };
  return status === 408 || status === 429 || status >= 500 ? { is: 'later', ms: waitOf(headers['retry-after']) } : { is: 'no' };
}

/** Sends one push. `last` runs after everything that takes time, right before the first byte leaves; it may throw, and then nothing goes. */
export async function push(config: Pick<Config, 'push'>, address: string, body: Buffer, headers: () => Record<string, string>, last: () => void, stopping: AbortSignal): Promise<Said> {
  const net = netOf(config), url = placeOf(address, net.ports), signal = AbortSignal.any([stopping, AbortSignal.timeout(PATIENCE.ms)]);
  if (!url) return { is: 'gone' };
  let found: string[];
  try { found = await addressesOf(url.hostname, net, signal); } catch (error) { return error instanceof Trouble && error.code !== 'no-host' ? { is: 'gone' } : { is: 'later', ms: 0 }; }
  const all = found.map((one) => ({ address: one, family: isIP(one) }));
  // The connection asks here, and gets what was looked at a moment ago.
  const lookup: LookupFunction = (_, how, done) => { if (how.all) (done as unknown as (error: null, all: { address: string; family: number }[]) => void)(null, all); else done(null, all[0]!.address, all[0]!.family); };
  return new Promise((done, fail) => {
    let left = false;
    const sent = request(url, { method: 'POST', agent: false, lookup, signal, maxHeaderSize: 16 * 1024, ...(net.ca ? { ca: net.ca } : {}) }, (answer) => { const said = read(answer); answer.destroy(); done(said); });
    // With a line that is safe, and before anything was written to it.
    sent.once('socket', (socket) => socket.once('secureConnect', () => {
      try { last(); } catch (error) { sent.destroy(); fail(error); return; }
      left = true;
      for (const [name, value] of Object.entries(headers())) sent.setHeader(name, value);
      sent.setHeader('Content-Length', body.length);
      sent.end(body);
    }));
    sent.once('error', () => done(left ? { is: 'unsure' } : { is: 'later', ms: 0 }));
  });
}
