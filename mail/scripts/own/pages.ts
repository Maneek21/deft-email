/**
 * The two pages that are not part of the client: where the Deft is, before there is a server, and the word about the key. And the way for a second start to reach the first.
 * Everything here is for this person alone: other people on this computer can knock at the same door, but they do not know the secret in the address.
 */
import { spawn } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';

/** What the page about the Deft shows while it waits. */
export type State = { /** The address was taken. */ given: boolean; doing: string; /** Where the mail opens, when it can. */ url: string | null; wrong: string | null; seen: boolean };
export type Asks = {
  state: State;
  /** Takes the address, or says in words why not. */
  deft(address: string): Promise<string | null>;
  keyFile: string; keySeen(): void;
  /** Another start: open the page. And another window that wants to go on in this one's place. */
  open(): { url: string | null }; stop(): void;
};
export type Pages = { deft: string; key: string; port: number; control: string; close(): void };

const secret = () => randomBytes(24).toString('base64url');
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const html = (name: string, more: Record<string, string>) => readFileSync(join(import.meta.dirname, name), 'utf8').replace(/\{\{(\w+)\}\}/g, (_, key: string) => (more[key] ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'));

export async function servePages(asks: Asks): Promise<Pages> {
  const page = secret(), control = secret();
  const answer = (to: ServerResponse, status: number, type: string, body: string | Uint8Array, more: Record<string, string> = {}) => {
    to.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'Cross-Origin-Resource-Policy': 'same-origin', ...more }).end(body);
  };
  const json = (to: ServerResponse, body: unknown) => answer(to, 200, 'application/json', JSON.stringify(body));
  const show = (to: ServerResponse, name: string, more: Record<string, string> = {}) => {
    const nonce = secret();
    answer(to, 200, 'text/html; charset=utf-8', html(name, { ...more, nonce }), { 'Content-Security-Policy': `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'` });
  };
  const body = async (from: IncomingMessage) => { let text = ''; for await (const part of from) { text += part; if (text.length > 10_000) throw new Error('too long'); } return text; };
  const handle = async (from: IncomingMessage, to: ServerResponse) => {
    const [, given = '', name = ''] = (from.url ?? '').split('?')[0]!.split('/'), port = (server.address() as AddressInfo).port, host = from.headers.host ?? '', post = from.method === 'POST';
    // A page of somebody else can send a browser here, but only under another name or with its own origin.
    const ours = [`localhost:${port}`, `127.0.0.1:${port}`].includes(host) && (!post || from.headers.origin === undefined || from.headers.origin === `http://${host}`);
    if (ours && post && same(given, control)) {
      if (name === 'open') return json(to, asks.open());
      if (name === 'stop') { json(to, {}); return asks.stop(); }
    }
    if (ours && same(given, page)) {
      if (!post && name === '') { asks.state.seen = true; return show(to, 'deft.html'); }
      if (!post && name === 'state') return json(to, asks.state);
      if (post && name === 'deft') { const { address } = JSON.parse(await body(from)) as { address?: unknown }; return json(to, { wrong: await asks.deft(String(address ?? '')) }); }
      if (!post && name === 'key') { asks.keySeen(); return show(to, 'key.html', { path: asks.keyFile, mail: asks.state.url ?? '' }); }
      if (post && name === 'key') return answer(to, 200, 'text/plain; charset=utf-8', readFileSync(asks.keyFile), { 'Content-Disposition': 'attachment; filename="deft-email-key.txt"' });
    }
    answer(to, 404, 'text/plain; charset=utf-8', 'This page is over. Start Email again.\n');
  };
  const server = createServer((from, to) => { handle(from, to).catch(() => { if (!to.headersSent) answer(to, 500, 'text/plain; charset=utf-8', 'That did not work. Try again.\n'); }); });
  await new Promise<void>((done, fail) => { server.once('error', fail).listen(0, '127.0.0.1', done); });
  const { port } = server.address() as AddressInfo, base = `http://localhost:${port}/${page}`;
  return { deft: `${base}/`, key: `${base}/key`, port, control, close: () => { server.close(); server.closeAllConnections(); } };
}

/** Opens an address in the browser of the person. `BROWSER=none` opens nothing. When it does not work the address stands in the window. */
export function openInBrowser(address: string): void {
  if (process.env.BROWSER === 'none') return;
  const [program, ...args] = process.platform === 'win32' ? ['rundll32', 'url.dll,FileProtocolHandler', address] : [process.platform === 'darwin' ? 'open' : 'xdg-open', address];
  spawn(program!, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}
