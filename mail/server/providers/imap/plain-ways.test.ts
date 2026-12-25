import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isNothingPut, SignedOut, type FrozenMail } from '../provider.ts';
import { readState, writeState } from './changes.ts';
import { ImapProvider } from './provider.ts';
import { readQuery } from './search.ts';
import { fakeImap, type FakeImap, type Letter } from './test/fake-imap.ts';
import { fakeSmtp } from './test/fake-smtp.ts';
import { mime, Mirror } from './test/other.ts';
import { HOST, testNet } from './test/rig.ts';

const never = new AbortController().signal, BIN = '[Gmail]/Trash', DRAFTS = '[Gmail]/Drafts', SENT = '[Gmail]/Sent Mail', DAY = 86_400_000;
let server: FakeImap, provider: ImapProvider;
/** A server that is not Gmail, without these abilities. */
const plain = async (less: string[] = [], folders: string[] = []) => { server = await fakeImap(['Work', ...folders]); server.can = server.can.split(' ').filter((one) => ![...less, 'X-GM-EXT-1'].includes(one)).join(' '); provider = connect(); };
const connect = () => new ImapProvider({ email: 'ana@home.example', name: 'Ana', user: 'ana@home.example', password: 'x', net: testNet(), times: { recheck: 0 }, imap: { host: HOST, port: server.port, tls: 'tls' }, smtp: { host: HOST, port: 1, tls: 'tls' } });
afterEach(async () => { await provider.close(); await server.close(); });
const ref = (path: string, letter: Letter) => `${server.folders.get(path)!.validity}:${server.uid(path, letter)}:${path}`;
const heard = (what: RegExp) => server.heard.filter((line) => what.test(line));
const subject = (one: Letter) => /Subject: (.*)/.exec(one.raw.toString())![1]!.trim();

describe('without UIDPLUS', () => {
  beforeEach(() => plain(['UIDPLUS', 'MOVE']));
  it('a mail that goes is only marked as deleted: EXPUNGE would take what others have marked', async () => {
    const a = server.add(mime('a')), b = server.add(mime('b')), mirror = new Mirror(provider);
    await mirror.begin();
    while (await mirror.fill(10));
    const [answer] = await provider.apply([ref('INBOX', a)], { place: 'bin' }, never);
    expect(answer).toMatchObject({ ok: true, newRef: ref(BIN, server.letters[2]!) });
    expect(server.letters).toHaveLength(3);
    expect([a, b].map((one) => one.flags.has('\\Deleted'))).toEqual([true, false]);
    await mirror.follow();
    expect([...mirror.view()].map(([id, one]) => `${id} ${one.place}`).sort()).toEqual(['<a@far.example> bin', '<b@far.example> inbox']);
    const draft = await provider.saveDraft(null, mime('d', { headers: 'X-Deft-Mail-Draft: d' }), never);
    await provider.dropDraft(draft, never);
    expect(server.letters[3]!.flags.has('\\Deleted')).toBe(true);
    expect(heard(/EXPUNGE|CLOSE/)).toEqual([]);
  });
  it('a folder in which all mail is marked as deleted is empty', async () => {
    const letter = server.add(mime('a'), { labels: ['Work'] });
    await expect(provider.dropLabel('Work', never)).resolves.toMatchObject({ ok: false, text: 'There is 1 message in this folder. Move it first.' });
    await provider.apply([ref('Work', letter)], { place: 'bin' }, never);
    expect(await provider.dropLabel('Work', never)).toEqual({ ok: true });
  });
});

describe('our own copies', () => {
  const draft = (id: string, text: string, message = id) => mime(message, { subject: text, headers: `X-Deft-Mail-Draft: ${id}` });
  const there = () => server.letters.filter((one) => one.labels.has('\\Draft') && !one.flags.has('\\Deleted')).map(subject);
  const put = (raw: Buffer) => server.add(raw, { labels: ['\\Draft'] });
  const sent = mime('s', { headers: 'X-Deft-Mail-Operation: op-s' }), mail: FrozenMail = { operation: 'op-s', draft: 'd', messageId: '<s@far.example>', from: { name: '', email: 'ana@home.example' }, to: [], wire: sent, copy: sent, utf8: false, thread: { threadRef: null, answers: null } };

  it('are found by their headers when the server names no number, also when it cannot search for them', async () => {
    await plain(['UIDPLUS']);
    let search = '* SEARCH';
    // Somebody else puts something there at the same moment.
    server.script = ({ name, line, tag, say, words }) => {
      if (name === 'APPEND') { server.add(Buffer.from(String(words.at(-1)), 'latin1'), { labels: [String(words[0]).includes('Sent') ? '\\Sent' : '\\Draft'] }); server.add(mime('other'), { labels: ['\\Draft'] }); server.add(mime('other'), { labels: ['\\Sent'] }); say(`${tag} OK done`); return true; }
      if (name !== 'UID SEARCH' || !line.includes('HEADER')) return false;
      say(search); say(`${tag} OK done`);
      return true;
    };
    expect(await provider.saveDraft(null, draft('d', 'one'), never)).toBe(ref(DRAFTS, server.letters[0]!));
    expect(await provider.fileCopy!(mail, never)).toBe(ref(SENT, server.letters[3]!));
    search = '* SEARCH 2'; // a wrong answer is not believed
    expect(await provider.saveDraft(null, draft('e', 'two'), never)).toBe(ref(DRAFTS, server.letters[6]!));
  });
  it('are not found at all rather than taken for another mail', async () => {
    await plain(['UIDPLUS']);
    server.script = ({ name, tag, say }) => { if (name !== 'APPEND') return false; server.add(mime('other'), { labels: ['\\Draft'] }); server.add(mime('other'), { labels: ['\\Sent'] }); say(`${tag} OK done`); return true; };
    await expect(provider.saveDraft(null, draft('d', 'one'), never)).rejects.toMatchObject({ code: 'not-shown' });
    await expect(provider.fileCopy!(mail, never)).rejects.toMatchObject({ code: 'not-shown' });
  });

  it('a draft takes the place of the one before, and of nothing that was edited in another program, also when that one kept our headers', async () => {
    await plain();
    const before = await provider.saveDraft(null, draft('d', 'first', 'm1'), never);
    put(draft('d', 'edited, and called the same', 'm2'));
    put(draft('d', 'edited elsewhere', 'other-program'));
    put(draft('e', 'another draft', 'm2'));
    put(mime('m2', { subject: 'not ours' }));
    await provider.saveDraft(before, draft('d', 'second', 'm2'), never);
    expect(there()).toEqual(['edited, and called the same', 'edited elsewhere', 'another draft', 'not ours', 'second']);
    // A name that leads to something else takes nothing away.
    await provider.saveDraft(ref(DRAFTS, server.letters.find((one) => subject(one) === 'another draft')!), draft('d', 'third', 'm3'), never);
    expect(there()).toEqual(['edited, and called the same', 'edited elsewhere', 'another draft', 'not ours', 'second', 'third']);
  });
  it('a draft stays that lies at the same number in a folder that was made anew right before ours goes', async () => {
    await plain();
    const old = ref(DRAFTS, put(draft('d', 'ours')));
    let anew = false;
    server.script = ({ name, line }) => {
      if (name !== 'SELECT' || !line.includes('Drafts') || anew) return false;
      anew = true;
      server.letters.splice(0);
      server.folders.set(DRAFTS, { validity: 9000, next: 1, uids: new Map() });
      put(draft('e', 'another one'));
      return false;
    };
    expect([await provider.dropDraft(old, never), anew, there()]).toEqual(['gone', true, ['another one']]);
  });
  it('a draft is dropped only when it is ours', async () => {
    await plain();
    const theirs = put(mime('x', { subject: 'theirs' })), ours = put(draft('d', 'ours'));
    await provider.dropDraft(ref(DRAFTS, theirs), never);
    await provider.dropDraft(ref(DRAFTS, ours), never);
    await provider.dropDraft(ref(DRAFTS, theirs).replace(/:\d+:/, ':99:'), never);
    expect(there()).toEqual(['theirs']);
  });
  describe('beside mail in Sent that the server does not hand out', () => {
    const hour = 3_600_000, at = (ago: number) => new Date(Math.floor(Date.now() / 1000) * 1000 - ago);
    const dated = (when: Date): FrozenMail => { const copy = Buffer.from(sent.toString().replace(/^Date: .*$/m, `Date: ${when.toUTCString()}`)); return { ...mail, wire: copy, copy }; };
    const sickOnes = new Set<Letter>(), hide = (what: Partial<{ raw: Buffer; at: Date }> = {}) => { const one = server.add(what.raw ?? mime('sick'), { labels: ['\\Sent'], at: what.at ?? new Date() }); sickOnes.add(one); return one; };
    const inSent = () => server.letters.filter((one) => one.labels.has('\\Sent')).length;
    beforeEach(async () => { await plain(); sickOnes.clear(); server.sick = (one, what) => (sickOnes.has(one) && /BODY/.test(what) ? 'no' : null); });

    it('nobody says that a copy is not there, and none is put there', async () => {
      server.add(mime('other'), { labels: ['\\Sent'] });
      hide();
      expect(await provider.findSent(mail, Date.now() - hour, never)).toEqual({ is: 'cannot-tell' });
      await expect(provider.fileCopy!(dated(at(hour)), never)).rejects.toMatchObject({ code: 'refused', text: 'We could not look into your Sent folder.' });
      expect(inSent()).toBe(2);
    });
    it('nor when another folder, in which one good mail is looked for, does not let itself be searched', async () => {
      hide(); hide();
      // The same numbers are other mail there, and older than ours.
      for (const id of ['a', 'b']) server.add(mime(id), { labels: ['Work'], at: at(50 * hour) });
      let open = '', once = true;
      server.script = ({ name, line, tag, say }) => { if (/^(SELECT|EXAMINE)$/.test(name)) open = line; if (name !== 'UID SEARCH' || !open.includes('Work') || !once) return false; once = false; say(`${tag} NO [SERVERBUG] not now`); return true; };
      await expect(provider.fileCopy!(dated(at(hour)), never)).rejects.toMatchObject({ code: 'refused' });
      expect([once, inSent()]).toEqual([false, 2]);
    });
    it('the one that the server itself finds by its Message-ID is the copy', async () => {
      server.add(mime('other'), { labels: ['\\Sent'] });
      const copy = hide({ raw: sent });
      hide();
      expect(await provider.findSent(mail, Date.now() - hour, never)).toEqual({ is: 'found', ref: ref(SENT, copy) });
      expect(await provider.fileCopy!(dated(at(hour)), never)).toBe(ref(SENT, copy));
      expect(inSent()).toBe(3);
      // One that somebody has marked as deleted is not there any more.
      copy.flags.add('\\Deleted');
      expect(await provider.findSent(mail, Date.now() - hour, never)).toEqual({ is: 'cannot-tell' });
    });
    it.each([['one', 1], ['two, and nothing else', 2]])('%s from before the mail was written is another one, and stops no copy', async (_, count) => {
      for (let i = 0; i < count; i++) hide({ at: at(hour) });
      const filed = await provider.fileCopy!(dated(at(60_000)), never);
      expect(await provider.fileCopy!(dated(at(60_000)), never)).toBe(filed);
      expect(inSent()).toBe(count + 1);
    });
  });
  it('the copy of a draft that the server does not hand out is found by its Message-ID and dropped by its number, and nobody calls it gone', async () => {
    await plain();
    const copy = await provider.saveDraft(null, draft('d', 'ours', 'm1'), never);
    server.sick = (one, what) => (one === server.letters[0] && /BODY/.test(what) ? 'silent' : null);
    put(mime('other'));
    expect(await provider.findDraft!('d', never)).toBeNull();
    expect(await provider.findDraft!('d', never, ['<other-domain@x.example>', '<m1@far.example>'])).toBe(copy);
    await expect(provider.raw(copy, never)).rejects.toMatchObject({ code: 'not-now' });
    expect(await provider.dropDraft(copy, never)).toBe('dropped');
    expect(there()).toEqual(['Letter other']);
    await expect(provider.raw(copy, never)).rejects.toMatchObject({ code: 'gone' });
  });
  it('a draft of which the line breaks right after it went is gone, and nobody says that it was us', async () => {
    await plain();
    const ref = await provider.saveDraft(null, draft('d', 'ours'), never);
    let cuts = 0;
    server.script = ({ line, cut }) => { if (!/EXPUNGE/.test(line) || cuts++) return false; server.letters.splice(0, 1); server.folders.get(DRAFTS)!.uids.clear(); cut(); return true; };
    expect([await provider.dropDraft(ref, never), cuts]).toEqual(['gone', 1]);
  });
  it('a draft that the server does not take is surely not there. After a lost answer, or a place that nobody names, nobody knows', async () => {
    const put = () => provider.saveDraft(null, draft('d', 'one'), never).then(() => 'put', isNothingPut), said: unknown[] = [];
    for (const how of ['no', 'cut', 'unnamed']) {
      await plain(['UIDPLUS']);
      server.script = ({ name, tag, say, cut }) => { if (name !== 'APPEND') return false; if (how === 'no') say(`${tag} NO [OVERQUOTA] no room`); else if (how === 'cut') cut(); else say(`${tag} OK done`); return true; };
      said.push(await put());
    }
    expect(said).toEqual([true, false, false]);
  });
  it('a place of a draft is the version that lies there, and one that is empty gives none', async () => {
    await plain();
    const ref = await provider.saveDraft(null, draft('d', 'ours'), never), read = await provider.readDraft(ref, never);
    expect([read!.ref, Buffer.from(read!.raw).toString()]).toEqual([ref, draft('d', 'ours').toString()]);
    await provider.dropDraft(ref, never);
    expect(await provider.readDraft(ref, never)).toBeNull();
  });
  it('one that another program changed or sent, and only marked as deleted, is not there any more: nothing is read, dropped or written in its place', async () => {
    await plain();
    const first = await provider.saveDraft(null, draft('d', 'ours'), never);
    server.letters[0]!.flags.add('\\Deleted');
    expect([await provider.readDraft(first, never), await provider.dropDraft(first, never), server.letters.length]).toEqual([null, 'gone', 1]);
    await expect(provider.saveDraft(first, draft('d', 'ours again'), never)).rejects.toMatchObject({ code: 'gone' });
    // Ours was never put there, so a line that breaks now leaves nothing of it behind.
    expect([there(), heard(/APPEND/).length]).toEqual([[], 1]);
  });
  it.each(['sent', 'changed'])('one that is %s while ours is on its way stays the only one: ours goes again', async (what) => {
    await plain();
    const first = await provider.saveDraft(null, draft('d', 'ours'), never);
    server.script = ({ name }) => { if (name === 'APPEND') { server.letters[0]!.flags.add('\\Deleted'); if (what === 'changed') put(draft('d', 'theirs', 'other-program')); } return false; };
    await expect(provider.saveDraft(first, draft('d', 'ours again'), never)).rejects.toMatchObject({ code: 'gone' });
    expect(there()).toEqual(what === 'changed' ? ['theirs'] : []);
  });
  it('one that another program sent out of the copy in Drafts is told from our own, which has the same name', async () => {
    await plain();
    const since = Date.now() - 3_600_000, ours = server.add(mime('ours', { headers: 'X-Deft-Mail-Operation: op\r\nX-Deft-Mail-Draft: d' }), { labels: ['\\Sent'] });
    expect([await provider.findSent({ draft: 'd' }, since, never), await provider.findSent({ draft: 'd', elsewhere: true }, since, never)]).toEqual([{ is: 'found', ref: ref(SENT, ours) }, { is: 'absent' }]);
    const theirs = server.add(mime('theirs', { headers: 'X-Deft-Mail-Draft: d' }), { labels: ['\\Sent'] });
    expect(await provider.findSent({ draft: 'd', elsewhere: true }, since, never)).toEqual({ is: 'found', ref: ref(SENT, theirs) });
  });
  it('the newest of a draft is found, also after another program put it under a new number', async () => {
    await plain();
    expect(await provider.findDraft!('d', never)).toBeNull();
    const first = await provider.saveDraft(null, draft('d', 'first'), never);
    put(draft('e', 'another'));
    expect(await provider.findDraft!('d', never)).toBe(first);
    const edited = put(draft('d', 'edited elsewhere', 'other-program')), gone = put(draft('d', 'thrown away'));
    gone.flags.add('\\Deleted');
    expect(await provider.findDraft!('d', never)).toBe(ref(DRAFTS, edited));
    expect(await provider.findDraft!('d', never, [], [ref(DRAFTS, edited)])).toBe(first);
    expect(await provider.findDraft!('', never)).toBeNull();
    server.folders.delete(DRAFTS);
    expect(await provider.findDraft!('d', never)).toBeNull();
  });
});

describe('a move that did not happen', () => {
  beforeEach(() => plain(['MOVE']));
  it.each([['is refused', 'UID COPY', '[CANNOT] no'], ['has no room', 'UID COPY', '[OVERQUOTA] Quota exceeded'], ['is refused halfway', 'UID STORE', '[NOPERM] no']])('is not finished by a later change when it %s', async (_, command, no) => {
    const a = server.add(mime('a')), old = ref('INBOX', a);
    server.script = ({ name, line, tag, say }) => { if (name !== command || line.includes('\\Flagged')) return false; say(`${tag} NO ${no}`); return true; };
    expect(await provider.apply([old], { place: 'bin' }, never)).toMatchObject([{ ok: false, newRef: null }]);
    server.script = null;
    expect(await provider.apply([old], { starred: true }, never)).toEqual([{ ref: old, newRef: null, ok: true, text: null }]);
    expect(a.flags).toEqual(new Set(['\\Flagged']));
    expect(server.uid('INBOX', a)).toBeDefined();
  });
  it('is not taken for done because an equal mail of another time lies there', async () => {
    const a = server.add(mime('a'), { at: new Date(Math.floor(Date.now() / 1000) * 1000 - DAY) }), old = ref('INBOX', a);
    let cuts = 0;
    server.script = ({ name, cut }) => { if (name !== 'UID COPY' || cuts++) return false; server.add(a.raw, { area: 'bin', labels: [] }); cut(); return true; };
    const [answer] = await provider.apply([old], { place: 'bin' }, never), ours = server.letters.at(-1)!;
    expect(ours.at).toEqual(a.at);
    expect(answer).toMatchObject({ ok: true, newRef: ref(BIN, ours) });
    expect(server.letters.filter((one) => one.area === 'bin')).toHaveLength(2);
  });
});

describe('the point of a folder', () => {
  it.each([['m', 'the count of changes'], ['n', 'the next number']] as const)('is lost when %s is lower than the one we know (%s)', async (key, _) => {
    await plain();
    server.add(mime('a'));
    const { state } = await provider.changes(null, never), points = readState(state)!, point = points.INBOX!;
    points.INBOX = { ...point, [key]: key === 'm' ? String(BigInt(point.m!) + 50n) : point.n + 5 };
    const next = await provider.changes(writeState(points), never);
    expect(next.lost).toBe(true);
    expect((await provider.changes(next.state, never)).lost).toBe(false);
  });
  it('is not lost when the server does not name its next number and the newest mail went', async () => {
    await plain();
    server.nextHidden = true;
    const a = server.add(mime('a')), b = server.add(mime('b')), mirror = new Mirror(provider);
    await mirror.begin();
    while (await mirror.fill(10));
    server.letters.splice(1, 1);
    server.relabel(b, () => {});
    await mirror.follow();
    expect([...mirror.refs.keys()]).toEqual([ref('INBOX', a)]);
    expect(mirror.lost).toBe(0);
  });
  it('is kept for a folder with any name', async () => {
    const names = ['constructor', '__proto__', 'toString', 'hasOwnProperty'];
    await plain([], names);
    const mirror = new Mirror(provider), all = names.map((name) => server.add(mime(name), { labels: [name] }));
    await mirror.begin();
    while (await mirror.fill(3));
    server.relabel(all[1]!, () => all[1]!.flags.add('\\Seen'));
    for (const name of names) server.add(mime(`${name}-2`), { labels: [name] });
    await mirror.follow();
    expect([...mirror.view()].map(([id, one]) => `${id} ${one.labels} ${one.unread}`).sort()).toEqual(names.flatMap((name) => [`<${name}@far.example> ${name} ${name !== '__proto__'}`, `<${name}-2@far.example> ${name} true`]).sort());
    expect(mirror.lost).toBe(0);
    for (const name of names) server.folders.delete(name);
    expect((await provider.changes(mirror.state, never)).lost).toBe(true);
  });
});

describe('who refused', () => {
  const refuse = 'NO [AUTHENTICATIONFAILED] no';
  it.each([[null, '535 5.7.8 no', 'sending', 'for sending mail'], [refuse, '535 5.7.8 no', undefined, 'for reading mail'], [refuse, '235 ok', undefined, 'for reading mail']] as const)('reading %s, sending %s: only %s', async (login, auth, only, text) => {
    const smtp = await fakeSmtp({ auth });
    server = await fakeImap();
    server.login = login;
    provider = new ImapProvider({ email: 'ana@home.example', name: 'Ana', user: 'ana', smtpUser: 'ana-out', password: 'x', net: testNet(), imap: { host: HOST, port: server.port, tls: 'tls' }, smtp: { host: HOST, port: smtp.port, tls: 'tls' } });
    const error = await provider.check(never).catch((one: unknown) => one) as SignedOut;
    expect(error).toBeInstanceOf(SignedOut);
    expect(error.only).toBe(only);
    expect(error.text).toContain(text);
    // Each side heard its own name.
    expect(Buffer.from(smtp.heard.find((line) => line.startsWith('AUTH PLAIN'))!.split(' ')[2]!, 'base64').toString()).toBe('\0ana-out\0x');
    await smtp.close();
  });
});

describe('a mailbox with much mail', () => {
  it('names no more numbers in one command than a server takes', { timeout: 60_000 }, async () => {
    await plain();
    const at = new Date(Date.now() - DAY);
    for (let i = 0; i < 4400; i++) server.letters.push({ id: String(i), thread: String(i), labels: new Set(['\\Inbox']), flags: new Set(), raw: mime(`n${i}`), at, area: 'all', modseq: 1 });
    const box = server.folders.get('INBOX')!;
    // Every second number is gone, so nothing can be said as a range.
    server.letters.forEach((letter, i) => box.uids.set(100_000 + 2 * i, letter));
    box.next = 200_000;
    expect((await provider.page(null, 20, never)).messages).toHaveLength(20);
    expect(heard(/SINCE/).length).toBeGreaterThan(0);
    expect(Math.max(...server.heard.map((line) => line.length))).toBeLessThan(8000);
  });
});

describe('searching', () => {
  it('reads what people type', () => {
    expect(readQuery('is:unread is:read is:starred -is:unread -is:read -is:starred')).toEqual([{ seen: false }, { seen: true }, { flagged: true }, { seen: true }, { seen: false }, { flagged: false }]);
    expect(readQuery('IS:Unread')).toEqual([{ seen: false }]);
    expect(readQuery('plan -draft -"old plan" -from:ben e-mail - from:ana')).toEqual([{ text: 'plan' }, { not: { text: 'draft' } }, { not: { text: 'old plan' } }, { not: { from: 'ben' } }, { text: 'e-mail' }, { text: '-' }, { from: 'ana' }]);
    expect(readQuery('-after:2026-01-31')).toEqual([{ not: { since: new Date('2026-01-31') } }]);
    // What the server cannot be asked for is left out.
    expect(readQuery('has:attachment in:sent label:Work -label:Home is:important "in:quotes" plan')).toEqual([{ text: 'in:quotes' }, { text: 'plan' }]);
    expect(readQuery('has:attachment -in:sent')).toEqual([]);
  });
  it('finds nothing when nothing is left to look for, and asks nobody', async () => {
    await plain();
    server.add(mime('a'));
    expect(await provider.search('has:attachment in:inbox', 10, never)).toEqual([]);
    expect(heard(/SEARCH/)).toEqual([]);
  });
  it('takes no mail that is marked as deleted, and still gives as many as were asked for', async () => {
    await plain();
    const at = (days: number) => ({ at: new Date(Date.now() - days * DAY) }), old = server.add(mime('old'), at(3)), dead = [2, 1].map((n) => server.add(mime(`dead${n}`), { ...at(n), flags: ['\\Deleted', '\\Seen'] }));
    expect(dead).toHaveLength(2);
    expect(await provider.search('letter', 2, never)).toEqual([ref('INBOX', old)]);
    expect(await provider.search('is:unread letter', 2, never)).toEqual([ref('INBOX', old)]);
    expect(await provider.search('letter -old', 2, never)).toEqual([]);
  });
  it('at Gmail everything goes to Gmail as it is, and no draft comes back', async () => {
    server = await fakeImap(['Work']);
    provider = connect();
    const ALL = '[Gmail]/All Mail', a = server.add(mime('a'), { labels: ['Work'] });
    server.add(mime('b'), { labels: ['Work', '\\Draft'] });
    server.add(mime('c'), { labels: ['Work', '\\Drafts'] });
    server.add(mime('d'), { labels: ['Work'], flags: ['\\Deleted'] });
    expect(await provider.search('label:Work', 10, never)).toEqual([ref(ALL, a)]);
    expect(await provider.search('label:Work', 1, never)).toEqual([ref(ALL, a)]);
    expect(await provider.search('  ', 10, never)).toEqual([]);
  });
});

describe('a folder that may not be opened', () => {
  it.each(['[NOPERM] Permission denied', '[CANNOT] not this one', 'Mailbox was deleted under us (0.001 + 0.000 secs).', '[NOPERM] Mailbox does not exist or permission denied', 'Mailbox does not exist or permission denied'])('is not empty: it stays, and the person reads why (%s)', async (no) => {
    await plain();
    server.add(mime('a'), { labels: ['Work'] });
    server.script = ({ name, line, tag, say }) => { if (!/^(SELECT|EXAMINE)$/.test(name) || !line.includes('Work')) return false; say(`${tag} NO ${no}`); return true; };
    expect(await provider.dropLabel('Work', never)).toEqual({ ok: false, text: 'We can not look into this folder, so there may be mail in it, and it stays. Delete it on the site of your mail provider.' });
    expect(server.folders.has('Work')).toBe(true);
    expect(heard(/ (DELETE|UNSUBSCRIBE) /)).toEqual([]);
    // The server says that it is not there, and names it no more.
    server.folders.delete('Work');
    server.script = null;
    expect(await provider.dropLabel('Work', never)).toEqual({ ok: true });
  });
});

describe('names of folders', () => {
  beforeEach(() => plain([], ['Clients']));
  it.each(['INBOX', 'inbox', '[Gmail]/Sent Mail', '[gmail]/trash'])('refuses “%s” before anything is made', async (name) => {
    await expect(provider.makeLabel(name, never)).rejects.toMatchObject({ code: 'taken' });
    await expect(provider.renameLabel('Work', name, never)).rejects.toMatchObject({ code: 'taken' });
    expect(heard(/CREATE|RENAME/)).toEqual([]);
  });
  it('refuses a name that would make a folder of the mailbox out of it', async () => {
    server.folders.delete(BIN);
    for (const name of ['Trash', 'Papierkorb', 'Archive']) await expect(provider.makeLabel(name, never), name).rejects.toMatchObject({ code: 'taken' });
    // There is one for sent mail, so this is a name like any other.
    expect(await provider.makeLabel('Sent', never)).toEqual({ ref: 'Sent', name: 'Sent' });
    expect(heard(/CREATE/)).toHaveLength(1);
  });
  it('leaves a folder that is open for writing by opening the inbox for reading, before it is renamed', async () => {
    const letter = server.add(mime('a'), { labels: ['Work'] });
    await provider.apply([ref('Work', letter)], { starred: true }, never);
    server.heard.length = 0;
    expect(await provider.renameLabel('Work', 'Office', never)).toEqual({ ref: 'Office', name: 'Office' });
    const names = server.heard.map((line) => line.split(' ').slice(1).join(' '));
    expect(names.findIndex((line) => /^EXAMINE "?INBOX/.test(line))).toBeGreaterThanOrEqual(0);
    expect(names.findIndex((line) => /^EXAMINE "?INBOX/.test(line))).toBeLessThan(names.findIndex((line) => line.startsWith('RENAME')));
    expect(names.filter((line) => /CLOSE|UNSELECT|SELECT "?Work/.test(line))).toEqual([]);
  });
});

describe('a mark', () => {
  beforeEach(() => plain());
  it('goes only where nothing has changed since it was looked at, and then once more where it is still missing', async () => {
    const a = server.add(mime('a')), b = server.add(mime('b')), refs = [ref('INBOX', a), ref('INBOX', b)];
    let first = true;
    // Right before the server gets to it, another program stars one of the two.
    server.script = ({ name }) => { if (name === 'UID STORE' && first) { first = false; server.relabel(a, () => { a.flags.add('\\Flagged'); }); } return false; };
    expect(await provider.apply(refs, { unread: false }, never)).toMatchObject([{ ok: true }, { ok: true }]);
    expect([a, b].map((one) => [...one.flags].sort())).toEqual([['\\Flagged', '\\Seen'], ['\\Seen']]);
    const told = heard(/UID STORE/);
    expect(told).toHaveLength(2);
    expect(told.every((line) => /\(UNCHANGEDSINCE \d+\) \+FLAGS/.test(line))).toBe(true);
    expect(told[1]).toMatch(new RegExp(`UID STORE ${server.uid('INBOX', a)} `));
  });
  it('is simply set at a server that does not count changes', async () => {
    server.can = server.can.replace(' CONDSTORE', '');
    server.uncounted.add('INBOX');
    const a = server.add(mime('a'));
    expect(await provider.apply([ref('INBOX', a)], { starred: true }, never)).toMatchObject([{ ok: true }]);
    expect(heard(/UID STORE/)).toEqual([expect.stringMatching(/UID STORE \d+ \+FLAGS/)]);
    expect(a.flags.has('\\Flagged')).toBe(true);
  });
});
