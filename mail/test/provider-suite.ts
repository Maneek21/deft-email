/**
 * What any mail provider must do, whatever is behind it. Each provider's own test calls `providerSuite` with a `World`: the mailbox as somebody outside sees it.
 * What a real server cannot be made to do is left out of its World, and the tests that need it are skipped and say so.
 */
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { Place } from '../shared/types.ts';
import type { Change, FrozenMail, MailProvider, Ref, RemoteChange, RemoteMessage } from '../server/providers/provider.ts';
import { SignedOut } from '../server/providers/provider.ts';

export type Outside = { subject: string; from?: string; text?: string; at?: number; place?: Exclude<Place, 'snoozed'>; unread?: boolean; messageId?: string };
export type World = {
  provider: MailProvider;
  /** The address of the mailbox. */
  email: string;
  /** Puts a mail into the mailbox from outside. */
  deliver(mail: Outside): Promise<void>;
  /** The same bytes once more. */
  deliverTwice(mail: Outside): Promise<void>;
  /** Somebody changes the mail with this subject in another program. */
  elsewhere(subject: string, change: Change | 'delete'): Promise<void>;
  /** The mails that truly went out, with the people of the envelope. */
  went(): Promise<{ to: string[]; wire: string }[]>;
  /** Two addresses of other people: the first is accepted, the second is refused. */
  people: { good: string; bad: string };
  /** An error or a wrong password at the door. */
  signOut?(): Promise<void>;
  /** The provider no longer knows an earlier state. */
  loseState?(): Promise<void>;
  /** The mail is taken, and the line is cut before the answer comes. */
  loseSendAnswer?(): Promise<void>;
  close(): Promise<void>;
};

const signal = () => AbortSignal.timeout(15_000);
const subjectOf = (raw: Uint8Array) => /^subject:[ \t]*(.*)$/im.exec(Buffer.from(raw).toString('latin1'))?.[1]?.trim() ?? '';
const subjectIn = (message: RemoteMessage) => subjectOf(message.raw ?? message.headers!);

export function frozen(world: { email: string }, to: string[], more: Partial<FrozenMail> & { subject?: string; operation?: string } = {}): FrozenMail {
  const { subject = 'Out it goes', operation = `op-${crypto.randomUUID()}`, ...rest } = more;
  const draft = rest.draft ?? `d-${crypto.randomUUID()}`, messageId = `<${operation}@made-up.example>`;
  const mail = (bcc: string) => new TextEncoder().encode([
    `Message-ID: ${messageId}`, `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`, `From: ${world.email}`, `To: ${to[0]}`, ...(bcc ? [`Bcc: ${bcc}`] : []), `Subject: ${subject}`,
    `X-Deft-Mail-Operation: ${operation}`, `X-Deft-Mail-Draft: ${draft}`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', '', 'Hello.', '',
  ].join('\r\n'));
  return { operation, draft, messageId, from: { name: '', email: world.email }, to, wire: mail(''), copy: mail(to.slice(1).join(', ')), utf8: false, thread: { threadRef: null, answers: null }, ...rest };
}

export function providerSuite(name: string, make: () => Promise<World>): void {
  describe(`${name} as a mail provider`, () => {
    let world: World, provider: MailProvider;
    beforeEach(async () => { world = await make(); provider = world.provider; });
    afterEach(async () => { await provider.close(); await world.close(); });

    const everything = async (limit = 50) => {
      const messages: RemoteMessage[] = [];
      let cursor: string | null = null;
      do { const page: Awaited<ReturnType<MailProvider['page']>> = await provider.page(cursor, limit, signal()); messages.push(...page.messages); cursor = page.cursor; } while (cursor);
      return messages;
    };
    const find = async (subject: string) => { const found = (await everything()).find((one) => subjectIn(one) === subject); expect(found, `a mail with the subject "${subject}"`).toBeDefined(); return found!; };
    /** Everything since a state, over as many answers as it takes. */
    const since = async (state: string) => {
      const changes: RemoteChange[] = [];
      for (let round = 0; round < 50; round++) {
        const next = await provider.changes(state, signal());
        expect(next.lost).toBe(false);
        changes.push(...next.changes);
        state = next.state;
        if (!next.more) break;
      }
      return { changes, state };
    };
    const start = async () => (await provider.changes(null, signal())).state;
    /** A server may need a moment to show what was just done. */
    const soon = async <T>(look: () => Promise<T | null | undefined | false>): Promise<T> => {
      for (let round = 0; ; round++) { const found = await look(); if (found) return found; if (round > 40) throw new Error('it did not come'); await new Promise((done) => setTimeout(done, 100)); }
    };

    test('says who it is, with at least one address to send from', async () => {
      const me = await provider.check(signal());
      expect(me.email.toLowerCase()).toBe(world.email.toLowerCase());
      expect(me.sendAs.map((one) => one.email.toLowerCase())).toContain(world.email.toLowerCase());
    });

    test('gives the mailbox from the newest backwards, each mail once, page by page', async () => {
      for (let i = 0; i < 7; i++) await world.deliver({ subject: `Mail ${i}`, at: Date.now() - (10 - i) * 60_000 });
      const all = await everything(3);
      const ours = all.filter((one) => /^Mail \d$/.test(subjectIn(one)));
      expect(ours.map(subjectIn)).toEqual([6, 5, 4, 3, 2, 1, 0].map((i) => `Mail ${i}`));
      expect(new Set(all.map((one) => one.ref)).size).toBe(all.length);
      for (const one of ours) { expect(one.place).toBe('inbox'); expect(one.unread).toBe(true); expect(one.starred).toBe(false); expect(one.raw ?? one.headers).not.toBeNull(); }
      expect((await provider.page(null, 3, signal())).messages.length).toBeLessThanOrEqual(3);
    });

    test('tells what is new since a state, once', async () => {
      await world.deliver({ subject: 'Before' });
      const state = await start();
      expect((await since(state)).changes).toEqual([]);
      await world.deliver({ subject: 'After' });
      const { changes, state: later } = await soon(async () => { const next = await since(state); return next.changes.length ? next : null; });
      const fresh = changes.filter((one) => one.is === 'new');
      expect(fresh.map((one) => subjectIn(one.message))).toEqual(['After']);
      expect((await since(later)).changes).toEqual([]);
    });

    test('tells what was changed in another program', async () => {
      await world.deliver({ subject: 'Read me' });
      await world.deliver({ subject: 'Delete me' });
      const gone = await find('Delete me');
      const state = await start();
      await world.elsewhere('Read me', { unread: false, starred: true });
      await world.elsewhere('Delete me', 'delete');
      await soon(async () => {
        const { changes } = await since(state);
        const read = changes.some((one) => (one.is === 'changed' && !one.unread && one.starred) || (one.is === 'new' && !one.message.unread && one.message.starred));
        return read && changes.some((one) => (one.is === 'gone' && one.ref === gone.ref) || (one.is === 'changed' && one.ref === gone.ref && one.place === 'bin'));
      });
    });

    test('`all` names everything that is there, with its state', async () => {
      await world.deliver({ subject: 'One' });
      await world.deliver({ subject: 'Two', unread: false });
      const refs = new Set((await everything()).map((one) => one.ref)), seen: { ref: Ref; unread: boolean }[] = [];
      for await (const some of provider.all(signal())) seen.push(...some);
      expect(new Set(seen.map((one) => one.ref))).toEqual(refs);
      const two = await find('Two');
      expect(seen.find((one) => one.ref === two.ref)!.unread).toBe(false);
    });

    test('`all` names the newest first in each place', async () => {
      const subjects = Array.from({ length: 5 }, (_, i) => `In a row ${i}`);
      for (const [i, subject] of subjects.entries()) await world.deliver({ subject, at: Date.now() - (10 - i) * 60_000 });
      const names = new Map((await everything()).map((one) => [one.ref, subjectIn(one)])), seen: string[] = [];
      for await (const some of provider.all(signal())) seen.push(...some.filter((one) => one.place === 'inbox').map((one) => names.get(one.ref)!));
      expect(seen.filter((subject) => subjects.includes(subject))).toEqual(subjects.toReversed());
    });

    test('moves, stars and marks, and says where the mail is now', async () => {
      await world.deliver({ subject: 'Move me' });
      const { ref } = await find('Move me');
      const [marked] = await provider.apply([ref], { unread: false, starred: true }, signal());
      expect(marked!.ok).toBe(true);
      const [moved] = await provider.apply([marked!.newRef ?? ref], { place: 'archive' }, signal());
      expect(moved!.ok).toBe(true);
      const now = await find('Move me');
      expect(now).toMatchObject({ place: 'archive', unread: false, starred: true });
      expect(now.ref).toBe(moved!.newRef ?? marked!.newRef ?? ref);
      const [binned] = await provider.apply([now.ref], { place: 'bin' }, signal());
      const [back] = await provider.apply([binned!.newRef ?? now.ref], { place: 'inbox' }, signal());
      expect(back!.ok).toBe(true);
      expect((await find('Move me')).place).toBe('inbox');
    });

    test('puts our own mail into the bin, and brings it back to Sent', async () => {
      await world.deliver({ subject: 'Ours', from: world.email, place: 'sent', unread: false });
      const { ref } = await find('Ours');
      const [binned] = await provider.apply([ref], { place: 'bin' }, signal());
      expect((await find('Ours')).place).toBe('bin');
      const [back] = await provider.apply([binned!.newRef ?? ref], { place: 'sent' }, signal());
      expect(back!.ok).toBe(true);
      expect((await find('Ours')).place).toBe('sent');
    });

    test('a ref of a mail that is gone never touches another mail', async () => {
      await world.deliver({ subject: 'Gone soon' });
      await world.deliver({ subject: 'Stays' });
      const { ref } = await find('Gone soon');
      await world.elsewhere('Gone soon', 'delete');
      await soon(async () => (await provider.get([ref], signal())).length === 0 || (await find('Gone soon')).place === 'bin');
      const there = await provider.get([ref], signal());
      if (there.length === 0) expect((await provider.apply([ref], { starred: true }, signal()))[0]!.ok).toBe(false);
      expect((await find('Stays')).starred).toBe(false);
    });

    test('gives whole mails and their bytes by ref, and leaves out what is gone', async () => {
      await world.deliver({ subject: 'Whole', text: 'All of it.' });
      const { ref } = await find('Whole');
      const [one] = await provider.get([ref, 'no such ref'], signal());
      expect(subjectOf(one!.raw!)).toBe('Whole');
      expect(subjectOf(await provider.raw(ref, signal()))).toBe('Whole');
    });

    test('keeps two equal copies apart', async () => {
      await world.deliverTwice({ subject: 'Twice', messageId: 'twice@made-up.example' });
      const copies = (await everything()).filter((one) => subjectIn(one) === 'Twice');
      expect(copies.length).toBe(2);
      expect(copies[0]!.ref).not.toBe(copies[1]!.ref);
    });

    test('sends to everybody of the envelope, and never names the Bcc people on the line', async () => {
      const mail = frozen(world, [world.people.good, 'hidden@northwind.example']);
      const result = await provider.send(mail, signal());
      expect(result).toMatchObject({ is: 'answered', people: [{ email: world.people.good, is: 'accepted' }, { email: 'hidden@northwind.example', is: 'accepted' }] });
      const went = await world.went();
      expect(went.map((one) => one.to)).toEqual([[world.people.good, 'hidden@northwind.example']]);
      expect(went[0]!.wire).not.toContain('hidden@northwind.example');
    });

    test('one refused person does not stop the others, and each gets an answer', async () => {
      const result = await provider.send(frozen(world, [world.people.good, world.people.bad]), signal());
      expect(result.is).toBe('answered');
      if (result.is !== 'answered') return;
      expect(result.people.map((one) => [one.email, one.is])).toEqual([[world.people.good, 'accepted'], [world.people.bad, 'refused']]);
      expect(result.people[1]!.text).toBeTruthy();
      expect((await world.went()).map((one) => one.to)).toEqual([[world.people.good]]);
    });

    test('an address that is not in plain letters goes out as it is, or is refused in words', async () => {
      const email = 'दीप्ति@northwind.example', result = await provider.send(frozen(world, [email], { utf8: true }), signal());
      if (result.is === 'answered') {
        expect(result.people).toMatchObject([{ email, is: 'accepted' }]);
        expect((await world.went()).map((one) => one.to)).toEqual([[email]]);
      } else {
        expect(result).toMatchObject({ later: false, text: expect.stringMatching(/\w/), fix: expect.stringMatching(/\w/) });
        expect(await world.went()).toEqual([]);
      }
    });

    test('nobody accepted: nothing went', async () => {
      const result = await provider.send(frozen(world, [world.people.bad]), signal());
      if (result.is === 'answered') expect(result.people.map((one) => one.is)).toEqual(['refused']); else expect(result.later).toBe(false);
      expect(await world.went()).toEqual([]);
    });

    test('the copy lies in Sent once, and is found by its operation and by its draft', async () => {
      const mail = frozen(world, [world.people.good], { subject: 'Filed' }), since = Date.now() - 60_000;
      expect(await provider.findSent({ operation: mail.operation, messageId: mail.messageId }, since, signal())).toEqual({ is: 'absent' });
      await provider.send(mail, signal());
      expect(provider.filesSent).toBe(provider.fileCopy === undefined);
      if (provider.fileCopy) { const first = await provider.fileCopy(mail, signal()); expect(await provider.fileCopy(mail, signal())).toBe(first); }
      const found = await soon(async () => { const one = await provider.findSent({ operation: mail.operation, messageId: mail.messageId }, since, signal()); return one.is === 'found' && one; });
      expect(await provider.findSent({ draft: mail.draft }, since, signal())).toEqual(found);
      expect(await provider.findSent({ draft: 'another' }, since, signal())).toEqual({ is: 'absent' });
      const copies = (await everything()).filter((one) => subjectIn(one) === 'Filed');
      expect(copies.map((one) => one.place)).toEqual(['sent']);
    });

    test('a call that is stopped ends at once', async () => {
      const stopped = AbortSignal.abort();
      await expect(provider.page(null, 5, stopped)).rejects.toThrow();
    });

    test('a lost answer after the mail left is "unsure" for everybody, and nothing else', async ({ skip }) => {
      if (!world.loseSendAnswer) return skip('this server cannot be made to lose an answer');
      await world.loseSendAnswer();
      const result = await provider.send(frozen(world, [world.people.good]), signal());
      expect(result).toMatchObject({ is: 'answered', people: [{ is: 'unsure' }] });
    });

    test('says that the person must sign in again, in words', async ({ skip }) => {
      if (!world.signOut) return skip('this server cannot sign somebody out');
      await world.signOut();
      const error = await provider.check(signal()).catch((one: unknown) => one);
      expect(error).toBeInstanceOf(SignedOut);
      expect((error as SignedOut).text).toBeTruthy();
      expect((error as SignedOut).fix).toBeTruthy();
    });

    test('says when it no longer knows a state, instead of hiding a gap', async ({ skip }) => {
      if (!world.loseState) return skip('this server cannot be made to forget');
      const state = await start();
      await world.deliver({ subject: 'In the gap' });
      await world.loseState();
      const after = await provider.changes(state, signal());
      expect(after.lost).toBe(true);
      expect((await provider.changes(after.state, signal())).lost).toBe(false);
    });
  });
}
