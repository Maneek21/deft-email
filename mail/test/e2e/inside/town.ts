/** Deft and Email under two names with certificates, behind one proxy, as they stand on a server. The page of Deft is a stand-in (deft.html) that shows Email in a frame inside of a page of its own, with the policy and the limits that the true one has. Everything else of Deft is the small one of the tests. */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer as createPlain, request, type IncomingMessage, type ServerResponse } from 'node:http';
import { createServer } from 'node:https';
import { connect, type AddressInfo, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Browser, BrowserContext, FrameLocator, Page } from '@playwright/test';
import { rig, type Rig } from '../../help/server.ts';
import { startFakeDeft } from '../../fake-deft/index.ts';
import { expect, isPhone, test as base } from '../site.ts';

export { expect, isPhone };
export const DEFT = 'https://team.example', EMAIL = 'https://email.team.example', /** A name on another site than Deft's. */ ELSEWHERE = 'https://mails.example';
export const MAYA = 'u_maya', HANNE = 'u_hanne', SUBJECT = 'Paper samples for the spring book', HERS = 'A mail for Hanne';

let paper: { key: Buffer; cert: Buffer } | null = null;
/** One certificate for all the names, made on the spot. */
function certificate() {
  if (paper) return paper;
  const dir = mkdtempSync(join(tmpdir(), 'deft-inside-')), names = [DEFT, EMAIL, ELSEWHERE].map((one) => `DNS:${new URL(one).hostname}`).join(',');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-days', '2', '-subj', '/CN=team.example', '-addext', `subjectAltName=${names}`, '-keyout', 'key', '-out', 'cert'], { cwd: dir, stdio: 'pipe' });
  paper = { key: readFileSync(join(dir, 'key')), cert: readFileSync(join(dir, 'cert')) };
  rmSync(dir, { recursive: true });
  return paper;
}

const STYLE = 'html,body,iframe{display:block;width:100%;height:100%;margin:0;border:0}', HASH = createHash('sha256').update(STYLE).digest('base64');
/** Deft's page around the frame: no script, no data, and nothing but this one address in it. */
function holder(ask: IncomingMessage, say: ServerResponse): void {
  const at = new URL(ask.url!, DEFT).searchParams.get('at') ?? '', { 'sec-fetch-dest': dest, 'sec-fetch-site': site } = ask.headers;
  if (dest !== 'iframe' || site !== 'same-origin' || new URL(at).origin !== at) { say.writeHead(404).end(); return; }
  say.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'SAMEORIGIN', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Permissions-Policy': `clipboard-write=(self "${at}")`, 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Resource-Policy': 'same-origin', 'Origin-Agent-Cluster': '?1',
    'Content-Security-Policy': `default-src 'none'; style-src 'sha256-${HASH}'; frame-src ${at}; frame-ancestors 'self'; base-uri 'none'; form-action 'none'`,
  }).end(`<!doctype html><html lang="en"><title>Email</title><style>${STYLE}</style><iframe src="${at}" title="Email" allow="clipboard-write" sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals"></iframe>`);
}
const POLICY = { 'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; frame-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'self'", 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'Cross-Origin-Opener-Policy': 'same-origin', 'Strict-Transport-Security': 'max-age=31536000' };

export type Names = { deft?: string; email?: string };
export type Town = {
  one: Rig; names: Names; email: string; boxes: { maya: ReturnType<Rig['connect']>; hanne: ReturnType<Rig['connect']> };
  /** What Email's server was asked for, and with which session. */
  asked: { path: string; session: string | null }[];
  /** What came to the small server in front, and when it was answered. A test that fails shows it. */
  log: string[];
  /** An empty browser. */
  browser(options?: Parameters<Browser['newContext']>[0]): Promise<BrowserContext>;
  /** Opens Deft, with this person signed in to it, at Email. */
  deft(context: BrowserContext, person: string): Promise<Page>;
};
export async function town(browser: Browser, page: string, look: Parameters<Browser['newContext']>[0], { deft = DEFT, email = EMAIL }: Names = {}): Promise<Town & { stop(): Promise<void> }> {
  // On one computer: http, a door for each, and no names that somebody would have to find.
  const own = deft.startsWith('http:');
  const small = await startFakeDeft(), asked: Town['asked'] = [], open: BrowserContext[] = [], lines = new Set<Socket>();
  small.behaviour.pages = deft;
  const one = await rig({ page, deft: small, config: { url: email, ...(own ? { port: Number(new URL(email).port) } : {}), deft: { url: deft, api: small.url }, workspace: 'w_studio' } }), shell = readFileSync(join(import.meta.dirname, 'deft.html'), 'utf8').replace('__EMAIL__', email);
  for (const person of [MAYA, HANNE]) await one.signIn(person);
  const maya = one.connect(MAYA, 'maya@studio.example'), hanne = one.connect(HANNE, 'hanne@studio.example');
  maya.box.deliver({ from: { name: 'Bea Oduya', email: 'bea@lanternbooks.example' }, subject: SUBJECT, text: 'Hi Maya,\n\nThe three samples have arrived.\n\nBea' });
  hanne.box.deliver({ from: { name: 'Oscar Lind', email: 'oscar@harbourprint.example' }, subject: HERS, text: 'Only for her.' });
  for (const { id } of [maya, hanne]) await one.live(id);
  // Those are signed in on the server only for the mail to come in. No browser has a session of theirs.
  one.store.db.exec('DELETE FROM sessions');

  const begun = Date.now(), log: string[] = [], note = (what: string) => { log.push(`${((Date.now() - begun) / 1000).toFixed(2)} ${what}`); };
  const answer = (ask: IncomingMessage, say: ServerResponse) => {
    const host = `${own ? 'http' : 'https'}://${ask.headers.host}`, path = ask.url!, what = `${ask.method} ${host}${path.split('?')[0]!}`;
    note(what); say.on('finish', () => note(`${say.statusCode} ${what}`)); say.on('close', () => { if (!say.writableFinished) note(`cut off ${what}`); });
    if (host === deft && path.startsWith('/app-holder')) return holder(ask, say);
    if (host === deft && !/^\/(oauth|api|avatars|\.well-known)\//.test(path)) { say.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', ...POLICY }).end(shell); return; }
    if (host === email) asked.push({ path, session: /^Bearer (.+)$/.exec(ask.headers.authorization ?? '')?.[1] ?? null });
    const on = request({ host: '127.0.0.1', port: new URL(host === deft ? small.url : one.running.url).port, path, method: ask.method, headers: ask.headers }, (answer) => { say.writeHead(answer.statusCode!, answer.headers); answer.pipe(say); });
    on.on('error', () => say.destroy()); say.on('close', () => on.destroy()); ask.pipe(on);
  }, front = own ? createPlain(answer) : createServer(certificate(), answer);
  // It never closes a line that nobody uses. WebKit now and then sends the next page's request into one that is being closed in that moment, and waits for ever.
  front.keepAliveTimeout = 0;
  await new Promise<void>((done) => front.listen(own ? Number(new URL(deft).port) : 0, own ? 'localhost' : '127.0.0.1', done));
  const { port } = front.address() as AddressInfo;
  // The browser finds the names here and nowhere else. So it is the same in every browser.
  const door = createPlain((_, say) => say.writeHead(404).end()).on('connect', (ask: IncomingMessage, near: Socket) => {
    near.on('error', () => {});
    note(`a line to ${ask.url!}`);
    if (![deft, email].includes(`https://${ask.url!.replace(/:443$/, '')}`)) { near.end('HTTP/1.1 404 Not Found\r\n\r\n'); return; }
    const far = connect(port, '127.0.0.1', () => { near.write('HTTP/1.1 200 OK\r\n\r\n'); near.pipe(far).pipe(near); });
    for (const line of [near, far]) { lines.add(line); line.on('close', () => { lines.delete(line); near.destroy(); far.destroy(); }); }
    far.on('error', () => {});
  });
  await new Promise<void>((done) => door.listen(0, '127.0.0.1', done));
  return {
    one, names: { deft, email }, email, boxes: { maya, hanne }, asked, log,
    async browser(options = {}) { const context = await browser.newContext({ ...look, ...options, ignoreHTTPSErrors: true, ...(own ? {} : { proxy: { server: `http://127.0.0.1:${(door.address() as AddressInfo).port}` } }) }); open.push(context); return context; },
    async deft(context, person) { const it = await context.newPage(); await visit(it, `${deft}/apps/at/email?as=${person}`); return it; },
    async stop() { for (const context of open) await context.close(); for (const line of lines) line.destroy(); front.closeAllConnections(); front.close(); door.close(); await one.stop(); await small.stop(); },
  };
}

/** Now and then Playwright does not hear from Firefox that a page has come, while all of it stands there, and from then on it waits for it in every line of the test. So it is opened again, but for an address that works only once: that one only when it is truly not there. */
export async function visit(page: Page, url: string): Promise<void> {
  const go = () => page.goto(url).then(() => true, (error: Error) => { if (!/interrupted by another navigation/.test(error.message)) throw error; return false; });
  if (page.context().browser()?.browserType().name() !== 'firefox') { await go(); return; }
  const once = /\/signed-in\?|#/.test(url);
  for (let left = 2; ; left--) {
    await page.evaluate(() => { (window as unknown as { before: boolean }).before = true; });
    const load = go();
    load.catch(() => {});
    if (await Promise.race([load, new Promise<false>((done) => { setTimeout(done, 5000, false); })])) return;
    if (!left || (once && !(await page.evaluate(() => (window as unknown as { before?: boolean }).before === true)))) return;
  }
}
/** Email in the frame inside of the frame. */
export const inside = (page: Page): FrameLocator => page.frameLocator('iframe[title="Email"]').frameLocator('iframe[title="Email"]');
export const row = (at: Page | FrameLocator, subject: string) => at.locator('.row[data-row]', { hasText: subject });
/** `names`: where the two stand. */
export const test = base.extend<{ names: Names; place: Town }>({
  names: [{}, { option: true }],
  place: async ({ browser, site, contextOptions, viewport, hasTouch, isMobile, names }, use, info) => { const it = await town(browser, site, { ...contextOptions, viewport, hasTouch, ...(isMobile ? { isMobile } : {}) }, names); await use(it); if (info.status !== info.expectedStatus) await info.attach('what came to the small server in front', { body: it.log.slice(-80).join('\n'), contentType: 'text/plain' }); await it.stop(); },
});
