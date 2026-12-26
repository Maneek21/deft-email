/**
 * The two pages that are not part of the client: where the Deft is, before there is a server, and the word about the key. And the way for a second start to reach the first.
 * Everything here is for this person alone. Other people on this computer can knock at the same door, and they can read with what address a browser was started: the arguments of a program are no secret.
 * So that address is a ticket: it works once, and for two minutes. The page trades it for a pass that only its own tab knows. There are no cookies: every port of this computer would share them.
 */
import { spawn } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';

export type Which = 'deft' | 'key';
/** What the page about the Deft shows while it waits. */
export type State = { /** The address was taken. */ given: boolean; doing: string; /** Where the mail opens, when it can. */ url: string | null; wrong: string | null };
export type Asks = {
  state(): State;
  /** Takes the address, or says in words why not. */
  deft(address: string): Promise<string | null>;
  key: { /** The page about it is there now. */ open(): boolean; path: string; /** Puts a copy where the person finds it, and says where. */ copy(): Promise<string>; /** The person goes on. */ done(): void };
  /** A ticket came a second time. */
  again(which: Which): void;
  /** Another start: open the page. And another window that wants to go on in this one's place. */
  open(): object; stop(): void;
};
export type Pages = { /** An address for the browser. */ link(which: Which): string; /** A tab shows this page. */ seen(which: Which): boolean; port: number; control: string; close(): void };

export const TICKET = 2 * 60_000;
const secret = () => randomBytes(24).toString('base64url');
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const file = (name: string) => readFileSync(join(import.meta.dirname, name), 'utf8');
const SAID: Record<string, string> = { used: 'This page was opened already. Type o in the window of Email.', late: 'This address has ended. Type o in the window of Email.', done: 'This page is done. Type k in the window of Email to see where your key lies.' };

export async function servePages(asks: Asks): Promise<Pages> {
  const control = secret(), tickets = new Map<string, { which: Which; until: number; used: boolean }>(), passes = new Map<string, Which>();
  const answer = (to: ServerResponse, status: number, type: string, body: string, more: Record<string, string> = {}) => {
    to.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cross-Origin-Resource-Policy': 'same-origin', 'Cross-Origin-Opener-Policy': 'same-origin', ...more }).end(body);
  };
  const json = (to: ServerResponse, body: unknown, status = 200) => answer(to, status, 'application/json', JSON.stringify(body));
  /** The page as such holds nothing that is worth anything, so whoever asks gets it. A browser that fetches it ahead uses nothing up. */
  const show = (to: ServerResponse, which: Which) => {
    const nonce = secret(), page = file(`${which}.html`).replaceAll('{{nonce}}', nonce).replace('{{enter}}', () => file('enter.js'));
    answer(to, 200, 'text/html; charset=utf-8', page, { 'Content-Security-Policy': `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'` });
  };
  const body = async (from: IncomingMessage) => { let text = ''; for await (const part of from) { text += part; if (text.length > 10_000) throw new Error('too long'); } return (text ? JSON.parse(text) : {}) as Record<string, unknown>; };
  const enter = (which: Which, given: string): { pass: string } | string => {
    const ticket = [...tickets].find(([one]) => same(one, given))?.[1];
    if (which === 'key' && !asks.key.open()) return SAID.done!;
    if (ticket?.which !== which) return SAID.late!;
    if (ticket.used) { asks.again(which); return SAID.used!; }
    if (Date.now() > ticket.until) return SAID.late!;
    ticket.used = true;
    const pass = secret();
    passes.set(pass, which);
    return { pass };
  };
  const handle = async (from: IncomingMessage, to: ServerResponse) => {
    const [, first = '', what = ''] = (from.url ?? '').split('?')[0]!.split('/'), host = `127.0.0.1:${(server.address() as AddressInfo).port}`, over = () => json(to, { wrong: 'This page is over. Start Email again.' }, 404);
    // A page of somebody else can send a browser here, but only under another name or with its own origin.
    if (from.headers.host !== host || (from.headers.origin !== undefined && from.headers.origin !== `http://${host}`)) return over();
    if (from.method === 'POST' && same(first, control)) {
      if (what === 'open') return json(to, asks.open());
      if (what === 'stop') { json(to, {}); return asks.stop(); }
    }
    if (first !== 'deft' && first !== 'key') return over();
    if (from.method === 'GET') return show(to, first);
    if (from.method !== 'POST') return over();
    const given = await body(from);
    if (what === 'in') { const it = enter(first, String(given.ticket ?? '')); return typeof it === 'string' ? json(to, { wrong: it }, 403) : json(to, it); }
    const pass = String(from.headers['x-email-page'] ?? '');
    if (![...passes].some(([one, which]) => which === first && same(one, pass))) return json(to, { wrong: SAID.late }, 403);
    if (first === 'deft') {
      if (what === 'state') return json(to, asks.state());
      if (what === 'give') return json(to, { wrong: await asks.deft(String(given.address ?? '')) });
    } else {
      // Whoever goes on is through with this page, and still has to hear where the mail is.
      if (what === 'go') { asks.key.done(); return json(to, { url: asks.state().url }); }
      if (!asks.key.open()) return json(to, { wrong: SAID.done }, 403);
      if (what === 'about') return json(to, { path: asks.key.path });
      if (what === 'copy') return json(to, { path: await asks.key.copy() });
    }
    over();
  };
  const server = createServer((from, to) => { handle(from, to).catch((error: Error) => { if (!to.headersSent) json(to, { wrong: error.message }, 500); }); });
  await new Promise<void>((done, fail) => { server.once('error', fail).listen(0, '127.0.0.1', done); });
  const { port } = server.address() as AddressInfo;
  return {
    port, control, seen: (which) => [...passes.values()].includes(which),
    link(which) { const ticket = secret(); tickets.set(ticket, { which, until: Date.now() + TICKET, used: false }); return `http://127.0.0.1:${port}/${which}/${ticket}`; },
    close: () => { server.close(); server.closeAllConnections(); },
  };
}

/** Opens an address in the browser of the person. With `BROWSER=none` it opens nothing and says so. */
export function openInBrowser(address: string): boolean {
  if (process.env.BROWSER === 'none') return false;
  const [program, ...args] = process.platform === 'win32' ? ['rundll32', 'url.dll,FileProtocolHandler', address] : [process.platform === 'darwin' ? 'open' : 'xdg-open', address];
  spawn(program!, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  return true;
}
