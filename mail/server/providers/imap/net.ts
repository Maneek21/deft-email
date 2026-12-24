/**
 * Where a connection may go. A name is looked up once. Every address it has must be a public one, and the connection
 * then goes to one of exactly those addresses, while the certificate is still checked against the name.
 * All of this happens before a password leaves.
 */
import { lookup as systemLookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { Trouble } from './words.ts';

/** `tls` from the first byte, or `starttls`: plain hello, then TLS or nothing. There is no third way. */
export type Server = { host: string; port: number; tls: 'tls' | 'starttls' };
export type Lookup = (host: string) => Promise<{ address: string; family: number }[]>;
export type Net = {
  /** Hosts in a private range that the owner of this server allows, by name. */
  allowPrivate?: readonly string[];
  /** For tests: another way to look names up, and the authority that signed the test servers. */
  lookup?: Lookup; ca?: string;
};

const closed = new BlockList();
// Source: the special-purpose address registries of IANA (RFC 6890 and later), and multicast.
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) closed.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) closed.addSubnet(net, bits, 'ipv6');
const global6 = new BlockList();
global6.addSubnet('2000::', 3, 'ipv6');

/** True for an address anyone on the internet can have. Everything private, local or reserved is not, nor is an IPv4 address dressed up as IPv6. */
export function isPublic(address: string): boolean {
  if (isIP(address) === 4) return !closed.check(address, 'ipv4');
  return isIP(address) === 6 && !address.includes('%') && global6.check(address, 'ipv6') && !closed.check(address, 'ipv6');
}

const bare = (host: string) => host.trim().toLowerCase().replace(/\.$/, '');

/** All addresses of a host, IPv4 first, or an error with words when even one of them is not allowed. */
export async function addressesOf(host: string, net: Net, signal?: AbortSignal): Promise<string[]> {
  const name = bare(host);
  if (!isIP(name) && !/^[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?(\.[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?)*$/.test(name)) {
    throw new Trouble('bad-host', `“${host}” is not the name of a server.`, 'Check the name of the mail server.');
  }
  let found: { address: string }[];
  try {
    found = isIP(name) ? [{ address: name }] : await within(10_000, (net.lookup ?? ((one) => systemLookup(one, { all: true })))(name), signal);
  } catch (error) {
    signal?.throwIfAborted();
    const none = (error as { code?: string }).code === 'ENOTFOUND';
    throw new Trouble('no-host', none ? `There is no server called ${name}.` : `The address of ${name} could not be found right now.`, none ? 'Check the name of the mail server.' : 'It is tried again by itself.');
  }
  const addresses = found.map((one) => one.address);
  if (!addresses.length) throw new Trouble('no-host', `There is no server called ${name}.`, 'Check the name of the mail server.');
  if (!(net.allowPrivate ?? []).some((one) => bare(one) === name) && !addresses.every(isPublic)) {
    throw new Trouble('private-host', `${name} is inside a private network.`, 'The person who runs Deft Email can allow this server by its name.');
  }
  return [...new Set(addresses)].sort((a, b) => isIP(a) - isIP(b));
}

/** What both mail libraries need for one address: no second lookup, and the certificate checked against the name. */
export function target(server: Server, address: string, net: Net) {
  const name = bare(server.host);
  return {
    host: address, port: server.port, secure: server.tls === 'tls', ...(isIP(name) ? {} : { servername: name }),
    tls: { ...(isIP(name) ? {} : { servername: name }), minVersion: 'TLSv1.2' as const, rejectUnauthorized: true, ...(net.ca ? { ca: net.ca } : {}) },
  };
}

/** The promise, or an error after `ms` (0: no clock) or when the caller stops waiting. */
export function within<T>(ms: number, work: Promise<T>, signal?: AbortSignal, stop: () => void = () => {}): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const end = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); };
    const abort = () => { end(); stop(); reject(signal!.reason); };
    const timer = ms ? setTimeout(() => { end(); stop(); reject(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })); }, ms) : undefined;
    work.then((value) => { end(); resolve(value); }, (error) => { end(); reject(error); });
    if (signal?.aborted) abort(); else signal?.addEventListener('abort', abort, { once: true });
  });
}
