/** What goes to a browser is held to the examples of the RFCs: 8291 for the text, 8292 for who sends it. */
import { createECDH, createPublicKey, verify } from 'node:crypto';
import { expect, test } from 'vitest';
import { fitsBrowser, makeKeys, pointOf, seal, signed } from './seal.ts';
import { unseal } from './test/push-service.ts';

const b = (text: string) => Buffer.from(text, 'base64url');
/** RFC 8291, section 5 and appendix A. */
const EXAMPLE = {
  text: 'When I grow up, I want to be a watermelon',
  server: { public: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8', private: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw' },
  browser: { public: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', private: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94', auth: 'BTBZMqHH6r4Tts7J_aSIgg' },
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  body: 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
};
/** RFC 8292, section 2.4. */
const VAPID = {
  token: 'eyJ0eXAiOiJKV1QiLCJhbGciOiJFUzI1NiJ9.eyJhdWQiOiJodHRwczovL3B1c2guZXhhbXBsZS5uZXQiLCJleHAiOjE0NTM1MjM3NjgsInN1YiI6Im1haWx0bzpwdXNoQGV4YW1wbGUuY29tIn0.i3CYb7t4xfxCDquptFOepC9GAu_HLGkMlMuCGSK2rpiUfnK9ojFwDXb1JrErtmysazNjjvW2L9OkSSHzvoD1oA',
  key: 'BA1Hxzyi1RUM1b5wjxsn7nGxAszw2u61m164i3MrAIxHF6YK5h4SDYic-dRuU_RCPCfA5aq9ojSwk5Y2EmClBPs',
};
const holds = (token: string, key: string) => {
  const [head, claims, mark] = token.split('.') as [string, string, string], point = b(key);
  const jwk = { kty: 'EC', crv: 'P-256', x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url') };
  return verify('sha256', Buffer.from(`${head}.${claims}`), { key: createPublicKey({ key: jwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }, b(mark));
};

test('the example of RFC 8291 comes out byte for byte, and opens again', () => {
  const own = createECDH('prime256v1');
  own.setPrivateKey(b(EXAMPLE.server.private));
  expect(own.getPublicKey().toString('base64url')).toBe(EXAMPLE.server.public);
  const to = { p256dh: EXAMPLE.browser.public, auth: EXAMPLE.browser.auth }, body = seal(EXAMPLE.text, to, own, b(EXAMPLE.salt));
  expect(body.toString('base64url')).toBe(EXAMPLE.body);
  expect(unseal(body, { private: EXAMPLE.browser.private, auth: EXAMPLE.browser.auth })).toBe(EXAMPLE.text);
});

test('every push has a key and a salt of its own', () => {
  const to = { p256dh: EXAMPLE.browser.public, auth: EXAMPLE.browser.auth }, [one, two] = [seal('the same', to), seal('the same', to)];
  expect(one!.subarray(0, 16)).not.toEqual(two!.subarray(0, 16));
  expect(one!.subarray(21, 86)).not.toEqual(two!.subarray(21, 86));
  for (const body of [one!, two!]) expect(unseal(body, { private: EXAMPLE.browser.private, auth: EXAMPLE.browser.auth })).toBe('the same');
});

test('the token is signed as in RFC 8292: the check that takes its example takes ours, and nothing that was changed', () => {
  expect(holds(VAPID.token, VAPID.key)).toBe(true);
  const keys = makeKeys(), now = Date.UTC(2026, 11, 8, 9), line = signed(keys, 'https://push.example/send/abc?d=e', 'https://email.team.example', now), [, token, key] = /^vapid t=([\w.-]+), k=([\w-]+)$/.exec(line)!;
  expect(key).toBe(keys.public);
  expect(holds(token!, key!)).toBe(true);
  expect(holds(token!, VAPID.key)).toBe(false);
  expect(token!.split('.').slice(0, 2).map((part) => JSON.parse(b(part).toString()))).toEqual([{ typ: 'JWT', alg: 'ES256' }, { aud: 'https://push.example', exp: now / 1000 + 12 * 3600, sub: 'https://email.team.example' }]);
});

test('only what can be the keys of a browser is taken', () => {
  const { public: p256dh, auth } = EXAMPLE.browser, point = b(p256dh), off = Buffer.from(point);
  off[64]! ^= 1;
  expect(fitsBrowser({ p256dh, auth })).toBe(true);
  // Not a point of the curve, a short form of one, nothing, and a secret of another length.
  for (const wrong of [{ p256dh: off.toString('base64url'), auth }, { p256dh: Buffer.concat([Buffer.of(2), point.subarray(1, 33)]).toString('base64url'), auth }, { p256dh: '', auth }, { p256dh: Buffer.alloc(65).toString('base64url'), auth }, { p256dh, auth: auth.slice(2) }, { p256dh, auth: '' }]) expect([wrong, fitsBrowser(wrong)]).toEqual([wrong, false]);
  expect(pointOf(makeKeys()).length).toBe(65);
});
