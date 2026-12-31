/**
 * A small server as somebody has it at home or in an office: a whole Deft out of its own compose files, Email from ours beside it, one proxy with TLS in front of both, and mail servers.
 * Only names and people are made up. Everything stands on this machine and is taken away again.
 */
import { execFile, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect, createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Transform } from 'node:stream';
import { promisify } from 'node:util';
import { chromium, type Browser } from '@playwright/test';
import { certificates } from '../../server/providers/imap/test/rig.ts';
import { House } from '../e2e/ways/house.ts';

/** The Deft this is tried with: the image of its release, by its digest, and its compose files of the same tag in the folder DEFT_FOLDER. */
const IMAGE = process.env.DEFT_IMAGE ?? 'ghcr.io/maneek21/deft@sha256:90687489d94430da0a3cd8b926443b0ab741453aa9697797eff47995ded7cf71', FOLDER = process.env.DEFT_FOLDER ?? '';
const CADDY = /caddy:\S+@sha256:\w+/.exec(readFileSync(join(import.meta.dirname, '../../compose.yml'), 'utf8'))![0];
export const DEFT = 'https://team.example', EMAIL = 'https://email.team.example', MAIL = join(import.meta.dirname, '../..');
export const PEOPLE = { hanne: 'hanne@home.example', maya: 'maya@home.example' };

/** What is set where this runs is not meant for the two compose files, and Compose would take it before what stands in ours. */
const CLEAN = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(DEFT|COMPOSE)_/.test(name)));
const run = (command: string, args: string[], { cwd, env, input }: { cwd?: string; env?: Record<string, string>; input?: string } = {}): string => {
  const { status, stdout, stderr } = spawnSync(command, args, { cwd, env: { ...CLEAN, ...env }, input, encoding: 'utf8', maxBuffer: 50_000_000 });
  if (status !== 0) throw new Error(`${command} ${args.join(' ')} ended with ${status}:\n${stdout.slice(-3000)}${stderr.slice(-3000)}`);
  return stdout + stderr;
};
export const sleep = (ms: number) => new Promise<void>((done) => { setTimeout(done, ms); });
export async function until<T>(look: () => Promise<T> | T, why: string, ms = 30_000): Promise<NonNullable<T>> {
  for (const end = Date.now() + ms; ; await sleep(250)) { const found = await look(); if (found) return found; if (Date.now() > end) throw new Error(why); }
}

/** A container that starts gives this machine one more address. For a second or two the machine tries whether somebody else has it, and when it is taken the browser breaks off what it is loading just then. So nothing is opened before all of them stand. */
async function networksRest(): Promise<void> {
  const read = () => { try { return readFileSync('/proc/net/if_inet6', 'utf8'); } catch { return ''; } }, tried = (all: string) => all.split('\n').some((line) => Number.parseInt(line.split(/\s+/)[4] ?? '0', 16) & 0x40);
  let before: string | null = null;
  await until(() => { const now = read(), rests = now === before && !tried(now); before = now; return rests; }, 'the networks of this machine do not come to rest');
}

export class Town {
  readonly dir = mkdtempSync(join(tmpdir(), 'deft-beside-')); house!: House; browser!: Browser;
  readonly #doors: Server[] = []; readonly #browsers: Browser[] = []; #names: string[] = [];
  /** So long each answer of the server that sends takes, in milliseconds. */
  slow = 0;
  /** Where a container finds this machine. */
  bridge = '';
  /** What stands in `.env` beside compose.yml. The first two lines are what a person writes. */
  settings: Record<string, string> = { DEFT_URL: DEFT, DEFT_EMAIL_URL: EMAIL, COMPOSE_FILE: ['compose.yml', 'test/beside/compose.test.yml'].join(':') };

  constructor() {
    // At the end all of both goes, with its data. So nobody's own may be here.
    const there = run('docker', ['volume', 'ls', '-q']).split('\n').filter((name) => /^deft(-email)?_/.test(name));
    if (there.length) throw new Error(`A Deft or an Email is on this machine already, and this would delete it: ${there.join(', ')}`);
  }
  /** One command with Email's compose file, as the README has it. Both have the name that is looked for above, whatever name is set where this runs. */
  email = (...args: string[]): string => this.#email(args);
  give = (input: string, ...args: string[]): string => this.#email(args, input);
  /** The same while this program goes on: the line to the mail servers runs through it. */
  beside = async (...args: string[]): Promise<void> => { await promisify(execFile)('docker', ['compose', '-p', 'deft-email', '--env-file', join(this.dir, 'email.env'), ...args], { cwd: process.env.EMAIL_FOLDER ?? MAIL, env: CLEAN }); };
  #email(args: string[], input?: string): string {
    const file = join(this.dir, 'email.env'), { COMPOSE_FILE, ...others } = this.settings, more = process.env.MORE_COMPOSE;
    writeFileSync(file, Object.entries({ ...others, COMPOSE_FILE: more ? `${COMPOSE_FILE}:${more}` : COMPOSE_FILE!, TEST_CA: join(this.dir, 'ca.crt') }).map(([name, value]) => `${name}=${value}\n`).join(''));
    return run('docker', ['compose', '-p', 'deft-email', '--env-file', file, ...args], { cwd: process.env.EMAIL_FOLDER ?? MAIL, input });
  }
  deft = (...args: string[]): string => run('docker', ['compose', '-p', 'deft', ...args], { cwd: join(this.dir, 'deft'), env: { COMPOSE_FILE: ['docker-compose.yml', 'compose.prod.yml', 'compose.release.yml', ...(process.env.DEFT_IMAGE ? ['here.yml'] : [])].join(':') } });
  readonly ready = () => until(() => fetch('http://127.0.0.1:3001/health/ready').then((one) => one.ok, () => false), 'Deft does not get ready', 120_000).then(networksRest);

  /** After a start: Email gives out its page again. */
  readonly answers = () => until(() => fetch('http://127.0.0.1:8790/').then((one) => one.ok, () => false), 'Email does not answer', 60_000).then(networksRest);

  /** The mail servers, the authority for all made-up names, the proxy and the browser. `sites`: more addresses, each with what the proxy does there. */
  async begin(users: string[] = Object.values(PEOPLE), { sites = {}, slowMo = 120 }: { sites?: Record<string, string>; slowMo?: number } = {}): Promise<void> {
    const names = this.#names = [DEFT, EMAIL, ...Object.keys(sites)].map((one) => new URL(one).hostname);
    this.house = await House.open(users);
    const paper = certificates();
    copyFileSync(join(paper.dir, 'ca.crt'), join(this.dir, 'ca.crt'));
    const openssl = (...args: string[]) => run('openssl', args, { cwd: this.dir });
    writeFileSync(join(this.dir, 'site.ext'), `subjectAltName=${names.map((one) => `DNS:${one}`).join(',')}\n`);
    openssl('req', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-subj', '/CN=team.example', '-keyout', 'site.key', '-out', 'site.csr');
    openssl('x509', '-req', '-in', 'site.csr', '-CA', join(paper.dir, 'ca.crt'), '-CAkey', join(paper.dir, 'ca.key'), '-CAcreateserial', '-days', '2', '-extfile', 'site.ext', '-out', 'site.crt');
    // From a container the mail servers are reached at the doors every provider has.
    for (const [port, { port: to }] of [[993, this.house.servers.imap], [465, this.house.servers.smtp]] as const) {
      const door = createServer((near) => {
        const far = connect(to, '127.0.0.1'), late = new Transform({ transform: (part, _, done) => { setTimeout(() => done(null, part), port === 465 ? this.slow : 0); } });
        near.pipe(far).pipe(late).pipe(near);
        for (const one of [near, far]) one.on('error', () => { near.destroy(); far.destroy(); });
      });
      await new Promise<void>((done, fail) => { door.once('error', fail).listen(port, '0.0.0.0', done); });
      this.#doors.push(door);
    }
    // Deft as its own guide says for one address, and Email as ours does.
    // It listens where the browser and the containers come from, and nowhere else: a machine can have something of its own at another address.
    const bridge = this.bridge = run('docker', ['network', 'inspect', 'bridge', '--format', '{{(index .IPAM.Config 0).Gateway}}']).trim();
    writeFileSync(join(this.dir, 'Caddyfile'), `{
  admin off
  default_bind 127.0.0.1 ${bridge}
}
${DEFT} {
  tls /town/site.crt /town/site.key
  @api path /api/* /.well-known/* /socket.io/* /oauth/register /oauth/token /oauth/revoke
  reverse_proxy @api 127.0.0.1:3001
  reverse_proxy 127.0.0.1:3000
}
${EMAIL} {
  tls /town/site.crt /town/site.key
  reverse_proxy 127.0.0.1:8790
}
${Object.entries(sites).map(([at, does]) => `${at} {\n  tls /town/site.crt /town/site.key\n  ${does}\n}\n`).join('')}`);
    // A person's browser trusts a real certificate. This one is told to trust ours, in a home of its own.
    const home = join(this.dir, 'home'), db = `sql:${join(home, '.pki/nssdb')}`;
    mkdirSync(join(home, '.pki/nssdb'), { recursive: true });
    run('certutil', ['-N', '--empty-password', '-d', db]);
    run('certutil', ['-A', '-n', 'made up', '-t', 'C,,', '-i', join(this.dir, 'ca.crt'), '-d', db]);
    this.browser = await this.open(slowMo);
    this.proxy(true);
    for (const end = Date.now() + 20_000; !await fetch('http://127.0.0.1:80', { redirect: 'manual' }).then(() => true, () => false); await sleep(250)) if (Date.now() > end) throw new Error(`the proxy does not answer:\n${spawnSync('docker', ['logs', '--tail', '5', 'deft-beside-proxy'], { encoding: 'utf8' }).stderr}`);
  }
  /** One more browser that finds the names of the town and trusts their certificate. */
  async open(slowMo: number, ...more: string[]): Promise<Browser> {
    const near = [process.env.NO_PROXY, ...this.#names].filter(Boolean).join(',');
    const browser = await chromium.launch({ env: { ...process.env as Record<string, string>, HOME: join(this.dir, 'home'), NO_PROXY: near, no_proxy: near }, slowMo, args: [`--host-resolver-rules=${this.#names.map((one) => `MAP ${one} 127.0.0.1`).join(',')}`, ...more] });
    this.#browsers.push(browser);
    return browser;
  }
  proxy(on: boolean): void {
    if (on) run('docker', ['run', '-d', '--name', 'deft-beside-proxy', '--network', 'host', '-v', `${this.dir}:/town:ro`, CADDY, 'caddy', 'run', '--config', '/town/Caddyfile']);
    else spawnSync('docker', ['rm', '-f', 'deft-beside-proxy']);
  }
  /** Deft by its own guide: its compose files, its settings with secrets made here, the database, then the server. `hosts`: names that Deft finds elsewhere than the rest of the world, each with an address. */
  async startDeft(hosts: Record<string, string> = {}): Promise<void> {
    const to = join(this.dir, 'deft'), secret = () => randomBytes(32).toString('hex');
    mkdirSync(to);
    for (const file of ['docker-compose.yml', 'compose.prod.yml', 'compose.release.yml']) copyFileSync(join(FOLDER, file), join(to, file));
    // An image that somebody names lies on this machine, and is not fetched.
    writeFileSync(join(to, 'here.yml'), `services: { deft: { pull_policy: never, extra_hosts: ${JSON.stringify(Object.entries(hosts).map((one) => one.join(':')))} }, init: { pull_policy: never } }\n`);
    const set: Record<string, string> = {
      POSTGRES_PASSWORD: secret(), JWT_SECRET: secret(), JWT_REFRESH_SECRET: secret(), ENCRYPTION_KEY: secret(), NEXT_PUBLIC_APP_URL: DEFT, NEXT_PUBLIC_API_URL: DEFT, NEXT_PUBLIC_WS_URL: DEFT,
      DEFT_IMAGE: IMAGE, DEFT_TELEMETRY: 'off',
      // All people of this town sit behind one address.
      DEFT_AUTH_RATE_LIMIT_PER_MINUTE: '100',
    };
    const kept = readFileSync(join(FOLDER, '.env.example'), 'utf8').split('\n').filter((line) => !Object.hasOwn(set, line.split('=')[0]!));
    writeFileSync(join(to, '.env'), [...kept, ...Object.entries(set).map(([name, value]) => `${name}=${value}`)].join('\n'));
    this.deft('up', '-d', '--wait', 'postgres');
    this.deft('run', '--rm', 'init');
    this.deft('up', '-d', 'deft');
    await this.ready();
  }
  /** Takes all of it away, whatever became of it. */
  async end(): Promise<void> {
    const quietly = (work: () => unknown) => { try { work(); } catch (error) { console.error(String(error).slice(0, 500)); } };
    for (const browser of this.#browsers) await browser.close();
    quietly(() => this.email('--profile', '*', 'down', '-v', '--timeout', '5'));
    quietly(() => this.deft('down', '-v', '--timeout', '5'));
    this.proxy(false);
    for (const door of this.#doors) door.close();
    await this.house?.close();
    rmSync(this.dir, { recursive: true, force: true });
  }
}
