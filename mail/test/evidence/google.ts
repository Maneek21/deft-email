/**
 * What the made-up Google of the tests does not have, on this machine too: a page on which a person says yes or no, and a mail server that goes by the name of Gmail's, for a mailbox with an app password.
 * Behind that name stands the Dovecot of the film. The names of Gmail are looked up here and nowhere else, so nothing of it leaves this machine.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo, Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect, createServer } from 'node:tls';
import type { BrowserContext } from '@playwright/test';
import type { Net } from '../../server/providers/imap/net.ts';
import { certificates, HOST, testNet } from '../../server/providers/imap/test/rig.ts';

const IMAP = 'imap.gmail.com', SMTP = 'smtp.gmail.com';
/** The certificate for that name, from an authority made on the spot. */
function papers(): { ca: string; cert: string; key: string } {
  const dir = mkdtempSync(join(tmpdir(), 'deft-evidence-')), run = (...args: string[]) => execFileSync('openssl', args, { cwd: dir, stdio: 'pipe' }), key = ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes'], read = (name: string) => readFileSync(join(dir, name), 'utf8');
  try {
    run('req', '-x509', ...key, '-days', '2', '-subj', '/CN=Authority of the film', '-keyout', 'ca.key', '-out', 'ca.crt');
    writeFileSync(join(dir, 'name'), `subjectAltName=DNS:${IMAP}\n`);
    run('req', ...key, '-subj', `/CN=${IMAP}`, '-keyout', 'one.key', '-out', 'one.csr');
    run('x509', '-req', '-in', 'one.csr', '-CA', 'ca.crt', '-CAkey', 'ca.key', '-CAcreateserial', '-days', '2', '-extfile', 'name', '-out', 'one.crt');
    return { ca: read('ca.crt'), cert: read('one.crt'), key: read('one.key') };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
export type Gmail = Awaited<ReturnType<typeof asGmail>>;
/** The mail servers of a house, by the names of Gmail. */
export async function asGmail({ imap, smtp }: { imap: { port: number }; smtp: { port: number } }) {
  const { ca, cert, key } = papers(), all = new Set<Socket>(), net = testNet();
  const door = createServer({ cert, key }, (outer) => {
    const inner = connect({ host: '127.0.0.1', port: imap.port, servername: HOST, ca: certificates().ca });
    for (const [one, other] of [[outer, inner], [inner, outer]] as const) { all.add(one); one.pipe(other); one.on('error', () => other.destroy()).on('close', () => { all.delete(one); other.destroy(); }); }
  });
  await new Promise<void>((done) => door.listen(0, '127.0.0.1', done));
  return {
    servers: { imap: { host: IMAP, port: (door.address() as AddressInfo).port, tls: 'tls' as const }, smtp: { host: SMTP, port: smtp.port, tls: 'tls' as const } },
    net: { ca: `${net.ca}\n${ca}`, allowPrivate: [HOST, IMAP, SMTP], lookup: async (host) => (host === IMAP || host === SMTP ? [{ address: '127.0.0.1', family: 4 }] : net.lookup!(host)) } satisfies Net,
    close: () => new Promise<void>((done) => { door.close(() => done()); for (const one of all) one.destroy(); }),
  };
}

const MAY: [scope: RegExp, words: string][] = [[/gmail\.settings\.basic$/, 'Change your mail settings, such as the automatic reply'], [/gmail\.modify$/, 'Read, sort and send your mail'], [/(^|\.)email$/, 'See your email address']];
/** Where the browser is sent to the sign-in, a page asks the person first, with what this app wants. Its two answers go on to the made-up Google. */
export const asksAtGoogle = (context: BrowserContext, email: string): Promise<unknown> => context.route((url) => url.pathname === '/o/oauth2/v2/auth' && !url.searchParams.has('as') && !url.searchParams.has('deny'), (route) => {
  const to = (name: string, value: string) => { const url = new URL(route.request().url()); url.searchParams.set(name, value); return url.href.replace(/&/g, '&amp;').replace(/"/g, '&quot;'); }, scopes = new URL(route.request().url()).searchParams.get('scope')!.split(' ');
  return route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width"><link rel="icon" href="data:,"><title>Made-up Google</title><style>body{margin:0;padding:48px 16px;background:#eef1f4;color:#1c2430;font:17px/1.55 'Liberation Sans',Arial,sans-serif}main{max-width:520px;margin:0 auto;background:#fff;border:1px solid #c9d1da;border-radius:6px;padding:28px}h1{font-size:24px;margin:8px 0}p{margin:8px 0}small{color:#5b6675}li{margin:8px 0}nav{display:flex;justify-content:flex-end;gap:12px;margin-top:28px}a{padding:8px 20px;border:1px solid #5b6675;border-radius:4px;color:#1c2430;text-decoration:none}a+a{background:#1c2430;color:#fff}</style>
    <main><small>A made-up Google, on this machine</small><h1>Deft Email wants to use ${email}</h1><p>It asks that it may:</p><ul>${MAY.filter(([scope]) => scopes.some((one) => scope.test(one))).map(([, words]) => `<li>${words}</li>`).join('')}</ul><nav><a href="${to('deny', '1')}">No</a><a href="${to('as', email)}">Allow</a></nav></main></html>` });
});
