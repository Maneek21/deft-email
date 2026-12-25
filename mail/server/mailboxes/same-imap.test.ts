/**
 * The same story as with the made-up provider (sync/test/same.ts), on a real mail server: Dovecot, a second mail program, and a line that is cut again and again.
 * It stands in this folder because CI runs the tests of this folder where real mail servers are installed.
 */
import type { ImapFlow } from 'imapflow';
import { expect, test } from 'vitest';
import { rig } from '../../test/help/server.ts';
import { fakeSmtp } from '../providers/imap/test/fake-smtp.ts';
import { mime, otherClient } from '../providers/imap/test/other.ts';
import { HOST, mailServers, realServers, testNet, wire } from '../providers/imap/test/rig.ts';
import { PAUSE } from '../sync/keep.ts';
import { story, type There, type World } from '../sync/test/same.ts';

const CHANGES = Number(process.env.CHANGES ?? 10_000), MAILS = 1500;
const PLACE: Record<string, string> = { INBOX: 'inbox', Sent: 'sent', Archive: 'archive', Junk: 'spam', Trash: 'bin' }, BOX = Object.fromEntries(Object.entries(PLACE).map(([box, place]) => [place, box]));

/** Another mail program in the same mailbox. While it reads, the server may also tell what somebody else just marked: such a row has no envelope and is passed over. It keeps the numbers of a folder in mind and lists it anew when something was not there. */
function outside(other: ImapFlow, cable: { cutAll(): number }, lose: () => void): World {
  const labels = ['Work', 'Plans'], boxes = [...Object.keys(PLACE), ...labels], known = new Map<string, { uid: number; id: string }[]>(), base = Date.now();
  let count = 0;
  const list = async (path: string) => { const all: { uid: number; id: string }[] = []; await other.noop(); if (other.mailbox && other.mailbox.exists) for await (const row of other.fetch('1:*', { uid: true, envelope: true })) if (row.envelope) all.push({ uid: row.uid, id: row.envelope.messageId!.replace(/[<>]/g, '') }); known.set(path, all.filter((one) => one.id.startsWith('free'))); };
  /** Dovecot refuses a folder for a moment after it was made new. */
  const open = async (path: string, tries = 0): ReturnType<ImapFlow['getMailboxLock']> => { try { return await other.getMailboxLock(path); } catch (error) { if (tries > 20 || !other.usable) throw error; await new Promise((done) => setTimeout(done, 50)); return open(path, tries + 1); } };
  const inside = async <T>(path: string, work: () => Promise<T>) => { const lock = await open(path); try { return await work(); } finally { lock.release(); } };
  return {
    labels,
    async deliver(id, answers, { place = 'inbox', unread = true }) {
      count++;
      const raw = mime(id, { subject: `${answers.length ? 'Re: ' : ''}Mail ${id}`, headers: `Reply-To: ben@far.example${answers.length ? `\r\nReferences: <${answers[0]}>` : ''}` }).toString().replace(`<${id}@far.example>`, `<${id}>`);
      await other.append(BOX[place]!, Buffer.from(raw), unread ? [] : ['\\Seen'], new Date(base - 1500 * 60_000 + count * 40_000));
    },
    async change({ below, one, chance }) {
      const path = one(boxes), what = below(100), set = { uid: true };
      await inside(path, async () => {
        if ((known.get(path)?.length ?? 0) < 5 || below(40) === 0) await list(path);
        const all = known.get(path)!, at = below(all.length), mail = all[at];
        if (!mail) return;
        if (what < 8) { await other.messageDelete(String(mail.uid), set); all.splice(at, 1); }
        else if (what < 55) { all.splice(at, 1); await other.messageMove(String(mail.uid), one(boxes.filter((box) => box !== path && box !== 'Sent')), set); }
        else { const flag = one(['\\Seen', '\\Flagged']); if (chance(0.5)) await other.messageFlagsAdd(String(mail.uid), [flag], set); else await other.messageFlagsRemove(String(mail.uid), [flag], set); }
      });
    },
    async back({ one, below }) {
      const path = one(boxes), other_ = one(boxes.filter((box) => box !== path)), set = { uid: true };
      let to: number | undefined;
      await inside(path, async () => {
        await list(path);
        const all = known.get(path)!, mail = all[below(all.length)], moved = mail && await other.messageMove(String(mail.uid), other_, set);
        to = moved && moved.uidMap ? [...moved.uidMap.values()][0] : undefined;
        known.delete(path);
      });
      if (to !== undefined) await inside(other_, async () => { await other.messageMove(String(to), path, set); known.delete(other_); });
    },
    async all() {
      const all: There[] = [];
      for (const box of await other.list()) {
        if (box.path === 'Drafts' || box.flags.has('\\Noselect')) continue;
        await inside(box.path, async () => {
          await other.noop();
          if (!other.mailbox || !other.mailbox.exists) return;
          for await (const row of other.fetch('1:*', { uid: true, flags: true, envelope: true })) if (row.envelope && !row.flags!.has('\\Deleted')) all.push({ id: row.envelope.messageId!.replace(/[<>]/g, ''), place: PLACE[box.path] ?? 'archive', labels: PLACE[box.path] ? [] : [box.path], unread: !row.flags!.has('\\Seen'), starred: row.flags!.has('\\Flagged') });
        });
      }
      return all;
    },
    cut: () => { cable.cutAll(); },
    lose: async () => lose(),
    /** The folder is made new with the same mail in it: every number in it is another one, and so is the number of the folder itself. The old one goes when it is empty, and never with mail in it. Dovecot may need a moment before it moves out of a folder whose name just changed. */
    async reset() {
      await other.mailboxOpen('INBOX');
      await other.mailboxRename('Work', 'Old');
      await other.mailboxCreate('Work');
      for (let left = 1, tries = 0; left; tries++) {
        await inside('Old', async () => { await other.noop(); if (other.mailbox && other.mailbox.exists) await other.messageMove('1:*', 'Work', { uid: true }); });
        await other.mailboxOpen('INBOX');
        left = (await other.status('Old', { messages: true }) as { messages: number }).messages;
        if (left && tries > 100) throw new Error(`${left} mails stay in the old folder`);
        if (left) await new Promise((done) => setTimeout(done, 50));
      }
      await other.mailboxDelete('Old');
      known.clear();
    },
  };
}

test.skipIf(!realServers)(`${CHANGES} changes from both sides, on Dovecot with cut lines`, { timeout: 300_000 }, async () => {
  PAUSE.ms = 50;
  const mail = await mailServers(), cable = await wire(mail.imaps), smtp = await fakeSmtp(), other = await otherClient(mail), one = await rig({ checkAnswers: false, config: { net: testNet() } });
  try {
    for (const box of ['Work', 'Plans']) await other.mailboxCreate(box);
    for (const box of [...Object.keys(PLACE), 'Work', 'Plans']) await other.mailboxOpen(box);
    const maya = await one.signIn('u_maya'), tls = (port: number) => ({ host: HOST, port, tls: 'tls' });
    const { body, status } = await maya.ask('connect', { in: { kind: 'password', email: mail.user, password: mail.password, servers: { imap: tls(cable.port), smtp: tls(smtp.port) } } });
    expect(status, JSON.stringify(body)).toBe(200);
    const { id } = body.mailbox, told = await story(one, maya, id, outside(other, cable, () => { one.store.mail(id).setState('changes', 'not a state any more'); }), { mails: MAILS, changes: CHANGES });
    console.log(`the same as the mailbox, Dovecot: ${JSON.stringify(told)}`);
    expect(told.elsewhere + told.ours + told.undone).toBe(CHANGES);
  } finally { await one.stop(); await other.logout().catch(() => {}); await cable.close(); await smtp.close(); await mail.stop(); }
});
