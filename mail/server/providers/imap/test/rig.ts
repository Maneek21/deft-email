/** Real mail servers for the tests: Dovecot and Postfix in a folder of their own, with certificates from an authority made on the spot. Only on this machine. */
import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { chmodSync, chownSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect as connectTcp, createServer, type AddressInfo, type Server as TcpServer, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Lookup, Net } from '../net.ts';

const has = (program: string) => spawnSync('sh', ['-c', `command -v ${program}`]).status === 0;
/** The real servers want to start as root, and must be installed. Without them those tests are left out, and say so. With REAL_SERVERS=1 (CI) they fail instead. */
export const realServers = process.getuid?.() === 0 && has('dovecot') && has('postfix') && has('openssl');
if (process.env.REAL_SERVERS && !realServers) throw new Error('REAL_SERVERS is set, but Dovecot and Postfix are not installed, or this is not root');

export const HOST = 'mail.example';
/** With KEEP_SAID=1 the folder of the servers stays: `said` has every line of both sides, with its time, in two files for each session, and `dovecot.log` is beside it. */
const KEEP = !!process.env.KEEP_SAID;
export const lookup: Lookup = async (host) => {
  if (!host.endsWith('.example')) throw Object.assign(new Error('no such name'), { code: 'ENOTFOUND' });
  return [{ address: '127.0.0.1', family: 4 }];
};

export type Papers = { dir: string; ca: string; cert: string; key: string; wrongCert: string; wrongKey: string };
let papers: Papers | undefined;
/** An authority and two servers signed by it: one is called mail.example, and also like Gmail's server for sending, the other has another name. */
export function certificates(): Papers {
  if (papers) return papers;
  const dir = mkdtempSync(join(tmpdir(), 'deft-mail-ca-'));
  const run = (...args: string[]) => execFileSync('openssl', args, { cwd: dir, stdio: 'pipe' });
  run('req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-days', '2', '-subj', '/CN=Test authority', '-keyout', 'ca.key', '-out', 'ca.crt');
  for (const [file, name] of [['good', HOST], ['wrong', 'other.example']] as const) {
    writeFileSync(join(dir, `${file}.ext`), `subjectAltName=DNS:${name}${file === 'good' ? ',DNS:smtp.gmail.com' : ''}\n`);
    run('req', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-subj', `/CN=${name}`, '-keyout', `${file}.key`, '-out', `${file}.csr`);
    run('x509', '-req', '-in', `${file}.csr`, '-CA', 'ca.crt', '-CAkey', 'ca.key', '-CAcreateserial', '-days', '2', '-extfile', `${file}.ext`, '-out', `${file}.crt`);
  }
  chmodSync(dir, 0o755);
  process.once('exit', () => rmSync(dir, { recursive: true, force: true }));
  const read = (file: string) => readFileSync(join(dir, file), 'utf8');
  papers = { dir, ca: read('ca.crt'), cert: read('good.crt'), key: read('good.key'), wrongCert: read('wrong.crt'), wrongKey: read('wrong.key') };
  return papers;
}
export const testNet = (): Net => ({ lookup, ca: certificates().ca, allowPrivate: [HOST] });

export const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
export async function until(what: () => boolean | Promise<boolean>, ms = 10_000, why = 'it did not happen in time'): Promise<void> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) if (await what()) return;
  throw new Error(why);
}
/** A port nobody has, below those that a system gives to the lines it opens: one of the many lines of other tests could take it before the server is there. */
export async function freePort(): Promise<number> {
  for (;;) {
    const port = 20_000 + Math.floor(Math.random() * 12_000), server = createServer();
    if (await new Promise((done) => server.once('error', () => done(false)).listen(port, '127.0.0.1', () => server.close(() => done(true))))) return port;
  }
}
const answers = (port: number) => new Promise<boolean>((done) => {
  const socket = connectTcp(port, '127.0.0.1');
  socket.once('data', () => { done(true); socket.destroy(); }).once('error', () => done(false)).setTimeout(500, () => { done(false); socket.destroy(); });
});

export type Mail = { dir: string; imaps: number; imap: number; smtps: number; submission: number; user: string; password: string; stop(): Promise<void>; restart(): Promise<void> };
/**
 * One mailbox, ana@home.example, read through Dovecot. What is sent to @home.example is delivered into it. Everyone at @no.example is refused,
 * everyone at @later.example is refused for now, and everything else is taken and thrown away, or given to `sink`, a port on this machine.
 * `less` leaves abilities of the server unnamed, so that it looks like a simpler one.
 */
export async function mailServers(options: { less?: string[]; smtp?: boolean; /** Folders as INBOX.Work, the way many small servers have them. */ dots?: boolean; /** Only an inbox and nothing else. */ bare?: boolean; users?: string[]; sink?: number } = {}): Promise<Mail> {
  const dir = mkdtempSync(join(tmpdir(), 'deft-mail-')), paper = certificates();
  chmodSync(dir, 0o755);
  const vmail = { uid: Number(execFileSync('id', ['-u', 'mail'])), gid: Number(execFileSync('id', ['-g', 'mail'])) };
  const [imaps, imap, smtps, submission] = [await freePort(), await freePort(), await freePort(), await freePort()];
  for (const one of ['home', 'dovecot', 'postfix', 'queue', 'data', 'said']) mkdirSync(join(dir, one));
  for (const one of ['home', 'said']) chownSync(join(dir, one), vmail.uid, vmail.gid);
  if (options.smtp) chownSync(join(dir, 'data'), Number(execFileSync('id', ['-u', 'postfix'])), 0);
  const user = 'ana@home.example', password = 'right horse "battery" staple';
  writeFileSync(join(dir, 'users'), [user, ...options.users ?? []].map((one) => `${one}:{PLAIN}${password}::::::\n`).join(''));
  const all = 'IMAP4rev1 SASL-IR LOGIN-REFERRALS ID ENABLE IDLE SORT SORT=DISPLAY THREAD=REFERENCES THREAD=REFS THREAD=ORDEREDSUBJECT MULTIAPPEND URL-PARTIAL CATENATE UNSELECT CHILDREN NAMESPACE UIDPLUS LIST-EXTENDED I18NLEVEL=1 CONDSTORE QRESYNC ESEARCH ESORT SEARCHRES WITHIN CONTEXT=SEARCH LIST-STATUS BINARY MOVE SNIPPET=FUZZY PREVIEW=FUZZY PREVIEW STATUS=SIZE SAVEDATE LITERAL+ NOTIFY SPECIAL-USE';
  const conf = join(dir, 'dovecot.conf');
  writeFileSync(conf, `
base_dir = ${dir}/dovecot
state_dir = ${dir}/dovecot
log_path = ${dir}/dovecot.log
protocols = imap lmtp
listen = 127.0.0.1
ssl = required
ssl_cert = <${paper.dir}/good.crt
ssl_key = <${paper.dir}/good.key
disable_plaintext_auth = yes
auth_mechanisms = plain login
first_valid_uid = 1
first_valid_gid = 1
default_internal_user = dovecot
mail_location = maildir:~/mail${options.dots ? '' : ':LAYOUT=fs'}
mail_max_userip_connections = 20
maildir_copy_with_hardlinks = yes
mail_fsync = never
lock_method = flock
auth_failure_delay = 0
${KEEP ? `rawlog_dir = ${dir}/said` : ''}
passdb {
  driver = passwd-file
  args = scheme=PLAIN username_format=%u ${dir}/users
}
userdb {
  driver = static
  args = uid=${vmail.uid} gid=${vmail.gid} home=${dir}/home/%n
}
namespace inbox {
  inbox = yes
  separator = ${options.dots ? '.' : '/'}
  prefix = ${options.dots ? 'INBOX.' : ''}
${options.bare ? '' : [['Drafts', 'Drafts'], ['Junk', 'Junk'], ['Trash', 'Trash'], ['Sent', 'Sent'], ['Archive', 'Archive']].map(([name, use]) => `  mailbox ${name} {\n    special_use = \\${use}\n    auto = subscribe\n  }\n`).join('')}}
service imap-login {
  inet_listener imap { 
    port = ${imap}
  }
  inet_listener imaps { 
    port = ${imaps}
    ssl = yes
  }
}
service imap { 
  process_limit = 100
}
# Whoever gives a wrong password waits longer each time, and all of a test come from one address.
service anvil { 
  unix_listener anvil-auth-penalty { 
    mode = 0
  }
}
service lmtp { 
  unix_listener lmtp { 
    mode = 0666
  }
}
service auth { 
  unix_listener postfix-auth { 
    mode = 0666
  }
}
service stats { 
  unix_listener stats-writer { 
    mode = 0666
  }
}
${options.less ? `imap_capability = ${all.split(' ').filter((one) => !options.less!.includes(one)).join(' ')}` : ''}
`);
  let dovecot: ChildProcess | undefined;
  const up = async () => {
    dovecot = spawn('dovecot', ['-F', '-c', conf], { stdio: 'pipe', detached: true });
    const words: string[] = [];
    dovecot.stderr!.on('data', (chunk) => words.push(String(chunk)));
    await until(() => answers(imap), 15_000, `Dovecot did not start: ${words.join('')}`);
  };
  const down = async () => {
    if (!dovecot || dovecot.exitCode !== null) return;
    const gone = new Promise((done) => dovecot!.once('exit', done));
    dovecot.kill('SIGTERM');
    await gone;
    // Whoever serves a line that is open goes on for some seconds without the others, with the password of before. A server that is off has no lines.
    try { process.kill(-dovecot.pid!, 'SIGKILL'); } catch { /* nobody is left */ }
  };
  await up();

  if (options.smtp) {
    const etc = join(dir, 'postfix');
    writeFileSync(join(etc, 'people'), '/@no\\.example$/ 550 5.1.1 There is no such person here\n/@later\\.example$/ 451 4.7.1 Come back later\n');
    writeFileSync(join(etc, 'route'), `/@home\\.example$/ lmtp:unix:${dir}/dovecot/lmtp\n/./ ${options.sink ? `smtp:[127.0.0.1]:${options.sink}` : 'discard:'}\n`);
    writeFileSync(join(etc, 'main.cf'), `
compatibility_level = 3.6
queue_directory = ${dir}/queue
data_directory = ${dir}/data
maillog_file = ${dir}/postfix.log
maillog_file_prefixes = ${tmpdir()}
mail_owner = postfix
setgid_group = postdrop
myhostname = ${HOST}
mynetworks =
inet_interfaces = 127.0.0.1
inet_protocols = ipv4
mydestination =
alias_maps =
alias_database =
local_recipient_maps =
transport_maps = regexp:${etc}/route
smtpd_tls_cert_file = ${paper.dir}/good.crt
smtpd_tls_key_file = ${paper.dir}/good.key
smtpd_sasl_type = dovecot
smtpd_sasl_path = ${dir}/dovecot/postfix-auth
smtpd_sasl_auth_enable = yes
smtpd_tls_auth_only = yes
smtpd_recipient_restrictions = check_recipient_access regexp:${etc}/people, permit_sasl_authenticated, reject
smtpd_relay_restrictions = permit_sasl_authenticated, reject
smtpd_delay_reject = yes
message_size_limit = 1000000
lmtp_tls_security_level = none
smtp_tls_security_level = none
smtputf8_enable = yes
`);
    writeFileSync(join(etc, 'master.cf'), `
127.0.0.1:${submission} inet n - n - - smtpd
  -o smtpd_tls_security_level=encrypt
127.0.0.1:${smtps} inet n - n - - smtpd
  -o smtpd_tls_wrappermode=yes
postlog unix-dgram n - n - 1 postlogd
pickup unix n - n 60 1 pickup
cleanup unix n - n - 0 cleanup
qmgr unix n - n 300 1 qmgr
tlsmgr unix - - n 1000? 1 tlsmgr
rewrite unix - - n - - trivial-rewrite
bounce unix - - n - 0 bounce
defer unix - - n - 0 bounce
trace unix - - n - 0 bounce
verify unix - - n - 1 verify
proxymap unix - - n - - proxymap
proxywrite unix - - n - 1 proxymap
error unix - - n - - error
retry unix - - n - - error
discard unix - - n - - discard
lmtp unix - - n - - lmtp
smtp unix - - n - - smtp
anvil unix - - n - 1 anvil
scache unix - - n - 1 scache
`);
    const start = spawnSync('postfix', ['-c', etc, 'start'], { encoding: 'utf8' });
    if (start.status !== 0) { await down(); throw new Error(`Postfix did not start: ${start.stdout}${start.stderr}`); }
    await until(() => answers(submission), 15_000, 'Postfix does not answer');
  }
  // A test that dies must not leave servers behind.
  const stopPostfix = () => { if (options.smtp) spawnSync('postfix', ['-c', join(dir, 'postfix'), 'stop']); };
  const last = () => { stopPostfix(); dovecot?.kill('SIGTERM'); };
  process.once('exit', last);
  return {
    dir, imaps, imap, smtps, submission, user, password,
    restart: async () => { await down(); await up(); },
    stop: async () => {
      process.removeListener('exit', last);
      stopPostfix();
      await down();
      if (!KEEP) rmSync(dir, { recursive: true, force: true });
    },
  };
}

export type Wire = { port: number; cutAll(): number; live(): number; opened(): number; mute(on: boolean): void; close(): Promise<void> };
/** A wire to a server on this machine that can be cut, or go quiet, at any moment. */
export async function wire(to: number): Promise<Wire> {
  const lines = new Set<[Socket, Socket]>();
  let opened = 0, muted = false;
  const server: TcpServer = createServer((near) => {
    const far = connectTcp(to, '127.0.0.1'), line: [Socket, Socket] = [near, far];
    opened++;
    near.setNoDelay(true);
    far.setNoDelay(true);
    lines.add(line);
    const end = () => { lines.delete(line); near.destroy(); far.destroy(); };
    for (const one of line) one.on('error', end).on('close', end);
    near.on('data', (chunk) => { if (!muted) far.write(chunk); });
    far.on('data', (chunk) => { if (!muted) near.write(chunk); });
  }).listen(0, '127.0.0.1');
  await new Promise((done) => server.once('listening', done));
  return {
    port: (server.address() as AddressInfo).port,
    cutAll: () => { const count = lines.size; for (const [near, far] of [...lines]) { near.resetAndDestroy(); far.destroy(); } return count; },
    live: () => lines.size, opened: () => opened, mute: (on) => { muted = on; },
    close: async () => { for (const [near, far] of lines) { near.destroy(); far.destroy(); } await new Promise((done) => server.close(done)); },
  };
}
