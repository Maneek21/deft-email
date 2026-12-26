import { describe, expect, it } from 'vitest';
import { addressesOf, isPublic, type Lookup } from './net.ts';

const names: Record<string, string[]> = {
  'good.example': ['8.8.4.4', '2606:4700::1111'], 'mixed.example': ['8.8.4.4', '10.0.0.5'], 'inside.example': ['192.168.1.4'], 'empty.example': [],
};
const lookup: Lookup = async (host) => {
  if (!names[host]) throw Object.assign(new Error('no'), { code: 'ENOTFOUND' });
  return names[host].map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
};

describe('where a connection may go', () => {
  it('knows public from private, local and reserved', () => {
    for (const one of ['8.8.8.8', '192.0.78.1', '172.32.0.1', '100.128.0.1', '2606:4700::1111', '2a00:1450:4001::1']) expect(isPublic(one), one).toBe(true);
    for (const one of ['0.0.0.0', '10.1.2.3', '100.64.0.1', '127.0.0.1', '169.254.169.254', '172.16.0.1', '172.31.255.255', '192.0.0.8', '192.0.2.1', '192.168.0.1',
      '198.18.0.1', '198.51.100.7', '203.0.113.9', '224.0.0.1', '255.255.255.255', '::', '::1', '::ffff:8.8.8.8', '::ffff:127.0.0.1', '64:ff9b::a00:1', 'fc00::1', 'fd12::1',
      'fe80::1', 'fe80::1%eth0', 'ff02::1', '2001::1', '2001:db8::1', '2002:a00:1::1', '3fff::1', 'nonsense', '']) expect(isPublic(one), one).toBe(false);
  });
  it('gives every address of a public name, IPv4 first', async () => {
    names['six.example'] = ['2606:4700::1111', '8.8.4.4'];
    expect(await addressesOf('Six.Example.', { lookup })).toEqual(['8.8.4.4', '2606:4700::1111']);
  });
  it('refuses a name when one of its addresses is private', async () => {
    await expect(addressesOf('mixed.example', { lookup })).rejects.toMatchObject({ code: 'private-host' });
    await expect(addressesOf('inside.example', { lookup })).rejects.toMatchObject({ code: 'private-host' });
    await expect(addressesOf('127.0.0.1', { lookup })).rejects.toMatchObject({ code: 'private-host' });
    await expect(addressesOf('::1', { lookup })).rejects.toMatchObject({ code: 'private-host' });
  });
  it('lets in a private host only by its own name', async () => {
    expect(await addressesOf('inside.example', { lookup, allowPrivate: ['Inside.example'] })).toEqual(['192.168.1.4']);
    await expect(addressesOf('mixed.example', { lookup, allowPrivate: ['inside.example', '10.0.0.5'] })).rejects.toMatchObject({ code: 'private-host' });
  });
  it('has words for names that lead nowhere', async () => {
    await expect(addressesOf('none.example', { lookup })).rejects.toMatchObject({ code: 'no-host', text: 'There is no server called none.example.' });
    await expect(addressesOf('empty.example', { lookup })).rejects.toMatchObject({ code: 'no-host' });
    for (const one of ['', 'a b', 'x/y', 'http://x', 'a..b', '-a.example', '0x7f.1 ']) await expect(addressesOf(one, { lookup }), one).rejects.toBeInstanceOf(Error);
  });
});
