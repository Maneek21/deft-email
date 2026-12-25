/** What a server did while the line was cut, or while somebody else was in the same folder. Whatever the order, no mail is lost, none is there twice because of us, and "it was not done" is said only when it was not done. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ImapProvider } from './provider.ts';
import { fakeImap, type FakeImap, type Heard, type Letter } from './test/fake-imap.ts';
import { mime, Mirror } from './test/other.ts';
import { HOST, testNet } from './test/rig.ts';

const never = new AbortController().signal, GONE = 'This message is no longer there.', SOME_GONE = '[EXPUNGEISSUED] Some of the requested messages no longer exist (0.001 + 0.000 secs).';
let server: FakeImap, provider: ImapProvider;
/** A plain server, without these abilities. */
const plain = async (less: string[] = []) => {
  server = await fakeImap(['Work', 'Archive']);
  server.can = server.can.split(' ').filter((one) => ![...less, 'X-GM-EXT-1'].includes(one)).join(' ');
  provider = connect();
};
const connect = () => new ImapProvider({ email: 'ana@home.example', name: 'Ana', user: 'ana@home.example', password: 'x', net: testNet(), times: { recheck: 0 }, imap: { host: HOST, port: server.port, tls: 'tls' }, smtp: { host: HOST, port: 1, tls: 'tls' } });
afterEach(async () => { await provider.close(); await server.close(); });
const ref = (path: string, letter: Letter) => `${server.folders.get(path)!.validity}:${server.uid(path, letter)}:${path}`;
/** Somebody else takes it away. */
const takeAway = (letter: Letter) => { server.letters.splice(server.letters.indexOf(letter), 1); server.relabel(letter, () => {}); };
const subjects = (path: string) => [...server.folders.get(path)!.uids.values()].map((one) => /Subject: Letter (.*)/.exec(one.raw.toString())![1]!.trim()).sort();
const heard = (what: RegExp) => server.heard.filter((line) => what.test(line));

/** A second copy of a mail in another folder, as a server makes it from the mail as it was. */
const copyTo = (path: string, letter: Letter) => server.add(letter.raw, { labels: [path], flags: [...letter.flags].filter((flag) => flag !== '\\Deleted'), at: letter.at });

describe.each([['UID MOVE', []], ['UID COPY', ['MOVE']]] as const)('a line that is cut inside %s', (command, less) => {
  let a: Letter, old: string, tries: number;
  const begin = async (at: (heard: Heard, tries: number) => boolean | void) => {
    await plain([...less]);
    server.add(mime('other'), { labels: ['Work'] });
    a = server.add(mime('a'));
    old = ref('INBOX', a);
    tries = 0;
    server.script = (heard) => { if (heard.name === command) tries++; return at(heard, tries); };
  };
  const move = () => provider.apply([old], { addLabels: ['Work'] }, never), work = () => ref('Work', [...server.folders.get('Work')!.uids.values()].at(-1)!);

  it('after the copy was made and before the old one went: the old one goes, and nothing is moved again', async () => {
    await begin(({ name, cut }) => { if (name !== command) return false; copyTo('Work', a); cut(); return true; });
    expect(await move()).toEqual([{ ref: old, newRef: work(), ok: true, text: null }]);
    expect([subjects('INBOX'), subjects('Work'), tries]).toEqual([[], ['a', 'other'], 1]);
  });
  // After the cut it looks at the old place and at the new one. Then it opens the old place again to go on, and asks for the numbers of the new one right before it moves.
  it.each([['before', /^SELECT$/], ['after', /^STATUS$/]])('and the server ends its work right %s the mail was looked at: nobody hears that it is gone', async (_, moment) => {
    let looked = false, done = false;
    await begin(({ name, line, cut }) => {
      if (name === command && tries === 1) { cut(); return true; }
      if (looked && !done && moment.test(name)) { done = true; copyTo('Work', a); takeAway(a); }
      looked ||= tries === 1 && name === 'EXAMINE' && line.includes('Work');
      return false;
    });
    expect(await move()).toEqual([{ ref: old, newRef: work(), ok: true, text: null }]);
    expect(done).toBe(true);
    expect([subjects('INBOX'), subjects('Work')]).toEqual([[], ['a', 'other']]);
  });
  it('and the server does it once more after it was asked again: the second copy goes with the next look, before anybody sees it', async () => {
    await begin(({ name, cut }) => { if (name !== command || tries > 1) return false; cut(); return true; });
    const mirror = new Mirror(provider);
    await mirror.begin();
    while (await mirror.fill(10));
    const [answer] = await move();
    expect(answer).toEqual({ ref: old, newRef: work(), ok: true, text: null });
    await mirror.follow();
    copyTo('Work', a);
    // An equal mail that somebody put there before, and another one that comes now, have nothing to do with it.
    server.add(mime('new'), { labels: ['Work'] });
    expect(subjects('Work')).toEqual(['a', 'a', 'new', 'other']);
    await mirror.follow();
    expect(subjects('Work')).toEqual(['a', 'new', 'other']);
    expect(server.uid('Work', server.letters.find((one) => ref('Work', one) === answer!.newRef)!)).toBeDefined();
    expect([...mirror.view().keys()].sort()).toEqual(['<a@far.example>', '<new@far.example>', '<other@far.example>']);
    // One try can leave one copy behind. Whoever puts an equal mail there after that wants it there.
    copyTo('Work', a);
    await mirror.follow();
    expect(subjects('Work')).toEqual(['a', 'a', 'new', 'other']);
  });
  it('and somebody takes the mail away and brings it back: it is the only one and stays', async () => {
    await begin(({ name, cut }) => { if (name !== command || tries > 1) return false; cut(); return true; });
    expect((await move())[0]!.ok).toBe(true);
    const [first] = [...server.folders.get('Work')!.uids.values()].slice(-1);
    server.relabel(first!, () => { first!.labels = new Set(['Archive']); });
    await provider.changes(null, never);
    server.relabel(first!, () => { first!.labels = new Set(['Work']); });
    await provider.changes(null, never);
    expect([subjects('Work'), subjects('Archive')]).toEqual([['a', 'other'], []]);
  });
  it('and a mail without a Message-ID is never taken for another one, whatever else is the same', async () => {
    let other: Letter;
    await begin(({ name, cut }) => { if (name !== command || tries > 1) return false; copyTo('Work', other); cut(); return true; });
    const bare = (id: string) => server.add(Buffer.from(mime(id).toString().replace(/^Message-ID:.*\r\n/m, '')), { labels: [id === 'c' ? 'Archive' : '\\Inbox'], at: a.at }), b = bare('b');
    other = bare('c');
    const [answer] = await provider.apply([ref('INBOX', b)], { addLabels: ['Work'] }, never);
    await provider.changes(null, never);
    expect(answer).toMatchObject({ ok: true });
    expect([subjects('INBOX'), subjects('Work')]).toEqual([['a'], ['b', 'c', 'other']]);
  });
  it('and an equal mail that we put there too stays: both were there before', async () => {
    await begin(({ name, cut }) => { if (name !== command || tries > 1) return false; cut(); return true; });
    const twin = copyTo('Archive', a), theirs = ref('Archive', twin);
    expect((await move())[0]!.ok).toBe(true);
    expect((await provider.apply([theirs], { addLabels: ['Work'] }, never))[0]!.ok).toBe(true);
    await provider.changes(null, never);
    expect(subjects('Work')).toEqual(['a', 'a', 'other']);
  });
});

describe.each([['UID MOVE', []], ['UID COPY', ['MOVE']]] as const)('a server that is told where to put mail with %s', (command, less) => {
  it('is asked once more for the rest when it did nothing because one of them had just gone', async () => {
    await plain([...less]);
    const [a, b, c] = ['a', 'b', 'c'].map((id) => server.add(mime(id))) as [Letter, Letter, Letter], refs = [a, b, c].map((one) => ref('INBOX', one));
    let once = true;
    server.script = ({ name, tag, say }: Heard) => { if (name !== command || !once) return false; once = false; takeAway(b); say(`${tag} NO ${SOME_GONE}`); return true; };
    const answers = await provider.apply(refs, { addLabels: ['Work'] }, never);
    expect(answers.map(({ ok, text }) => [ok, text])).toEqual([[true, null], [false, GONE], [true, null]]);
    expect(answers[0]!.newRef).toMatch(/:Work$/);
    expect([subjects('INBOX'), subjects('Work')]).toEqual([[], ['a', 'c']]);
    // All together, not one by one.
    expect(heard(new RegExp(command))).toHaveLength(2);
  });
  it('takes nothing away that it did not put there first, also when it says so again and again', async () => {
    await plain([...less]);
    const all = ['a', 'b', 'c'].map((id) => server.add(mime(id))), refs = all.map((one) => ref('INBOX', one));
    server.script = ({ name, tag, say }: Heard) => { if (name !== command) return false; say(`${tag} NO ${SOME_GONE}`); return true; };
    const answers = await provider.apply(refs, { addLabels: ['Work'] }, never);
    expect(answers.map((one) => one.ok)).toEqual([false, false, false]);
    expect(answers[0]!.text).toContain('Your mail server refused this');
    expect([subjects('INBOX'), subjects('Work')]).toEqual([['a', 'b', 'c'], []]);
  });
});

describe.each([['counts changes', []], ['counts nothing', ['CONDSTORE', 'ENABLE']]] as const)('what is gone before the next look, on a server that %s', (_, less) => {
  const gone = async (state: string) => { const next = await provider.changes(state, never); return next.lost ? 'lost' : next.changes.flatMap((one) => (one.is === 'gone' ? [one.ref] : [])); };
  /** Our server starts anew: whatever was only in its memory is no more. */
  const restart = async () => { await provider.close(); provider = connect(); };
  it.each([['in the same process', false], ['after a restart', true]])('is told when we moved it there ourselves, %s', async (__, anew) => {
    await plain([...less]);
    const a = server.add(mime('a')), { state } = await provider.changes(null, never), [moved] = await provider.apply([ref('INBOX', a)], { addLabels: ['Work'] }, never);
    takeAway([...server.folders.get('Work')!.uids.values()][0]!);
    server.add(mime('b'), { labels: ['Work'] });
    if (anew) await restart();
    expect(await gone(state)).toContain(moved!.newRef);
  });
  it.each([['in the same process', false], ['after a restart', true]])('is told when we moved it there ourselves and it is only marked as deleted so far, %s', async (__, anew) => {
    await plain([...less]);
    const a = server.add(mime('a')), first = (await provider.changes(null, never)).state, [moved] = await provider.apply([ref('INBOX', a)], { addLabels: ['Work'] }, never), there = [...server.folders.get('Work')!.uids.values()][0]!;
    server.relabel(there, () => there.flags.add('\\Deleted'));
    if (anew) await restart();
    const { state, changes } = await provider.changes(first, never);
    expect(changes).toContainEqual({ is: 'gone', ref: moved!.newRef });
    expect(changes.filter((one) => one.is === 'new')).toEqual([]);
    // Without the mark it is there again.
    server.relabel(there, () => there.flags.delete('\\Deleted'));
    expect((await provider.changes(state, never)).changes).toMatchObject([{ is: 'new', message: { ref: moved!.newRef } }]);
  });
  it.each([['in the same process', false], ['after a restart', true]])('is found out when its folder went with it, and nothing was in it before, %s', async (__, anew) => {
    await plain([...less]);
    const a = server.add(mime('a')), { state } = await provider.changes(null, never);
    expect((await provider.apply([ref('INBOX', a)], { addLabels: ['Work'] }, never))[0]!.ok).toBe(true);
    server.folders.delete('Work');
    if (anew) await restart();
    expect(await gone(state)).toBe('lost');
    const next = await provider.changes(null, never);
    expect(await gone(next.state)).toEqual([]);
  });
  it('is found out when its folder was made and deleted between two looks', async () => {
    await plain([...less]);
    const a = server.add(mime('a')), { state } = await provider.changes(null, never);
    expect(await provider.makeLabel('Short', never)).toMatchObject({ ref: 'Short' });
    expect((await provider.apply([ref('INBOX', a)], { addLabels: ['Short'] }, never))[0]!.ok).toBe(true);
    server.folders.delete('Short');
    const next = await provider.changes(state, never);
    expect(next.lost).toBe(true);
    // Once is enough.
    expect(await gone(next.state)).toEqual([]);
  });
});

describe('a mail that is marked as deleted and comes back while we look', () => {
  it('is there, and is never told as gone after it was told as new', async () => {
    await plain();
    const a = server.add(mime('a')), mirror = new Mirror(provider);
    server.add(mime('b'));
    await mirror.begin();
    while (await mirror.fill(10));
    // It is brought by its name, as when everything is compared: then the next look asks for it once more.
    expect(await provider.get([ref('INBOX', a)], never)).toHaveLength(1);
    server.relabel(a, () => a.flags.add('\\Deleted'));
    let looks = 0;
    server.script = ({ name, line }) => {
      if (name === 'UID FETCH' && line.includes('CHANGEDSINCE')) looks = 1;
      // The first answer has the mark. Before the second one somebody takes it off.
      else if (name === 'UID FETCH' && looks === 1) { looks = 2; server.relabel(a, () => a.flags.delete('\\Deleted')); }
      return false;
    };
    await mirror.follow();
    expect(looks).toBe(2);
    expect([...mirror.view().keys()].sort()).toEqual(['<a@far.example>', '<b@far.example>']);
    await mirror.follow();
    expect([...mirror.view().keys()].sort()).toEqual(['<a@far.example>', '<b@far.example>']);
  });
});

describe('a folder that does not open on this line any more', () => {
  /** What Dovecot says on a line that knew another folder by this name, for as long as it is asked. A new line opens it. */
  const shutOn = (lines: (count: number) => boolean) => { server.script = ({ name, line, tag, say }) => { if (!/^(SELECT|EXAMINE)$/.test(name) || !line.includes('Work') || !lines(logins())) return false; say(`${tag} NO Mailbox was deleted under us (0.001 + 0.000 secs).`); return true; }; };
  let a: Letter, state: string;
  beforeEach(async () => { await plain(); a = server.add(mime('a'), { labels: ['Work'] }); state = (await provider.changes(null, never)).state; server.add(mime('b'), { labels: ['Work'] }); });
  it.each<[string, () => Promise<unknown>]>([
    ['what is new', async () => (await provider.changes(state, never)).changes.length], ['a page', async () => (await provider.page(null, 10, never)).messages.length - 1],
    ['everything', async () => { let count = -1; for await (const some of provider.all(never)) count += some.length; return count; }], ['one mail', async () => (await provider.get([ref('Work', a)], never)).length], ['its text', async () => Number((await provider.raw(ref('Work', a), never)).length > 0)],
  ])('is opened on a new one, for %s', async (_, ask) => {
    // Both lines are open.
    await provider.labels(never);
    const before = logins();
    shutOn((count) => count <= before);
    expect(await ask()).toBe(1);
    expect(logins()).toBe(before + 1);
  });
  it('and not on a new one either: it is left out, and nobody signs in anew for each look', async () => {
    const inbox = server.add(mime('c')), before = logins();
    shutOn(() => true);
    for (let i = 0; i < 4; i++) { const next = await provider.changes(state, never); expect(next.changes.map((one) => one.is === 'new' && one.message.ref)).toEqual([ref('INBOX', inbox)]); }
    expect(logins()).toBe(before + 1);
    // It opens again, and nothing was forgotten.
    server.script = null;
    expect((await provider.changes(state, never)).changes).toHaveLength(2);
  });
});

describe('a folder that the server names and does not have', () => {
  it.each(["Mailbox doesn't exist: Work (0.001 + 0.000 secs).", 'Mailbox does not exist', 'No such mailbox', '[NONEXISTENT] Unknown Mailbox: Work (Failure)'])('stops nothing: “%s”', async (no) => {
    await plain();
    const a = server.add(mime('a')), b = server.add(mime('b'));
    server.script = ({ name, line, tag, say }) => { if (!/^(SELECT|EXAMINE)$/.test(name) || !line.includes('Work')) return false; say(`${tag} NO ${no}`); return true; };
    const { state } = await provider.changes(null, never), refs = [a, b].map((one) => ref('INBOX', one)).sort(), all: string[] = [];
    expect((await provider.page(null, 10, never)).messages.map((one) => one.ref).sort()).toEqual(refs);
    for await (const some of provider.all(never)) all.push(...some.map((one) => one.ref));
    expect(all.sort()).toEqual(refs);
    server.add(mime('c'));
    expect((await provider.changes(state, never)).changes).toHaveLength(1);
    expect(await provider.get(['1007:1:Work'], never)).toEqual([]);
    // Whoever wants it away can delete it.
    server.folders.get('Work')!.uids.clear();
    expect(await provider.dropLabel('Work', never)).toEqual({ ok: true });
    expect(server.folders.has('Work')).toBe(false);
  });
});

const logins = () => heard(/ AUTHENTICATE /).length;
describe('a no of the server', () => {
  it.each([['the folder it goes to', 'STATUS'], ['the move', 'UID MOVE'], ['the mark', 'UID STORE'], ['the folder it lies in', 'SELECT']])('to %s counts only when it is said on a new line too', async (_, command) => {
    await plain();
    const a = server.add(mime('a')), b = server.add(mime('b')), refs = [a, b].map((one) => ref('INBOX', one)), change = { unread: false, addLabels: ['Work'] };
    // What Dovecot says on a line that knew a folder which another program made new.
    server.script = ({ name, tag, say }) => { if (name !== command || logins() > 1) return false; say(`${tag} NO Mailbox was deleted under us (0.001 + 0.000 secs).`); return true; };
    expect((await provider.apply(refs, change, never)).map((one) => one.ok)).toEqual([true, true]);
    expect([subjects('Work'), logins()]).toEqual([['a', 'b'], 2]);
    server.script = ({ name, tag, say }) => { if (name !== command) return false; say(`${tag} NO not here`); return true; };
    const answers = await provider.apply([ref('Work', a)], { unread: true, place: 'bin' }, never);
    expect(answers).toMatchObject([{ ok: false, newRef: null }]);
    expect(logins()).toBe(3);
  });
  it('that cannot change is not asked for again', async () => {
    await plain();
    const a = server.add(mime('a'));
    server.flags = '\\Seen';
    expect(await provider.apply([ref('INBOX', a)], { starred: true }, never)).toMatchObject([{ ok: false, text: 'This folder does not keep stars.' }]);
    expect(await provider.apply([ref('INBOX', a)], { addLabels: ['Nowhere'] }, never)).toMatchObject([{ ok: false, text: 'This folder is not there any more.' }]);
    expect(logins()).toBe(1);
  });
});

describe('a server that says no to a move and has made the copies all the same', () => {
  const refuse = (after: () => void) => { let once = true; server.script = ({ name, tag, say, cut }) => {
    if (name !== 'UID MOVE' || !once) return false;
    once = false;
    after();
    say(`${tag} NO Mailbox was deleted under us (0.004 + 0.000 secs).`);
    if (!server.folders.get('Plans')) return true;
    say('* BYE IMAP session state is inconsistent, please relogin.');
    cut();
    return true;
  }; };
  it('has each mail once: the old ones go, and nothing is moved again', async () => {
    await plain();
    const all = ['a', 'b'].map((id) => server.add(mime(id))), refs = all.map((one) => ref('INBOX', one));
    refuse(() => { for (const one of all) copyTo('Work', one); });
    expect((await provider.apply(refs, { addLabels: ['Work'] }, never)).map((one) => [one.ok, one.newRef?.split(':')[2]])).toEqual([[true, 'Work'], [true, 'Work']]);
    expect([subjects('INBOX'), subjects('Work'), heard(/UID MOVE/).length]).toEqual([[], ['a', 'b'], 1]);
  });
  it('has each mail once when its folder got another name in the middle: the old ones are found there by the number of the folder', async () => {
    await plain();
    const all = ['a', 'b'].map((id) => server.add(mime(id), { labels: ['Work'] })), stays = server.add(mime('stays'), { labels: ['Work'] }), refs = all.map((one) => ref('Work', one));
    refuse(() => {
      for (const one of all) copyTo('Archive', one);
      // Another program gives the folder another name, and makes a new one with the old name.
      const box = server.folders.get('Work')!;
      server.folders.set('Plans', box);
      server.folders.set('Work', { validity: 5000, next: 1, uids: new Map() });
      for (const one of [...all, stays]) one.labels = new Set(['Plans']);
    });
    expect((await provider.apply(refs, { place: 'archive', removeLabels: ['Work'] }, never)).map((one) => [one.ok, one.newRef?.split(':')[2]])).toEqual([[true, 'Archive'], [true, 'Archive']]);
    expect([subjects('Plans'), subjects('Work'), subjects('Archive')]).toEqual([['stays'], [], ['a', 'b']]);
  });
  it('takes nothing out of a folder that only has the same number', async () => {
    await plain();
    const a = server.add(mime('a'), { labels: ['Work'] }), old = ref('Work', a);
    refuse(() => {
      copyTo('Archive', a);
      const { validity } = server.folders.get('Work')!;
      takeAway(a);
      server.folders.delete('Work');
      server.folders.set('Plans', { validity, next: 1, uids: new Map() });
      server.add(mime('other'), { labels: ['Plans'] });
    });
    expect((await provider.apply([old], { place: 'archive', removeLabels: ['Work'] }, never))[0]!.ok).toBe(true);
    expect([subjects('Plans'), subjects('Archive')]).toEqual([['other'], ['a']]);
  });
});

describe('a server that says it has moved the mail and lets the old ones lie', () => {
  let letters: Letter[], refs: string[];
  /** Three mails go from one folder to another. The server makes the copies, takes one of the old ones away and says that all is done. */
  const begin = async (from: string, to: string, after = () => {}) => {
    await plain();
    letters = ['a', 'b', 'c'].map((id) => server.add(mime(id), { labels: [from === 'INBOX' ? '\\Inbox' : from] }));
    refs = letters.map((one) => ref(from, one));
    server.script = ({ name, tag, say }) => {
      if (name !== 'UID MOVE') return false;
      const made = letters.map((one) => server.uid(to, copyTo(to, one)));
      say(`* OK [COPYUID ${server.folders.get(to)!.validity} ${refs.map((one) => one.split(':')[1]).join()} ${made.join()}] Moved UIDs.`);
      takeAway(letters[2]!);
      say(`${tag} OK Move completed`);
      after();
      return true;
    };
  };
  const all = (to: string) => ['a', 'b', 'c'].map(() => [true, to]), move = async (change: object) => (await provider.apply(refs, change, never)).map((one) => [one.ok, one.newRef?.split(':')[2]]);

  it('has each mail once: what still lies there goes, and nothing is moved again', async () => {
    await begin('INBOX', 'Work');
    expect(await move({ addLabels: ['Work'] })).toEqual(all('Work'));
    expect([subjects('INBOX'), subjects('Work'), heard(/UID MOVE/).length]).toEqual([[], ['a', 'b', 'c'], 1]);
  });
  it('has each mail once also when the line is cut right after that', async () => {
    await begin('INBOX', 'Work');
    let cuts = 0;
    const script = server.script!;
    server.script = (one) => { if (cuts === 0 && one.name !== 'UID MOVE' && heard(/UID MOVE/).length) { cuts++; one.cut(); return true; } return script(one); };
    expect(await move({ addLabels: ['Work'] })).toEqual(all('Work'));
    expect([subjects('INBOX'), subjects('Work'), heard(/UID MOVE/).length, cuts]).toEqual([[], ['a', 'b', 'c'], 1, 1]);
  });
  it('has moved it also when somebody deletes the empty folder right after that', async () => {
    await begin('Work', 'Archive', () => { for (const one of letters.slice(0, 2)) takeAway(one); server.folders.delete('Work'); });
    expect(await move({ place: 'archive', removeLabels: ['Work'] })).toEqual(all('Archive'));
    expect(subjects('Archive')).toEqual(['a', 'b', 'c']);
  });
  it('takes nothing out of a new folder that has the name of the old one now', async () => {
    await begin('Work', 'Archive', () => {
      for (const one of letters.slice(0, 2)) takeAway(one);
      server.folders.set('Work', { validity: 5000, next: 1, uids: new Map() });
      for (const id of ['x', 'y', 'z']) server.add(mime(id), { labels: ['Work'] });
    });
    expect(await move({ place: 'archive', removeLabels: ['Work'] })).toEqual(all('Archive'));
    expect([subjects('Work'), subjects('Archive')]).toEqual([['x', 'y', 'z'], ['a', 'b', 'c']]);
  });
});

describe.each([['names the numbers of copies', ['MOVE']], ['names none', ['MOVE', 'UIDPLUS']]] as const)('a server without MOVE that %s, and does not let old mail go', (_, less) => {
  /** Nothing with one of these numbers may be deleted in the inbox. Elsewhere it may. */
  const keep = (range: RegExp) => { let open = ''; server.script = ({ name, line, words, tag, say }) => { if (/^(SELECT|EXAMINE)$/.test(name)) open = line; if (name !== 'UID STORE' || !line.includes('\\Deleted') || !open.includes('INBOX') || !range.test(String(words[0]))) return false; say(`${tag} NO [NOPERM] Permission denied`); return true; }; };
  const there = () => server.letters.filter((one) => !one.flags.has('\\Deleted')).map((one) => `${/Letter (.)/.exec(one.raw.toString())![1]} ${[...one.labels].join()}`).sort();
  it.each([['all of it', /./, ['a \\Inbox', 'b \\Inbox'], [false, false]], ['one of two', /1/, ['a \\Inbox', 'b Work'], [false, true]]] as const)('has each mail once, and says what was not done: %s stays', async (__, range, left, ok) => {
    await plain([...less]);
    const refs = ['a', 'b'].map((id) => ref('INBOX', server.add(mime(id))));
    keep(range);
    const answers = await provider.apply(refs, { addLabels: ['Work'] }, never);
    expect(answers.map((one) => one.ok)).toEqual(ok);
    expect(answers[0]).toMatchObject({ newRef: null, text: expect.stringContaining('Permission denied') });
    expect(there()).toEqual(left);
  });
  it('has each mail once when it marks the old one as deleted and only does not take it out: then the new one is the one that is shown', async () => {
    await plain([...less]);
    const a = server.add(mime('a')), old = ref('INBOX', a);
    server.script = ({ name, tag, say }) => { if (name !== 'UID EXPUNGE') return false; say(`${tag} NO [NOPERM] Permission denied`); return true; };
    expect(await provider.apply([old], { addLabels: ['Work'] }, never)).toMatchObject([{ ok: true, newRef: expect.stringMatching(/:Work$/) }]);
    expect(there()).toEqual(['a Work']);
  });
});
