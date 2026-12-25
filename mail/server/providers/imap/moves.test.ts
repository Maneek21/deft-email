/** Moves whose end nobody heard, while other programs change the folders. No mail is taken away that is not surely there twice, and what is there twice because of us goes. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SlowDown } from '../provider.ts';
import { ImapProvider } from './provider.ts';
import { fakeImap, type FakeImap, type Heard, type Letter } from './test/fake-imap.ts';
import { mime } from './test/other.ts';
import { HOST, testNet } from './test/rig.ts';
import { Moves } from './write.ts';

const never = new AbortController().signal, MINUTE = 60_000;
let server: FakeImap, provider: ImapProvider;
const plain = async (less: string[] = []) => {
  server = await fakeImap(['Work', 'Archive']);
  server.can = server.can.split(' ').filter((one) => ![...less, 'X-GM-EXT-1'].includes(one)).join(' ');
  provider = new ImapProvider({ email: 'ana@home.example', name: 'Ana', user: 'ana@home.example', password: 'x', net: testNet(), times: { recheck: 0 }, imap: { host: HOST, port: server.port, tls: 'tls' }, smtp: { host: HOST, port: 1, tls: 'tls' } });
};
afterEach(async () => { vi.useRealTimers(); await provider.close(); await server.close(); });
const ref = (path: string, letter: Letter) => `${server.folders.get(path)!.validity}:${server.uid(path, letter)}:${path}`;
const takeAway = (letter: Letter) => { server.letters.splice(server.letters.indexOf(letter), 1); server.relabel(letter, () => {}); };
const copyTo = (path: string, letter: Letter) => server.add(letter.raw, { labels: [path], flags: [...letter.flags].filter((flag) => flag !== '\\Deleted'), at: letter.at });
/** What a person sees in a folder: the words of each mail. */
const words = (path: string) => [...server.folders.get(path)?.uids.values() ?? []].filter((one) => !one.flags.has('\\Deleted')).map((one) => one.raw.toString().split('\r\n\r\n')[1]!.trim()).sort();
const letter = (id: string, body: string, labels = ['\\Inbox'], at = new Date('2026-03-01T10:00:00Z')) => server.add(mime(id, { body }), { labels, at });
/** Another program deletes a folder and makes a new one with the same name and other mail in it. `validity`: the number of the new one. Many servers count it from the time, some give every folder the same. */
const anew = (path: string, validity: number, ids: string[]) => { for (const one of [...server.folders.get(path)!.uids.values()]) takeAway(one); server.folders.set(path, { validity, next: 1, uids: new Map() }); for (const id of ids) letter(id, id, [path]); };
const work = (refs: string[]) => provider.apply(refs, { addLabels: ['Work'] }, never);
/** The words of the mail that this ref in Work leads to. */
const at = (one: string | null) => server.folders.get('Work')!.uids.get(Number(one!.split(':')[1]))!.raw.toString().split('\r\n\r\n')[1]!.trim();

describe('copies that go again', () => {
  it.each([['another number', 9000], ['the same number', null]] as const)('stay when the new place was made anew meanwhile, with %s: the numbers in it are other mail', async (_, number) => {
    await plain(['MOVE']);
    const old = ref('INBOX', letter('a', 'a')), { validity } = server.folders.get('Work')!;
    // The server does not let the old one go. Before the copy is taken away another program is at the folder.
    let open = '', once = true;
    server.script = ({ name, line, tag, say }) => { if (/^(SELECT|EXAMINE)$/.test(name)) open = line; if (name !== 'UID STORE' || !open.includes('INBOX')) return false; if (once) anew('Work', number ?? validity, ['x', 'y']); once = false; say(`${tag} NO [NOPERM] Permission denied`); return true; };
    expect(await work([old])).toMatchObject([{ ok: false, text: expect.stringContaining('Permission denied') }]);
    expect([words('INBOX'), words('Work')]).toEqual([['a'], ['x', 'y']]);
  });
  it('stay when the folder was made anew between the look at the second copy and its end', async () => {
    await plain();
    const a = letter('a', 'a'), old = ref('INBOX', a);
    let tries = 0;
    server.script = ({ name, cut }) => { if (name !== 'UID MOVE' || tries++) return false; cut(); return true; };
    expect(await work([old])).toMatchObject([{ ok: true }]);
    copyTo('Work', a);
    let looked = false;
    server.script = ({ name, line }) => { if (looked && name === 'SELECT' && line.includes('Work')) { looked = false; anew('Work', 9000, ['x', 'y', 'z']); } looked ||= name === 'EXAMINE' && line.includes('Work'); return false; };
    await provider.changes(null, never);
    expect(words('Work')).toEqual(['x', 'y', 'z']);
  });
  it.each([['at the look', 'UID SEARCH'], ['at the end', 'UID STORE']])('are taken away by the next look when the line broke %s', async (_, command) => {
    await plain();
    const a = letter('a', 'a'), old = ref('INBOX', a);
    let tries = 0;
    server.script = ({ name, cut }) => { if (name !== 'UID MOVE' || tries++) return false; cut(); return true; };
    expect(await work([old])).toMatchObject([{ ok: true }]);
    const { state } = await provider.changes(null, never);
    copyTo('Work', a);
    // The line breaks as often as it is tried, on the new one too.
    server.script = ({ name, cut }) => { if (name !== command) return false; cut(); return true; };
    await expect(provider.changes(state, never)).rejects.toMatchObject({ code: 'line' });
    server.script = null;
    await provider.changes(state, never);
    expect(words('Work')).toEqual(['a']);
  });
  it('are taken away by a later look when the folder did not open for a moment', async () => {
    await plain();
    const a = letter('a', 'a'), old = ref('INBOX', a);
    let tries = 0;
    server.script = ({ name, cut }) => { if (name !== 'UID MOVE' || tries++) return false; cut(); return true; };
    expect(await work([old])).toMatchObject([{ ok: true }]);
    const { state } = await provider.changes(null, never);
    copyTo('Work', a);
    server.script = ({ name, line, tag, say }) => { if (!/^(SELECT|EXAMINE)$/.test(name) || !line.includes('Work')) return false; say(`${tag} NO Mailbox was deleted under us (0.001 + 0.000 secs).`); return true; };
    await provider.changes(state, never);
    server.script = null;
    await provider.changes(state, never);
    expect(words('Work')).toEqual(['a']);
  });
});

describe('what is not sure', () => {
  it('two mails that say the very same are both there after the line broke while the copy of the one that must stay went again', async () => {
    await plain(['MOVE']);
    const [a, b] = [letter('same', 'one'), letter('same', 'one')] as [Letter, Letter], refs = [a, b].map((one) => ref('INBOX', one)), stays = String(server.uid('INBOX', b));
    let open = '', cuts = 0;
    server.script = ({ name, line, words: said, tag, say, cut }) => {
      if (/^(SELECT|EXAMINE)$/.test(name)) open = line;
      if (name === 'UID STORE' && open.includes('INBOX') && String(said[0]) !== String(server.uid('INBOX', a)) && !cuts) { say(`${tag} NO [NOPERM] Permission denied`); return true; }
      if (name !== 'UID EXPUNGE' || !open.includes('Work') || cuts++) return false;
      for (const one of [...server.folders.get('Work')!.uids.values()].filter((one) => one.flags.has('\\Deleted'))) takeAway(one);
      cut();
      return true;
    };
    expect((await work(refs)).map((one) => one.ok)).toEqual([true, true]);
    expect([stays, cuts > 0, words('INBOX'), words('Work')]).toEqual(['2', true, [], ['one', 'one']]);
  });
  it('a mail of which the server gave no head does not make another one, that is nothing like it, be there twice', async () => {
    await plain(['MOVE', 'UIDPLUS']);
    const a = letter('a', 'a', undefined, new Date('2026-02-01T10:00:00Z')), b = letter('b', 'b'), old = ref('INBOX', b);
    server.sick = (one, what) => (one === a && /HEADER/.test(what) ? 'no' : null);
    await work([ref('INBOX', a)]);
    let cuts = 0;
    server.script = ({ name, cut }) => { if (name !== 'UID COPY' || cuts++) return false; copyTo('Work', b); cut(); return true; };
    expect(await work([old])).toMatchObject([{ ok: true }]);
    expect([words('INBOX'), words('Work')]).toEqual([[], ['a', 'b']]);
  });
  it('a mail that the server copies late, after it was told twice and a copy went again, is found when it is asked for once more', async () => {
    await plain(['MOVE']);
    const a = letter('a', 'a'), old = ref('INBOX', a);
    let open = '', copies = 0, no = true;
    server.script = ({ name, line, tag, say, cut }) => {
      if (/^(SELECT|EXAMINE)$/.test(name)) open = line;
      if (name === 'UID COPY' && !copies++) { cut(); return true; }
      if (name !== 'UID STORE' || !open.includes('INBOX') || !no) return false;
      say(`${tag} NO [NOPERM] Permission denied`);
      return true;
    };
    expect(await work([old])).toMatchObject([{ ok: false }]);
    expect([copies > 1, words('INBOX'), words('Work')]).toEqual([true, ['a'], []]);
    copyTo('Work', a);
    no = false;
    expect(await work([old])).toMatchObject([{ ok: true }]);
    const { state } = await provider.changes(null, never);
    await provider.changes(state, never);
    expect([words('INBOX'), words('Work')]).toEqual([[], ['a']]);
  });
  it('no second copy goes while a mail of which the server did not say what it is comes to the same folder, or has come there since somebody looked', () => {
    const moves = new Moves(), mark = { path: 'Work', validity: '7', from: 1, print: '<a>|5|9', looks: { id: '<a>', at: 5, size: 9 } }, unknown = { ...mark, print: '', looks: { id: undefined, at: 0, size: undefined } };
    for (let i = 0; i < 2; i++) moves.begin('1:1:INBOX', mark);
    moves.done('1:1:INBOX', '7:1:Work');
    const seen = moves.late();
    expect(seen).toHaveLength(1);
    // One without a Message-ID is another mail for sure, and so is one that goes elsewhere.
    moves.begin('1:2:INBOX', { ...unknown, looks: { ...unknown.looks, id: null } });
    moves.begin('1:3:INBOX', { ...unknown, path: 'Archive' });
    expect(moves.late()).toEqual(seen);
    moves.begin('8:1:Archive', unknown);
    expect(moves.late()).toEqual([]);
    moves.done('8:1:Archive', '7:2:Work');
    expect([moves.late(), [...moves.places([{ ...mark, tries: 1, at: 0 }])]]).toEqual([seen, ['7:1:Work', '7:2:Work']]);
  });
});

describe('a server without MOVE that says no to the copy', () => {
  it.each([['names the numbers of copies', ['MOVE']], ['names none', ['MOVE', 'UIDPLUS']]] as const)('of two mails that are alike, takes the first one alone, and breaks the line at the second: each is there once (it %s)', async (_, less) => {
    await plain([...less]);
    const refs = [letter('same', 'one'), letter('same', 'two')].map((one) => ref('INBOX', one));
    let copies = 0;
    server.script = ({ name, tag, say, cut }) => { if (name !== 'UID COPY') return false; copies++; if (copies === 1) { say(`${tag} NO [CANNOT] no`); return true; } if (copies === 3) { cut(); return true; } return false; };
    const answers = await work(refs);
    expect(answers.map((one) => [one.ok, at(one.newRef)])).toEqual([[true, 'one'], [true, 'two']]);
    const { state } = await provider.changes(null, never);
    await provider.changes(state, never);
    expect([words('INBOX'), words('Work')]).toEqual([[], ['one', 'two']]);
  });
  it('and names no numbers: when the second of two mails that are alike must stay, its own copy goes again, whichever the server made first', async () => {
    await plain(['MOVE', 'UIDPLUS']);
    const [a, b] = [letter('same', 'one'), letter('same', 'two')], refs = [a, b].map((one) => ref('INBOX', one));
    let open = '';
    server.script = ({ name, line, words: said, tag, say }) => {
      if (/^(SELECT|EXAMINE)$/.test(name)) open = line;
      if (name === 'UID COPY') { for (const [uid, one] of [['2', b], ['1', a]] as const) if (String(said[0]).includes(uid)) copyTo('Work', one); say(`${tag} OK done`); return true; }
      if (name !== 'UID STORE' || !open.includes('INBOX') || !/2/.test(String(said[0]))) return false;
      say(`${tag} NO [NOPERM] Permission denied`);
      return true;
    };
    expect((await work(refs)).map((one) => one.ok)).toEqual([true, false]);
    expect([words('INBOX'), words('Work')]).toEqual([['two'], ['one']]);
  });
  it.each([['still says no', false], ['lets it go now', true]])('and takes back the copy of one that must stay: a mail that is alike and that somebody else puts there after that is not taken for it when the server %s', async (_, ok) => {
    await plain(['MOVE', 'UIDPLUS']);
    const old = ref('INBOX', letter('same', 'two'));
    let open = '', no = true;
    server.script = ({ name, line, tag, say }) => { if (/^(SELECT|EXAMINE)$/.test(name)) open = line; if (name !== 'UID STORE' || !open.includes('INBOX') || !no) return false; say(`${tag} NO [NOPERM] Permission denied`); return true; };
    expect(await work([old])).toMatchObject([{ ok: false }]);
    expect([words('INBOX'), words('Work')]).toEqual([['two'], []]);
    letter('same', 'one', ['Work']);
    no = !ok;
    expect(await work([old])).toMatchObject([{ ok }]);
    expect([words('INBOX'), words('Work')]).toEqual(ok ? [[], ['one', 'two']] : [['two'], ['one']]);
  });
  it('and names no numbers: two mails that are alike are there once each, also when the words of one could not be read for a while', async () => {
    await plain(['MOVE', 'UIDPLUS']);
    const [a, b] = [letter('same', 'one'), letter('same', 'two')], refs = [a, b].map((one) => ref('INBOX', one));
    let once = true;
    server.script = ({ name, cut }) => { if (name !== 'UID STORE' || !once) return false; once = false; server.sick = (one, what) => (one === b && /BODY\.PEEK\[\]/.test(what) ? 'no' : null); cut(); return true; };
    expect((await work(refs)).map((one) => one.ok)).toEqual([true, true]);
    server.sick = null;
    const { state } = await provider.changes(null, never);
    await provider.changes(state, never);
    expect([once, words('INBOX'), words('Work')]).toEqual([false, [], ['one', 'two']]);
  });
  it.each([['another number', 9000], ['the same number', null]] as const)('because the folder was made anew right then, with %s: nothing is taken out of the new one', async (_, number) => {
    await plain(['MOVE']);
    const old = ref('Work', letter('a', 'a', ['Work'])), { validity } = server.folders.get('Work')!;
    let once = true;
    server.script = ({ name, tag, say }) => { if (name !== 'UID COPY' || !once) return false; once = false; anew('Work', number ?? validity, ['x']); say(`${tag} NO [CANNOT] no`); return true; };
    await provider.apply([old], { place: 'archive', removeLabels: ['Work'] }, never);
    expect([once, words('Work'), words('Archive')]).toEqual([false, ['x'], []]);
  });
});

describe.each([['UID MOVE', []], ['UID COPY', ['MOVE']]] as const)('a line that is cut inside %s', (command, less) => {
  const cutOnce = (before: () => void, then: (heard: Heard) => boolean | void = () => false) => { let once = true; server.script = (heard) => { if (heard.name !== command || !once) return then(heard); once = false; before(); heard.cut(); return true; }; };

  it('takes nothing out of another folder that got the name and the number of the old one right before the old mail goes', async () => {
    await plain([...less]);
    const a = letter('a', 'a', ['Work']), old = ref('Work', a), { validity } = server.folders.get('Work')!;
    let looked = 0;
    // The copy is found in Archive. Then another program makes a new folder in the old place, and the server numbers it like the one before.
    cutOnce(() => { copyTo('Archive', a); }, ({ name, line }) => {
      if (looked === 1 && name === 'SELECT' && line.includes('Work')) { looked = 2; anew('Work', validity, ['x']); }
      if (!looked && name === 'EXAMINE' && line.includes('Archive')) looked = 1;
      return false;
    });
    expect(await provider.apply([old], { place: 'archive', removeLabels: ['Work'] }, never)).toMatchObject([{ ok: true, newRef: expect.stringMatching(/:Archive$/) }]);
    expect([looked, words('Work'), words('Archive')]).toEqual([2, ['x'], ['a']]);
  });

  /** The same Message-ID, time and size, and other words. A list or a printer that sends the same thing again and again makes them. */
  const twins = async () => { await plain([...less]); const [a, b] = [letter('same', 'one'), letter('same', 'two')] as [Letter, Letter]; return { a, b, refs: [a, b].map((one) => ref('INBOX', one)) }; };
  it.each([['only the first one was copied', ['a'], []], ['only the second one was copied', ['b'], []], ['only the first one was moved', ['a'], ['a']], ['only the second one was moved', ['b'], ['b']], ['both were copied', ['a', 'b'], []], ['both were moved', ['a', 'b'], ['a', 'b']], ['nothing was done', [], []]] as const)('has two mails that are alike in everything but their words once each: %s', async (_, copied, gone) => {
    const { a, b, refs } = await twins(), all = { a, b };
    cutOnce(() => { for (const one of copied) copyTo('Work', all[one]); for (const one of gone) takeAway(all[one]); });
    expect((await work(refs)).map((one) => one.ok)).toEqual([true, true]);
    const { state } = await provider.changes(null, never);
    await provider.changes(state, never);
    expect([words('INBOX'), words('Work')]).toEqual([[], ['one', 'two']]);
  });

  it('keeps the second of two mails that are alike in everything but their words, when the server takes only the first one', async () => {
    const { a, refs } = await twins(), first = String(server.uid('INBOX', a));
    server.script = ({ name, words: said, tag, say }) => { if (name !== command || String(said[0]) === first) return false; say(`${tag} NO [CANNOT] no`); return true; };
    expect((await work(refs)).map((one) => one.ok)).toEqual([true, false]);
    const { state } = await provider.changes(null, never);
    await provider.changes(state, never);
    expect([words('INBOX'), words('Work')]).toEqual([['two'], ['one']]);
  });
  it('keeps the second one also when half an hour lies between the first one and the no to the second', async () => {
    const { a, refs } = await twins();
    vi.useFakeTimers({ toFake: ['Date'] });
    let told = 0;
    server.script = ({ name, tag, say, cut }) => {
      if (name !== command) return false;
      told++;
      // All of it is refused, then the first one is taken and the line breaks, and the second one is refused for good.
      if (told === 2) { copyTo('Work', a); if (command === 'UID MOVE') takeAway(a); server.login = 'NO [LIMIT] Too many sign-ins, try again later'; cut(); } else say(`${tag} NO [CANNOT] no`);
      return true;
    };
    await expect(work(refs)).rejects.toBeInstanceOf(SlowDown);
    vi.setSystemTime(Date.now() + 31 * MINUTE);
    server.login = null;
    expect((await work(refs)).map((one) => one.ok)).toEqual([true, false]);
    expect([words('INBOX'), words('Work')]).toEqual([['two'], ['one']]);
    // A day after the first one it is asked for once more.
    vi.setSystemTime(Date.now() + (24 * 60 - 26) * MINUTE);
    expect((await work(refs.slice(1))).map((one) => one.ok)).toEqual([false]);
    expect([words('INBOX'), words('Work')]).toEqual([['two'], ['one']]);
  });
  it('keeps both of two mails that say the very same when a third one that is alike can not be read for a while', async () => {
    await plain([...less]);
    const all = ['one', 'one', 'two'].map((text) => letter('same', text)), [a, , c] = all as [Letter, Letter, Letter], refs = all.map((one) => ref('INBOX', one));
    cutOnce(() => { copyTo('Work', a); takeAway(a); copyTo('Work', c); server.sick = (one, what) => (one === c && /BODY\.PEEK\[\]/.test(what) ? 'no' : null); });
    await work(refs);
    server.sick = null;
    expect([...words('INBOX'), ...words('Work')].filter((text) => text === 'one').length).toBeGreaterThan(1);
  });
  it('takes nothing for the copy of a mail that says something else, also when the server could not say what the other one is', async () => {
    const { a, refs } = await twins();
    server.sick = (one, what) => (one === a && /HEADER/.test(what) ? 'no' : null);
    cutOnce(() => { copyTo('Work', a); if (command === 'UID MOVE') takeAway(a); server.sick = null; });
    expect((await work(refs))[1]).toMatchObject({ ok: true });
    expect([words('INBOX'), [...new Set(words('Work'))]]).toEqual([[], ['one', 'two']]);
  });
  it('has both of two mails that say the very same, also when the server could not say what the first one is', async () => {
    await plain([...less]);
    const [a, b] = [letter('same', 'one'), letter('same', 'one')] as [Letter, Letter], refs = [a, b].map((one) => ref('INBOX', one));
    server.sick = (one, what) => (one === a && /HEADER/.test(what) ? 'no' : null);
    cutOnce(() => { copyTo('Work', a); takeAway(a); server.sick = null; });
    expect((await work(refs))[1]).toMatchObject({ ok: true });
    expect([words('INBOX'), words('Work')]).toEqual([[], ['one', 'one']]);
  });
  it('never takes the new folder for the old one, also when both have the same number and the old one was made anew', async () => {
    await plain([...less]);
    for (const path of ['Work', 'Archive']) server.folders.set(path, { validity: 77, next: 1, uids: new Map() });
    const a = letter('a', 'a', ['Work']), old = ref('Work', a);
    cutOnce(() => { copyTo('Archive', a); anew('Work', 9000, []); });
    await provider.apply([old], { place: 'archive', removeLabels: ['Work'] }, never);
    const { state } = await provider.changes(null, never);
    await provider.changes(state, never);
    expect([words('Work'), words('Archive')]).toEqual([[], ['a']]);
  });
  it('knows its move again after the longest pause a server can ask for', async () => {
    await plain([...less]);
    const a = letter('a', 'a'), old = ref('INBOX', a);
    vi.useFakeTimers({ toFake: ['Date'] });
    cutOnce(() => { copyTo('Work', a); server.login = 'NO [LIMIT] Too many sign-ins, try again later'; });
    await expect(work([old])).rejects.toBeInstanceOf(SlowDown);
    vi.setSystemTime(Date.now() + 31 * MINUTE);
    server.login = null;
    expect(await work([old])).toMatchObject([{ ok: true, newRef: ref('Work', server.letters.at(-1)!) }]);
    expect([words('INBOX'), words('Work')]).toEqual([[], ['a']]);
  });
  /** The line is cut before the server has done anything we can see, so it is told once more. It does the first one late. */
  const late = async () => {
    await plain([...less]);
    const a = letter('a', 'a'), old = ref('INBOX', a);
    cutOnce(() => {});
    const [moved] = await work([old]);
    expect(moved).toMatchObject({ ok: true });
    return { a, old, moved: moved!.newRef! };
  };
  it.each([['before we move it on', true], ['after we moved it on', false]])('has a mail once that we move on to another folder ourselves, when the server makes its second copy late, %s', async (_, before) => {
    const { a, old } = await late();
    if (before) copyTo('Work', a);
    // Both the very first name of the mail and its new one lead to it.
    expect(await provider.apply([old], { place: 'bin' }, never)).toMatchObject([{ ok: true }]);
    if (!before) copyTo('Work', a);
    const { state } = await provider.changes(null, never);
    await provider.changes(state, never);
    expect([words('INBOX'), words('Work'), words('[Gmail]/Trash')]).toEqual([[], [], ['a']]);
  });
  it.each([['the server names no number for it', true], ['it is known by its number', false]])('keeps the only copy of a mail that went on and came back to the same folder, when %s', async (_, unnamed) => {
    const { old } = await late();
    expect(await provider.apply([old], { place: 'bin' }, never)).toMatchObject([{ ok: true }]);
    // What makes it that mail can not be read any more: each line breaks at it, as on a bad line.
    if (unnamed) server.sick = (_one, what) => (/BODY/.test(what) ? 'silent' : null);
    expect(await work([old])).toMatchObject([{ ok: true }]);
    server.sick = null;
    for (let i = 0; i < 3; i++) await provider.changes(null, never);
    expect([words('INBOX'), words('Work'), words('[Gmail]/Trash')]).toEqual([[], ['a'], []]);
  });
  it('knows a mail again after a cut line also when lines broke before while its head was asked for', async () => {
    await plain([...less]);
    const a = letter('a', 'a'), old = ref('INBOX', a);
    letter('b', 'b');
    let breaks = 0;
    // The line breaks twice while the mail is looked at, and once more after the server has moved it.
    cutOnce(() => { copyTo('Work', a); takeAway(a); }, ({ name, line, cut }) => { if (name !== 'UID FETCH' || !/BODY\.PEEK\[HEADER/.test(line) || breaks === 2) return false; breaks++; cut(); return true; });
    const [answer] = await work([old]);
    expect([breaks, answer, words('INBOX'), words('Work')]).toEqual([2, { ref: old, newRef: ref('Work', server.letters.at(-1)!), ok: true, text: null }, ['b'], ['a']]);
  });
  it('leaves a mail that another program puts beside it and that is alike in everything but its words', async () => {
    const { a } = await late();
    letter('a', 'b', ['Work']);
    await provider.changes(null, never);
    expect(words('Work')).toEqual(['a', 'b']);
    // The late copy goes all the same.
    copyTo('Work', a);
    await provider.changes(null, never);
    expect(words('Work')).toEqual(['a', 'b']);
  });
  it.each([['its Message-ID', /HEADER/], ['its time', /INTERNALDATE/], ['its size', /SIZE/]])('has both of two mails that say the very same when the server does not say %s of the one that it moves', async (_, part) => {
    await plain([...less]);
    const [a, b] = [letter('same', 'one'), letter('same', 'one')] as [Letter, Letter], refs = [a, b].map((one) => ref('INBOX', one)), first = String(server.uid('INBOX', a));
    server.sick = (one, what) => (one === b && part.test(what) ? 'no' : null);
    let no = true;
    // The line breaks once before anything is done. So the server was told more than once, and the first one is looked for when it is asked for again.
    cutOnce(() => {}, ({ name, words: said, tag, say }) => { if (name !== command || !no || String(said[0]) === String(Number(first) + 1)) return false; say(`${tag} NO [CANNOT] no`); return true; });
    expect((await work(refs)).map((one) => one.ok)).toEqual([false, true]);
    server.sick = null; no = false;
    expect((await work(refs.slice(0, 1))).map((one) => one.ok)).toEqual([true]);
    const { state } = await provider.changes(null, never);
    await provider.changes(state, never);
    expect([words('INBOX'), words('Work')]).toEqual([[], ['one', 'one']]);
  });
  it.each([['has no Message-ID', null], ['has a size that the server never says', /SIZE/], ['has a head that the server never gives', /HEADER/]])('has a mail once that %s, when the line breaks after its copy was made', async (_, part) => {
    await plain([...less]);
    const raw = (id: string) => Buffer.from(mime(id, { body: id }).toString().replace(/^Message-ID:.*\r\n/im, (head) => (part ? head : ''))), [a, b] = ['a', 'b'].map((id) => server.add(raw(id), { labels: ['\\Inbox'], at: new Date('2026-03-01T10:00:00Z') })) as [Letter, Letter];
    server.sick = (one, what) => (one.raw.equals(a.raw) && part?.test(what) ? 'no' : null);
    cutOnce(() => { copyTo('Work', a); });
    expect((await work([a, b].map((one) => ref('INBOX', one)))).map((one) => one.ok)).toEqual([true, true]);
    server.sick = null;
    expect([words('INBOX'), words('Work')]).toEqual([[], ['a', 'b']]);
  });
  it('has both of two mails without a Message-ID that say the very same, when only one of them was moved', async () => {
    await plain([...less]);
    const raw = Buffer.from(mime('a', { body: 'one' }).toString().replace(/^Message-ID:.*\r\n/im, '')), [a, b] = [1, 2].map(() => server.add(raw, { labels: ['\\Inbox'], at: new Date('2026-03-01T10:00:00Z') })) as [Letter, Letter];
    cutOnce(() => { copyTo('Work', a); takeAway(a); });
    expect((await work([a, b].map((one) => ref('INBOX', one))))[1]).toMatchObject({ ok: true });
    expect([words('INBOX'), words('Work')]).toEqual([[], ['one', 'one']]);
  });
  it.each([['later', false], ['in the same breath', true]])('does not take a mail that says the very same for a second copy, when the server could not say what it is and it goes there %s', async (_, together) => {
    await plain([...less]);
    const [b, a] = [letter('same', 'one'), letter('same', 'one')] as [Letter, Letter], [of, to] = [a, b].map((one) => ref('INBOX', one)) as [string, string];
    server.sick = (one, what) => (one === b && /HEADER/.test(what) ? 'no' : null);
    cutOnce(() => {});
    if (together) await work([to, of]); else { await work([of]); await work([to]); }
    server.sick = null;
    const { state } = await provider.changes(null, never);
    await provider.changes(state, never);
    expect([words('INBOX'), words('Work')]).toEqual([[], ['one', 'one']]);
  });
  it('leaves the second copy when nobody can find the first one any more: it is the only one then', async () => {
    const { a, old } = await late();
    copyTo('Work', a);
    expect(await provider.apply([old], { place: 'bin' }, never)).toMatchObject([{ ok: true }]);
    takeAway([...server.folders.get('[Gmail]/Trash')!.uids.values()][0]!);
    await provider.changes(null, never);
    expect([words('Work'), words('[Gmail]/Trash')]).toEqual([['a'], []]);
  });
  it('takes no equal mail for a second copy of its own when that long time is over', async () => {
    await plain([...less]);
    const a = letter('a', 'a'), old = ref('INBOX', a);
    vi.useFakeTimers({ toFake: ['Date'] });
    cutOnce(() => {});
    expect(await work([old])).toMatchObject([{ ok: true }]);
    vi.setSystemTime(Date.now() + 11 * MINUTE);
    copyTo('Work', a);
    await provider.changes(null, never);
    expect(words('Work')).toEqual(['a', 'a']);
  });
});
