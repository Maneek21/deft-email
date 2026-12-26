import { execFileSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RemoteMessage } from '../provider.ts';
import { SlowDown } from '../provider.ts';
import { ImapProvider } from './provider.ts';
import { fakeImap, type FakeImap, type Letter } from './test/fake-imap.ts';
import { messageId, mime, otherClient, provide } from './test/other.ts';
import { HOST, mailServers, realServers, testNet } from './test/rig.ts';

const never = new AbortController().signal, ALL = '[Gmail]/All Mail';
let gmail: FakeImap, provider: ImapProvider;
const connect = () => new ImapProvider({ email: 'ana@home.example', name: 'Ana', user: 'ana@home.example', password: 'x', net: testNet(), imap: { host: HOST, port: gmail.port, tls: 'tls' }, smtp: { host: HOST, port: 1, tls: 'tls' } });
beforeEach(async () => { gmail = await fakeImap(['Work']); provider = connect(); });
afterEach(async () => { await provider.close(); await gmail.close(); });

const ago = (days: number) => new Date(Math.floor(Date.now() / 1000) * 1000 - days * 86_400_000);
const ref = (letter: Letter) => `${gmail.folders.get(ALL)!.validity}:${gmail.uid(ALL, letter)}:${ALL}`;
const TEXT = /BODY\.PEEK\[\]/, HEAD = /BODY\.PEEK\[HEADER/, CONTENT = /BODY\.PEEK\[/, ANY = /./;
/** Which mails are damaged, and what the server cannot give of them. */
const damage = (letters: Letter[], what: RegExp, how: 'no' | 'stop' | 'silent' | 'cut' = 'no') => { gmail.sick = (one, asked) => letters.includes(one) && what.test(asked.replace(/^\S+ UID FETCH \S+ /, '')) ? how : null; };
const add = (count: number) => Array.from({ length: count }, (_, i) => gmail.add(mime(`m${i + 1}`), { at: ago(i + 1), flags: i === 1 ? ['\\Flagged'] : [] }));
const short = (one: RemoteMessage) => `${one.raw ? 'whole' : one.headers!.length ? 'head' : 'bare'}${one.raw || one.headers!.length ? ` ${messageId(one)}` : ''}`;
const page = async () => (await provider.page(null, 50, never)).messages;
/** Where the line is cut, the first tries may not be enough for several such mails. What was learned is kept. */
const patient = async <T>(work: () => Promise<T>): Promise<T> => { for (let i = 0; ; i++) try { return await work(); } catch (error) { if (i === 3 || (error as { code?: string }).code !== 'line') throw error; } };

describe('a mail that the server cannot give', () => {
  it.each(['no', 'stop', 'silent', 'cut'] as const)('comes with its head when its text does not (%s), and the others come whole', async (how) => {
    const [, bad] = add(4);
    damage([bad!], TEXT, how);
    expect((await page()).map(short)).toEqual(['whole <m1@far.example>', 'head <m2@far.example>', 'whole <m3@far.example>', 'whole <m4@far.example>']);
  });

  it.each(['no', 'stop', 'silent', 'cut'] as const)('comes with what is known when its head does not come either (%s), and nothing is made up', async (how) => {
    const [, bad] = add(3);
    damage([bad!], CONTENT, how);
    const [, message] = await page();
    expect(message).toEqual({ ref: ref(bad!), threadRef: bad!.thread, place: 'inbox', labels: [], unread: true, starred: true, at: bad!.at.getTime(), size: bad!.raw.length, raw: null, headers: new Uint8Array() });
  });

  it('comes with its marks when the server says nothing else about it', async () => {
    const [, bad, , sent] = add(4);
    gmail.relabel(sent!, () => { sent!.labels.delete('\\Inbox'); sent!.labels.add('\\Sent'); sent!.flags.add('\\Seen'); });
    damage([bad!, sent!], /RFC822\.SIZE|INTERNALDATE|BODY/);
    // Nobody knows its time, so it is the oldest.
    expect((await page()).slice(2)).toEqual([
      { ref: ref(sent!), threadRef: sent!.thread, place: 'sent', labels: [], unread: false, starred: false, at: 0, size: 0, raw: null, headers: new Uint8Array() },
      { ref: ref(bad!), threadRef: bad!.thread, place: 'inbox', labels: [], unread: true, starred: true, at: 0, size: 0, raw: null, headers: new Uint8Array() },
    ]);
    damage([bad!, sent!], ANY);
    expect((await page()).slice(2)).toEqual([
      { ref: ref(sent!), threadRef: null, place: 'sent', labels: [], unread: false, starred: false, at: 0, size: 0, raw: null, headers: new Uint8Array() },
      { ref: ref(bad!), threadRef: null, place: 'inbox', labels: [], unread: true, starred: true, at: 0, size: 0, raw: null, headers: new Uint8Array() },
    ]);
  });

  it('is left out when it is gone, and not when it is only damaged', async () => {
    const [first, second] = add(3), uid = gmail.uid(ALL, second!)!;
    damage([second!], CONTENT, 'silent');
    gmail.script = ({ name, line }) => { if (name === 'UID FETCH' && CONTENT.test(line)) gmail.folders.get(ALL)!.uids.delete(uid); };
    expect((await page()).map((one) => one.ref)).toEqual([ref(first!), ref(gmail.letters[2]!)]);
  });

  it.each([[TEXT, 'text'], [CONTENT, 'text and head'], [ANY, 'anything']] as const)('is an error when not one mail comes: then it is the server (%s)', async (what, _) => {
    damage(add(3), what);
    await expect(page()).rejects.toMatchObject({ code: 'refused', text: expect.stringContaining('could not be FETCHed') });
    gmail.sick = null;
    expect((await page()).map(short)).toEqual(['whole <m1@far.example>', 'whole <m2@far.example>', 'whole <m3@far.example>']);
  });

  it('does not stop the look when it is the only new one, and the server is asked about another mail first', async () => {
    const [old] = add(2), { state } = await provider.changes(null, never);
    const bad = gmail.add(mime('bad')), look = async (from: string) => { const next = await provider.changes(from, never); return { ...next, short: next.changes.map((one) => one.is === 'new' ? short(one.message) : one.is) }; };
    // Nothing comes from the server now: it is not the fault of the new mail.
    damage([...gmail.letters], CONTENT);
    await expect(look(state)).rejects.toMatchObject({ code: 'refused' });
    damage([bad], CONTENT);
    const next = await look(state);
    expect(next.short).toEqual(['bare']);
    gmail.relabel(old!, () => { old!.flags.add('\\Seen'); });
    gmail.relabel(bad, () => { bad.flags.add('\\Seen'); });
    // Not even its marks come now, but SEARCH knows them.
    damage([bad], /FLAGS/);
    const after = await look(next.state);
    expect(after.changes).toEqual([old!, bad].map((one) => ({ is: 'changed', ref: ref(one), place: 'inbox', labels: [], unread: false, starred: false })));
    expect((await look(after.state)).changes).toEqual([]);
  });

  it('does not stop a folder in which it is the only mail', async () => {
    damage(add(1), CONTENT);
    expect((await page()).map(short)).toEqual(['bare']);
  });

  it.each(['no', 'stop', 'silent', 'cut'] as const)('stops neither a page nor new mail when nothing else is in its folder: a mail of another folder is asked for (%s)', async (how) => {
    const [good] = add(1), bad = [1, 2, 3].map((n) => gmail.add(mime(`bad${n}`), { area: 'spam', labels: [], at: ago(n) })), kinds = (some: RemoteMessage[]) => some.map((one) => `${one.place} ${short(one).split(' ')[0]}`).sort();
    damage(bad, CONTENT, how);
    const all = ['inbox whole', 'spam bare', 'spam bare', 'spam bare'];
    expect(kinds(await patient(page))).toEqual(all);
    // They are marked and moved together, from the folder that is open for writing.
    const { state } = await provider.changes(null, never), refs = bad.map((one) => `${gmail.folders.get('[Gmail]/Spam')!.validity}:${gmail.uid('[Gmail]/Spam', one)}:[Gmail]/Spam`);
    expect((await patient(() => provider.apply(refs, { unread: false }, never))).map((one) => one.ok)).toEqual([true, true, true]);
    const more = [4, 5].map((n) => gmail.add(mime(`bad${n}`), { area: 'spam', labels: [] }));
    damage([...bad, ...more], CONTENT, how);
    gmail.add(mime('new'));
    expect(kinds((await patient(() => provider.changes(state, never))).changes.flatMap((one) => (one.is === 'new' ? [one.message] : [])))).toEqual(['inbox whole', 'spam bare', 'spam bare']);
    // When the mail of the other folder does not come either, it is the server.
    damage([good!, ...gmail.letters], CONTENT, how);
    await expect(page()).rejects.toMatchObject({ code: expect.stringMatching(/line|refused/) });
  });
  it('is named when everything is compared, so that nobody takes it for gone', async () => {
    const [, bad] = add(3);
    await page();
    for (const how of ['no', 'stop', 'silent', 'cut'] as const) {
      damage([bad!], ANY, how);
      const all = [];
      for await (const some of provider.all(never)) all.push(...some);
      expect(all.map((one) => one.ref).sort()).toEqual(gmail.letters.map(ref).sort());
      expect(all.find((one) => one.ref === ref(bad!))).toMatchObject({ place: 'inbox', unread: true, starred: true });
    }
  });

  it('is still moved and marked, together with others', async () => {
    const letters = add(3), refs = letters.map(ref);
    damage([letters[1]!], CONTENT);
    expect((await provider.apply(refs, { unread: false, place: 'bin' }, never)).map((one) => one.ok)).toEqual([true, true, true]);
    expect(letters.map((one) => `${one.area} ${one.flags.has('\\Seen')}`)).toEqual(['bin true', 'bin true', 'bin true']);
  });

  it('does not hide what is found beside it, nor our own mail in Sent', async () => {
    const [first, bad] = add(3);
    damage([bad!], ANY);
    expect((await provider.search('letter', 10, never)).sort()).toEqual(gmail.letters.map(ref).sort());
    gmail.relabel(first!, () => first!.labels.add('\\Sent'));
    gmail.relabel(bad!, () => bad!.labels.add('\\Sent'));
    expect(await provider.findSent({ operation: 'none', messageId: '<m1@far.example>' }, 0, never)).toEqual({ is: 'found', ref: ref(first!) });
  });
});

describe('a server that cuts the line at a mail it cannot read', () => {
  it('stops at none of several, in a page and in a look, and does not begin again for the others', async () => {
    const letters = add(60), bad = [letters[7]!, letters[8]!, letters[40]!];
    damage(bad, CONTENT, 'cut');
    const messages = (await patient(() => provider.page(null, 60, never))).messages;
    expect(messages.map((one) => short(one).split(' ')[0])).toEqual(letters.map((one) => bad.includes(one) ? 'bare' : 'whole'));
    const { state } = await provider.changes(null, never), fresh = [1, 2, 3].map((n) => gmail.add(mime(`new${n}`)));
    damage([...bad, fresh[1]!], TEXT, 'cut');
    expect((await patient(() => provider.changes(state, never))).changes.map((one) => one.is === 'new' && short(one.message))).toEqual(['whole <new1@far.example>', 'head <new2@far.example>', 'whole <new3@far.example>']);
  });
  it('is still moved and marked', async () => {
    const letters = add(3), refs = letters.map(ref);
    damage([letters[1]!], CONTENT, 'cut');
    expect((await provider.apply(refs, { unread: false, place: 'bin' }, never)).map((one) => one.ok)).toEqual([true, true, true]);
    expect(letters.map((one) => one.area)).toEqual(['bin', 'bin', 'bin']);
  });
  it('is asked again when somebody opens the mail, and when it had trouble with all of them', async () => {
    const letters = add(4);
    damage([letters[1]!], TEXT, 'cut');
    expect((await page()).map((one) => short(one).split(' ')[0])).toEqual(['whole', 'head', 'whole', 'whole']);
    gmail.sick = null;
    expect((await provider.get([ref(letters[1]!)], never)).map(short)).toEqual(['whole <m2@far.example>']);
    damage(letters, CONTENT, 'cut');
    for (let i = 0; i < 3; i++) await expect(page()).rejects.toMatchObject({ code: expect.stringMatching(/line|refused/) });
    gmail.sick = null;
    expect((await page()).filter((one) => one.raw)).toHaveLength(4);
  });
});

describe('a server that is only busy', () => {
  it.each(['[UNAVAILABLE] Try once more', '[LIMIT] slow down', '[INUSE] busy', '[OVERQUOTA] Account exceeded command or bandwidth limits.'])('asks us to wait, and nothing is skipped: %s', async (words) => {
    const letters = add(3), { state } = await provider.changes(null, never), refs = letters.map(ref);
    gmail.add(mime('new'));
    for (const busy of ['UID FETCH', 'UID SEARCH', 'UID STORE', 'UID MOVE']) {
      let asked = 0;
      gmail.script = ({ name, tag, say }) => { if (name !== busy) return false; asked++; say(`${tag} NO ${words}`); return true; };
      const work = busy === 'UID STORE' ? provider.apply(refs, { starred: true, unread: false }, never) : busy === 'UID MOVE' ? provider.apply(refs, { place: 'bin' }, never) : provider.changes(state, never);
      await expect(work, busy).rejects.toBeInstanceOf(SlowDown);
      expect(asked, busy).toBe(1);
    }
    gmail.script = null;
    expect((await provider.changes(state, never)).changes.map((one) => one.is)).toContain('new');
  });
});

describe('a no of the server', () => {
  it('is said for every mail when the mailbox is full, without trying each one', async () => {
    const letters = add(3), refs = letters.map(ref);
    let asked = 0;
    gmail.script = ({ name, tag, say }) => { if (name !== 'UID MOVE') return false; asked++; say(`${tag} NO [OVERQUOTA] Quota exceeded`); return true; };
    expect(await provider.apply(refs, { place: 'bin' }, never)).toEqual(refs.map((one) => ({ ref: one, newRef: null, ok: false, text: 'Your mailbox is full.' })));
    expect(asked).toBe(1);
  });

  it('is said in words when a folder keeps no stars, also after another no', async () => {
    const letters = [1, 2].map((n) => gmail.add(mime(`m${n}`))), refs = letters.map(ref);
    gmail.flags = '\\Answered \\Deleted \\Seen';
    let no = true;
    gmail.script = ({ name, tag, say }) => { if (name !== 'UID STORE' || !no) return false; say(`${tag} NO [SERVERBUG] something else`); return true; };
    expect((await provider.apply(refs, { unread: false }, never))[0]!.text).toContain('something else');
    no = false;
    expect(await provider.apply(refs, { starred: true }, never)).toEqual(refs.map((one) => ({ ref: one, newRef: null, ok: false, text: 'This folder does not keep stars.' })));
    expect((await provider.apply(refs, { unread: false }, never)).map((one) => one.ok)).toEqual([true, true]);
  });
});

describe.skipIf(!realServers)('a damaged mail on a real server', () => {
  it.each([['may not be read', 'chown root "$F"; chmod 000 "$F"'], ['was cut short', 'head -c 100 "$F" > "$F.x"; mv "$F.x" "$F"; chown mail "$F"'], ['is empty', ': > "$F"']])('does not stop the others when its file %s', async (_, how) => {
    const mail = await mailServers(), other = await otherClient(mail), real = provide(mail, { times: { recheck: 0 } });
    try {
      const { state } = await real.changes(null, never);
      for (const id of ['a', 'b', 'c']) await other.append('INBOX', mime(id, { size: 3000 }), []);
      execFileSync('sh', ['-c', `F=$(grep -rl 'letter b' ${mail.dir}/home/ana/mail | grep -v dovecot); test -f "$F"; ${how}`]);
      const seen = (messages: RemoteMessage[]) => messages.map((one) => one.raw ? messageId(one) : 'not whole').sort();
      expect(seen((await real.changes(state, never)).changes.flatMap((one) => one.is === 'new' ? [one.message] : []))).toEqual(['<a@far.example>', '<c@far.example>', 'not whole']);
      const { messages } = await real.page(null, 10, never);
      expect(seen(messages)).toEqual(['<a@far.example>', '<c@far.example>', 'not whole']);
      expect((await real.apply(messages.map((one) => one.ref), { starred: true }, never)).map((one) => one.ok)).toEqual([true, true, true]);
    } finally { await real.close(); await other.logout().catch(() => {}); await mail.stop(); }
  });
});

describe('several mails at once', () => {
  it('carry at most 32 MB of whole mail, the rest come with their heads, and one alone always comes whole', async () => {
    const big = Array.from({ length: 3 }, (_, i) => gmail.add(mime(`big${i}`, { size: 14 * 1024 * 1024 }), { at: ago(1) })), huge = gmail.add(mime('huge', { size: 33 * 1024 * 1024 }), { at: ago(2) });
    expect((await provider.get([...big, huge].map(ref), never)).map((one) => short(one).split(' ')[0])).toEqual(['whole', 'whole', 'head', 'head']);
    expect((await provider.get([ref(huge), 'no such ref'], never)).map(short)).toEqual(['whole <huge@far.example>']);
  }, 30_000);
});
