import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FrozenMail } from '../provider.ts';
import { ImapProvider } from './provider.ts';
import { fakeImap, type FakeImap, type Letter } from './test/fake-imap.ts';
import { messageId, mime, Mirror, sorted, type Line } from './test/other.ts';
import { HOST, testNet, until } from './test/rig.ts';

const never = new AbortController().signal, ALL = '[Gmail]/All Mail', BIN = '[Gmail]/Trash', SPAM = '[Gmail]/Spam';
let gmail: FakeImap, provider: ImapProvider, mirror: Mirror;
const connect = (times = {}) => new ImapProvider({ email: 'ana@home.example', name: 'Ana', user: 'ana@home.example', password: 'abcdabcdabcdabcd', net: testNet(), times, imap: { host: HOST, port: gmail.port, tls: 'tls' }, smtp: { host: 'smtp.gmail.com', port: 1, tls: 'tls' } });
beforeEach(async () => { gmail = await fakeImap(['Work', 'Räder', 'Work/Plans']); provider = connect(); mirror = new Mirror(provider); });
afterEach(async () => { await provider.close(); await gmail.close(); });

const truth = () => new Map(gmail.letters.filter((one) => !one.labels.has('\\Draft') && !one.flags.has('\\Deleted')).map((one): [string, Line] => [/^message-id: (.*)$/im.exec(one.raw.toString())![1]!, {
  place: one.area !== 'all' ? one.area : one.labels.has('\\Inbox') ? 'inbox' : one.labels.has('\\Sent') ? 'sent' : 'archive', labels: [...one.labels].filter((label) => !label.startsWith('\\')).sort().join(), unread: !one.flags.has('\\Seen'), starred: one.flags.has('\\Flagged'),
}]));
const same = async () => { await mirror.follow(); expect(sorted(mirror.view())).toEqual(sorted(truth())); };
const ref = (path: string, letter: Letter) => `${gmail.folders.get(path)!.validity}:${gmail.uid(path, letter)}:${path}`;
const ago = (days: number) => new Date(Math.floor(Date.now() / 1000) * 1000 - days * 86_400_000);

describe('Gmail', () => {
  it('gives its list of labels over the line that is open, without signing in once more', async () => {
    const signIns = () => gmail.heard.filter((line) => /AUTHENTICATE|LOGIN/.test(line)).length, names = async () => (await provider.labels(never)).map((one) => one.name).sort();
    expect(await names()).toEqual(['Räder', 'Work', 'Work/Plans']);
    const before = signIns();
    expect(await names()).toEqual(['Räder', 'Work', 'Work/Plans']);
    expect(signIns()).toBe(before);
  });
  it('shows one mail in many labels as one message, with its thread', async () => {
    const one = gmail.add(mime('a'), { labels: ['\\Inbox', '\\Important', 'Work', 'Räder'], at: ago(1), thread: '77' });
    gmail.add(mime('b'), { labels: ['\\Sent'], flags: ['\\Seen'], at: ago(2), thread: '77' });
    gmail.add(mime('c'), { labels: ['Work'], at: ago(3), flags: ['\\Flagged'] });
    gmail.add(mime('d'), { labels: ['\\Draft'], at: ago(4) });
    gmail.add(mime('e'), { labels: [], area: 'spam', at: ago(5) });
    gmail.add(mime('f'), { labels: ['Work'], area: 'bin', at: ago(6) });
    expect(provider.can.labels).toBe(false);
    await mirror.begin();
    const page = await provider.page(null, 50, never);
    expect(provider.can.labels).toBe(true);
    expect(provider.filesSent).toBe(true);
    expect(page.messages.map(messageId)).toEqual(['a', 'b', 'c', 'e', 'f'].map((id) => `<${id}@far.example>`));
    expect(page.messages[0]).toMatchObject({ ref: ref(ALL, one), threadRef: '77', place: 'inbox', labels: ['Räder', 'Work'], unread: true, starred: false });
    expect(page.messages.map((message) => message.place)).toEqual(['inbox', 'sent', 'archive', 'spam', 'bin']);
    while (await mirror.fill(2));
    await same();
  });

  it('follows labels, places and marks that change elsewhere', async () => {
    const letters = [1, 2, 3, 4, 5].map((n) => gmail.add(mime(`m${n}`), { at: ago(n) }));
    await mirror.begin();
    while (await mirror.fill(3));
    const [a, b, c, d, e] = letters as [Letter, Letter, Letter, Letter, Letter];
    gmail.relabel(a, () => a.labels.delete('\\Inbox'));
    gmail.relabel(b, () => { b.labels.add('Work'); b.flags.add('\\Seen'); });
    gmail.relabel(c, () => { c.area = 'bin'; });
    gmail.relabel(d, () => { d.area = 'spam'; });
    gmail.relabel(e, () => { e.labels.add('\\Draft'); });
    gmail.add(mime('new'), { labels: ['\\Inbox'] });
    await same();
    // A draft that was sent is a message again.
    gmail.relabel(e, () => { e.labels.delete('\\Draft'); e.labels.add('\\Sent'); });
    gmail.relabel(c, () => { c.area = 'all'; });
    await same();
    expect(mirror.lost).toBe(0);
  });

  it('changes labels and places without making a second one', async () => {
    const a = gmail.add(mime('a'), { labels: ['\\Inbox', 'Work'] }), b = gmail.add(mime('b'), { labels: ['\\Inbox'] });
    await mirror.begin();
    while (await mirror.fill(10));
    const refs = [ref(ALL, a), ref(ALL, b)];
    expect(await provider.apply(refs, { place: 'archive', addLabels: ['Räder'], removeLabels: ['Work'], starred: true }, never)).toEqual(refs.map((one) => ({ ref: one, newRef: null, ok: true, text: null })));
    expect([...a.labels]).toEqual(['Räder']);
    expect(b.area).toBe('all');
    await same();
    const [gone] = await provider.apply([refs[0]!], { place: 'bin' }, never);
    expect(gone).toMatchObject({ ok: true, newRef: ref(BIN, a) });
    await same();
    // Back out of the bin with the ref from before: its new name is the one in All Mail.
    const [back] = await provider.apply([refs[0]!], { place: 'inbox' }, never);
    expect(back).toMatchObject({ ok: true, newRef: ref(ALL, a) });
    expect([...a.labels].sort()).toEqual(['Räder', '\\Inbox'].sort());
    await same();
    expect((await provider.apply([refs[1]!], { place: 'spam' }, never))[0]).toMatchObject({ ok: true, newRef: ref(SPAM, b) });
    expect((await provider.apply([ref(SPAM, b)], { place: 'archive' }, never))[0]).toMatchObject({ ok: true, newRef: ref(ALL, b) });
    await same();
    expect(gmail.letters).toHaveLength(2);
  });

  it('uses the search of Gmail, and finds what we sent', async () => {
    const mail = (id: string) => mime(id, { headers: `X-Deft-Mail-Operation: op-${id}\r\nX-Deft-Mail-Draft: draft-${id}` });
    const a = gmail.add(mail('a'), { labels: ['\\Sent', 'Work'], at: ago(1) });
    gmail.add(mail('b'), { labels: ['\\Sent'], at: ago(2) });
    expect(await provider.search('label:Work letter', 10, never)).toEqual([ref(ALL, a)]);
    expect(gmail.heard.some((line) => line.includes('X-GM-RAW "label:Work letter"'))).toBe(true);
    expect(await provider.findSent({ operation: 'op-a', messageId: '<a@far.example>' }, Date.now() - 3 * 86_400_000, never)).toEqual({ is: 'found', ref: ref(ALL, a) });
    expect(await provider.findSent({ draft: 'draft-a' }, Date.now() - 3 * 86_400_000, never)).toEqual({ is: 'found', ref: ref(ALL, a) });
    expect(await provider.findSent({ draft: 'draft-z' }, Date.now(), never)).toEqual({ is: 'absent' });
    // Gmail files the copy itself, so nobody else may.
    expect(provider.fileCopy).toBeUndefined();
  });

  it('makes, renames and drops labels, also full ones', async () => {
    const a = gmail.add(mime('a'), { labels: ['\\Inbox', 'Work'] });
    await mirror.begin();
    while (await mirror.fill(10));
    expect(await provider.makeLabel('Travel', never)).toEqual({ ref: 'Travel', name: 'Travel' });
    expect(await provider.renameLabel('Work', 'Office', never)).toEqual({ ref: 'Office', name: 'Office' });
    expect([...a.labels]).toContain('Office');
    await same();
    expect(await provider.dropLabel('Office', never)).toEqual({ ok: true });
    await same();
    expect(mirror.view().get('<a@far.example>')).toMatchObject({ place: 'inbox', labels: '' });
  });

  it('keeps one copy of a draft', async () => {
    const write = (subject: string) => mime('d', { subject, headers: 'X-Deft-Mail-Draft: d' });
    const one = await provider.saveDraft(null, write('one'), never), two = await provider.saveDraft(one, write('two'), never);
    expect(gmail.letters.map((letter) => /Subject: (.*)/.exec(letter.raw.toString())![1]!.trim())).toEqual(['two']);
    await provider.dropDraft(two, never);
    expect(gmail.letters).toHaveLength(0);
  });

  it('says what to do when All Mail is hidden', async () => {
    gmail.labelsHidden = true;
    await expect(provider.page(null, 5, never)).rejects.toMatchObject({ code: 'no-all-mail', fix: expect.stringContaining('Show in IMAP') });
  });
});

describe('a server that behaves badly', () => {
  it('says "lost" and never reaches another message when the numbers of a folder begin again', async () => {
    const letters = [1, 2, 3].map((n) => gmail.add(mime(`m${n}`), { at: ago(n) }));
    await mirror.begin();
    while (await mirror.fill(10));
    const old = letters.map((one) => ref(ALL, one));
    gmail.renew(ALL);
    expect((await provider.apply(old, { place: 'bin' }, never)).map((one) => one.ok)).toEqual([false, false, false]);
    expect(await provider.get(old, never)).toEqual([]);
    expect(letters.every((one) => one.area === 'all')).toBe(true);
    await same();
    expect(mirror.lost).toBe(1);
  });

  it('tries each one alone when the server refuses a group', async () => {
    const letters = [1, 2, 3, 4].map((n) => gmail.add(mime(`m${n}`), { at: ago(n) })), refs = letters.map((one) => ref(ALL, one)), bad = gmail.uid(ALL, letters[1]!)!;
    gmail.script = ({ name, tag, say, words }) => { if (name !== 'UID STORE' || !String(words[0]).split(',').some((part) => { const [a, b = a] = part.split(':').map(Number); return bad >= a! && bad <= b!; })) return false; say(`${tag} NO [SERVERBUG] not this one`); return true; };
    const answers = await provider.apply(refs, { starred: true, place: 'archive' }, never);
    expect(answers.map((one) => one.ok)).toEqual([true, false, true, true]);
    expect(answers[1]!.text).toContain('not this one');
    expect(letters.map((one) => one.flags.has('\\Flagged') && !one.labels.has('\\Inbox'))).toEqual([true, false, true, true]);
  });

  it.each(['before', 'after'] as const)('finds a message again when the line is cut %s the server moved it', async (when) => {
    const letters = [1, 2].map((n) => gmail.add(mime(`m${n}`), { at: ago(n) })), refs = letters.map((one) => ref(ALL, one));
    let cuts = 0;
    gmail.script = (heard) => {
      if (heard.name !== 'UID MOVE' || cuts) return false;
      cuts++;
      if (when === 'after') for (const one of letters) gmail.relabel(one, () => { one.area = 'bin'; one.labels.delete('\\Inbox'); });
      heard.cut();
      return true;
    };
    const answers = await provider.apply(refs, { place: 'bin' }, never);
    expect(cuts).toBe(1);
    expect(answers).toEqual(letters.map((one, i) => ({ ref: refs[i], newRef: ref(BIN, one), ok: true, text: null })));
  });

  it('puts one copy into Sent when the answer to it was lost', async () => {
    const copy = mime('s', { headers: 'X-Deft-Mail-Operation: op-s' }), mail: FrozenMail = { operation: 'op-s', draft: 'd', messageId: '<s@far.example>', from: { name: '', email: 'ana@home.example' }, to: [], wire: copy, copy, utf8: false, thread: { threadRef: null, answers: null } };
    let cuts = 0;
    gmail.script = ({ name, words, cut }) => { if (name !== 'APPEND' || cuts++) return false; gmail.add(Buffer.from(String(words.at(-1)), 'latin1'), { labels: ['\\Sent'] }); cut(); return true; };
    // As on a server of which we do not know yet that it is Gmail.
    const file = provider.fileCopy!;
    await expect(file(mail, never)).rejects.toMatchObject({ code: 'line' });
    expect(await file(mail, never)).toBe(ref(ALL, gmail.letters[0]!));
    expect(gmail.letters).toHaveLength(1);
  });

  it('waits for a copy that the provider puts there itself, and does not hold up the person', async () => {
    const copy = mime('late', { headers: 'X-Deft-Mail-Operation: op-late' }), mail: FrozenMail = { operation: 'op-late', draft: 'd', messageId: '<late@far.example>', from: { name: '', email: 'ana@home.example' }, to: [], wire: copy, copy, utf8: false, thread: { threadRef: null, answers: null } };
    const maybe = new ImapProvider({ email: 'ana@home.example', name: 'Ana', user: 'ana@home.example', password: 'x', net: testNet(), filesSent: 'maybe', imap: { host: HOST, port: gmail.port, tls: 'tls' }, smtp: { host: HOST, port: 1, tls: 'tls' } });
    const other = gmail.add(mime('m')), filing = maybe.fileCopy!(mail, never), began = Date.now();
    setTimeout(() => gmail.add(copy, { labels: ['\\Sent'] }), 300);
    expect((await maybe.apply([ref(ALL, other)], { starred: true }, never))[0]!.ok).toBe(true);
    expect(Date.now() - began).toBeLessThan(800);
    expect(await filing).toBe(ref(ALL, gmail.letters[1]!));
    expect(gmail.letters).toHaveLength(2);
    await maybe.close();
  });

  it.each(['the new copy', 'the old copy'])('never loses a draft when the line is cut at %s', async (what) => {
    const write = (subject: string) => mime('d', { subject, headers: 'X-Deft-Mail-Draft: d' }), subjects = () => gmail.letters.map((letter) => /Subject: (.*)/.exec(letter.raw.toString())![1]!.trim());
    const one = await provider.saveDraft(null, write('one'), never);
    let cuts = 0;
    gmail.script = ({ name, cut }) => { if (name !== (what === 'the new copy' ? 'APPEND' : 'UID STORE') || cuts++) return false; cut(); return true; };
    await expect(provider.saveDraft(one, write('two'), never)).rejects.toMatchObject({ code: 'line' });
    expect(subjects()).toContain('one');
    await provider.saveDraft(one, write('two'), never);
    expect(subjects()).toEqual(['two']);
  });

  it('has words for every way a sign-in fails', async () => {
    const words = async (login: string) => { gmail.login = login; const one = connect(); try { await one.page(null, 1, never); return 'in'; } catch (error) { return `${(error as object).constructor.name}: ${(error as { text: string }).text}`; } finally { await one.close(); } };
    expect(await words('OK welcome')).toBe('in');
    expect(await words('NO [AUTHENTICATIONFAILED] Invalid credentials (Failure)')).toBe('SignedOut: Your mail provider did not accept this address and password for reading mail.');
    expect(await words('NO [ALERT] Application-specific password required: https://support.example (Failure)')).toBe('SignedOut: Your mail provider wants an app password here, not your usual one.');
    expect(await words('NO [ALERT] Your account is not enabled for IMAP use. Please visit your settings page (Failure)')).toBe('SignedOut: IMAP is switched off for this mailbox.');
    expect(await words('NO [ALERT] You are yet to enable IMAP for your account. Please contact your administrator (Failure)')).toBe('SignedOut: IMAP is switched off for this mailbox.');
    expect(await words('NO [ALERT] IMAP access is disabled for your domain. Please contact your domain administrator for questions about this feature. (Failure)')).toBe('SignedOut: Your company does not let mail programs in for reading mail.');
    expect(await words('NO [ALERT] Please log in via your web browser: https://support.example (Failure)')).toBe('SignedOut: Your mail provider stopped this sign-in and wants to see you first.');
    expect(await words('NO [ALERT] Too many simultaneous connections. (Failure)')).toBe('TooMuch: Your mail provider says there are too many connections to this mailbox.');
    expect(await words('NO [UNAVAILABLE] Temporary authentication failure')).toBe('TooMuch: Your mail provider asks us to wait before we sign in again.');
  });
  it('has words for a server that greets badly or not at all', async () => {
    const words = async (greeting: string) => { gmail.greeting = greeting; const one = connect(); try { await one.page(null, 1, never); return 'in'; } catch (error) { return (error as { text: string }).text; } finally { await one.close(); } };
    expect(await words('* BYE too many connections from your address')).toBe('Your mail provider says there are too many connections to this mailbox.');
    expect(await words('* BYE going down')).toBe('The connection to mail.example broke off.');
    // Something that is not a mail server.
    const stop = AbortSignal.timeout(500), one = connect();
    gmail.greeting = 'HTTP/1.1 400 Bad Request';
    await expect(one.page(null, 1, stop)).rejects.toThrow();
    await one.close();
  });
  it('waits for a slow server, and stops when it is told to', async () => {
    for (let i = 0; i < 3; i++) gmail.add(mime(`m${i}`));
    gmail.slowMs = 30;
    expect((await provider.page(null, 5, never)).messages).toHaveLength(3);
    gmail.slowMs = 5000;
    const began = Date.now();
    await expect(provider.page(null, 5, AbortSignal.timeout(100))).rejects.toMatchObject({ name: 'TimeoutError' });
    expect(Date.now() - began).toBeLessThan(1000);
    gmail.slowMs = 0;
    expect((await provider.page(null, 5, never)).messages).toHaveLength(3);
  });
  it('lets a caller go at once who waits behind others', async () => {
    gmail.add(mime('m'));
    gmail.slowMs = 200;
    const long = provider.page(null, 5, never), began = Date.now();
    await expect(provider.search('letter', 5, AbortSignal.timeout(50))).rejects.toMatchObject({ name: 'TimeoutError' });
    expect(Date.now() - began).toBeLessThan(190);
    expect((await long).messages).toHaveLength(1);
  });
  it('gives up on a server that went quiet, and works again after it', async () => {
    gmail.add(mime('m'));
    const one = connect({ silence: 300 });
    let quiet = true;
    gmail.script = ({ name }) => name === 'UID FETCH' && quiet;
    await expect(one.page(null, 5, never)).rejects.toMatchObject({ code: expect.stringMatching(/line|not-reached/) });
    quiet = false;
    expect((await one.page(null, 5, never)).messages).toHaveLength(1);
    await one.close();
  });
  it('never uses more than three lines, and closes them all', async () => {
    for (let i = 0; i < 20; i++) gmail.add(mime(`m${i}`));
    gmail.slowMs = 2;
    const stop = new AbortController(), watching = provider.watch(() => {}, stop.signal);
    await Promise.all([provider.page(null, 5, never), provider.changes(null, never), provider.search('letter', 5, never), provider.get([ref(ALL, gmail.letters[0]!)], never), provider.raw(ref(ALL, gmail.letters[1]!), never), provider.apply([ref(ALL, gmail.letters[2]!)], { starred: true }, never), mirror.begin(), provider.page(null, 9, never)]);
    expect(gmail.most).toBe(3);
    await provider.close();
    await watching;
    await until(() => gmail.live === 0);
    await expect(provider.page(null, 5, never)).rejects.toMatchObject({ code: 'closed' });
  });
  it('stops listening when the password is no longer right', async () => {
    gmail.login = 'NO [AUTHENTICATIONFAILED] no';
    await expect(provider.watch(() => {}, never)).rejects.toMatchObject({ text: expect.stringContaining('did not accept') });
  });
  it('says that a line that breaks in the middle broke, and tries reading again on a new one', async () => {
    gmail.add(mime('m'));
    await provider.page(null, 5, never);
    let cuts = 0;
    gmail.script = ({ name, cut }) => { if (name !== 'UID FETCH' || cuts++) return false; cut(); return true; };
    expect((await provider.page(null, 5, never)).messages).toHaveLength(1);
    gmail.script = ({ name, cut }) => { if (name !== 'UID FETCH') return false; cut(); return true; };
    await expect(provider.page(null, 5, never)).rejects.toMatchObject({ code: 'line' });
  });
});
