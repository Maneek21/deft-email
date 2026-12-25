import { createServer, type Server } from 'node:https';
import type { AddressInfo } from 'node:net';
import { afterAll, describe, expect, it } from 'vitest';
import { Guess } from '../../shared/api.ts';
import { signInFor } from './imap/index.ts';
import { forPage, guess, outside, readConfig, type Outside } from './known.ts';

const mxs: Record<string, string[]> = {
  'studio.example': ['smtp.google.com'], 'old.example': ['alt1.aspmx.l.google.com', 'aspmx.l.google.com'], 'firm.example': ['firm-example.mail.protection.outlook.com'], 'new.example': ['new-example.a-v1.mx.microsoft'],
  'cloud.example': ['mx01.mail.icloud.com.'], 'fast.example': ['in1-smtp.messagingengine.com'], 'zed.example': ['mx.zoho.eu'], 'hosted.example': ['mx1.host.example'], 'trick.example': ['smtp.google.com.evil.example'],
};
const srvs: Record<string, { name: string; port: number }> = { '_imaps._tcp.srv.example': { name: 'in.srv.example', port: 993 }, '_submission._tcp.srv.example': { name: 'out.srv.example', port: 587 }, '_imap._tcp.srv.example': { name: '.', port: 0 }, '_imaps._tcp.half.example': { name: 'in.half.example', port: 993 },
  '_imaps._tcp.self.example': { name: 'self.example.', port: 993 }, '_submissions._tcp.self.example': { name: 'SELF.example', port: 465 },
  '_imaps._tcp.far.example': { name: 'imap.host.example', port: 1993 }, '_submissions._tcp.far.example': { name: 'smtp.host.example', port: 465 },
  '_imaps._tcp.mixed.example': { name: 'imap.mixed.example', port: 993 }, '_submissions._tcp.mixed.example': { name: 'smtp.host.example', port: 465 },
  '_imaps._tcp.near.example': { name: 'imap.notnear.example', port: 993 }, '_submissions._tcp.near.example': { name: 'smtp.near.example', port: 465 },
  '_imaps._tcp.moved.example': { name: 'imap.fastmail.com', port: 993 }, '_submissions._tcp.moved.example': { name: 'smtp.evil.example', port: 465 },
};
const config = (host: string, more = '') => `<?xml version="1.0"?><clientConfig version="1.1"><emailProvider id="x"><domain>x</domain><displayName>Host &amp; Co</displayName>
  <incomingServer type="pop3"><hostname>pop.${host}</hostname><port>995</port><socketType>SSL</socketType><username>%EMAILADDRESS%</username></incomingServer>
  <incomingServer type="imap"><hostname>imap.${host}</hostname><port>143</port><socketType>plain</socketType><username>%EMAILADDRESS%</username></incomingServer>
  <incomingServer type="imap"><hostname>imap.${host}</hostname><port>143</port><socketType>STARTTLS</socketType><username>%EMAILADDRESS%</username></incomingServer>
  <incomingServer type="imap"><hostname>imap.${host}</hostname><port>993</port><socketType>SSL</socketType><username>%EMAILLOCALPART%</username></incomingServer>
  <outgoingServer type="smtp"><hostname>smtp.${host}</hostname><port>587</port><socketType>STARTTLS</socketType><username>%EMAILADDRESS%</username></outgoingServer>${more}</emailProvider></clientConfig>`;
const files: Record<string, string> = {
  'https://autoconfig.own.example/mail/config-v1.1.xml': config('own.example'), 'https://known.example/.well-known/autoconfig/mail/config-v1.1.xml': config('known.example'),
  'https://autoconfig.thunderbird.net/v1.1/host.example': config('host.example'), 'https://autoconfig.behind.example/mail/config-v1.1.xml': config('behind.example').replaceAll('imap.behind.example', 'imap.fastmail.com'),
};
/** Real providers are needed here, real addresses are not: nobody can have this one. */
const at = (domain: string) => `(made up)@${domain}`;
const asked: string[] = [];
const out: Outside = {
  mx: async (domain) => { if (!mxs[domain]) throw new Error('none'); return mxs[domain].map((exchange, i) => ({ exchange, priority: 10 - i })); },
  srv: async (name) => { if (!srvs[name]) throw new Error('none'); return [{ ...srvs[name], priority: 1, weight: 1 }]; },
  file: async (url) => { asked.push(url); return files[url] ?? null; },
};
const short = async (email: string) => { const it = await guess(email, out); return `${it.provider} | ${it.way} | ${it.servers ? `${it.servers.imap.host}:${it.servers.imap.port} ${it.servers.smtp.host}:${it.servers.smtp.port} ${it.servers.smtp.tls}` : '-'}`; };

describe('who is behind an address', () => {
  it('knows the big ones by name, without asking anybody', async () => {
    asked.length = 0;
    expect(await short(at('GMAIL.com'))).toBe('Gmail | google | imap.gmail.com:993 smtp.gmail.com:465 tls');
    expect(await short(at('hotmail.com'))).toBe('Microsoft | microsoft | -');
    expect(await short(at('me.com'))).toBe('iCloud | password | imap.mail.me.com:993 smtp.mail.me.com:587 starttls');
    expect(await short(at('fastmail.com'))).toBe('Fastmail | password | imap.fastmail.com:993 smtp.fastmail.com:465 tls');
    expect(await short(at('zohomail.eu'))).toBe('Zoho Mail | password | imap.zoho.eu:993 smtp.zoho.eu:465 tls');
    expect(await short(at('yahoo.co.uk'))).toBe('Yahoo | password | imap.mail.yahoo.com:993 smtp.mail.yahoo.com:465 tls');
    expect(await short(at('yahoo.co.jp'))).toMatch(/servers/);
  });
  it('knows them behind an own domain, by where its mail goes', async () => {
    expect(await short('ana@studio.example')).toMatch(/^Google Workspace \| google/);
    expect(await short('ana@old.example')).toMatch(/^Google Workspace \| google/);
    expect(await short('ana@firm.example')).toMatch(/^Microsoft \| microsoft/);
    expect(await short('ana@new.example')).toMatch(/^Microsoft \| microsoft/);
    expect(await short('ana@cloud.example')).toMatch(/^iCloud/);
    expect(await short('ana@fast.example')).toMatch(/^Fastmail/);
    expect(await short('ana@zed.example')).toBe('Zoho Mail | password | imappro.zoho.eu:993 smtppro.zoho.eu:465 tls');
    expect(await short('ana@trick.example')).toMatch(/\| servers \| -$/);
  });
  it('asks the domain, then the list of Thunderbird, then DNS, and tells nobody the address', async () => {
    asked.length = 0;
    expect(await short('ana@own.example')).toBe('Host & Co | password | imap.own.example:993 smtp.own.example:587 starttls');
    expect(await short('ana@known.example')).toMatch(/imap\.known\.example/);
    expect(await short('ana@hosted.example')).toMatch(/imap\.host\.example/);
    expect(await short('ana@srv.example')).toBe('srv.example | password | in.srv.example:993 out.srv.example:587 starttls');
    expect(await short('ana@half.example')).toMatch(/\| servers \| -$/);
    expect(await short('ana@behind.example')).toMatch(/^Fastmail/);
    expect(asked.join()).not.toMatch(/ana|@/);
  });
  it('believes DNS only about servers of the domain itself, and about those we know', async () => {
    expect(await short('ana@self.example')).toBe('self.example | password | self.example:993 self.example:465 tls');
    // Our own names are used, whatever stands beside the one we know.
    expect(await short('ana@moved.example')).toBe('Fastmail | password | imap.fastmail.com:993 smtp.fastmail.com:465 tls');
    for (const [domain, imap, smtp] of [['far.example', 'imap.host.example', 'smtp.host.example'], ['mixed.example', 'imap.mixed.example', 'smtp.host.example'], ['near.example', 'imap.notnear.example', 'smtp.near.example']] as const) {
      const it = await guess(`ana@${domain}`, out);
      expect(it).toMatchObject({ way: 'servers', provider: domain });
      // The page fills in what was found, with port and all, and only what the person sends back is used.
      expect(Guess.parse(forPage(it)).servers).toEqual({ imap: { host: imap, port: domain === 'far.example' ? 1993 : 993, tls: 'tls' }, smtp: { host: smtp, port: 465, tls: 'tls' } });
      await expect(signInFor({ kind: 'password', email: `ana@${domain}`, password: 'p' }, out)).rejects.toMatchObject({ code: 'no-servers', text: expect.stringContaining(imap) });
      expect(await signInFor({ kind: 'password', email: `ana@${domain}`, password: 'p', servers: it.servers! }, out)).toMatchObject({ user: `ana@${domain}`, imap: { host: imap }, smtp: { host: smtp } });
    }
  });
  it('reads a config with care', () => {
    expect(readConfig(config('own.example'), 'ana@own.example')).toEqual({ imap: { host: 'imap.own.example', port: 993, tls: 'tls' }, smtp: { host: 'smtp.own.example', port: 587, tls: 'starttls' }, user: 'ana', smtpUser: null, name: 'Host & Co' });
    expect(readConfig(config('own.example').replace(/<outgoing.*?<\/outgoingServer>/s, ''), 'ana@own.example')).toBeNull();
    // The server for sending can want another name.
    const names = (imap: string, smtp: string) => { const it = readConfig(config('own.example').replace('<username>%EMAILLOCALPART%', `<username>${imap}`).replace(/(<outgoing.*?<username>)[^<]*/s, `$1${smtp}`), 'ana@own.example')!; return [it.user, it.smtpUser]; };
    expect(names('%EMAILADDRESS%', 'ana-out')).toEqual([null, 'ana-out']);
    expect(names('ana.k', '%EMAILLOCALPART%')).toEqual(['ana.k', 'ana']);
    expect(names('%OTHER%', '')).toEqual([null, null]);
    expect(readConfig(config('own.example').replaceAll('SSL', 'plain').replaceAll('STARTTLS', 'plain'), 'ana@own.example')).toBeNull();
    for (const host of ['127.0.0.1', 'localhost', 'a b.example', '[::1]', 'x.example/y']) expect(readConfig(config('own.example').replace(/<hostname>.*?<\/hostname>/g, `<hostname>${host}</hostname>`), 'ana@own.example'), host).toBeNull();
    expect(readConfig('<html>not found</html>', 'ana@own.example')).toBeNull();
  });
  it('reads at most 64 KB, and is not slowed down by a file made to do so', () => {
    const fill = (text: string) => text.repeat(Math.floor(64 * 1024 / text.length)), real = config('own.example');
    const own = readConfig(real, 'ana@own.example');
    for (const bad of ['<!--', '<incomingServer>', '<incomingServer', '<incomingServer type="imap">', '<incomingServer type="imap"><hostname>', '<displayName>', '<displayName', '<![CDATA[', '<displayName><![CDATA[', '&amp;', 'type ', ' ']) {
      const began = performance.now();
      expect(readConfig(fill(bad), 'ana@own.example'), bad).toBeNull();
      readConfig(real + fill(bad).slice(real.length), 'ana@own.example');
      readConfig(fill(bad).slice(real.length) + real, 'ana@own.example');
      expect(performance.now() - began, bad).toBeLessThan(100);
    }
    expect(readConfig(`${real}${' '.repeat(64 * 1024 - real.length)}`, 'ana@own.example')).toEqual(own);
    expect(readConfig(`${real}${' '.repeat(64 * 1024 - real.length + 1)}`, 'ana@own.example')).toBeNull();
    // What stands in a comment is not read, also in one that has no end.
    expect(readConfig(real.replace('<incomingServer', '<!-- old --><incomingServer').replace('</incomingServer>', '</incomingServer><!-- > <incomingServer type="imap"><hostname>wrong.example</hostname><port>993</port><socketType>SSL</socketType></incomingServer> -->'), 'ana@own.example')).toEqual(own);
    expect(readConfig(real.replace('<outgoingServer', '<!-- <outgoingServer'), 'ana@own.example')).toBeNull();
  });
  it('has steps with words and safe addresses, in the shape the page expects', async () => {
    for (const email of [at('gmail.com'), 'ana@studio.example', at('outlook.com'), at('icloud.com'), 'ana@cloud.example', at('fastmail.fm'), at('zoho.com'), at('yahoo.com'), 'ana@own.example', 'ana@nobody.example']) {
      const page = Guess.parse(forPage(await guess(email, out)));
      if (page.provider === 'Zoho Mail') expect(page.steps[0]!.text).toContain('Some free accounts have no IMAP');
      if (page.way !== 'microsoft') expect(page.steps.length, email).toBeGreaterThan(0);
      for (const step of page.steps) { expect(step.text).toMatch(/[.]$/); if (step.url) expect(step.url).toMatch(/^https:\/\//); }
    }
    await expect(guess('ana', out)).rejects.toMatchObject({ code: 'bad-address' });
    await expect(guess('ana@localhost', out)).rejects.toMatchObject({ code: 'bad-address' });
  });
  it('makes a sign-in from what a person typed', async () => {
    expect(await signInFor({ kind: 'password', email: at('gmail.com'), password: 'abcd efgh ijkl mnop' }, out)).toMatchObject({ user: at('gmail.com'), password: 'abcdefghijklmnop', gmail: true, filesSent: 'yes' });
    expect(await signInFor({ kind: 'password', email: 'ana@own.example', password: 'two words', name: ' Ana ' }, out)).toMatchObject({ user: 'ana', password: 'two words', name: 'Ana', gmail: false, filesSent: 'maybe' });
    // Each server gets the name that is meant for it.
    expect(await signInFor({ kind: 'password', email: 'ana@own.example', password: 'p' }, out)).toMatchObject({ user: 'ana', smtpUser: 'ana@own.example' });
    const servers = { imap: { host: 'mail.inside.example', port: 993, tls: 'tls' as const }, smtp: { host: 'mail.inside.example', port: 465, tls: 'tls' as const }, user: 'ana.k' };
    expect(await signInFor({ kind: 'password', email: 'ana@own.example', password: 'p', servers }, out)).toMatchObject({ user: 'ana.k', smtpUser: 'ana.k', imap: servers.imap });
    // The other name of Gmail's servers is Gmail too.
    const tls = (host: string, port: number) => ({ host, port, tls: 'tls' as const }), google = { imap: tls('IMAP.googlemail.com', 993), smtp: tls('smtp.googlemail.com', 465) };
    for (const email of [at('gmail.com'), 'ana@nobody.example']) expect(await signInFor({ kind: 'password', email, password: 'abcd efgh ijkl mnop', servers: google }, out)).toMatchObject({ user: email, password: 'abcdefghijklmnop', gmail: true });
    // Who files the copy depends on the server that sends.
    expect(await signInFor({ kind: 'password', email: at('gmail.com'), password: 'p', servers: google }, out)).toMatchObject({ filesSent: 'yes' });
    expect(await signInFor({ kind: 'password', email: at('gmail.com'), password: 'p', servers: { imap: google.imap, smtp: tls('smtp.host.example', 465) } }, out)).toMatchObject({ gmail: true, filesSent: 'maybe' });
    expect(await signInFor({ kind: 'password', email: at('icloud.com'), password: 'p' }, out)).toMatchObject({ filesSent: 'maybe' });
    await expect(signInFor({ kind: 'password', email: 'ana@firm.example', password: 'p' }, out)).rejects.toMatchObject({ code: 'microsoft' });
    await expect(signInFor({ kind: 'password', email: 'ana@nobody.example', password: 'p' }, out)).rejects.toMatchObject({ code: 'no-servers' });
  });
});

describe('fetching a config', () => {
  const open: Server[] = [];
  afterAll(() => open.forEach((one) => one.close()));
  it('never goes to a private address, to plain http, or to a number', async () => {
    let calls = 0;
    const server = createServer(() => { calls++; }).listen(0, '127.0.0.1');
    open.push(server);
    await new Promise((done) => server.once('listening', done));
    const { file } = outside({ lookup: async () => [{ address: '127.0.0.1', family: 4 }], allowPrivate: ['autoconfig.own.example'] }), signal = AbortSignal.timeout(2000);
    await expect(file('https://autoconfig.own.example/mail/config-v1.1.xml', signal)).rejects.toMatchObject({ code: 'private-host' });
    expect(await file(`https://autoconfig.own.example:${(server.address() as AddressInfo).port}/x`, signal)).toBeNull();
    expect(await file('http://autoconfig.own.example/x', signal)).toBeNull();
    expect(await file('https://127.0.0.1/x', signal)).toBeNull();
    expect(calls).toBe(0);
  });
});
