/**
 * The world outside for the crash test: a mail server that writes down everything it takes, for each person, and the mailbox behind it. It lives in the process of the test, so it stays when the server dies.
 * The mail goes over a real line (SMTP with TLS) and through the real sender of the IMAP provider. Only the mailbox itself is made up: it answers over a second line.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { deserialize, serialize } from 'node:v8';
import { SMTPServer, type SMTPServerSession } from 'smtp-server';
import { OPERATION_HEADER } from '../../content/index.ts';
import { headerPart, headersOf } from '../../store/names.ts';
import type { RemoteMessage } from '../../providers/provider.ts';
import { certificates } from '../../providers/imap/test/rig.ts';
import type { dice } from '../../providers/imap/test/dice.ts';

/** What goes wrong on one line. `lost`: the mail was taken, and the line goes before the answer. The two of them, and only they, leave the sender in doubt. */
export type Fault = 'closed' | 'busy' | 'before' | 'half' | 'lost' | 'no';
export const DOUBT = new Set<Fault>(['half', 'lost']);
/** Moments at which the server can be killed. */
export const STAGES = ['hello', 'people', 'body', 'taken', 'answered'] as const;
export type Stage = (typeof STAGES)[number];
export type Asked = { name: string; args: unknown[] };
export type Told = { value: unknown } | { gone: string };

export type World = Awaited<ReturnType<typeof world>>;
export async function world(chance: ReturnType<typeof dice>, now: () => number, options: { filesSent: boolean; faults: number; /** What was taken, for whoever keeps a trace. */ heard?: (subject: string, words: string) => void }) {
  /** The truth: how often each person got each mail. By the subject, which stays the same for one mail a person wrote, and by the operation. */
  const got = new Map<string, Map<string, number>>(), byOperation = new Map<string, { people: Set<string>; at: number; times: number; words: string }>();
  /** Lines that broke at a moment that leaves the sender in doubt, by the operation. */
  const doubt = new Set<string>(), faults: Record<Fault, number> = { closed: 0, busy: 0, before: 0, half: 0, lost: 0, no: 0 };
  /** People the mail server does not know, for now. */
  const unknown = new Set<string>();
  let stage: { at: Stage; then: () => void } | null = null, calm = false;
  const reach = (at: Stage) => { if (stage?.at === at) { const { then } = stage; stage = null; then(); return true; } return false; };

  // ── The mailbox ───────────────────────────────────────────────
  const mails: RemoteMessage[] = [], sent = new Map<string, number[]>(), drafts = new Map<string, Uint8Array>();
  let count = 0;
  const head = (raw: Uint8Array, name: string) => headersOf(headerPart(raw)).get(name)?.[0] ?? '';
  const file = (raw: Uint8Array): string => {
    const ref = `sent/${++count}`, operation = head(raw, OPERATION_HEADER);
    mails.push({ ref, threadRef: null, place: 'sent', labels: [], unread: false, starred: false, at: now(), raw, headers: null, size: raw.length });
    sent.set(operation, [...sent.get(operation) ?? [], mails.length - 1]);
    return ref;
  };
  const gone = () => { throw Object.assign(new Error('gone'), { gone: 'gone' }); };
  const mailbox: Record<string, (...args: never[]) => unknown> = {
    check: () => ({ email: 'maya@studio.example', sendAs: [{ name: 'Maya', email: 'maya@studio.example' }], labels: [] }),
    // Only the newest: after a restore the mailbox is read again, and that is not what is tested here.
    page: () => ({ messages: mails.slice(-50).reverse(), cursor: null, total: Math.min(50, mails.length) }),
    changes: (state: string | null) => { const from = state === null ? mails.length : Number(state), some = mails.slice(from, from + 50); return { changes: some.map((message) => ({ is: 'new', message })), state: String(from + some.length), more: mails.length > from + 50, lost: false }; },
    all: () => mails.slice(-50).map(({ ref, place, labels, unread, starred }) => ({ ref, place, labels, unread, starred })),
    get: (refs: string[]) => mails.filter((one) => refs.includes(one.ref)),
    raw: (ref: string) => mails.find((one) => one.ref === ref)?.raw ?? gone(),
    apply: (refs: string[]) => refs.map((ref) => ({ ref, newRef: null, ok: true, text: null })),
    fileCopy: ({ operation, copy }: { operation: string; copy: Uint8Array }) => { const there = sent.get(operation)?.[0]; return there === undefined ? file(copy) : mails[there]!.ref; },
    findSent: (what: { operation: string } | { draft: string; elsewhere?: true }) => {
      const at = 'operation' in what ? sent.get(what.operation)?.[0] : mails.findIndex((one) => head(one.raw!, 'x-deft-mail-draft') === what.draft && !(what.elsewhere && head(one.raw!, OPERATION_HEADER)));
      return at === undefined || at < 0 ? { is: 'absent' } : { is: 'found', ref: mails[at]!.ref };
    },
    saveDraft: (before: string | null, bytes: Uint8Array) => { if (before && !drafts.delete(before)) gone(); const ref = `draft/${++count}`; drafts.set(ref, bytes); return ref; },
    readDraft: (ref: string) => { const raw = drafts.get(ref); return raw ? { ref, raw } : null; }, dropDraft: (ref: string) => (drafts.delete(ref) ? 'dropped' : 'gone'),
  };
  const line: Server = createServer((request, response) => {
    const parts: Buffer[] = [];
    request.on('data', (part: Buffer) => parts.push(part)).on('end', () => {
      const { name, args } = deserialize(Buffer.concat(parts)) as Asked;
      let told: Told;
      try { told = { value: mailbox[name]!(...args as never[]) }; } catch (error) { told = { gone: String((error as { gone?: string }).gone ?? error) }; }
      response.end(serialize(told));
    });
  });
  await new Promise<void>((done) => { line.listen(0, '127.0.0.1', done); });

  // ── The mail server ───────────────────────────────────────────
  const paper = certificates(), plans = new Map<string, Fault | null>();
  const plan = (session: SMTPServerSession) => plans.get(session.id) ?? null;
  const cut = (session: SMTPServerSession) => { for (const one of smtp.connections) if ((one as unknown as { id: string }).id === session.id) (one as unknown as { _socket: Socket })._socket.destroy(); };
  const say = (code: number, text: string) => Object.assign(new Error(text), { responseCode: code });
  const smtp = new SMTPServer({
    secure: true, key: paper.key, cert: paper.cert, logger: false, disableReverseLookup: true, authOptional: false, closeTimeout: 50, greetingDelay: 0,
    onConnect(session, done) {
      const fault = !calm && chance.chance(options.faults) ? chance.one(['closed', 'busy', 'before', 'half', 'lost', 'no'] as const) : null;
      plans.set(session.id, fault);
      if (fault) faults[fault]++;
      if (reach('hello') || fault === 'closed') return cut(session);
      done();
    },
    onAuth(_auth, session, done) { if (plan(session) === 'busy') done(say(454, 'Try again later')); else done(null, { user: 'maya' }); },
    onRcptTo(address, session, done) {
      if (reach('people')) return cut(session);
      if (plan(session) === 'before') return cut(session);
      if (unknown.has(address.address)) done(say(550, '5.1.1 No such person')); else done();
    },
    onData(stream, session, done) {
      const parts: Buffer[] = [], people = session.envelope.rcptTo.map((one) => one.address), fault = plan(session);
      let begun = false;
      stream.on('error', () => { /* The line was cut. Nothing was taken. */ });
      stream.on('data', (part: Buffer) => {
        parts.push(part);
        if (begun) return;
        begun = true;
        const operation = head(part, OPERATION_HEADER);
        if (fault === 'half') { doubt.add(operation); cut(session); } else if (reach('body')) cut(session);
      });
      stream.on('end', () => {
        const raw = Buffer.concat(parts), operation = head(raw, OPERATION_HEADER), subject = head(raw, 'subject').replace(/^Re: /, '');
        if (fault === 'no') return done(say(554, '5.7.1 Not this one'));
        // Taken. From here on these people have it, whatever becomes of the line.
        const one = got.get(subject) ?? new Map<string, number>();
        for (const person of people) one.set(person, (one.get(person) ?? 0) + 1);
        got.set(subject, one);
        options.heard?.(subject, `TAKEN ${operation} for ${people.map((person) => person.split('@')[0]).join(' ')}${fault ? `, and the line: ${fault}` : ''}`);
        const before = byOperation.get(operation);
        byOperation.set(operation, { people: new Set([...before?.people ?? [], ...people]), at: before?.at ?? performance.now(), times: (before?.times ?? 0) + 1, words: /W\d+-\d+-/.exec(raw.toString('latin1'))?.[0] ?? '' });
        if (options.filesSent) file(raw);
        if (reach('taken')) return cut(session);
        if (fault === 'lost') { doubt.add(operation); return cut(session); }
        done(null, 'taken');
        if (stage?.at === 'answered') setImmediate(() => reach('answered'));
      });
    },
    onClose(session) { plans.delete(session.id); },
  });
  smtp.on('error', () => { /* Lines break all the time here. */ });
  const port = await new Promise<number>((done) => { const server = smtp.listen(0, '127.0.0.1', () => done((server.address() as AddressInfo).port)); });

  return {
    got, byOperation, doubt, faults, unknown, sent, drafts, smtp: port, mailbox: (line.address() as AddressInfo).port, ca: paper.ca, filesSent: options.filesSent,
    /** Does this at the next mail, at this moment of it. */
    when(at: Stage, then: () => void) { stage = { at, then }; }, forget() { stage = null; },
    /** From now on nothing goes wrong. */
    calm() { calm = true; stage = null; },
    async close() { line.closeAllConnections(); await Promise.all([new Promise<void>((done) => { line.close(() => done()); }), new Promise<void>((done) => { smtp.close(() => done()); })]); },
  };
}
