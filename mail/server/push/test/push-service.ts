/** A made-up push service on this machine, with browsers of its own. It opens what was sent, as a browser would. Nothing here leaves this machine. */
import { createDecipheriv, createECDH, hkdfSync, randomBytes } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import type { Config } from '../../config.ts';
import { certificates, HOST } from '../../providers/imap/test/rig.ts';

const bytes = (text: string) => Buffer.from(text, 'base64url');
/** Opens one push with the private key and the secret of a browser. */
export function unseal(body: Buffer, browser: { private: string; auth: string }): string {
  const own = createECDH('prime256v1');
  own.setPrivateKey(bytes(browser.private));
  const salt = body.subarray(0, 16), theirs = body.subarray(21, 21 + body[20]!), sealed = body.subarray(21 + body[20]!);
  const derive = (from: Buffer, with_: Buffer, info: Buffer | string, length: number) => Buffer.from(hkdfSync('sha256', from, with_, info, length));
  const shared = derive(own.computeSecret(theirs), bytes(browser.auth), Buffer.concat([Buffer.from('WebPush: info\0'), own.getPublicKey(), theirs]), 32);
  const opener = createDecipheriv('aes-128-gcm', derive(shared, salt, 'Content-Encoding: aes128gcm\0', 16), derive(shared, salt, 'Content-Encoding: nonce\0', 12)).setAuthTag(sealed.subarray(-16));
  const plain = Buffer.concat([opener.update(sealed.subarray(0, -16)), opener.final()]), end = plain.lastIndexOf(2);
  return plain.subarray(0, end).toString();
}

export type Pushed = { browser: MadeUpBrowser; text: string; said: any; headers: IncomingHttpHeaders; at: number };
export type MadeUpBrowser = { name: string; private: string; /** As `PushSubscription.toJSON` gives it. */ endpoint: string; keys: { p256dh: string; auth: string }; /** What it got, the oldest first. */ got: Pushed[] };
export type PushService = Awaited<ReturnType<typeof pushService>>;

export async function pushService() {
  const { cert, key, ca } = certificates(), browsers = new Map<string, MadeUpBrowser>(), all: Pushed[] = [];
  /** How it answers: a status, or nothing at all. `more`: headers. `meanwhile`: runs while it holds the answer back. */
  const behaviour: { status: number; more: Record<string, string>; silent: boolean; meanwhile: (() => void | Promise<void>) | null } = { status: 201, more: {}, silent: false, meanwhile: null };
  /** Every request, also one that was not taken. */
  const asked: { path: string; method: string; headers: IncomingHttpHeaders }[] = [];
  const server = createServer({ cert, key }, (ask, say) => {
    const parts: Buffer[] = [];
    ask.on('data', (part: Buffer) => parts.push(part)).on('end', () => void (async () => {
      const path = ask.url!, browser = browsers.get(path);
      asked.push({ path, method: ask.method!, headers: ask.headers });
      await behaviour.meanwhile?.();
      if (behaviour.silent) return;
      if (behaviour.status < 300 && browser) {
        const text = unseal(Buffer.concat(parts), { private: browser.private, auth: browser.keys.auth }), one: Pushed = { browser, text, said: JSON.parse(text), headers: ask.headers, at: Date.now() };
        browser.got.push(one); all.push(one);
      }
      say.writeHead(browser ? behaviour.status : 410, behaviour.more).end();
    })());
  });
  await new Promise<void>((go) => server.listen(0, '127.0.0.1', go));
  const { port } = server.address() as AddressInfo;
  return {
    behaviour, asked, all, port,
    /** Goes into the settings of a server, so that this one address may be used although it lies on this machine. */
    config: { push: { lookup: async (host: string) => { if (!host.endsWith('.example')) throw Object.assign(new Error('no such name'), { code: 'ENOTFOUND' }); return [{ address: host === 'inside.example' ? '10.0.0.5' : '127.0.0.1', family: 4 }]; }, ca, allowPrivate: [HOST], ports: [String(port)] } } satisfies Partial<Config>,
    browser(name = 'Chrome on Windows', path = `/send/${randomBytes(12).toString('base64url')}`): MadeUpBrowser {
      const own = createECDH('prime256v1');
      own.generateKeys();
      const one: MadeUpBrowser = { name, private: own.getPrivateKey().toString('base64url'), endpoint: `https://${HOST}:${port}${path}`, keys: { p256dh: own.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') }, got: [] };
      browsers.set(path, one);
      return one;
    },
    forget(browser: MadeUpBrowser) { browsers.delete(new URL(browser.endpoint).pathname); },
    async stop() { server.closeAllConnections(); await new Promise((done) => server.close(done)); },
  };
}
