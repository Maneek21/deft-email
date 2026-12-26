/**
 * Moves in every order of what can go wrong: a no, a no to one of them for good, a line that breaks before the server did it, after it, or in the middle, a long pause, words or a head that can not be read for a while.
 * None is ever lost, also when mails are alike in all but their words, or in their words too, or have no Message-ID. Those that can be told apart are not there twice either, unless more than two things go wrong in one move, or a server takes longer than
 * ten minutes. Of those that are alike in their Message-ID, their time and their size one can be there once more than before: rather that than a guess that takes one away.
 */
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { ImapProvider } from './provider.ts';
import { dice } from './test/dice.ts';
import { fakeImap, type Letter } from './test/fake-imap.ts';
import { mime } from './test/other.ts';
import { HOST, testNet } from './test/rig.ts';
import { Moves } from './write.ts';

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); });
afterAll(() => { vi.useRealTimers(); });
const MINUTE = 60_000, never = new AbortController().signal, ROUNDS = Number(process.env.MOVES ?? 100), FIRST = Number(process.env.SEED ?? 1);
const WAYS = [['MOVE and UIDPLUS', []], ['UIDPLUS', ['MOVE']], ['MOVE', ['UIDPLUS']], ['neither', ['MOVE', 'UIDPLUS']]] as const;

async function round(seed: number, less: readonly string[]): Promise<{ lost: string[]; twice: string[]; said: string[]; hard: boolean }> {
  const { below, one, chance } = dice(seed), server = await fakeImap(['Work']), said: string[] = [];
  server.can = server.can.split(' ').filter((what) => ![...less, 'X-GM-EXT-1'].includes(what)).join(' ');
  const provider = new ImapProvider({ email: 'ana@home.example', name: 'Ana', user: 'ana@home.example', password: 'x', net: testNet(), times: { recheck: 0 }, imap: { host: HOST, port: server.port, tls: 'tls' }, smtp: { host: HOST, port: 1, tls: 'tls' } });
  try {
    // Some say the very same, too.
    const apart = chance(0.5), words = ['one', chance(0.25) ? 'one' : 'two', 'six', 'ten'].slice(0, 2 + below(3)), at = new Date('2026-03-01T10:00:00Z');
    const bare = chance(0.2), letters = words.map((text, i) => { const raw = mime(apart ? `mail-${i}` : i === 3 ? 'other' : 'same', { body: text }); return server.add(bare ? Buffer.from(raw.toString().replace(/^Message-ID:.*\r\n/im, '')) : raw, { labels: ['\\Inbox'], at }); });
    let refs = letters.map((letter) => `${server.folders.get('INBOX')!.validity}:${server.uid('INBOX', letter)}:INBOX`), open = 'INBOX', faults = 1 + below(5), late = false;
    /** The number of a mail that the server does not let go, or does not take, whatever it is told. */
    const stuck = chance(0.35) ? 1 + below(words.length) : 0, turned = chance(0.5), sick = chance(0.4) ? one(letters) : null, /** Its words, or what it is. */ part = one([/BODY\.PEEK\[\]/, /HEADER/]);
    server.sick = (letter, what) => (faults && letter === sick && part.test(what) ? 'no' : null);
    const many = faults + Number(stuck > 0) + Number(sick !== null) > 2, has = (range: string, uid: number) => range.split(',').some((part) => { const [from, to = from] = part.split(':').map(Number); return uid >= from! && uid <= to!; });
    const away = (letter: Letter) => { server.letters.splice(server.letters.indexOf(letter), 1); server.relabel(letter, () => {}); };
    /** What the server does although nobody hears its answer: all of it, or only for some. */
    const does = (name: string, range: string, some: boolean) => {
      const uids = server.folders.get(open)!.uids, all = [...uids].filter(([uid]) => has(range, uid)), done = some ? all.filter(() => chance(0.5)) : all;
      if (turned) done.reverse();
      for (const [, letter] of done) {
        if (name === 'UID COPY' || name === 'UID MOVE') server.add(letter.raw, { labels: ['Work'], flags: [...letter.flags].filter((flag) => flag !== '\\Deleted'), at: letter.at });
        if (name === 'UID STORE') letter.flags.add('\\Deleted');
        // A move can stop between the copy and the old mail.
        if (name === 'UID EXPUNGE' || (name === 'UID MOVE' && !(some && chance(0.3)))) away(letter);
      }
      return done.length;
    };
    const refused = less.includes('MOVE') ? one(['UID COPY', 'UID STORE']) : 'UID MOVE';
    server.script = ({ name, line, words: given, tag, say, cut }) => {
      if (/^(SELECT|EXAMINE)$/.test(name)) open = line.includes('Work') ? 'Work' : 'INBOX';
      const acts = /^UID (MOVE|COPY|STORE|EXPUNGE)$/.test(name), looks = /^(SELECT|EXAMINE|UID FETCH|UID SEARCH)$/.test(name);
      if (stuck && open === 'INBOX' && name === refused && has(String(given[0]), stuck)) { said.push(`${name} ${String(given[0])}: no, never ${stuck}`); say(`${tag} NO [CANNOT] no`); return true; }
      if (name === 'UID COPY' && turned && !faults) { does(name, String(given[0]), false); say(`${tag} OK done`); return true; }
      if (!faults || !(acts ? chance(0.6) : looks && chance(0.05))) return false;
      faults--;
      const range = String(given[0]), how = acts ? one(['no', 'before', 'after', 'some'] as const) : one(['before', 'no'] as const);
      said.push(`${name} ${acts ? range : ''} in ${open}: ${how}`);
      if (how === 'no') {
        // What the server does not take away in the new folder stays there, and nobody can help it.
        if (name === 'UID STORE' && open === 'Work') return false;
        say(`${tag} NO ${acts ? '[CANNOT] no' : 'not now'}`);
        return true;
      }
      // COPY is all or nothing, as the standard has it.
      if (how === 'after' || (how === 'some' && name === 'UID COPY')) does(name, range, false); else if (how === 'some') does(name, range, true);
      cut();
      return true;
    };
    const unheard = new Set<string>();
    for (let tries = 0; tries < 6 && refs.length; tries++) {
      // Sometimes only a few of them go, and the others later.
      const some = chance(0.3) ? refs.filter(() => chance(0.5)) : refs, answers = await provider.apply(some, { addLabels: ['Work'] }, never).catch((error: unknown) => { said.push(`- ${(error as { code?: string }).code ?? (error as Error).message}`); return null; });
      for (const ref of some) if (answers) unheard.delete(ref); else unheard.add(ref);
      if (answers) { said.push(`- ${answers.map((answer) => (answer.ok ? 'ok' : 'no')).join()}`); refs = refs.filter((ref) => !answers.some((answer) => answer.ok && answer.ref === ref)); if (chance(0.3)) break; }
      if (chance(0.4)) { const minutes = one([1, 11, 31]); said.push(`- ${minutes} minutes later`); late ||= minutes > 10; vi.setSystemTime(Date.now() + minutes * MINUTE); }
    }
    // Whoever had no answer asks again, as the queue does.
    faults = 0;
    if (unheard.size) await provider.apply([...unheard], { addLabels: ['Work'] }, never);
    let state: string | null = null;
    for (let i = 0; i < 4; i++) ({ state } = await provider.changes(state, never));
    const there = ['INBOX', 'Work'].flatMap((path) => [...server.folders.get(path)!.uids.values()].filter((letter) => !letter.flags.has('\\Deleted')).map((letter) => letter.raw.toString().split('\r\n\r\n')[1]!.trim()));
    const more = (text: string) => there.filter((other) => other === text).length - words.filter((other) => other === text).length;
    const twice = words.filter((text) => more(text) > 0);
    return { lost: words.filter((text) => more(text) < 0), twice, said, hard: many || late || bare || !(apart || twice.includes('ten')) };
  } finally { await provider.close(); await server.close(); }
}

it.each(WAYS)('on a server with %s', { timeout: 600_000 }, async (_, less) => {
  const bad: string[] = [];
  let twice = 0;
  const doubles: string[] = [];
  for (let seed = FIRST; seed < FIRST + ROUNDS; seed++) {
    const { lost, twice: doubled, said, hard } = await round(seed, less);
    if (lost.length) bad.push(`round ${seed}: lost ${lost.join()}\n  ${said.join('\n  ')}`);
    if (doubled.length) twice++;
    if (doubled.length && !hard) doubles.push(`round ${seed}: twice ${doubled.join()}\n  ${said.join('\n  ')}`);
  }
  console.log(`${ROUNDS} rounds, ${bad.length} lost, ${twice} twice`);
  expect([...bad.slice(0, 3), ...doubles.slice(0, 3)].join('\n')).toBe('');
});

it('a second copy is not looked for while one that is alike is on its way to the same folder', () => {
  const moves = new Moves(), mark = { path: 'Work', validity: '7', from: 1, print: 'a|1|2', looks: { id: 'a', at: 1, size: 2 } }, late = () => moves.late().map((one) => one.more);
  // The server was told twice. Then the mail goes on, and comes back.
  moves.begin('1:1:INBOX', mark); moves.begin('1:1:INBOX', mark); moves.done('1:1:INBOX', '7:10:Work');
  expect(late()).toEqual([1]);
  moves.begin('8:5:Archive', mark);
  expect(late()).toEqual([]);
  moves.done('8:5:Archive', '7:11:Work');
  expect(late()).toEqual([1]);
});
