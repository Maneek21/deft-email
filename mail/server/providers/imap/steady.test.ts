/** What a server did while the line was cut, or while somebody else was in the same folder. Whatever the order, no mail is lost, none is there twice because of us, and "it was not done" is said only when it was not done. */
import { afterEach, describe, expect, it } from 'vitest';
import { ImapProvider } from './provider.ts';
import { fakeImap, type FakeImap, type Heard, type Letter } from './test/fake-imap.ts';
import { mime } from './test/other.ts';
import { HOST, testNet } from './test/rig.ts';

const never = new AbortController().signal, GONE = 'This message is no longer there.', SOME_GONE = '[EXPUNGEISSUED] Some of the requested messages no longer exist (0.001 + 0.000 secs).';
let server: FakeImap, provider: ImapProvider;
/** A plain server, without these abilities. */
const plain = async (less: string[] = []) => {
  server = await fakeImap(['Work', 'Archive']);
  server.can = server.can.split(' ').filter((one) => ![...less, 'X-GM-EXT-1'].includes(one)).join(' ');
  provider = new ImapProvider({ email: 'ana@home.example', name: 'Ana', user: 'ana@home.example', password: 'x', net: testNet(), times: { recheck: 0 }, imap: { host: HOST, port: server.port, tls: 'tls' }, smtp: { host: HOST, port: 1, tls: 'tls' } });
};
afterEach(async () => { await provider.close(); await server.close(); });
const ref = (path: string, letter: Letter) => `${server.folders.get(path)!.validity}:${server.uid(path, letter)}:${path}`;
/** Somebody else takes it away. */
const takeAway = (letter: Letter) => { server.letters.splice(server.letters.indexOf(letter), 1); server.relabel(letter, () => {}); };
const subjects = (path: string) => [...server.folders.get(path)!.uids.values()].map((one) => /Subject: Letter (.*)/.exec(one.raw.toString())![1]!.trim()).sort();
const heard = (what: RegExp) => server.heard.filter((line) => what.test(line));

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
