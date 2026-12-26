/**
 * What an assistant can do here, one entry for each tool. Each goes through the routes that the page uses, with the key in place of a sign-in, so whatever is refused there is refused here. What has no route (`askToSend`, a file for a draft) asks the same guard.
 * A tool stands in the list only when the key has its right. None of them sends, deletes, puts anything in Deft or writes a note.
 */
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { api, type AgentDid, type AgentTried, type Api } from '../../shared/api.ts';
import type { Address, Draft } from '../../shared/types.ts';
import type { AgentRight } from '../auth/access.ts';
import { readAddresses } from '../content/addresses.ts';
import { withoutTurns } from '../content/ends.ts';
import { plainWordsApart, seenWordsApart, typeOf, withoutSigns } from '../content/index.ts';
import { escapeHtml } from '../content/tree.ts';
import { Refusal, type Deps } from '../http.ts';
import { asked as tellDevices } from '../push/index.ts';
import { askToSend } from '../send/index.ts';
import { draftRow, putFile } from '../send/drafts.ts';
import { mailboxOf } from '../store/names.ts';
import { found, FoundShape, listed, ListedShape, look, More, named, OneThread, piece, pointOf, ROOM, time, wholeOf, words, type Agent, FileShape } from './give.ts';
import { MAIL, STRANGERS } from './guide.ts';
import { looked, tried, wrote } from './log.ts';
import type { Route } from './mcp.ts';

type Call = { deps: Deps; who: Agent; route: Route };
type Tool = { name: string; title: string; needs: AgentRight | null; description: string; given: z.ZodType; gives: z.ZodType; hints: Record<string, boolean>; run(call: Call, given: never): Promise<unknown> };
const tool = <G extends z.ZodType, R extends z.ZodType>(one: { name: string; title: string; needs: AgentRight | null; description: string; given: G; gives: R; hints: Record<string, boolean>; run(call: Call, given: z.output<G>): Promise<z.input<R>> }): Tool => one as unknown as Tool;
/** Reading changes nothing, and what it gives comes from outside. Filing and drafting change something, and nothing is lost by it. */
const READS = { readOnlyHint: true, openWorldHint: true }, FILES = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }, WRITES = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
export const schemaOf = (one: z.ZodType, io: 'input' | 'output'): object => { const { $schema: _, ...schema } = z.toJSONSchema(one, { io }) as Record<string, unknown>; return schema; };
/** A "no" for the assistant itself, which can put it right. */
const wrong = (text: string, fix: string | null = null) => new Refusal(400, 'not-understood', text, fix);

/** One question to one of our routes, as the page would ask it. */
async function ask<K extends keyof Api>({ route }: Call, name: K, { params = {}, in: given }: { params?: Record<string, string>; in?: object } = {}): Promise<Api[K]['out'] extends z.ZodType ? z.output<Api[K]['out']> : never> {
  const { method, path } = api[name] as { method: string; path: string }, reads = method === 'GET', at = path.replace(/:(\w+)/g, (_, param: string) => encodeURIComponent(params[param]!));
  const query = reads && given ? `?${new URLSearchParams(Object.entries(given).flatMap(([key, value]): [string, string][] => (value === undefined ? [] : [[key, String(value)]])))}` : '';
  const answer = await route(`${at}${query}`, { method, ...(reads ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(given ?? {}) }) });
  return okay(answer);
}
async function okay(answer: Response): Promise<never> {
  const body = await answer.json() as { error?: { code: string; text: string; fix: string | null } };
  if (body.error) throw new Refusal(answer.status, body.error.code, body.error.text, body.error.fix);
  return body as never;
}

// ── Drafts ──────────────────────────────────────────────────────
const Mail = z.string().max(700).describe('"Ana Reed <ana@northwind.example>", or the address alone.');
const Who = z.array(Mail).max(100);
/**
 * What an assistant writes for a person to send, without what they would not see before they do: signs without a shape (`withoutSigns`, as for mail), and marks that turn letters around. `left`: what was taken out, in words for the assistant. `where`: "the text".
 */
function plainly(raw: string, where: string, left: string[]): string {
  const text = withoutTurns(withoutSigns(raw)).replace(/[\0-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, ''), n = [...raw].length - [...text].length;
  if (n) left.push(`${n} ${n === 1 ? 'sign' : 'signs'} in ${where} that nobody sees.`);
  return text;
}
const people = (all: string[] | undefined, left: string[]): Address[] | undefined => all?.map((one) => {
  const [read, more] = readAddresses(plainly(one, 'the people', left)), clean = (text: string) => plainly(text, 'the people', left);
  // A name can stand there in the letters of a mail head, =?utf-8?B?…?=, and is a name only now.
  const address = read && { name: clean(read.name), email: clean(read.email) };
  if (!address?.email.includes('@') || more) throw wrong(`"${one.slice(0, 100)}" is not one mail address.`);
  // "ana@northwind.example" <somebody@else.example>: whoever reads it reads the wrong one.
  if (!/\S@\S/.test(address.name.normalize('NFKC')) || address.name.toLowerCase() === address.email.toLowerCase()) return address;
  left.push(`The name beside ${address.email}, because it looks like another address.`);
  return { ...address, name: '' };
});
/** So many empty lines stand in a row, and so many blanks in one line. What comes far below or behind them a person can miss. */
const EMPTY = 5, BLANKS = 100;
function textFrom(raw: string, left: string[]): string {
  let empty = 0, n = 0, blanks = 0;
  const lines = plainly(raw.replace(/\r\n?|[\u2028\u2029]/g, '\n'), 'the text', left).trimEnd().replace(/(?:[^\S\n]|\u2800)+/g, (run) => { if (run.length <= BLANKS) return run; blanks += run.length - 1; return ' '; }).split('\n').filter((line) => { empty = /[^\s\u2800]/.test(line) ? 0 : empty + 1; if (empty <= EMPTY) return true; n++; return false; });
  if (n) left.push(`${n} empty ${n === 1 ? 'line' : 'lines'}: more than ${EMPTY} in a row push the rest out of sight.`);
  if (blanks) left.push(`${blanks} blanks inside a line: more than ${BLANKS} in a row push the rest out of sight.`);
  return lines.join('\n');
}
/** As the editor of the page writes it: each line stands by itself. */
const htmlOf = (text: string): string => text.split('\n').map((line) => `<div>${escapeHtml(line) || '<br>'}</div>`).join('').toWellFormed();
const DraftShape = z.object({
  draft: z.string(), revision: z.number().int().describe('Give it back when you change the draft.'), mailbox: z.string(), thread: z.string().nullable(), from: z.string(), text: z.string().describe('What is written, without the signature and the quoted mail. Those come by themselves.'),
  changed_by_person: z.boolean().describe('True: it is theirs now, and you can not change it any more.'), asked_to_send: z.boolean().describe('Every change of yours takes the question back.'), saved_at: z.string(), left_out: z.array(z.string()).describe('What was taken out of what you have just written, because the person would not see it.'),
  [MAIL]: z.object({ subject: z.string(), to: z.array(z.string()), cc: z.array(z.string()), bcc: z.array(z.string()), files: z.array(FileShape) }).describe('In an answer this comes from the mail that is answered.'),
});
const draftFor = async (draft: Draft, left: string[] = []): Promise<z.input<typeof DraftShape>> => ({
  draft: draft.id, revision: draft.revision, mailbox: draft.mailbox, thread: draft.thread, from: draft.from, text: draft.html ? (await seenWordsApart(draft.html)).text : '', changed_by_person: draft.edited, asked_to_send: draft.askedToSend !== null, saved_at: time(draft.savedAt), left_out: left,
  [MAIL]: { subject: words(draft.subject), to: draft.to.map(named), cc: draft.cc.map(named), bcc: draft.bcc.map(named), files: draft.files.map(({ id, name, type, size }) => ({ file: id, name: words(name), type, size })) },
} as z.input<typeof DraftShape>);
const own = ({ deps, who }: Call, id: string) => { deps.access.must(who, 'read', { draft: id }); return draftRow(deps, id)!; };

// ── Files ───────────────────────────────────────────────────────
/** What can be read as it is. A page or a drawing can hide words, so a person opens those. */
const isText = (type: string): boolean => /^text\/(?!html)/i.test(type) || /^application\/(json|xml|yaml|x-yaml|toml|sql|x-ndjson|rtf-text)$|\+json$/i.test(type);
const TEXT_MOST = 5_000_000;
/** The words of the last few files. A long one is asked for in many parts, and all of it has to be looked through for the first. */
const texts = new WeakMap<object, Map<string, { made: Promise<string>; clock: NodeJS.Timeout }>>(), TEXTS = { most: 4, ms: 10 * 60_000 };
function textOf({ store }: Deps, name: string, bytes: () => Promise<Uint8Array>): Promise<string> {
  const all = texts.get(store) ?? new Map<string, { made: Promise<string>; clock: NodeJS.Timeout }>(), known = all.get(name);
  if (known) return known.made;
  // The clock of one that goes earlier is stopped: it would hold on to all its words until it rings.
  const drop = (name: string, which = all.get(name)) => { if (!which || all.get(name) !== which) return; clearTimeout(which.clock); all.delete(name); };
  const one = { made: bytes().then(plainWordsApart), clock: setTimeout(() => drop(name, one), TEXTS.ms).unref() };
  texts.set(store, all); all.set(name, one);
  if (all.size > TEXTS.most) drop(all.keys().next().value!);
  one.made.catch(() => drop(name, one));
  return one.made;
}
async function fileOf(call: Call, mail: string, file: string) {
  const { save, until } = await ask(call, 'file', { params: { id: mail, file } }), one = call.deps.store.mail(mailboxOf(mail)).message(mail)?.files.find((other) => other.id === file);
  if (!one) throw new Refusal(404, 'no-file', 'This file is not in the mail.', 'Read the thread again.');
  return { one, save, until, bytes: async () => { const answer = await call.route(save); return answer.ok ? new Uint8Array(await answer.arrayBuffer()) : okay(answer); } };
}

// ── Filing ──────────────────────────────────────────────────────
const DOES = ['archive', 'bring_back', 'snooze', 'star', 'unstar', 'mark_read', 'mark_unread', 'add_label', 'remove_label', 'group'] as const;
const DID: Record<(typeof DOES)[number], AgentDid> = { archive: 'archive', bring_back: 'bring-back', snooze: 'snooze', star: 'star', unstar: 'unstar', mark_read: 'mark-read', mark_unread: 'mark-unread', add_label: 'label', remove_label: 'unlabel', group: 'group' };
const Filed = z.object({ action: z.string().describe('Give it to "undo".'), threads: z.array(z.object({ thread: z.string(), done: z.boolean(), why_not: z.string().nullable() })), undo_until: z.string().nullable() });
const filed = ({ id, threads, undoUntil }: { id: string; threads: { id: string; ok: boolean; text: string | null }[]; undoUntil: number | null }): z.input<typeof Filed> => ({ action: id, threads: threads.map((one) => ({ thread: one.id, done: one.ok, why_not: one.text })), undo_until: undoUntil === null ? null : time(undoUntil) });

const Cursor = z.string().max(500).optional().describe('"more" of the answer before.');
export const TOOLS: Tool[] = [
  tool({
    name: 'mailboxes', title: 'Mailboxes', needs: null, hints: { readOnlyHint: true, openWorldHint: false },
    description: 'Start here. Says whose mail this is, which mailboxes you may open, what you may do in each, and their labels and folders. You can never send, delete or share anything.',
    given: z.object({}), gives: z.object({
      person: z.object({ name: z.string(), email: z.string() }), now: z.string(),
      mailboxes: z.array(z.object({ mailbox: z.string(), name: z.string(), email: z.string(), shared_with_others: z.boolean(), you_may: z.array(z.enum(['read', 'file', 'draft'])), unread: z.number().int().nullable(), trouble: z.string().nullable().describe('Why mail does not come in right now.'), labels: z.array(z.object({ label: z.string(), name: z.string(), folder: z.boolean().describe('A folder holds a thread in place of the inbox.') })) })),
    }),
    async run(call) {
      const { deps: { store, access }, who } = call, mail = who.may.includes('read') ? await ask(call, 'me') : null, near = [...new Set((['read', 'sort', 'reply'] as const).flatMap((right) => access.mailboxes(who, right)))];
      return {
        person: { name: who.person.name, email: who.person.email }, now: time(store.now()),
        mailboxes: near.map((id) => {
          const box = store.mailbox(id)!, seen = mail?.mailboxes.find((one) => one.id === id);
          return { mailbox: id, name: box.name, email: box.email, shared_with_others: box.shared, you_may: (['read', 'file', 'draft'] as const).filter((right) => access.may(who, right === 'read' ? 'read' : right === 'file' ? 'sort' : 'reply', { mailbox: id })), unread: seen?.unread ?? null, trouble: box.health.state === 'signed-out' || box.health.state === 'trouble' ? `${box.health.text} ${box.health.fix}` : null, labels: (mail?.labels ?? []).filter((one) => one.mailbox === id).map((one) => ({ label: one.id, name: one.name, folder: one.kind === 'folder' })) };
        }),
      };
    },
  }),
  tool({
    name: 'list_threads', title: 'List threads', needs: 'read', hints: READS,
    description: `The threads in one place, the newest first, a page at a time. Use it to see what is there: where "inbox" with group "needs" is what waits for the person, where "waiting" is where they wait for an answer. It gives only the first words of each. Use "read_thread" for all of them and "search" to find something. ${STRANGERS}`,
    given: z.object({ where: z.enum(['inbox', 'snoozed', 'archive', 'sent', 'starred', 'all', 'waiting', 'spam', 'bin']).default('inbox'), group: z.enum(['needs', 'waiting', 'rest']).optional().describe('Only with "inbox".'), mailbox: z.string().max(200).optional(), label: z.string().max(200).optional().describe('From "mailboxes".'), limit: z.number().int().min(1).max(50).default(20), cursor: Cursor }),
    gives: z.object({ threads: z.array(ListedShape), total: z.number().int(), more: More }),
    async run(call, given) {
      const page = await ask(call, 'threads', { in: given });
      looked(call.deps, call.who, 'list');
      return { threads: await listed(call.deps, call.who, page.threads), total: page.total, more: page.cursor };
    },
  }),
  tool({
    name: 'search', title: 'Search mail', needs: 'read', hints: READS,
    description: `Finds threads by words and by the same marks as the search field of the page: from:ana to:me cc: subject:invoice "exactly these words" has:file is:unread is:starred in:archive (inbox, sent, snoozed, spam, bin, anywhere, or a label) label:clients before:2026-03-01 after:2026-01 newer_than:7d older_than:1y, and a minus in front turns one around. All of them must fit. Each thread comes once, with the mail that fits. ${STRANGERS}`,
    given: z.object({ query: z.string().min(1).max(1000), mailbox: z.string().max(200).optional(), cursor: Cursor }),
    gives: z.object({ threads: z.array(FoundShape), note: z.string().nullable(), more: More }),
    async run(call, { query, ...given }) {
      const page = await ask(call, 'search', { in: { q: query, ...given } });
      looked(call.deps, call.who, 'search');
      return { threads: await found(call.deps, call.who, page.hits), note: { no: null, 'asking-provider': 'The mailbox is not filled yet, and its provider is being asked. Search again in some seconds for more.', 'provider-away': 'The mailbox is not filled yet, and its provider could not be asked. There may be more.' }[page.more], more: page.cursor };
    },
  }),
  tool({
    name: 'read_thread', title: 'Read a thread', needs: 'read', hints: READS,
    description: `The mails of one thread as plain text, the newest first: who wrote, when, what a person sees of it, and its files. "new" marks what came since you last read it. Reading does not mark anything as read for the person. A long thread comes in parts: go on with "more". ${STRANGERS}`,
    given: z.object({ thread: z.string().max(200), cursor: Cursor }), gives: OneThread,
    async run(call, { thread: id, cursor }) {
      const thread = await ask(call, 'thread', { params: { id } }), point = pointOf(cursor), version = point ? Math.min(point.version, thread.version) : thread.version;
      // What came between two parts was given in none of them, so what is written down is the version of the first. A later one that was read whole meanwhile stays.
      const last = Number(looked(call.deps, call.who, 'read', { thread: thread.id, of: (before) => String(point ? Math.max(version, Number(before ?? 0)) : version) }) ?? 0);
      return wholeOf(call.deps, call.who, thread, point, point?.before ?? last, version);
    },
  }),
  tool({
    name: 'read_file', title: 'Read a file', needs: 'read', hints: READS,
    description: `A file of a mail. One that is plain text comes as text, a long one in parts. For any other you get an address that works for some minutes, without your key: open it if you can read such a file, or tell the person. ${STRANGERS}`,
    given: z.object({ mail: z.string().max(200), file: z.string().max(200), cursor: Cursor }),
    gives: z.object({ size: z.number().int(), address: z.string().nullable(), address_works_until: z.string().nullable(), [MAIL]: z.object({ name: z.string(), type: z.string(), text: z.string().nullable() }), more: More }),
    async run(call, { mail, file, cursor }) {
      const { one, save, until, bytes } = await fileOf(call, mail, file), thread = call.deps.store.mail(mailboxOf(mail)).message(mail)!.thread;
      looked(call.deps, call.who, 'read-file', { thread });
      if (!isText(one.type) || one.size > TEXT_MOST) return { size: one.size, address: `${call.deps.config.url}${save}`, address_works_until: time(until), [MAIL]: { name: words(one.name), type: one.type, text: null }, more: null } as never;
      const text = await textOf(call.deps, `${mail} ${file}`, bytes), at = Math.max(0, Math.min(text.length, Number.parseInt(cursor ?? '0', 10) || 0)), part = piece(text, at, ROOM), end = at + part.length;
      return { size: one.size, address: null, address_works_until: null, [MAIL]: { name: words(one.name), type: one.type, text: part }, more: end < text.length ? String(end) : null } as never;
    },
  }),
  tool({
    name: 'file_threads', title: 'Sort and file threads', needs: 'file', hints: FILES,
    description: 'Does one thing to one or more threads: archive, bring_back (to the inbox), snooze (with "until"), star, unstar, mark_read, mark_unread, add_label and remove_label (with "label" from "mailboxes"; a folder takes the thread out of the inbox), group (with "group"). Name the version of each thread that you have seen: mail that came after it stays where it is, and a thread with such mail is not put into another group. It can not delete, move to spam, or end a reminder of the person. "undo" takes it back for an hour.',
    given: z.object({ threads: z.array(z.object({ thread: z.string().max(200), version: z.number().int() })).min(1).max(100), do: z.enum(DOES), until: z.iso.datetime({ offset: true }).optional().describe('For "snooze": 2026-03-02T08:00:00+01:00'), label: z.string().max(200).optional(), group: z.enum(['needs', 'waiting', 'rest']).optional(), key: z.uuid().optional().describe('Made by you. The same key does the same thing only once.') }),
    gives: Filed,
    async run(call, { threads, do: does, until, label, group, key = randomUUID() }) {
      const need = <T>(value: T | undefined, name: string): T => { if (value === undefined) throw wrong(`"${does}" needs "${name}".`); return value; };
      const what = () => {
        switch (does) {
          case 'archive': return { do: 'move', to: 'archive' };
          case 'bring_back': return { do: 'move', to: 'inbox' };
          case 'snooze': { const at = Date.parse(need(until, 'until')); if (at <= call.deps.store.now()) throw wrong('This time is over already.'); return { do: 'snooze', until: at }; }
          case 'star': case 'unstar': return { do: 'star', star: does === 'star' };
          case 'mark_read': case 'mark_unread': return { do: 'read', read: does === 'mark_read' };
          case 'add_label': case 'remove_label': return { do: 'label', label: need(label, 'label'), on: does === 'add_label' };
          case 'group': return { do: 'group', group: need(group, 'group') };
        }
      };
      const { db } = call.deps.store, asks: Record<string, unknown> = what(), known = db.prepare("SELECT 1 FROM agent_log l JOIN agents a ON a.id = l.agent WHERE a.person = ? AND l.what LIKE '% ' || ?").get(call.who.person.id, key), before = db.prepare('SELECT agent, what FROM actions WHERE id = ?').get(key) as { agent: string | null; what: string } | undefined;
      if (before) { const did = JSON.parse(before.what) as Record<string, unknown>; if (before.agent !== call.who.agent || Object.keys(asks).some((name) => did[name] !== asks[name])) throw wrong('Something else was done with this key already.', 'Make a new key for each thing.'); }
      // What it did is known for a month, and that somebody's agent has used it for longer.
      else if (known !== undefined) throw wrong('This key was used before.', 'Make a new key for each thing.');
      const done = await ask(call, 'act', { in: { id: key, threads: threads.map(({ thread, version }) => ({ id: thread, seen: version })), ...asks } });
      if (known === undefined) for (const one of done.threads) if (one.ok) wrote(call.deps, call.who, DID[does], { thread: one.id, of: key });
      // Some of them stay as they are: because they are not there for this agent, or because it could not be done.
      for (const why of new Set(done.threads.flatMap((one) => (one.ok ? [] : [call.deps.access.may(call.who, 'sort', { thread: one.id }) ? 'stays' as const : 'closed' as const])))) tried(call.deps, call.who, 'file_threads', why);
      return filed(done);
    },
  }),
  tool({
    name: 'undo', title: 'Undo', needs: 'file', hints: FILES,
    description: 'Takes back one of your own actions of the last hour, by the "action" that "file_threads" gave you. What somebody has changed since stays as it is now.',
    given: z.object({ action: z.uuid() }), gives: Filed,
    async run(call, { action }) {
      const again = call.deps.store.db.prepare('SELECT 1 FROM actions WHERE id = ? AND undone_at IS NOT NULL').get(action) !== undefined, done = await ask(call, 'undo', { params: { id: action } });
      if (!again) for (const one of done.threads) if (one.ok) wrote(call.deps, call.who, 'undo', { thread: one.id });
      if (!again && done.threads.some((one) => !one.ok)) tried(call.deps, call.who, 'undo', 'stays');
      return filed(done);
    },
  }),
  tool({
    name: 'write_draft', title: 'Write a draft', needs: 'draft', hints: { ...WRITES, idempotentHint: true },
    description: 'Writes a draft: a new mail, an answer to a mail, or one that passes a mail on. Nobody gets it before the person has read it and pressed Send. For an answer name the "mail" and leave out the people and the subject: they are filled in, and so are the signature and the quoted mail. An answer keeps the subject of its thread. Make a new key for each draft. The same key again gives the draft as it stands now, also with what the person has changed since. Write in the language of the mail, and only what you know.',
    given: z.object({ key: z.uuid(), kind: z.enum(['new', 'reply', 'reply_all', 'forward']), mailbox: z.string().max(200), mail: z.string().max(200).optional().describe('The mail that is answered or passed on. Needs the right to read.'), text: z.string().max(200_000).describe('Plain text. An empty line makes a paragraph.'), to: Who.optional(), cc: Who.optional(), bcc: Who.optional(), subject: z.string().max(2000).optional() }),
    gives: DraftShape,
    async run(call, { key, kind, mailbox, mail, text, subject, ...given }) {
      if (kind !== 'new' && !mail) throw wrong(`"${kind}" needs the "mail" that it is about.`);
      if (kind === 'new' && mail) throw wrong('A new mail answers none.', 'Leave out "mail", or choose "reply".');
      if (subject !== undefined && isAnswer(kind)) throw keepsSubject();
      const left: string[] = [], known = call.deps.store.db.prepare('SELECT 1 FROM drafts WHERE person = ? AND key = ?').get(call.who.person.id, key) !== undefined;
      const draft = await ask(call, 'newDraft', { in: { key, mode: kind === 'reply_all' ? 'all' : kind, mailbox, ...(mail ? { answers: mail } : {}), html: htmlOf(textFrom(text, left)), ...lines(given, left), ...(subject === undefined ? {} : { subject: plainly(subject, 'the subject', left) }) } });
      // A key that is known gives its draft as it is, and nothing of this was written.
      if (known) return draftFor(draft);
      wrote(call.deps, call.who, 'draft', { mailbox: draft.mailbox, thread: draft.thread, of: draft.id });
      return draftFor(draft, left);
    },
  }),
  tool({
    name: 'change_draft', title: 'Change a draft', needs: 'draft', hints: WRITES,
    description: 'Changes a draft that you wrote. Give only what changes. "text" takes the place of the whole text. A question to send it is taken back by this: ask again when it is ready. An answer keeps the subject of its thread. It can not change a draft of the person, or one of yours that the person has touched: then write a new one, or leave it to them.',
    given: z.object({ draft: z.string().max(200), revision: z.number().int(), text: z.string().max(200_000).optional(), to: Who.optional(), cc: Who.optional(), bcc: Who.optional(), subject: z.string().max(2000).optional(), take_out_files: z.array(z.string().max(200)).max(100).optional() }),
    gives: DraftShape,
    async run(call, { draft: id, revision, text, subject, take_out_files: out, ...given }) {
      const row = own(call, id), { files = [], mode = 'new' } = JSON.parse(row.body) as Partial<Draft>, left: string[] = [];
      if (subject !== undefined && isAnswer(mode)) throw keepsSubject();
      // A page keeps both when two have written. An assistant has only itself to ask.
      if (row.revision !== revision && row.edited === 0 && row.sent_at === null) throw new Refusal(409, 'newer-draft', `This draft is at revision ${row.revision} by now.`, 'Call "write_draft" with its key once more to see it, then change that.');
      const { draft } = await ask(call, 'saveDraft', { params: { id }, in: { revision, ...(text === undefined ? {} : { html: htmlOf(textFrom(text, left)) }), ...lines(given, left), ...(subject === undefined ? {} : { subject: plainly(subject, 'the subject', left) }), ...(out?.length ? { files: files.filter((one) => !out.includes(one.id)) } : {}) } });
      wrote(call.deps, call.who, 'change-draft', { mailbox: draft.mailbox, thread: draft.thread, of: draft.id });
      return draftFor(draft, left);
    },
  }),
  tool({
    name: 'add_file', title: 'Add a file to a draft', needs: 'draft', hints: WRITES,
    description: 'Puts a file into a draft that you wrote: words of yours as "text", other bytes as "base64", or a file of another mail with "mail" and "file" (needs the right to read). A question to send the draft is taken back by this: ask again when it is ready. Large files belong into the hands of the person.',
    given: z.object({ draft: z.string().max(200), name: z.string().max(200).optional().describe('With its ending: notes.txt'), text: z.string().max(3_000_000).optional(), base64: z.string().max(4_500_000).optional(), mail: z.string().max(200).optional(), file: z.string().max(200).optional() }),
    gives: DraftShape,
    async run(call, { draft: id, name, text, base64, mail, file }) {
      const { deps, who } = call;
      const guard = () => deps.access.guard('addFile', { who, params: { id }, in: undefined, missing: [] });
      guard();
      if ([text, base64, mail].filter((one) => one !== undefined).length !== 1 || (mail !== undefined) !== (file !== undefined)) throw wrong('Give one of these: "text", "base64", or "mail" and "file".');
      if (mail === undefined && !name) throw wrong('The file needs a "name", with its ending.');
      const packed = base64?.replace(/\s/g, ''), left: string[] = [];
      if (packed !== undefined && !/^[A-Za-z0-9+/]*={0,2}$/.test(packed)) throw wrong('This is not base64.');
      const own_ = packed === undefined ? null : Buffer.from(packed, 'base64');
      // Read back it says the same. One that was cut off does not, and the file would be broken.
      if (own_ && own_.toString('base64') !== packed) throw wrong('This base64 is not whole: its end is missing.', 'Send all of it, with the "=" at its end.');
      const from = mail !== undefined && file !== undefined ? await fileOf(call, mail, file) : null, bytes = from ? await from.bytes() : text !== undefined ? new TextEncoder().encode(text) : new Uint8Array(own_!), title = plainly(name ?? from!.one.name, 'the name of the file', left);
      guard();
      await putFile(deps, who, id, { name: title, type: from?.one.type ?? typeOf(title, '', bytes), bytes });
      const row = own(call, id);
      wrote(deps, who, 'add-file', { mailbox: row.mailbox, thread: row.thread, of: id });
      return again(call, id, left);
    },
  }),
  tool({
    name: 'saved_replies', title: 'Saved replies', needs: 'draft', hints: { readOnlyHint: true, openWorldHint: false },
    description: 'The short texts that the person, or their team for a shared mailbox, keeps for answers. Look here before you write: they say how these people like to put it. {first name} stands for whoever the mail goes to. You can not change them.',
    given: z.object({}), gives: z.object({ replies: z.array(z.object({ name: z.string(), mailbox: z.string().nullable().describe('For everybody who sends from it. Null: the person’s own.'), text: z.string() })) }),
    async run(call) {
      const { replies } = await ask(call, 'replies'), out: { name: string; mailbox: string | null; text: string }[] = [];
      looked(call.deps, call.who, 'replies');
      // One after the other, like the mails of a list (give.ts).
      for (const { name, mailbox, html } of replies) out.push({ name, mailbox, text: (await look(call.deps, html)).text });
      return { replies: out };
    },
  }),
  tool({
    name: 'ask_to_send', title: 'Ask the person to send a draft', needs: 'draft', hints: { ...WRITES, idempotentHint: true },
    description: 'Tells the person that a draft of yours is ready, with one line that they see beside it: what it is, and what they should look at. It does not send. The person reads the draft and presses Send, changes it, or says "Not now". Ask once for each draft and do not wait for an answer.',
    given: z.object({ draft: z.string().max(200), note: z.string().trim().min(1).max(300).describe('One line for the person: "Says yes to Thursday, please look at the price."') }), gives: DraftShape,
    async run(call, { draft: id, note }) {
      const { deps, who } = call;
      deps.access.must(who, 'reply', { draft: id });
      const row = own(call, id), { to = [], cc = [], bcc = [] } = JSON.parse(row.body) as Partial<Draft>;
      if (![...to, ...cc, ...bcc].length) throw wrong('This draft goes to nobody yet.', 'Say with "change_draft" who gets it.');
      const draft = askToSend(deps, who, id, words(note.replace(/\s+/g, ' ')));
      tellDevices(deps, draft.mailbox, who.person.id, draft.id);
      wrote(deps, who, 'ask', { mailbox: draft.mailbox, thread: draft.thread, of: id });
      return draftFor(draft);
    },
  }),
];
/** The lines of people that were given. One that was not given stays as it is. */
const lines = (given: { to?: string[] | undefined; cc?: string[] | undefined; bcc?: string[] | undefined }, left: string[]) => Object.fromEntries((['to', 'cc', 'bcc'] as const).flatMap((line) => (given[line] === undefined ? [] : [[line, people(given[line], left)]])));
/** The draft as it stands now, by the key it was begun with. */
const again = async (call: Call, id: string, left: string[]) => { const row = own(call, id); return draftFor(await ask(call, 'newDraft', { in: { key: row.key, mode: 'new', mailbox: row.mailbox } }), left); };
/** The page does not show the subject of an answer, because it is the one of the thread. So an answer has no other one. */
const isAnswer = (kind: string): boolean => kind === 'reply' || kind === 'reply_all' || kind === 'all';
const keepsSubject = () => wrong('An answer keeps the subject of its thread, so it takes no other one.', 'Leave out "subject".');
export const toolsFor = (may: AgentRight[]): Tool[] => TOOLS.filter(({ needs }) => needs === null || may.includes(needs));

/** So many calls a minute are taken from one key. */
export const CALLS = { most: 300, ms: 60_000 };
const calls = new WeakMap<object, Map<string, { from: number; n: number }>>();
function count({ store }: Deps, agent: string): void {
  const all = calls.get(store) ?? new Map<string, { from: number; n: number }>(), at = store.now(), one = all.get(agent);
  calls.set(store, all);
  if (!one || at - one.from >= CALLS.ms || at < one.from) all.set(agent, { from: at, n: 1 }); else if (++one.n > CALLS.most) throw new Refusal(429, 'slow-down', 'These are too many calls for one minute.', 'Go on in a minute, and ask for more at once: "list_threads" takes a limit.');
}

/**
 * What goes one after the other, by its name: what agents do to the drafts of one person, because a look at what is there and what is written after it are two steps, and Deft may be asked between them. And what one key reads: mail is looked through at one place for the whole server, so an assistant that reads without end holds up nobody but itself.
 */
const turns = new WeakMap<object, Map<string, Promise<unknown>>>();
async function inTurn<T>({ store }: Pick<Deps, 'store'>, name: string, work: () => Promise<T>): Promise<T> {
  const all = turns.get(store) ?? new Map<string, Promise<unknown>>(), done = (all.get(name) ?? Promise.resolve()).then(work, work);
  turns.set(store, all); all.set(name, done);
  try { return await done; } finally { if (all.get(name) === done) all.delete(name); }
}
/** Why a "no" is one that the person hears of: the agent wanted something that is not for it. A call that was only put wrongly is none. */
const whyNot = ({ status, code }: Refusal): AgentTried['why'] | null => (code === 'person-has-it' || code === 'has-draft' ? 'theirs' : code === 'too-late' ? 'stays' : status === 403 ? 'right' : status === 404 ? 'closed' : null);
/** A tool that is there and that this key has no right to. It counts like any other call. */
export function notForIt(deps: Deps, who: Agent, name: string): void { if (!TOOLS.some((one) => one.name === name)) return; count(deps, who.agent); tried(deps, who, name, 'right'); }
/** Does what one tool does. Whatever is refused comes back as an answer with words, so that the assistant can go on or tell its person. `held`: why nothing can be done for this person now, while the key itself is right. */
export async function doTool(deps: Deps, who: Agent | null, held: Refusal | null, route: Route, name: string, raw: unknown): Promise<object> {
  try {
    if (!who) throw held!;
    count(deps, who.agent);
    const one = TOOLS.find((other) => other.name === name)!, given = one.given.safeParse(raw);
    if (!given.success) throw wrong(`This was not understood: ${given.error.issues.slice(0, 5).map((issue) => `${issue.path.join('.') || 'all of it'}: ${issue.message}`).join('; ')}.`);
    const open = () => JSON.stringify((['read', 'sort', 'reply'] as const).map((right) => deps.access.mailboxes(who, right)));
    const run = async () => {
      const before = open(), value = await one.run({ deps, who, route }, given.data as never);
      // Reading takes a moment. Whoever has lost a mailbox, or the key, meanwhile gets nothing of it.
      deps.auth.still(who);
      if (open() !== before) throw new Refusal(409, 'changed-since', 'What this key may open has changed just now.', 'Ask for "mailboxes", and then once more.');
      return value;
    };
    const value = await (one.needs && one.hints.readOnlyHint ? inTurn(deps, `reads ${who.agent}`, run) : one.needs === 'draft' ? inTurn(deps, who.person.id, run) : run());
    return { content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value };
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    const why = whyNot(error);
    if (who && why) tried(deps, who, name, why);
    return { content: [{ type: 'text', text: [error.text, error.fix].filter(Boolean).join(' ') }], isError: true };
  }
}
