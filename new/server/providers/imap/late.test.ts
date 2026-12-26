/** A mail server that goes on with a command of a line that is cut, long after the next line is in. On Dovecot: its process for the first line is stopped in the moment in which it gets the mark, and goes on when all is over. */
import { readdirSync, readFileSync } from 'node:fs';
import { ImapFlow } from 'imapflow';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ImapProvider } from './provider.ts';
import { Mirror, mime, otherClient, provide } from './test/other.ts';
import { mailServers, realServers, sleep, until, wire, type Mail, type Wire } from './test/rig.ts';

const never = new AbortController().signal;
/** The processes of this Dovecot that talk with somebody who is signed in. */
const talking = (mail: Mail) => readdirSync('/proc').filter((pid) => /^\d+$/.test(pid)).filter((pid) => { try { const [, name, parent] = /\((.*)\) \S (\d+)/.exec(readFileSync(`/proc/${pid}/stat`, 'utf8'))!; return name === 'imap' && readFileSync(`/proc/${parent}/cmdline`, 'utf8').includes(mail.dir); } catch { return false; } }).map(Number);

describe.skipIf(!realServers)('a mark that a cut line brings late', () => {
  let mail: Mail, cable: Wire, other: ImapFlow, provider: ImapProvider, mirror: Mirror;
  const real = ImapFlow.prototype.messageFlagsRemove;
  beforeEach(async () => { mail = await mailServers(); cable = await wire(mail.imaps); other = await otherClient(mail); provider = provide({ ...mail, imaps: cable.port }, { times: { recheck: 0, back: 20 } }); mirror = new Mirror(provider); });
  afterEach(async () => { ImapFlow.prototype.messageFlagsRemove = real; await provider.close(); await other.logout().catch(() => {}); await cable.close(); await mail.stop(); });

  it('does not take back what was done after it', async () => {
    await other.append('INBOX', mime('late'), ['\\Seen']);
    const theirs = talking(mail);
    await mirror.begin();
    while (await mirror.fill(10));
    const [ref] = [...mirror.refs.keys()] as [string];
    let stopped: number[] = [];
    ImapFlow.prototype.messageFlagsRemove = async function (...args) {
      if (stopped.length) return real.apply(this, args);
      stopped = talking(mail).filter((pid) => !theirs.includes(pid));
      for (const pid of stopped) process.kill(pid, 'SIGSTOP');
      const asked = real.apply(this, args);
      await sleep(150);
      cable.cutAll();
      return asked;
    };
    // Marked unread. The line is cut with it, so it is done once more on a new one, and then the person opens the mail.
    expect(await provider.apply([ref], { unread: true }, never)).toMatchObject([{ ok: true }]);
    expect(stopped.length).toBeGreaterThan(0);
    expect(await provider.apply([ref], { unread: false }, never)).toMatchObject([{ ok: true }]);
    const seen = async () => { const lock = await other.getMailboxLock('INBOX'); try { await other.noop(); const row = await other.fetchOne('1', { flags: true }); return row && row.flags!.has('\\Seen'); } finally { lock.release(); } };
    for (const pid of stopped) process.kill(pid, 'SIGCONT');
    await until(() => stopped.every((pid) => !talking(mail).includes(pid)), 10_000, 'the old process did not end');
    await sleep(100);
    expect(await seen()).toBe(true);
  });
});
