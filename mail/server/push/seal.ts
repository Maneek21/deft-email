/**
 * What is sent to a browser: the text, closed so that only that browser can open it (RFC 8291, in the form of RFC 8188), and the line that says which server sends it (RFC 8292).
 * The push service in between sees neither.
 */
import { createCipheriv, createECDH, createPrivateKey, generateKeyPairSync, hkdfSync, randomBytes, sign, type ECDH, type JsonWebKey } from 'node:crypto';

/** What a browser gives along with its address: its public key and a secret, both in base64url. */
export type BrowserKeys = { p256dh: string; auth: string };
/** The pair of this server. `public` is what a browser asks its push service with; the other half never leaves the server. */
export type OwnKeys = { public: string; private: JsonWebKey };

const CURVE = 'prime256v1', POINT = 65, SECRET = 16, SALT = 16, HOUR = 3_600_000;
/** One record holds everything. A push service takes 4096 bytes, and so much of them is not text: salt, sizes, key, the end of the text and its seal. */
const RECORD = 4096, AROUND = SALT + 4 + 1 + POINT + 1 + 16;
export const MOST = RECORD - AROUND;

const bytes = (text: string) => Buffer.from(text, 'base64url');
const derive = (from: Buffer, salt: Buffer, info: Buffer | string, length: number) => Buffer.from(hkdfSync('sha256', from, salt, info, length));

/** Closes a text for one browser. The last two are for the example of the RFC: each push has a key and a salt of its own. */
export function seal(text: string, to: BrowserKeys, own?: ECDH, salt: Buffer = randomBytes(SALT)): Buffer {
  const plain = Buffer.from(text);
  if (plain.length > MOST) throw new Error('too long for one push');
  if (!own) { own = createECDH(CURVE); own.generateKeys(); }
  const theirs = bytes(to.p256dh), ours = own.getPublicKey(), shared = derive(own.computeSecret(theirs), bytes(to.auth), Buffer.concat([Buffer.from('WebPush: info\0'), theirs, ours]), 32);
  const cipher = createCipheriv('aes-128-gcm', derive(shared, salt, 'Content-Encoding: aes128gcm\0', 16), derive(shared, salt, 'Content-Encoding: nonce\0', 12));
  const size = Buffer.alloc(4);
  size.writeUInt32BE(RECORD);
  // The 2 behind the text says that nothing follows.
  return Buffer.concat([salt, size, Buffer.of(POINT), ours, cipher.update(Buffer.concat([plain, Buffer.of(2)])), cipher.final(), cipher.getAuthTag()]);
}

/** Whether these can be the keys of a browser: a point of the curve, written in full, and a secret of the right length. */
export function fitsBrowser({ p256dh, auth }: BrowserKeys): boolean {
  const point = bytes(p256dh);
  if (point.length !== POINT || point[0] !== 4 || bytes(auth).length !== SECRET) return false;
  const own = createECDH(CURVE);
  own.generateKeys();
  try { own.computeSecret(point); return true; } catch { return false; }
}

export function makeKeys(): OwnKeys {
  const jwk = generateKeyPairSync('ec', { namedCurve: CURVE }).privateKey.export({ format: 'jwk' });
  return { public: Buffer.concat([Buffer.of(4), bytes(jwk.x!), bytes(jwk.y!)]).toString('base64url'), private: jwk };
}
export const pointOf = (keys: OwnKeys): Buffer => bytes(keys.public);

/** Who sends this: signed for the push service at this address alone, and good for half a day. `contact`: where whoever runs the push service finds us. */
export function signed(keys: OwnKeys, address: string, contact: string, now: number): string {
  const part = (it: object) => Buffer.from(JSON.stringify(it)).toString('base64url');
  const what = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(address).origin, exp: Math.floor((now + 12 * HOUR) / 1000), sub: contact })}`;
  const mark = sign('sha256', Buffer.from(what), { key: createPrivateKey({ key: keys.private, format: 'jwk' }), dsaEncoding: 'ieee-p1363' });
  return `vapid t=${what}.${mark.toString('base64url')}, k=${keys.public}`;
}
