import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RemoteMessage } from '../provider.ts';
import { SlowDown } from '../provider.ts';
import { ImapProvider } from './provider.ts';
import { fakeImap, type FakeImap, type Letter } from './test/fake-imap.ts';
import { messageId, mime } from './test/other.ts';
import { HOST, testNet } from './test/rig.ts';

const never = new AbortController().signal, ALL = '[Gmail]/All Mail';
let gmail: FakeImap, provider: ImapProvider;
const connect = () => new ImapProvider({ email: 'ana@home.example', name: 'Ana', user: 'ana@home.example', password: 'x', net: testNet(), imap: { host: HOST, port: gmail.port, tls: 'tls' }, smtp: { host: HOST, port: 1, tls: 'tls' } });
beforeEach(async () => { gmail = await fakeImap(['Work']); provider = connect(); });
afterEach(async () => { await provider.close(); await gmail.close(); });

const ago = (days: number) => new Date(Math.floor(Date.now() / 1000) * 1000 - days * 86_400_000);
const ref = (letter: Letter) => `${gmail.folders.get(ALL)!.validity}:${gmail.uid(ALL, letter)}:${ALL}`;
const TEXT = /BODY\.PEEK\[\]/, HEAD = /BODY\.PEEK\[HEADER/, CONTENT = /BODY\.PEEK\[/, ANY = /./;
/** Which mails are damaged, and what the server cannot give of them. */
const damage = (letters: Letter[], what: RegExp, how: 'no' | 'stop' | 'silent' = 'no') => { gmail.sick = (one, asked) => letters.includes(one) && what.test(asked.replace(/^\S+ UID FETCH \S+ /, '')) ? how : null; };
const add = (count: number) => Array.from({ length: count }, (_, i) => gmail.add(mime(`m${i + 1}`), { at: ago(i + 1), flags: i === 1 ? ['\\Flagged'] : [] }));
const short = (one: RemoteMessage) => `${one.raw ? 'whole' : one.headers!.length ? 'head' : 'bare'}${one.raw || one.headers!.length ? ` ${messageId(one)}` : ''}`;
const page = async () => (await provider.page(null, 50, never)).messages;

describe('a mail that the server cannot give', () => {
  it.each(['no', 'stop', 'silent'] as const)('comes with its head when its text does not (%s), and the others come whole', async (how) => {
    const [, bad] = add(4);
    damage([bad!], TEXT, how);
    expect((await page()).map(short)).toEqual(['whole <m1@far.example>', 'head <m2@far.example>', 'whole <m3@far.example>', 'whole <m4@far.example>']);
  });

  it.each(['no', 'stop', 'silent'] as const)('comes with what is known when its head does not come either (%s), and nothing is made up', async (how) => {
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

  it('is named when everything is compared, so that nobody takes it for gone', async () => {
    const [, bad] = add(3);
    await page();
    for (const how of ['no', 'stop', 'silent'] as const) {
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

describe('several mails at once', () => {
  it('carry at most 32 MB of whole mail, the rest come with their heads, and one alone always comes whole', async () => {
    const big = Array.from({ length: 3 }, (_, i) => gmail.add(mime(`big${i}`, { size: 14 * 1024 * 1024 }), { at: ago(1) })), huge = gmail.add(mime('huge', { size: 33 * 1024 * 1024 }), { at: ago(2) });
    expect((await provider.get([...big, huge].map(ref), never)).map((one) => short(one).split(' ')[0])).toEqual(['whole', 'whole', 'head', 'head']);
    expect((await provider.get([ref(huge), 'no such ref'], never)).map(short)).toEqual(['whole <huge@far.example>']);
  }, 30_000);
});
