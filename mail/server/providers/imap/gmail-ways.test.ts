import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FrozenMail } from '../provider.ts';
import { ImapProvider } from './provider.ts';
import { fakeImap, type FakeImap, type Letter } from './test/fake-imap.ts';
import { mime, Mirror, sorted, type Line } from './test/other.ts';
import { HOST, testNet } from './test/rig.ts';

const never = new AbortController().signal, ALL = '[Gmail]/All Mail', BIN = '[Gmail]/Trash', SPAM = '[Gmail]/Spam', HOUR = 3_600_000;
let gmail: FakeImap, provider: ImapProvider, mirror: Mirror;
const connect = (smtp = 'smtp.gmail.com', more = {}) => new ImapProvider({ email: 'ana@home.example', name: 'Ana', user: 'ana@home.example', password: 'x', net: testNet(), times: { recheck: 0, late: 0 }, imap: { host: HOST, port: gmail.port, tls: 'tls' }, smtp: { host: smtp, port: 1, tls: 'tls' }, ...more });
beforeEach(async () => { gmail = await fakeImap(['Work', 'Räder', 'Archive', 'Starred', 'Trash']); provider = connect(); mirror = new Mirror(provider); });
afterEach(async () => { vi.useRealTimers(); await provider.close(); await gmail.close(); });

const ref = (path: string, letter: Letter) => `${gmail.folders.get(path)!.validity}:${gmail.uid(path, letter)}:${path}`;
const truth = () => new Map(gmail.letters.filter((one) => !one.labels.has('\\Draft') && !one.flags.has('\\Deleted')).map((one): [string, Line] => [/^message-id: (.*)$/im.exec(one.raw.toString())![1]!, {
  place: one.area !== 'all' ? one.area : one.labels.has('\\Inbox') ? 'inbox' : one.labels.has('\\Sent') ? 'sent' : 'archive', labels: [...one.labels].filter((label) => !label.startsWith('\\')).sort().join(), unread: !one.flags.has('\\Seen'), starred: one.flags.has('\\Flagged'),
}]));
const begin = async () => { await mirror.begin(); while (await mirror.fill(50)); };
const same = async () => { await mirror.follow(); expect(sorted(mirror.view())).toEqual(sorted(truth())); };
const heard = (what: RegExp) => gmail.heard.filter((line) => what.test(line)).length;

describe('changes at Gmail', () => {
  it.each([['names something else', ''], ['only says OK', null]] as const)('are counted when the answer to ENABLE %s', async (_, enabled) => {
    gmail.enabled = enabled;
    const [a, b] = ['a', 'b'].map((id) => gmail.add(mime(id))) as [Letter, Letter];
    await begin();
    gmail.relabel(a, () => a.labels.add('Work'));
    gmail.relabel(b, () => { b.area = 'bin'; });
    await same();
    expect(heard(/CHANGEDSINCE/)).toBeGreaterThan(0);
    expect(mirror.lost).toBe(0);
  });
  it('are counted when the server does not know ENABLE', async () => {
    gmail.can = gmail.can.replace(' ENABLE', '');
    const a = gmail.add(mime('a'));
    await begin();
    gmail.relabel(a, () => a.labels.add('Work'));
    await same();
    expect(heard(/CHANGEDSINCE/)).toBeGreaterThan(0);
  });
  it.each([['does not name it', 'CONDSTORE'], ['only says OK', null]] as const)('what is gone is looked for when the answer to ENABLE %s, also at a server that announces QRESYNC', async (_, enabled) => {
    gmail.can += ' QRESYNC';
    gmail.enabled = enabled;
    const [a, b] = ['a', 'b'].map((id) => gmail.add(mime(id))) as [Letter, Letter];
    await begin();
    gmail.letters.splice(gmail.letters.indexOf(a), 1);
    gmail.relabel(a, () => {});
    gmail.relabel(b, () => b.labels.add('Work'));
    await same();
    expect(heard(/VANISHED/)).toBe(0);
  });
  it('are compared in full, with labels, at most once an hour in a folder where they are not counted', async () => {
    gmail.uncounted.add(ALL);
    const [a, b] = ['a', 'b'].map((id) => gmail.add(mime(id), { labels: ['\\Inbox', 'Räder'] })) as [Letter, Letter], draft = gmail.add(mime('draft'), { labels: ['\\Draft'] });
    const start = Date.now();
    vi.useFakeTimers({ toFake: ['Date'], now: start });
    await begin();
    gmail.relabel(a, () => a.labels.add('Work'));
    gmail.relabel(b, () => b.flags.add('\\Seen'));
    gmail.relabel(draft, () => draft.flags.add('\\Seen'));
    gmail.add(mime('c'));
    await mirror.follow();
    // Marks and new mail are seen at once.
    expect(mirror.view().get('<b@far.example>')).toEqual({ place: 'inbox', labels: 'Räder', unread: false, starred: false });
    expect(mirror.view().has('<c@far.example>')).toBe(true);
    expect(mirror.view().get('<a@far.example>')!.labels).toBe('Räder');
    expect(mirror.view().has('<draft@far.example>')).toBe(false);
    for (const [passed, lost] of [[HOUR - 1000, 0], [HOUR, 1], [HOUR + 60_000, 1], [2 * HOUR - 1000, 1], [2 * HOUR, 2]] as const) {
      vi.setSystemTime(start + passed);
      await mirror.follow();
      expect(mirror.lost, `after ${passed / 60_000} minutes`).toBe(lost);
      if (lost) await same();
    }
    // Another process goes on with the same point and the same hour.
    await provider.close();
    provider = connect();
    vi.setSystemTime(start + 3 * HOUR - 1000);
    expect((await provider.changes(mirror.state, never)).lost).toBe(false);
    // From now on they are counted: once everything is compared, and then no more.
    gmail.uncounted.clear();
    gmail.relabel(a, () => a.labels.delete('Work'));
    for (const lost of [true, false]) {
      vi.setSystemTime(Date.now() + HOUR);
      const next = await provider.changes(mirror.state, never);
      expect(next.lost).toBe(lost);
      mirror.state = next.state;
    }
  });
});

describe('the way back at Gmail', () => {
  it.each([[BIN, 'bin'], [SPAM, 'spam']] as const)('out of %s names no place when All Mail does not show the mail yet, and the next look finds it', async (_, area) => {
    const letters = ['a', 'b', 'c'].map((id) => gmail.add(mime(id), { area, labels: [] })), old = letters.map((one) => ref(area === 'bin' ? BIN : SPAM, one));
    await begin();
    let late = true;
    gmail.script = ({ name, line, tag, say }) => { if (!late || name !== 'UID SEARCH' || !line.includes('X-GM-MSGID')) return false; say('* SEARCH'); say(`${tag} OK done`); return true; };
    const began = Date.now();
    expect(await provider.apply(old, { place: 'inbox' }, never)).toEqual(old.map((one) => ({ ref: one, newRef: null, ok: true, text: null })));
    // It waits a moment for the first one, not for each.
    expect(Date.now() - began).toBeLessThan(2500);
    // The old name still leads to the mail, and still names no other place.
    expect(await provider.apply([old[0]!], { starred: true }, never)).toEqual([{ ref: old[0], newRef: null, ok: true, text: null }]);
    expect(letters[0]!.flags.has('\\Flagged')).toBe(true);
    late = false;
    await same();
    expect(await provider.apply([old[1]!], { starred: true }, never)).toEqual([{ ref: old[1], newRef: ref(ALL, letters[1]!), ok: true, text: null }]);
    await same();
  });
  it.each(['before we looked', 'before the server answered'])('names the place in All Mail when the line broke %s', async (when) => {
    const letter = gmail.add(mime('a'), { area: 'bin', labels: [] }), old = ref(BIN, letter);
    await begin();
    let cuts = 0;
    gmail.script = ({ name, line, cut }) => {
      if (cuts || (when === 'before we looked' ? name !== 'UID SEARCH' || !line.includes('X-GM-MSGID') : name !== 'UID MOVE')) return false;
      cuts++;
      if (name === 'UID MOVE') gmail.relabel(letter, () => { letter.area = 'all'; letter.labels.add('\\Inbox'); });
      cut();
      return true;
    };
    expect(await provider.apply([old], { place: 'inbox' }, never)).toEqual([{ ref: old, newRef: ref(ALL, letter), ok: true, text: null }]);
    expect(cuts).toBe(1);
    await same();
  });
  it('takes a mail out of the inbox again when it goes back to Sent', async () => {
    const letter = gmail.add(mime('a'), { labels: ['\\Sent', 'Work'] }), name = ref(ALL, letter);
    await provider.apply([name], { place: 'inbox' }, never);
    expect(letter.labels.has('\\Inbox')).toBe(true);
    expect(await provider.apply([name], { place: 'sent' }, never)).toEqual([{ ref: name, newRef: null, ok: true, text: null }]);
    expect([...letter.labels].sort()).toEqual(['Work', '\\Sent']);
  });
});

describe('folders at Gmail', () => {
  it('are special only when Gmail says so: a label called Archive is a label', async () => {
    gmail.add(mime('a'), { labels: ['Archive', 'Trash'] });
    await begin();
    await same();
    for (const label of ['Archive', 'Starred', 'Trash']) {
      expect(await provider.renameLabel(label, `${label} 2`, never)).toEqual({ ref: `${label} 2`, name: `${label} 2` });
      expect(await provider.dropLabel(`${label} 2`, never)).toEqual({ ok: true });
    }
    await same();
  });
  it('are asked for their numbers only when we show them', async () => {
    gmail.add(mime('a'));
    await begin();
    await same();
    const asked = gmail.heard.filter((line) => line.includes('STATUS'));
    expect(asked.length).toBeGreaterThan(0);
    for (const line of asked) expect(line).toMatch(/^\S+ STATUS "?\[Gmail\]\/(All Mail|Spam|Trash)"? /);
  });
});

describe('who files the copy at Gmail', () => {
  const copy = mime('s', { headers: 'X-Deft-Mail-Operation: op-s' }), mail: FrozenMail = { operation: 'op-s', draft: 'd', messageId: '<s@far.example>', from: { name: '', email: 'ana@home.example' }, to: [], wire: copy, copy, utf8: false, thread: { threadRef: null, answers: null } };
  it.each([['smtp.gmail.com', true], ['SMTP.googlemail.com', true], ['mail.example', false], ['smtp.gmail.com.example', false]])('with %s as the server for sending', async (host, files) => {
    const one = connect(host, { gmail: true, filesSent: 'yes' });
    expect(one.filesSent).toBe(files);
    expect(one.fileCopy === undefined).toBe(files);
    await one.close();
  });
  it('we do when another server sends, and name the place in All Mail', async () => {
    const one = connect('mail.example', { gmail: true });
    expect(await one.fileCopy!(mail, never)).toBe(ref(ALL, gmail.letters[0]!));
    expect(await one.fileCopy!(mail, never)).toBe(ref(ALL, gmail.letters[0]!));
    expect(gmail.letters).toHaveLength(1);
    await one.close();
  });
  it('never puts a second copy there when All Mail does not show the first one yet', async () => {
    const one = connect('mail.example', { gmail: true });
    gmail.script = ({ name, line, tag, say }) => { if (name !== 'UID SEARCH' || !line.includes('X-GM-MSGID')) return false; say('* SEARCH'); say(`${tag} OK done`); return true; };
    await expect(one.fileCopy!(mail, never)).rejects.toMatchObject({ code: 'not-shown' });
    gmail.script = null;
    expect(await one.fileCopy!(mail, never)).toBe(ref(ALL, gmail.letters[0]!));
    expect(gmail.letters).toHaveLength(1);
    await one.close();
  });
});
