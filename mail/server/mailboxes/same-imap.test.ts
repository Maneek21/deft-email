/**
 * The same story as with the made-up provider (sync/test/same.ts), on a real mail server: Dovecot, a second mail program, and a line that is cut again and again.
 * It stands in this folder because CI runs the tests of this folder where real mail servers are installed.
 */
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import type { MailboxObject } from 'imapflow';
import { expect, test } from 'vitest';
import { rig } from '../../test/help/server.ts';
import { fakeSmtp } from '../providers/imap/test/fake-smtp.ts';
import { mime, otherClient } from '../providers/imap/test/other.ts';
import { HOST, mailServers, realServers, sleep, testNet, wire, type Mail } from '../providers/imap/test/rig.ts';
import { PAUSE } from '../sync/keep.ts';
import { story, type Step, type There, type World } from '../sync/test/same.ts';

const CHANGES = Number(process.env.CHANGES ?? 10_000), MAILS = 1500;
const PLACE: Record<string, string> = { INBOX: 'inbox', Sent: 'sent', Archive: 'archive', Junk: 'spam', Trash: 'bin' }, BOX = Object.fromEntries(Object.entries(PLACE).map(([box, place]) => [place, box]));
const bare = (id: string) => id.replace(/[<>]/g, '');

/**
 * Another mail program in the same mailbox. While it reads, the server may also tell what somebody else just marked or took away: such a row has no envelope or an empty one, and is passed over.
 * It keeps the numbers of a folder in mind and lists it anew when something was not there. When something is refused it signs in anew and goes on, as mail programs do: Dovecot can refuse a folder for as
 * long as a line lives that knew another folder by this name.
 */
async function outside(mail: Mail, cable: { cutAll(): number }, lose: () => void): Promise<World & { close(): void }> {
  const labels = ['Work', 'Plans'], boxes = [...Object.keys(PLACE), ...labels], known = new Map<string, { uid: number; id: string }[]>(), base = Date.now(), set = { uid: true };
  let count = 0, resets = 0, locks = 0, other = await otherClient(mail);
  /**
   * Dovecot locks a folder with a file in it. When the folder gets another name while somebody holds the lock, the file goes along and nobody takes it away: then whoever opens the folder waits for
   * two minutes. Whoever runs the server would delete the file, so that is done here. No lock is held for so long otherwise.
   */
  const tidying = setInterval(() => { for (let i = 1; i <= resets; i++) { const lock = `${mail.dir}/home/ana/mail/Old ${i}/dovecot-uidlist.lock`, since = statSync(lock, { throwIfNoEntry: false })?.mtimeMs; if (since && Date.now() - since > 10_000) { rmSync(lock, { force: true }); locks++; } } }, 1000);
  /** What the server said of its own moves, and where each mail is, for `twice`. A place is the number of the folder and of the mail in it: a folder keeps its number when it gets another name. */
  const moved: (Step & { all: boolean })[] = [], placeOf = (ref: string) => ref.split(':', 2).join(':');
  let places = new Map<string, string[]>();
  /** Does it until it is done, each time on a new line. It has to look itself whether something of it is done already. */
  const insist = async <T>(what: string, work: () => Promise<T | false | undefined | void>): Promise<T> => {
    for (let tries = 0, why = 'refused'; ; tries++) {
      try { const done = await work(); if (done !== false && done !== undefined) return done; } catch (error) { why = String(error); }
      if (tries === 100) throw new Error(`the other program cannot do this: ${what}, ${why}`);
      await sleep(20);
      other.close();
      other = await otherClient(mail);
    }
  };
  /**
   * A folder can stand in the list and not be there: Dovecot leaves half of one behind when two programs use it in the moment in which it is deleted. It does not open and can not be deleted once more.
   * That loses nothing as long as no mail lies in it.
   */
  const halves = new Set<string>(), half = async (path: string) => {
    try { await other.mailboxOpen(path, { readOnly: true }); return false; } catch (error) { if (!/doesn't exist/.test(String((error as { responseText?: string }).responseText))) throw error; }
    const mails = ['cur', 'new', 'tmp'].flatMap((one) => { const dir = `${mail.dir}/home/ana/mail/${path}/${one}`; return existsSync(dir) ? readdirSync(dir) : []; });
    if (mails.length) throw new Error(`${mails.length} mails lie in ${path}, which does not open`);
    halves.add(path);
    return true;
  };
  const inside = async <T>(path: string, work: (messages: number) => Promise<T>) => { const lock = await other.getMailboxLock(path); try { await other.noop(); return await work(other.mailbox ? other.mailbox.exists : 0); } finally { lock.release(); } };
  const move = async (range: string, to: string) => {
    const from = other.mailbox && other.mailbox.uidValidity, answer = await other.messageMove(range, to, set);
    if (answer && answer.uidMap) for (const [old, uid] of answer.uidMap) moved.push({ from: `${from}:${old}`, to: `${answer.uidValidity}:${uid}`, at: Date.now(), all: range === '1:*' });
    return answer;
  };
  const list = async (path: string, messages: number) => { const all: { uid: number; id: string }[] = []; if (messages) for await (const row of other.fetch('1:*', { uid: true, envelope: true })) if (row.envelope?.messageId) all.push({ uid: row.uid, id: bare(row.envelope.messageId) }); known.set(path, all.filter((one) => one.id.startsWith('free'))); };
  return {
    labels,
    async deliver(id, answers, { place = 'inbox', unread = true }) {
      count++;
      const raw = mime(id, { subject: `${answers.length ? 'Re: ' : ''}Mail ${id}`, headers: `Reply-To: ben@far.example${answers.length ? `\r\nReferences: <${answers[0]}>` : ''}` }).toString().replace(`<${id}@far.example>`, `<${id}>`);
      if (!other.usable) other = await otherClient(mail);
      await other.append(BOX[place]!, Buffer.from(raw), unread ? [] : ['\\Seen'], new Date(base - 1500 * 60_000 + count * 40_000));
    },
    async change({ below, one, chance }) {
      const path = one(boxes), what = below(100);
      await insist(`a change in ${path}`, async () => inside(path, async (messages) => {
        if ((known.get(path)?.length ?? 0) < 5 || below(40) === 0) await list(path, messages);
        const all = known.get(path)!, at = below(all.length), it = all[at];
        if (!it) return true;
        // What was not there any more is no matter.
        if (what < 8) { await other.messageDelete(String(it.uid), set); all.splice(at, 1); }
        else if (what < 55) { all.splice(at, 1); await move(String(it.uid), one(boxes.filter((box) => box !== path && box !== 'Sent'))); }
        else { const flag = one(['\\Seen', '\\Flagged']); if (chance(0.5)) await other.messageFlagsAdd(String(it.uid), [flag], set); else await other.messageFlagsRemove(String(it.uid), [flag], set); }
        return true;
      }));
    },
    all: () => insist('listing everything', async () => {
      const all: There[] = [], at = new Map<string, string[]>();
      for (const box of await other.list()) {
        if (box.path === 'Drafts' || box.flags.has('\\Noselect') || (box.path.startsWith('Old') && await half(box.path))) continue;
        await inside(box.path, async (messages) => {
          if (messages) for await (const row of other.fetch('1:*', { uid: true, flags: true, envelope: true })) {
            if (!row.envelope?.messageId || row.flags!.has('\\Deleted')) continue;
            const id = bare(row.envelope.messageId);
            at.set(id, [...(at.get(id) ?? []), `${(other.mailbox as MailboxObject).uidValidity}:${row.uid}`]);
            all.push({ id, place: PLACE[box.path] ?? 'archive', labels: PLACE[box.path] ? [] : [box.path], unread: !row.flags!.has('\\Seen'), starred: row.flags!.has('\\Flagged') });
          }
        });
      }
      places = at;
      return all;
    }),
    /**
     * Dovecot makes the new copy before it takes the old one away. When two programs move a mail in the same moment, each makes its copy, and both are told that it was moved.
     * When we move a mail out of a folder while that gets another name, the old one stays in it, and the other program can take it along into the new folder before we look.
     * And the server can say that it moved a mail and let the old one lie. We look after that, and the other program does not.
     */
    twice(id, ours) {
      type At = { at: string; by: string; time: number; all: boolean };
      const steps = [...ours.map((step) => ({ ...step, by: 'us', all: false })), ...moved.map((step) => ({ ...step, by: 'other' }))].map(({ from, to, at, by, all }) => ({ from: placeOf(from), to: placeOf(to), time: at, by, all })), came = new Map(steps.map((step) => [step.to, step]));
      /** All the places of a copy, back to the first one, each with who moved it there and when. */
      const back = (last: string): At[] => { const way: At[] = []; for (let at: string | undefined = last; at && way.length < 10_000; at = came.get(at)?.from) { const { by = '', time = 0, all = false } = came.get(at) ?? {}; way.push({ at, by, time, all }); } return way.reverse(); };
      const known = (places.get(id) ?? []).map(back), numbers = (at: string) => at.split(':').map(Number) as [number, number];
      // After a cut line we find our copy by what it is, and that can be the one the other program has just made of the same mail. Then nobody names our own: it is the one that came into this folder after that.
      const [first, ...rest] = known.map((way) => {
        const start = way[0]!, [folder, uid] = numbers(start.at), theirs = known.flat().find(({ at }) => numbers(at)[0] === folder && numbers(at)[1] < uid && new Set(steps.filter((step) => step.to === at).map((step) => step.by)).size === 2);
        return theirs ? [...back(came.get(theirs.at)!.from), { ...start, by: 'us', time: theirs.time }, ...way.slice(1)] : way;
      });
      const how = rest.map((way) => {
        let fork = 0;
        while (way[fork] && way[fork]!.at === first![fork]?.at) fork++;
        const [a, b] = [way[fork], first![fork]];
        if (!fork) return null;
        if (a && b) return a.by === b.by || Math.abs(a.time - b.time) >= 10_000 ? null : a.all || b.all ? 'we moved it out while its folder was made new' : 'both moved it in the same moment';
        return (a ?? b)?.by === 'other' ? 'the other program moved it and the old one stayed' : null;
      });
      return how.includes(null) ? null : how[0] ?? null;
    },
    cut: () => { cable.cutAll(); },
    lose: async () => lose(),
    /** The folder is made new with the same mail in it: every number in it is another one, and so is the number of the folder itself. The old one goes when it is empty, and never with mail in it. */
    async reset() {
      const old = `Old ${++resets}`, there = async (path: string) => (await other.list()).some((box) => box.path === path);
      await insist('renaming the folder', async () => { await other.mailboxOpen('INBOX'); if (!await there(old)) await other.mailboxRename('Work', old); return true; });
      await insist('making the new folder', async () => { if (!await there('Work')) await other.mailboxCreate('Work'); return true; });
      await insist('emptying the old folder', async () => {
        await inside(old, async (messages) => { if (messages) await move('1:*', 'Work'); });
        await other.mailboxOpen('INBOX');
        return (await other.status(old, { messages: true }) as { messages: number }).messages === 0;
      });
      await insist('deleting the old folder', async () => { if (await there(old) && !await half(old)) { await other.mailboxOpen('INBOX'); await other.mailboxDelete(old); } return true; });
      known.clear();
    },
    waits: () => (other as unknown as { currentRequest?: { command: string } }).currentRequest?.command ?? 'nothing',
    tidied: () => ({ 'a lock in a folder that got another name': locks, 'half a folder that was deleted': halves.size }),
    close: () => { clearInterval(tidying); other.close(); },
  };
}

test.skipIf(!realServers)(`${CHANGES} changes from both sides, on Dovecot with cut lines`, { timeout: 300_000 }, async () => {
  PAUSE.ms = 50;
  const mail = await mailServers(), cable = await wire(mail.imaps), smtp = await fakeSmtp(), one = await rig({ checkAnswers: false, config: { net: testNet() } });
  let world: Awaited<ReturnType<typeof outside>> | undefined;
  try {
    const first = await otherClient(mail);
    for (const box of ['Work', 'Plans']) await first.mailboxCreate(box);
    for (const box of [...Object.keys(PLACE), 'Work', 'Plans']) await first.mailboxOpen(box);
    await first.logout();
    const maya = await one.signIn('u_maya'), tls = (port: number) => ({ host: HOST, port, tls: 'tls' });
    const { body, status } = await maya.ask('connect', { in: { kind: 'password', email: mail.user, password: mail.password, servers: { imap: tls(cable.port), smtp: tls(smtp.port) } } });
    expect(status, JSON.stringify(body)).toBe(200);
    const { id } = body.mailbox;
    world = await outside(mail, cable, () => { one.store.mail(id).setState('changes', 'not a state any more'); });
    const told = await story(one, maya, id, world, { mails: MAILS, changes: CHANGES });
    console.log(`the same as the mailbox, Dovecot: ${JSON.stringify(told)}`);
    expect(told.elsewhere + told.ours + told.undone).toBe(CHANGES);
    // A folder that is being made new is not there for a moment. Nothing else was in anybody's way here, so nobody may hear that something was not done.
    expect(Object.keys(told.noes).filter((text) => !text.endsWith('This folder is not there any more.'))).toEqual([]);
  } finally { await one.stop(); world?.close(); await cable.close(); await smtp.close(); await mail.stop(); }
});
