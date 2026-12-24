/** A small SMTP server that does what it is told, also the things a real one never does on demand. It keeps the truth: who a mail was really taken for. */
import { createServer, type AddressInfo, type Socket } from 'node:net';
import { createSecureContext, TLSSocket } from 'node:tls';
import { certificates } from './rig.ts';

/** Where the line is cut. `no-…`: the command came and has no answer. `then-…`: it was answered, and then the line went. */
export const CUTS = [
  'connect', 'half-greeting', 'no-ehlo', 'then-ehlo', 'no-auth', 'then-auth', 'no-mail', 'then-mail', 'no-rcpt', 'then-rcpt', 'no-last-rcpt', 'no-data', 'then-data',
  'body-begins', 'body-half', 'taken-no-answer', 'refused-no-answer', 'taken-half-answer', 'refused-half-answer', 'taken-half-lines', 'then-yes', 'then-no', 'then-later',
] as const;
export type Cut = (typeof CUTS)[number];
export type Plan = {
  cut?: Cut; tls?: 'tls' | 'starttls' | 'starttls-missing' | 'starttls-refused' | 'wrong-name'; pipelining?: boolean; size?: number; greeting?: string;
  /** Answers for single people, by address. Without one: 250. */
  people?: Record<string, string>; auth?: string; mail?: string; data?: string; end?: string; silent?: Cut; slowMs?: number; /** False: only plain letters in addresses. */ utf8?: boolean;
};
export type Taken = { from: string; to: string[]; body: string };
export type FakeSmtp = { port: number; taken: Taken[]; plan: Plan; heard: string[]; plainHeard: string[]; opened: number; close(): Promise<void> };

export async function fakeSmtp(plan: Plan = {}): Promise<FakeSmtp> {
  const paper = certificates();
  const it: FakeSmtp = { port: 0, taken: [], plan, heard: [], plainHeard: [], opened: 0, close: async () => {} };
  const open = new Set<Socket>();

  const talk = (first: Socket, secure: boolean) => {
    const now = it.plan;
    let socket = first, text = '', safe = secure, inBody = false, body = '', from: string | null = null, to: string[] = [], asked = 0, stopped = false;
    const cut = (last?: string) => {
      stopped = true;
      // What was said before still arrives, then the line is gone.
      if (last === undefined) { socket.end(); setTimeout(() => socket.destroy(), 5); } else socket.write(last, 'latin1', () => { socket.end(); setTimeout(() => socket.destroy(), 5); });
    };
    /** The line dies here, or goes quiet for ever: for the caller the same moment, and it must say the same. */
    const dies = (where: Cut, last?: string) => {
      if (now.silent === where) { stopped = true; if (last !== undefined) socket.write(last, 'latin1'); return true; }
      if (now.cut !== where) return false;
      cut(last);
      return true;
    };
    const say = (line: string) => { if (now.slowMs) setTimeout(() => { if (!stopped) socket.write(`${line}\r\n`); }, now.slowMs); else socket.write(`${line}\r\n`); };
    const hello = () => {
      if (dies('half-greeting', '220 mail.exa')) return;
      say(now.greeting ?? '220 mail.example ready');
    };
    const command = (line: string) => {
      (safe ? it.heard : it.plainHeard).push(line);
      const verb = line.split(/[ :]/)[0]!.toUpperCase();
      if (verb === 'EHLO' || verb === 'HELO') {
        if (dies('no-ehlo')) return;
        const can = ['mail.example', '8BITMIME', ...(now.utf8 === false ? [] : ['SMTPUTF8']), ...(now.pipelining ? ['PIPELINING'] : []), ...(now.size ? [`SIZE ${now.size}`] : []),
          ...(safe ? ['AUTH PLAIN LOGIN'] : now.tls === 'starttls-missing' ? ['AUTH PLAIN LOGIN'] : ['STARTTLS'])];
        const answer = can.map((one, i) => `250${i === can.length - 1 ? ' ' : '-'}${one}`).join('\r\n');
        if (!dies('then-ehlo', `${answer}\r\n`)) say(answer);
      } else if (verb === 'STARTTLS') {
        if (now.tls === 'starttls-refused') return say('454 4.7.0 TLS not available');
        if (now.tls === 'starttls-missing') return say('502 5.5.2 what?');
        say('220 2.0.0 go ahead');
        socket.removeAllListeners('data');
        socket = new TLSSocket(socket, { isServer: true, secureContext: createSecureContext({ cert: paper.cert, key: paper.key }) });
        safe = true;
        listen();
      } else if (verb === 'AUTH') {
        if (dies('no-auth')) return;
        const answer = now.auth ?? '235 2.7.0 welcome';
        if (!dies('then-auth', `${answer}\r\n`)) say(answer);
      } else if (verb === 'MAIL') {
        if (dies('no-mail')) return;
        from = /<(.*?)>/.exec(line)![1]!;
        to = [];
        const answer = now.mail ?? '250 2.1.0 ok';
        // Without a sender there is nobody to send for: every person and the mail itself are out of order, also when they came along with it.
        if (!answer.startsWith('2')) from = null;
        if (!dies('then-mail', `${answer}\r\n`)) say(answer);
      } else if (verb === 'RCPT') {
        asked++;
        if (dies('no-rcpt') || (asked > 1 && dies('no-last-rcpt'))) return;
        const person = /<(.*?)>/.exec(line)![1]!, answer = from === null ? '503 5.5.1 need MAIL first' : now.people?.[person] ?? '250 2.1.5 ok';
        if (answer.startsWith('2')) to.push(person);
        if (!dies('then-rcpt', `${answer}\r\n`)) say(answer);
      } else if (verb === 'DATA') {
        if (dies('no-data')) return;
        const answer = from === null ? '503 5.5.1 need MAIL first' : now.data ?? (to.length ? '354 go' : '554 5.5.1 no valid recipients');
        inBody = answer.startsWith('3');
        if (dies('then-data', `${answer}\r\n`)) return;
        say(answer);
      } else if (verb === 'QUIT') { say('221 bye'); socket.end(); } else if (verb === 'RSET') say('250 ok'); else say('502 5.5.2 what?');
    };
    const bodyDone = () => {
      const take = () => it.taken.push({ from: from!, to: [...to], body });
      if (now.cut === 'taken-no-answer' || now.silent === 'taken-no-answer') { take(); dies('taken-no-answer'); return; }
      if (dies('refused-no-answer')) return;
      const at = now.cut ?? now.silent;
      if (at === 'taken-half-answer') { take(); dies('taken-half-answer', '250 2.0.0 O'); return; }
      if (at === 'taken-half-lines') { take(); dies('taken-half-lines', '250-2.0.0 taken\r\n250-2.0.0 qu'); return; }
      if (dies('refused-half-answer', '554 5.7.1 N')) return;
      if (dies('then-no', '554 5.7.1 not this one\r\n') || dies('then-later', '451 4.3.0 not now\r\n')) return;
      const answer = now.end ?? '250 2.0.0 queued';
      if (answer.startsWith('2')) take();
      if (!dies('then-yes', `${answer}\r\n`)) say(answer);
    };
    const listen = () => {
      socket.on('error', () => {});
      socket.on('data', (chunk) => {
        text += chunk.toString('latin1');
        for (;;) {
          if (stopped) return;
          if (inBody) {
            if ((text && dies('body-begins')) || (text.length > 2000 && dies('body-half'))) return;
            const end = text.startsWith('.\r\n') ? 0 : text.indexOf('\r\n.\r\n');
            if (end < 0) return;
            body = text.slice(0, end + (end ? 2 : 0)).replace(/^\.\./gm, '.');
            text = text.slice(end + (end ? 5 : 3));
            inBody = false;
            bodyDone();
          } else {
            const end = text.indexOf('\r\n');
            if (end < 0) return;
            const line = text.slice(0, end);
            text = text.slice(end + 2);
            command(line);
          }
        }
      });
    };
    listen();
    hello();
  };

  const serve = (socket: Socket, secure: boolean) => {
    it.opened++;
    socket.setNoDelay(true);
    open.add(socket);
    socket.on('error', () => {}).on('close', () => open.delete(socket));
    if (it.plan.cut === 'connect') { socket.destroy(); return; }
    talk(socket, secure);
  };
  const front = createServer((socket) => {
    const way = it.plan.tls ?? 'tls';
    if (way === 'tls' || way === 'wrong-name') {
      const secure = new TLSSocket(socket, { isServer: true, secureContext: createSecureContext(way === 'tls' ? { cert: paper.cert, key: paper.key } : { cert: paper.wrongCert, key: paper.wrongKey }) });
      socket.on('error', () => {});
      serve(secure, true);
    } else serve(socket, false);
  }).listen(0, '127.0.0.1');
  await new Promise((done) => front.once('listening', done));
  it.port = (front.address() as AddressInfo).port;
  it.close = async () => { for (const socket of open) socket.destroy(); await new Promise((done) => front.close(done)); };
  return it;
}
