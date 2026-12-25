/** What only a real server can show: Dovecot keeps what it knows of a folder by its name, and another program can give that name to a new folder while the old one is open here. */
import { readdirSync, rmSync } from 'node:fs';
import { ImapFlow } from 'imapflow';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ImapProvider } from './provider.ts';
import { mime, otherClient, provide, truth } from './test/other.ts';
import { mailServers, realServers, sleep, type Mail } from './test/rig.ts';

const never = new AbortController().signal;
describe.skipIf(!realServers)('a folder that got another name, and a new one with the old name', () => {
  let mail: Mail, other: ImapFlow, provider: ImapProvider;
  beforeAll(async () => { mail = await mailServers(); other = await otherClient(mail); provider = provide(mail, { times: { recheck: 0 } }); });
  afterAll(async () => { await provider?.close(); await other?.logout().catch(() => {}); await mail?.stop(); });
  /** A folder with two mails, by their refs. Dovecot tells folders apart by the second in which they were made. */
  const folder = async (name: string) => {
    await other.mailboxCreate(name);
    const refs = [];
    for (const id of ['a', 'b']) { const { uid, uidValidity } = await other.append(name, mime(`${name}-${id}`)) as { uid: number; uidValidity: bigint }; refs.push(`${uidValidity}:${uid}:${name}`); }
    await other.mailboxOpen(name);
    await other.mailboxOpen('INBOX');
    await sleep(1100);
    return refs as [string, string];
  };
  const renew = async (name: string) => { await other.mailboxRename(name, `${name} before`); await other.mailboxCreate(name); };
  /** What the other program does next: everything goes into the new one. */
  const refill = async (name: string) => { await other.mailboxOpen(`${name} before`); return other.messageMove('1:*', name, { uid: true }); };

  it('works for the other program also when the old one was the last thing we had open', async () => {
    const [a] = await folder('Plans'), state = (await provider.changes(null, never)).state;
    // Both of our lines were in it last.
    expect((await provider.apply([a], { starred: true }, never))[0]!.ok).toBe(true);
    await other.append('Plans', mime('Plans-c'));
    const next = await provider.changes(state, never);
    expect(next.changes.length).toBeGreaterThan(0);
    await renew('Plans');
    // We go on as if nothing had happened, on both lines.
    expect(await provider.get([a], never)).toEqual([]);
    await provider.changes(next.state, never);
    expect(await refill('Plans')).toMatchObject({ destination: 'Plans' });
    expect([...await truth(other)].filter(([, one]) => one.labels === 'Plans').map(([id]) => id)).toEqual(['<Plans-a@far.example>', '<Plans-b@far.example>', '<Plans-c@far.example>']);
  });

  it('works for us right after it happened in the middle of a move', async () => {
    const [a, b] = await folder('Work'), move = ImapFlow.prototype.messageMove;
    let { state } = await provider.changes(null, never);
    ImapFlow.prototype.messageMove = async function (...args) { ImapFlow.prototype.messageMove = move; await renew('Work'); return move.apply(this, args); };
    const [answer] = await provider.apply([a], { place: 'archive', removeLabels: ['Work'] }, never);
    expect(answer!.ok).toBe(false);
    // On its old line the other program cannot use the new folder any more: that is Dovecot, and the same with every program.
    other.close();
    other = await otherClient(mail);
    await other.append('Work', mime('Work-new'));
    // It is asked about the folder at once and all the time, as when somebody waits for it.
    let seen = false;
    for (const end = Date.now() + 5000; Date.now() < end && !seen; await sleep(20)) {
      const next = await provider.changes(state, never);
      state = next.state;
      if (next.lost) for await (const some of provider.all(never)) seen ||= some.some((one) => one.labels.includes('Work'));
      seen ||= next.changes.some((one) => one.is === 'new' && one.message.labels.includes('Work'));
    }
    expect(seen).toBe(true);
    expect(await provider.get([b], never)).toEqual([]);
  });

  it('that came back by half after it was deleted stops nothing', async () => {
    // What is left when two programs use a folder in the moment in which it is deleted.
    const count = (await truth(other)).size;
    await other.mailboxCreate('Half');
    const half = `${mail.dir}/home/ana/mail/Half`;
    for (const one of readdirSync(half)) if (one !== 'cur' && one !== 'new') rmSync(`${half}/${one}`, { recursive: true });
    expect((await other.list()).map((box) => box.path)).toContain('Half');
    await expect(other.mailboxOpen('Half')).rejects.toMatchObject({ responseText: expect.stringContaining("doesn't exist") });
    expect((await provider.page(null, 100, never)).messages).toHaveLength(count);
    expect((await provider.changes((await provider.changes(null, never)).state, never)).lost).toBe(false);
  });
});
