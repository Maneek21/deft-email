/** Everything the owner of the server can set, read once at the start. Nothing here can be changed over the web. */
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Net } from './providers/imap/net.ts';

export type Config = {
  /** Where people open this server, without a slash at the end. */
  url: string;
  /** The one Deft this server belongs to: where its pages are, and where its API is (the same address, except on a developer's machine). */
  deft: { url: string; api: string; /** Somebody said where the API is, also when it is the same address. */ named?: true };
  /** The one workspace of that Deft this server belongs to, by Deft's id. Null: not said. Then a server on this machine takes the first that signs in, and every other lets nobody in. */
  workspace: string | null;
  host: string; port: number;
  /** The folder with the data, the file with the master key, and the folder for backups. */
  data: string; keyFile: string; key: string | null; backups: string | null;
  /** Our own app at Google and Microsoft. Without it that way of connecting is not offered. `at`: a made-up Google on this machine, for tests only. */
  google: { id: string; secret: string; at?: string } | null;
  /** On a computer of one's own Microsoft wants no secret: then it is null. */
  microsoft: { id: string; secret: string | null; at?: string } | null;
  /** Mail servers in a private network that may be used, by name. Every other one must have a public address. Tests also bring their own names and authority here. */
  net: Net;
  /** Whether MCP agents may open mailboxes connected via Google's Gmail OAuth API (see Google Workspace AI Tools terms effective 1 Feb 2027). */
  gmailApiAgents: boolean;
  /** A made-up push service on this machine, for tests only. Nothing that the owner sets leads here. */
  push?: Net & { ports: string[] };
};

/** The start stops with these words. They are for the owner of the server. */
export class CannotStart extends Error {}

const local = new Set(['localhost', '127.0.0.1', '[::1]']);

/** An address that nobody else can open. */
export const onThisMachine = (url: string) => local.has(new URL(url).hostname);

/** The name of a service in a network of Docker, over plain http: one word, which no address on the internet is. It counts only in our own image, whose networks lie inside of the machine: in an office such a word can be another machine. Where it leads is looked at before each question (auth/where.ts). */
export const inDocker = (url: string) => { const { protocol, hostname } = new URL(url); return protocol === 'http:' && !local.has(hostname) && /^[a-z0-9]([a-z0-9_-]*[a-z0-9])?$/.test(hostname); };

/** https, or plain http on this machine only. Nothing but the address itself. `docker`: also plain http to a service in a network of Docker on this machine. */
export function address(name: string, value: string | undefined, { docker = false } = {}): string {
  if (!value) throw new CannotStart(`${name} is not set. Give it an address, for example https://team.example`);
  let url: URL;
  try { url = new URL(value.trim()); } catch { throw new CannotStart(`${name} is not an address: use one like https://team.example`); }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local.has(url.hostname)) && !(docker && inDocker(url.href))) throw new CannotStart(`${name} must begin with https:// (http:// works for this machine only).`);
  if (url.pathname !== '/' || url.search || url.hash || url.username || url.password) throw new CannotStart(`${name} must be only the address, without a path: ${url.origin}`);
  return url.origin;
}

export function readConfig(env: Record<string, string | undefined>): Config {
  const home = join(homedir(), '.deft-email');
  const deft = address('DEFT_URL', env.DEFT_URL);
  const port = Number(env.DEFT_EMAIL_PORT || 8790);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new CannotStart('DEFT_EMAIL_PORT must be a number between 1 and 65535.');
  const app = (name: string) => {
    const id = env[`DEFT_EMAIL_${name}_ID`], secret = env[`DEFT_EMAIL_${name}_SECRET`];
    if (!id !== !secret) throw new CannotStart(`DEFT_EMAIL_${name}_ID and DEFT_EMAIL_${name}_SECRET belong together. Set both, or neither.`);
    return id && secret ? { id, secret } : null;
  };
  // The number, not the name: `localhost` can lead to another place of this machine, where this server does not listen.
  const url = address('DEFT_EMAIL_URL', env.DEFT_EMAIL_URL || `http://127.0.0.1:${port}`), google = app('GOOGLE');
  /** A made-up one on this machine. Sign-ins would go to whatever answers there. So it is for tests, and a server that others can open does not start with it. */
  const made = (whose: string, url: string): string | null => {
    const name = `DEFT_EMAIL_${whose}_AT`, at = env[name] ? address(name, env[name]) : null;
    if (at && (!onThisMachine(at) || !onThisMachine(url) || env.NODE_ENV === 'production')) throw new CannotStart(`${name} is only for tests on this machine. Take it away.`);
    return at;
  };
  const at = made('GOOGLE', url);
  // A program on one's own computer has nowhere to hide a secret, so Microsoft does without one there: https://learn.microsoft.com/en-us/entra/identity-platform/msal-client-applications. A server for others has to have it.
  const id = env.DEFT_EMAIL_MICROSOFT_ID, microsoft = id && !env.DEFT_EMAIL_MICROSOFT_SECRET && onThisMachine(url) ? { id, secret: null } : app('MICROSOFT'), there = made('MICROSOFT', url);
  const rawGmailAgents = env.DEFT_EMAIL_GMAIL_API_AGENTS?.trim().toLowerCase();
  const gmailApiAgents = !rawGmailAgents || rawGmailAgents === 'on' || rawGmailAgents === 'true' || rawGmailAgents === '1'
    ? true
    : rawGmailAgents === 'off' || rawGmailAgents === 'false' || rawGmailAgents === '0'
      ? false
      : (() => { throw new CannotStart('DEFT_EMAIL_GMAIL_API_AGENTS must be on or off.'); })();
  return {
    url,
    deft: env.DEFT_API_URL ? { url: deft, api: address('DEFT_API_URL', env.DEFT_API_URL, { docker: env.DEFT_EMAIL_IN_DOCKER === 'yes' }), named: true } : { url: deft, api: deft },
    workspace: env.DEFT_EMAIL_WORKSPACE?.trim() || null,
    host: env.DEFT_EMAIL_HOST || '127.0.0.1', port,
    data: resolve(env.DEFT_EMAIL_DATA ?? join(home, 'data')),
    keyFile: resolve(env.DEFT_EMAIL_KEY_FILE ?? join(home, 'master.key')), key: env.DEFT_EMAIL_KEY || null,
    backups: env.DEFT_EMAIL_BACKUPS ? resolve(env.DEFT_EMAIL_BACKUPS) : null,
    google: google && at ? { ...google, at } : google, microsoft: microsoft && there ? { ...microsoft, at: there } : microsoft,
    net: { allowPrivate: (env.DEFT_EMAIL_PRIVATE_HOSTS ?? '').split(',').map((one) => one.trim()).filter(Boolean) },
    gmailApiAgents,
  };
}
