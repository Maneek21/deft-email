/** The long run: a big mailbox is filled while another program keeps changing it and the line is cut now and then. At the end both sides must be the same. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ImapFlow } from 'imapflow';
import { Trouble } from '../words.ts';
import { dice } from './dice.ts';
import { messageId, mime, Mirror, otherClient, provide, sorted, truth } from './other.ts';
import { HOST, mailServers, realServers, wire, type Mail, type Wire } from './rig.ts';

const MESSAGES = 5000, CHANGES = 2000;
export const longRun = (name: string, less: string[]) => describe.skipIf(!realServers)(`${MESSAGES} messages, ${CHANGES} changes and cut lines, with ${name}`, () => {
  let mail: Mail, cable: Wire, other: ImapFlow;
  beforeAll(async () => { mail = await mailServers({ less }); cable = await wire(mail.imaps); other = await otherClient(mail); });
  afterAll(async () => { await other?.logout().catch(() => {}); await cable?.close(); await mail?.stop(); });

  it('ends with the same mail in the same place on both sides', async () => {
    const { below, one, chance } = dice(), boxes = ['INBOX', 'Archive', 'Sent', 'Junk', 'Trash', 'Work', 'Work/Plans', 'Räder'];
    for (const box of boxes.slice(5)) await other.mailboxCreate(box);
    // One after another: Dovecot can lock itself out for a minute when several sessions make its first folders at once.
    for (const box of boxes) await other.mailboxOpen(box);
    const helpers = await Promise.all([0, 1, 2, 3].map(() => otherClient(mail)));
    await Promise.all(helpers.map(async (helper, h) => {
      for (let i = h; i < MESSAGES; i += helpers.length) await helper.append(boxes[i % boxes.length]!, mime(`big-${i}`), i % 3 ? ['\\Seen'] : [], new Date(Date.now() - i * 600_000));
      await helper.logout();
    }));

    const provider = provide(mail, { imap: { host: HOST, port: cable.port, tls: 'tls' }, times: { recheck: 0 } }), mirror = new Mirror(provider);
    // Before anything moves: the first page comes from the last days only, the next from the whole list, and together they are in order.
    const quiet = provide(mail), first = await quiet.page(null, 25, AbortSignal.timeout(30_000)), second = await quiet.page(first.cursor, 250, AbortSignal.timeout(30_000));
    expect([...first.messages, ...second.messages].map(messageId)).toEqual(Array.from({ length: 275 }, (_, i) => `<big-${i}@far.example>`));
    expect(first.total).toBe(MESSAGES);
    await quiet.close();
    let cuts = 0, broke = 0, over = false;
    /** As the server does: what a broken line stopped is simply done again. */
    const persist = async <T>(work: () => Promise<T>): Promise<T> => {
      for (;;) try { return await work(); } catch (error) { if (!(error instanceof Trouble) || !['line', 'not-reached'].includes(error.code)) throw error; broke++; await new Promise((done) => setTimeout(done, 10)); }
    };
    const cutting = (async () => { while (!over) { await new Promise((done) => setTimeout(done, 200 + below(800))); if (!over) cuts += cable.cutAll(); } })();

    let made = 0;
    const uids = new Map<string, number[]>(), hidden = new Set<string>();
    const change = async () => {
      const box = one(boxes), dead = [...hidden].filter((key) => key.startsWith(`${box}:`));
      const lock = await other.getMailboxLock(box);
      try {
        if (!uids.has(box)) uids.set(box, (await other.search({ all: true }, { uid: true })) || []);
        const here = uids.get(box)!, at = below(here.length), uid = here[at], what = below(100), set = { uid: true };
        if (uid === undefined || what < 12) { await other.append(box, mime(`extra-${made++}`), chance(0.5) ? ['\\Seen'] : []); uids.delete(box); } else if (what < 45) {
          const flag = one(['\\Seen', '\\Flagged']);
          if (chance(0.5)) await other.messageFlagsAdd(String(uid), [flag], set); else await other.messageFlagsRemove(String(uid), [flag], set);
        } else if (what < 80) {
          const to = one(boxes.filter((path) => path !== box)), some = here.slice(at, at + 1 + below(3));
          if (dead.length) return;
          if (await other.messageMove(some.join(), to, set)) { uids.set(box, here.filter((n) => !some.includes(n))); uids.delete(to); }
        } else if (what < 90) { if (dead.length) return; await other.messageDelete(String(uid), set); here.splice(at, 1); } else if (dead.length) { const key = dead[0]!; hidden.delete(key); await other.messageFlagsRemove(key.slice(box.length + 1), ['\\Deleted'], set); } else { hidden.add(`${box}:${uid}`); await other.messageFlagsAdd(String(uid), ['\\Deleted'], set); }
      } finally { lock.release(); }
    };

    await persist(() => mirror.begin());
    let done = 0, waits = '';
    // When nothing moves for ten seconds the test says what it was waiting for.
    let stuck!: (error: Error) => void, last = '', still = 0;
    const stall = new Promise<never>((_, reject) => { stuck = reject; }), looking = setInterval(() => {
      const now = `${done} changes, ${mirror.refs.size} here, ${broke} begun again, ${mirror.lost} lost`;
      still = now === last ? still + 1 : 0;
      last = now;
      if (still >= 10) stuck(new Error(`nothing moves: ${now}, filled ${mirror.filled}, waits for ${waits}, ${cable.live()} lines, other: ${(other as unknown as { currentRequest?: { command: string } }).currentRequest?.command ?? 'idle'}`));
    }, 1000);
    stall.catch(() => {});
    const changing = (async () => { for (; done < CHANGES; done++) { await change(); if (done === CHANGES / 2) { await other.mailboxRename('Räder', 'Räder 2'); boxes[7] = 'Räder 2'; uids.delete('Räder'); } } })();
    const filling = (async () => { let first = true; while (await persist(() => mirror.fill(first ? 25 : 250))) first = false; })();
    try {
      while (done < CHANGES || !mirror.filled) { waits = 'changes'; await Promise.race([stall, persist(() => mirror.follow())]); }
      waits = 'the other program and the filling';
      await Promise.race([stall, Promise.all([changing, filling])]);
    } finally { clearInterval(looking); over = true; }
    await cutting;
    await persist(() => mirror.follow());

    const now = await truth(other);
    expect(now.size).toBeGreaterThan(MESSAGES * 0.8);
    expect(sorted(mirror.view())).toEqual(sorted(now));
    expect(cuts).toBeGreaterThan(5);
    console.log(`${name}: ${now.size} messages at the end, ${done} changes, ${cuts} lines cut, ${broke} times begun again, ${mirror.lost} times lost`);
    await provider.close();
  }, 110_000);
});
