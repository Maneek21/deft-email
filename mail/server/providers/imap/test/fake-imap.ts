/**
 * A small IMAP server in memory with Gmail's ways: one mail in many labels, All Mail, X-GM-MSGID, X-GM-THRID, X-GM-LABELS and X-GM-RAW.
 * Without X-GM-EXT-1 in `can` it is a plain server: a mail lies in one folder, and COPY makes a second one. Without UIDPLUS it names no numbers.
 * `script` sees every command first and can answer it, cut the line, or let it through. That is how the odd things are made.
 */
import { createServer, type Server as TlsServer, type TLSSocket } from 'node:tls';
import type { AddressInfo } from 'node:net';
import { certificates } from './rig.ts';

type Word = string | Word[];
export type Letter = { id: string; thread: string; labels: Set<string>; flags: Set<string>; raw: Buffer; at: Date; area: 'all' | 'spam' | 'bin'; modseq: number };
export type Heard = { tag: string; name: string; line: string; words: Word[]; say(text: string): void; cut(): void };
type Folder = { validity: number; next: number; uids: Map<number, Letter> };
export type FakeImap = {
  port: number; letters: Letter[]; folders: Map<string, Folder>; heard: string[]; live: number; most: number;
  /** Answer `true` when the command was dealt with. */
  script: ((heard: Heard) => boolean | void) | null; greeting: string | null; login: string | null; slowMs: number; labelsHidden: boolean;
  /** A mail that cannot be given: `no` gives the others and then refuses, as Gmail does. `stop` refuses at once and gives nothing after it. `silent` leaves it out. `cut` cuts the line, as Dovecot does. `what` is the list of things asked for. */
  sick: ((letter: Letter, what: string) => 'no' | 'stop' | 'silent' | 'cut' | null) | null;
  /** The marks a folder keeps. */
  flags: string;
  /** What it names as its abilities, and its answer to ENABLE. Null: only OK. */
  can: string; enabled: string | null;
  /** Changes are not counted in this folder (NOMODSEQ). */
  uncounted: Set<string>;
  /** It does not say the next number of a folder. */
  nextHidden: boolean;
  add(raw: Buffer, more?: Partial<Pick<Letter, 'area' | 'at' | 'thread'>> & { labels?: string[]; flags?: string[] }): Letter;
  relabel(letter: Letter, change: () => void): void; uid(path: string, letter: Letter): number | undefined; renew(path: string): void; cutAll(): void; close(): Promise<void>;
};
const ALL = '[Gmail]/All Mail', SPAM = '[Gmail]/Spam', BIN = '[Gmail]/Trash', SENT = '[Gmail]/Sent Mail', DRAFTS = '[Gmail]/Drafts';
const CAN = 'IMAP4rev1 UNSELECT IDLE NAMESPACE ID CHILDREN X-GM-EXT-1 AUTH=PLAIN UIDPLUS ENABLE MOVE CONDSTORE ESEARCH SPECIAL-USE LIST-STATUS LIST-EXTENDED APPENDLIMIT=35651584';
const MARKS: Record<string, string> = { __proto__: null as never, [ALL]: '\\All', [SPAM]: '\\Junk', [BIN]: '\\Trash', [SENT]: '\\Sent', [DRAFTS]: '\\Drafts', '[Gmail]/Starred': '\\Flagged' };
/** Folders whose mail is found by a label. */
const LABEL: Record<string, string> = { __proto__: null as never, INBOX: '\\Inbox', [SENT]: '\\Sent', [DRAFTS]: '\\Draft', '[Gmail]/Starred': '\\Starred' };

/** Words, quoted words, {n} literals (already in place as quoted), and lists in () or []. */
function parse(line: string): Word[] {
  let i = 0;
  const list = (end: string): Word[] => {
    const out: Word[] = [];
    while (i < line.length) {
      const c = line[i]!;
      if (c === end) { i++; return out; }
      if (c === ' ') i++;
      else if (c === '(') { i++; out.push(list(')')); } else if (c === '"') { let text = ''; i++; while (line[i] !== '"') { if (line[i] === '\\') i++; text += line[i++]; } i++; out.push(text); } else {
        let text = '', depth = 0;
        while (i < line.length && (depth || !' ()'.includes(line[i]!))) { if (line[i] === '[') depth++; if (line[i] === ']') depth--; text += line[i++]; }
        out.push(text);
      }
    }
    return out;
  };
  return list('');
}
/** Names go over the line in the old way of IMAP: R&AOQ-der. */
const enc = (name: string) => name.replace(/&/g, '&-').replace(/[^\x20-\x7e]+/g, (run) => `&${Buffer.from(run, 'utf16le').swap16().toString('base64').replace(/=+$/, '').replace(/\//g, ',')}-`);
const dec = (name: string) => name.replace(/&([^-]*)-/g, (_, run: string) => run ? Buffer.from(run.replace(/,/g, '/'), 'base64').swap16().toString('utf16le') : '&');
const quote = (text: string) => `"${text.replace(/[\\"]/g, '\\$&')}"`;
const inSet = (set: string, uid: number, top: number) => set.split(',').some((one) => { const [a, b = a] = one.split(':').map((n) => n === '*' ? top : Number(n)) as [number, number?]; return uid >= Math.min(a, b!) && uid <= Math.max(a, b!); });
const day = (at: Date) => `${String(at.getUTCDate()).padStart(2, ' ')}-${at.toUTCString().slice(8, 11)}-${at.getUTCFullYear()} ${at.toUTCString().slice(17, 25)} +0000`;
const header = (raw: Buffer, name: string) => new RegExp(`^${name}:[ \\t]*(.*)$`, 'im').exec(raw.toString('latin1').split('\r\n\r\n')[0]!)?.[1]?.trim() ?? '';

export async function fakeImap(labels: string[] = []): Promise<FakeImap> {
  let modseq = 100, ids = 0;
  const sockets = new Set<TLSSocket>(), folders = new Map<string, Folder>(), letters: Letter[] = [];
  const folder = (path: string) => { folders.set(path, { validity: 1000 + folders.size, next: 1, uids: new Map() }); };
  for (const path of ['INBOX', ...Object.keys(MARKS), ...labels]) folder(path);
  const belongs = (path: string, it: Letter) => path === ALL ? it.area === 'all' : path === SPAM ? it.area === 'spam' : path === BIN ? it.area === 'bin' : it.area === 'all' && it.labels.has(LABEL[path] ?? path);
  const settle = (it: Letter) => {
    for (const [path, box] of folders) {
      const uid = [...box.uids].find(([, one]) => one === it)?.[0], here = letters.includes(it) && belongs(path, it);
      if (here && !uid) box.uids.set(box.next++, it);
      if (!here && uid) box.uids.delete(uid);
    }
  };
  const it: FakeImap = {
    port: 0, letters, folders, heard: [], live: 0, most: 0, script: null, greeting: null, login: null, slowMs: 0, labelsHidden: false, sick: null, flags: '\\Answered \\Flagged \\Draft \\Deleted \\Seen \\*', can: CAN, enabled: 'CONDSTORE', uncounted: new Set(), nextHidden: false,
    add(raw, more = {}) {
      const letter: Letter = { id: String(1700000000000000 + ++ids), thread: more.thread ?? String(1700000000000000 + ids), labels: new Set(more.labels ?? ['\\Inbox']), flags: new Set(more.flags), raw, at: more.at ?? new Date(), area: more.area ?? 'all', modseq: ++modseq };
      letters.push(letter);
      settle(letter);
      return letter;
    },
    relabel(letter, change) { change(); letter.modseq = ++modseq; settle(letter); },
    uid: (path, letter) => [...folders.get(path)!.uids].find(([, one]) => one === letter)?.[0],
    /** The folder gets new numbers, as after a repair of the server. */
    renew(path) { const box = folders.get(path)!; box.validity += 5000; box.uids = new Map([...box.uids.values()].reverse().map((one, i) => [i + 1, one])); box.next = box.uids.size + 1; },
    cutAll() { for (const socket of sockets) socket.destroy(); },
    async close() { it.cutAll(); await new Promise((done) => server.close(done)); },
  };

  const talk = (socket: TLSSocket) => {
    let buffer = '', open: Folder | null = null, openPath = '', busy = Promise.resolve(), idle = '', sasl = '', stopped = false;
    const cut = () => { stopped = true; socket.destroy(); }, say = (text: string) => { if (!stopped) socket.write(`${text}\r\n`, 'latin1'); };
    const top = () => Math.max(0, ...(open?.uids.keys() ?? []));
    const labelsOf = (one: Letter) => `(${[...one.labels].map((label) => label.startsWith('\\') ? label : quote(enc(label))).join(' ')})`;
    const match = (keys: Word[], uid: number, one: Letter): boolean => {
      for (let i = 0; i < keys.length; i++) {
        const key = keys[i]!, next = () => String(keys[++i]);
        if (Array.isArray(key)) { if (!match(key, uid, one)) return false; continue; }
        const up = key.toUpperCase(), text = one.raw.toString('utf8').toLowerCase();
        const ok = up === 'ALL' || (up === 'UID' ? inSet(next(), uid, top()) : up === 'UNSEEN' ? !one.flags.has('\\Seen') : up === 'SEEN' ? one.flags.has('\\Seen') : up === 'UNFLAGGED' ? !one.flags.has('\\Flagged') : up === 'UNDELETED' ? !one.flags.has('\\Deleted') : up === 'FLAGGED' ? one.flags.has('\\Flagged') : up === 'DELETED' ? one.flags.has('\\Deleted')
          : up === 'SINCE' ? one.at.getTime() >= Date.parse(`${next()} 00:00 UTC`) : up === 'X-GM-MSGID' ? one.id === next()
            : up === 'X-GM-RAW' ? ((raw) => raw === 'in:draft' ? one.labels.has('\\Draft') || one.labels.has('\\Drafts') : raw === 'in:inbox' ? one.labels.has('\\Inbox') : raw === 'in:sent' ? one.labels.has('\\Sent') : raw.split(' ').every((word) => word.startsWith('label:') ? one.labels.has(word.slice(6)) : text.includes(word.toLowerCase())))(next())
              : up === 'TEXT' ? text.includes(next().toLowerCase()) : up === 'NOT' ? !match([keys[++i]!, ...(/^(TEXT)$/i.test(String(keys[i])) ? [keys[++i]!] : [])], uid, one) : up === 'HEADER' ? ((name) => header(one.raw, name).includes(next()))(next()) : up === 'CHARSET' ? (next(), true) : (() => { throw new Error(`search ${up}`); })());
        if (!ok) return false;
      }
      return true;
    };
    const run = (heard: Heard): void => {
      const { tag, name, words } = heard, ok = (text = 'done') => say(`${tag} OK ${text}`), no = (text: string) => say(`${tag} NO ${text}`);
      const path = () => { const given = dec(String(words[0])); return given.toUpperCase() === 'INBOX' ? 'INBOX' : given; };
      if (name === 'CAPABILITY') { say(`* CAPABILITY ${it.can}`); ok(); } else if (name === 'AUTHENTICATE') { sasl = tag; say('+ '); } else if (name === 'LOGIN') { if (it.login) say(`${tag} ${it.login}`); else ok(); } else if (name === 'ID') { say('* ID ("name" "GImap")'); ok(); } else if (name === 'NAMESPACE') { say('* NAMESPACE (("" "/")) NIL NIL'); ok(); } else if (name === 'ENABLE') { if (it.enabled !== null) say(`* ENABLED ${it.enabled}`.trimEnd()); ok(); } else if (name === 'NOOP') ok(); else if (name === 'LOGOUT') { say('* BYE'); ok(); socket.end(); } else if (name === 'IDLE') { idle = tag; say('+ idling'); } else if (name === 'SUBSCRIBE' || name === 'UNSUBSCRIBE') ok(); else if (name === 'LIST' || name === 'LSUB') {
        const wanted = dec(String(words.filter((one) => typeof one === 'string')[1] ?? '*')).toLowerCase();
        for (const [one, box] of folders) {
          if ((it.labelsHidden && one === ALL) || (wanted !== '*' && wanted !== '%' && one.toLowerCase() !== wanted)) continue;
          say(`* ${name} (\\HasNoChildren${MARKS[one] ? ` ${MARKS[one]}` : ''}) "/" ${quote(enc(one))}`);
          if (heard.line.includes('STATUS')) say(status(one, box));
        }
        if (wanted === '*') say(`* ${name} (\\HasChildren \\Noselect) "/" "[Gmail]"`);
        ok();
      } else if (name === 'STATUS') { const box = folders.get(path()); if (!box) no('[NONEXISTENT] Unknown Mailbox'); else { say(status(path(), box)); ok(); } } else if (name === 'SELECT' || name === 'EXAMINE') {
        open = folders.get(path()) ?? null;
        openPath = path();
        if (!open) return no('[NONEXISTENT] Unknown Mailbox');
        say('* FLAGS (\\Answered \\Flagged \\Draft \\Deleted \\Seen)'); say(`* OK [PERMANENTFLAGS (${it.flags})] ok`);
        say(`* ${open.uids.size} EXISTS`); say(`* OK [UIDVALIDITY ${open.validity}] ok`); if (!it.nextHidden) say(`* OK [UIDNEXT ${open.next}] ok`); say(it.uncounted.has(openPath) ? '* OK [NOMODSEQ] not here' : `* OK [HIGHESTMODSEQ ${modseq}] ok`);
        ok(`[READ-${name === 'SELECT' ? 'WRITE' : 'ONLY'}] open`);
      } else if (name === 'CREATE') { if (folders.has(path())) no('[ALREADYEXISTS] Duplicate folder name'); else { folder(path()); ok(); } } else if (name === 'RENAME') {
        const to = dec(String(words[1])), box = folders.get(path());
        if (!box) return no('[NONEXISTENT] no');
        folders.delete(path()); folders.set(to, box);
        for (const one of letters) if (one.labels.delete(path())) { one.labels.add(to); one.modseq = ++modseq; }
        ok();
      } else if (name === 'DELETE') { folders.delete(path()); for (const one of letters) if (one.labels.delete(path())) one.modseq = ++modseq; ok(); } else if (name === 'APPEND') {
        const box = folders.get(path())!, raw = Buffer.from(String(words.at(-1)), 'latin1'), flags = (words.find(Array.isArray) ?? []) as string[];
        const letter = it.add(raw, { labels: [LABEL[path()] ?? path()], flags, at: new Date(String(words.at(-2))) });
        ok(it.can.includes('UIDPLUS') ? `[APPENDUID ${box.validity} ${it.uid(path(), letter)}] done` : 'done');
      } else if (name.startsWith('UID ')) {
        if (!open) return no('nothing open');
        const box = open, rows = [...box.uids].sort(([a], [b]) => a - b), verb = name.slice(4);
        if (verb === 'SEARCH') { say(`* SEARCH ${rows.filter(([uid, one]) => match(words, uid, one)).map(([uid]) => uid).join(' ')}`.trimEnd()); return ok(); }
        const set = String(words[0]), some = rows.filter(([uid]) => inSet(set, uid, top()));
        if (verb === 'FETCH') {
          const items = heard.line, counted = !it.uncounted.has(openPath);
          if (!counted && /MODSEQ|CHANGEDSINCE/.test(items)) return say(`${tag} BAD not counted here`);
          const since = Number(/CHANGEDSINCE (\d+)/.exec(items)?.[1] ?? -1);
          let refused = false;
          for (const [uid, one] of some) {
            if (one.modseq <= since) continue;
            const how = it.sick?.(one, items) ?? null;
            if (how === 'cut') return cut();
            if (how) { refused ||= how !== 'silent'; if (how === 'stop') break; continue; }
            const parts = [`UID ${uid}`, ...(counted ? [`MODSEQ (${one.modseq})`] : []), `X-GM-MSGID ${one.id}`];
            if (/\bFLAGS\b/.test(items)) parts.push(`FLAGS (${[...one.flags].join(' ')})`);
            if (items.includes('INTERNALDATE')) parts.push(`INTERNALDATE "${day(one.at)}"`);
            if (items.includes('RFC822.SIZE')) parts.push(`RFC822.SIZE ${one.raw.length}`);
            if (items.includes('X-GM-THRID')) parts.push(`X-GM-THRID ${one.thread}`);
            // Gmail leaves out the label of the folder that is open.
            if (items.includes('X-GM-LABELS')) parts.push(`X-GM-LABELS ${labelsOf(LABEL[openPath] ? { ...one, labels: new Set([...one.labels].filter((label) => label !== LABEL[openPath])) } : one)}`);
            const head = `${one.raw.toString('latin1').split('\r\n\r\n')[0]}\r\n\r\n`, fields = /HEADER\.FIELDS \(([^)]*)\)/.exec(items);
            const literal = (what: string, text: string) => parts.push(`BODY[${what}] {${text.length}}\r\n${text}`);
            if (/BODY\.PEEK\[\]/.test(items)) literal('', one.raw.toString('latin1'));
            if (/BODY\.PEEK\[HEADER\]/.test(items)) literal('HEADER', head);
            if (fields) literal(`HEADER.FIELDS (${fields[1]})`, `${fields[1]!.split(' ').map((field) => field.replace(/"/g, '')).filter((field) => header(one.raw, field)).map((field) => `${field}: ${header(one.raw, field)}\r\n`).join('')}\r\n`);
            say(`* ${rows.findIndex(([n]) => n === uid) + 1} FETCH (${parts.join(' ')})`);
          }
          if (refused) no('Some messages could not be FETCHed (Failure)'); else ok();
        } else if (verb === 'STORE') {
          // Only where nothing has changed since: the others are named, and nothing is done to them.
          const until = Number((words[1] as Word[])[0] === 'UNCHANGEDSINCE' ? (words[1] as string[])[1] : Infinity), late = some.filter(([, one]) => one.modseq > until).map(([uid]) => uid);
          if (until !== Infinity) { words.splice(1, 1); for (const uid of late) some.splice(some.findIndex(([n]) => n === uid), 1); }
          const [, how, given] = words as [string, string, Word], gmail = how.includes('X-GM-LABELS'), list = ([given].flat() as string[]).map((one) => gmail ? dec(one) : one);
          for (const [, one] of some) {
            const set = gmail ? one.labels : one.flags;
            for (const mark of list) if (how.startsWith('-')) set.delete(mark); else { set.add(mark); if (gmail && !mark.startsWith('\\') && !folders.has(mark)) folder(mark); }
            one.modseq = ++modseq;
          }
          for (const [, one] of some) settle(one);
          ok(late.length ? `[MODIFIED ${late.join(',')}] some have changed` : undefined);
        } else if (verb === 'MOVE' || verb === 'COPY') {
          const to = dec(String(words[1])), target = folders.get(to);
          if (!target) return no('[TRYCREATE] no folder');
          const plain = !it.can.includes('X-GM-EXT-1'), area = to === SPAM ? 'spam' : to === BIN ? 'bin' : 'all', made: Letter[] = [];
          if (plain) for (const [, one] of some) {
            if (verb === 'COPY') made.push(it.add(one.raw, { labels: [LABEL[to] ?? to], flags: [...one.flags], at: one.at, area }));
            else it.relabel(one, () => { one.area = area; one.labels = new Set([LABEL[to] ?? to]); });
          } else for (const [, one] of some) {
            if (verb === 'MOVE' && LABEL[openPath]) one.labels.delete(LABEL[openPath]!);
            one.area = area;
            if (one.area === 'all' && to !== ALL) one.labels.add(LABEL[to] ?? to);
            if (one.area !== 'all') one.labels.delete('\\Inbox');
            one.modseq = ++modseq;
          }
          const olds = some.map(([uid]) => uid);
          for (const [, one] of some) settle(one);
          const numbers = `[COPYUID ${target.validity} ${olds.join(',')} ${(made.length ? made : some.map(([, one]) => one)).map((one) => it.uid(to, one)).join(',')}]`;
          // A move names the numbers in a line of its own, before the old ones go. A copy names them in its answer.
          if (!it.can.includes('UIDPLUS') || !olds.length) return ok();
          if (verb === 'MOVE') say(`* OK ${numbers} moved`);
          ok(verb === 'COPY' ? `${numbers} copied` : 'done');
        } else if (verb === 'EXPUNGE') { for (const [, one] of some) if (one.flags.has('\\Deleted')) { letters.splice(letters.indexOf(one), 1); settle(one); } ok(); } else say(`${tag} BAD ${name}`);
      } else say(`${tag} BAD ${name}`);
    };
    const status = (path: string, box: Folder) => `* STATUS ${quote(enc(path))} (MESSAGES ${box.uids.size}${it.nextHidden ? '' : ` UIDNEXT ${box.next}`} UIDVALIDITY ${box.validity} UNSEEN ${[...box.uids.values()].filter((one) => !one.flags.has('\\Seen')).length} HIGHESTMODSEQ ${it.uncounted.has(path) ? 0 : modseq})`;
    const line = async (text: string) => {
      if (it.slowMs) await new Promise((done) => setTimeout(done, it.slowMs));
      if (idle) { if (text === 'DONE') { say(`${idle} OK done`); idle = ''; } return; }
      if (sasl) { const tag = sasl; sasl = ''; it.heard.push(text); say(`${tag} ${it.login ?? `OK [CAPABILITY ${it.can}] welcome`}`); return; }
      it.heard.push(text);
      const words = parse(text), tag = String(words.shift()), first = String(words.shift()).toUpperCase(), name = first === 'UID' ? `UID ${String(words.shift()).toUpperCase()}` : first;
      const heard: Heard = { tag, name, line: text, words, say, cut };
      if (it.script?.(heard)) return;
      try { run(heard); } catch (error) { say(`${tag} BAD ${(error as Error).message}`); }
    };
    socket.on('data', (chunk) => {
      buffer += chunk.toString('latin1');
      for (;;) {
        // A literal is put into the line as a quoted word.
        let from = 0, whole = '';
        for (;;) {
          const end = buffer.indexOf('\r\n', from);
          if (end < 0) return;
          const part = buffer.slice(from, end), literal = /\{(\d+)\+?\}$/.exec(part);
          if (!literal) { whole += part; from = end + 2; break; }
          const size = Number(literal[1]);
          if (buffer.length < end + 2 + size) { if (buffer.length === end + 2 && !part.endsWith('+}')) say('+ go on'); return; }
          whole += part.slice(0, literal.index) + quote(buffer.slice(end + 2, end + 2 + size));
          from = end + 2 + size;
        }
        buffer = buffer.slice(from);
        busy = busy.then(() => line(whole));
      }
    });
    say(it.greeting ?? '* OK Gimap ready');
    if (it.greeting?.startsWith('* BYE')) socket.end();
  };
  const paper = certificates(), server: TlsServer = createServer({ cert: paper.cert, key: paper.key }, (socket) => {
    sockets.add(socket);
    socket.setNoDelay(true);
    it.live++;
    it.most = Math.max(it.most, it.live);
    socket.on('error', () => {}).on('close', () => { sockets.delete(socket); it.live--; });
    talk(socket);
  }).listen(0, '127.0.0.1');
  server.on('tlsClientError', () => {});
  await new Promise((done) => server.once('listening', done));
  it.port = (server.address() as AddressInfo).port;
  return it;
}
