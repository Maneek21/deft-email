/**
 * Who may do what with which mail. Everything that takes the id of a mailbox, thread, message, label, draft, outgoing mail, action or agent asks here.
 * An id that is somebody else's gets the same answer as an id that does not exist. An owner or admin of the workspace has no right of their own to anybody's mail.
 */
import { api, type Api } from '../../shared/api.ts';
import type { May } from '../../shared/types.ts';
import { goneOut, notAllowed, notFound, Refusal, type Asked } from '../http.ts';
import { mailboxOf } from '../store/names.ts';
import type { Store } from '../store/index.ts';

export type Person = { id: string; workspace: string; deft: string; name: string; email: string; role: 'owner' | 'admin' | 'member' | 'guest' };
export type AgentRight = 'read' | 'file' | 'draft';
export type Who =
  | { is: 'person'; person: Person; session: string }
  /** An agent works for one person and never may more than that person. */
  | { is: 'agent'; person: Person; agent: string; name: string; may: AgentRight[] };
export type Right = May;
export type Thing = { mailbox: string } | { thread: string } | { message: string } | { label: string } | { draft: string } | { outgoing: string } | { action: string } | { agent: string } | { device: string }
  /** A saved reply: whoever may call it reads it, and whoever may change it has `manage`. */
  | { reply: string }
  /** A rule of a mailbox: whoever may read there sees it, and whoever manages it may change it. */
  | { rule: string }
  /** The mail that one press of Send made, by the key of that press and the draft it was for. */
  | { pressed: string; of: string };
/** What a draft names: where it is written, and the thread and the mail it answers. */
type Names = { mailbox: string; thread: string | null; answers: string | null };

const RANK: Record<Right, number> = { read: 1, sort: 2, reply: 3, manage: 4 };

export type Access = {
  /** The one question. True only when the thing is there and this person or agent may. */
  may(who: Who, right: Right, thing: Thing): boolean;
  /** The same, and throws "not found" when not. */
  must(who: Who, right: Right, thing: Thing): void;
  /** The mailboxes a person or agent may read (or more), for lists, search and counts. */
  mailboxes(who: Who, right?: Right): string[];
  /** What a person may do in a mailbox, or null. */
  right(person: string, mailbox: string): Right | null;
  /** What a draft names now, for the guard of a change to it. */
  names(draft: string): Names;
  /** Whether this draft of theirs has gone out as a mail. */
  went(who: Who, draft: string): boolean;
  /** Called by http.ts for every request, before the part sees it. */
  guard(name: keyof Api, asked: { who: Who | null; in: unknown; params: Record<string, string>; missing: string[] }): void;
};

type Check<K extends keyof Api> = (asked: Asked<K>, access: Access, who: Who) => void;
const nothing = () => {};

/**
 * What each route touches and the right it takes. Every route of shared/api.ts must stand here: without it nothing compiles and the test of access fails.
 * `open` routes have no person yet. `nothing` is for routes that name no thing: they work only on what `mailboxes(who)` gives.
 */
export const guards: { [K in keyof Api]: 'open' | Check<K> } = {
  signInStart: 'open', signInFinish: 'open', signOut: nothing, me: nothing, settings: nothing,
  server: (_, __, who) => { if (who.person.role !== 'owner' && who.person.role !== 'admin') throw notAllowed('Only the owner and the admins of the workspace can see this.'); },

  devices: nothing, deviceKey: nothing, addDevice: nothing,
  changeDevice: ({ params }, access, who) => access.must(who, 'manage', { device: params.id }),
  dropDevice: ({ params }, access, who) => access.must(who, 'manage', { device: params.id }),

  guess: nothing, connect: nothing, connectFinish: nothing,
  reconnect: ({ params }, access, who) => access.must(who, 'manage', { mailbox: params.id }),
  changeMailbox: ({ params }, access, who) => access.must(who, 'manage', { mailbox: params.id }),
  removeMailbox: ({ params }, access, who) => access.must(who, 'manage', { mailbox: params.id }),
  addSendAs: ({ params }, access, who) => access.must(who, 'manage', { mailbox: params.id }),
  dropSendAs: ({ params }, access, who) => access.must(who, 'manage', { mailbox: params.id }),
  makeLabel: ({ params }, access, who) => access.must(who, 'sort', { mailbox: params.id }),
  changeLabel: ({ params }, access, who) => access.must(who, 'manage', { label: params.id }),
  dropLabel: ({ params }, access, who) => access.must(who, 'manage', { label: params.id }),
  checkNow: ({ params }, access, who) => access.must(who, 'read', { mailbox: params.id }),

  threads: (asked, access, who) => {
    if (asked.in.mailbox) access.must(who, 'read', { mailbox: asked.in.mailbox });
    if (asked.in.label) access.must(who, 'read', { label: asked.in.label });
  },
  thread: ({ params }, access, who) => access.must(who, 'read', { thread: params.id }),
  threadsById: (asked, access, who) => {
    asked.missing = asked.in.ids.filter((thread) => !access.may(who, 'read', { thread }));
    asked.in.ids = asked.in.ids.filter((thread) => !asked.missing.includes(thread));
    if (asked.in.ids.length === 0) throw notFound();
  },
  act: (asked, access, who) => {
    if (who.is === 'agent' && ((asked.in.do === 'move' && (asked.in.to === 'bin' || asked.in.to === 'spam')) || asked.in.do === 'own' || asked.in.do === 'remind')) throw notAllowed('An agent may not do that.', 'Ask the person to do it.');
    asked.missing = asked.in.threads.map((one) => one.id).filter((thread) => !access.may(who, asked.in.do === 'remind' ? 'read' : 'sort', { thread }));
    asked.in.threads = asked.in.threads.filter((one) => !asked.missing.includes(one.id));
    if (asked.in.threads.length === 0) throw notFound();
    if (asked.in.do === 'label') access.must(who, 'sort', { label: asked.in.label });
  },
  undo: ({ params }, access, who) => access.must(who, 'sort', { action: params.id }),
  block: ({ params }, access, who) => access.must(who, 'manage', { mailbox: params.id }),
  blocked: ({ params }, access, who) => access.must(who, 'manage', { mailbox: params.id }),

  rules: ({ params }, access, who) => access.must(who, 'read', { mailbox: params.id }),
  tryRule: ({ params }, access, who) => access.must(who, 'manage', { mailbox: params.id }),
  newRule: ({ params }, access, who) => access.must(who, 'manage', { mailbox: params.id }),
  changeRule: ({ params }, access, who) => access.must(who, 'manage', { rule: params.id }),
  dropRule: ({ params }, access, who) => access.must(who, 'manage', { rule: params.id }),
  putBack: ({ params }, access, who) => access.must(who, 'sort', { thread: params.id }),
  away: ({ params }, access, who) => access.must(who, 'manage', { mailbox: params.id }),
  setAway: ({ params }, access, who) => access.must(who, 'manage', { mailbox: params.id }),

  search: (asked, access, who) => { if (asked.in.mailbox) access.must(who, 'read', { mailbox: asked.in.mailbox }); },
  people: nothing,

  drafts: nothing,
  newDraft: ({ in: given }, access, who) => named({ mailbox: given.mailbox, thread: given.thread ?? null, answers: given.answers ?? null }, null, access, who),
  saveDraft: ({ params, in: { mailbox, thread, answers } }, access, who) => {
    if (access.went(who, params.id)) throw goneOut();
    access.must(who, 'reply', { draft: params.id });
    const was = access.names(params.id);
    named({ mailbox: mailbox ?? was.mailbox, thread: thread === undefined ? was.thread : thread, answers: answers === undefined ? was.answers : answers }, was, access, who);
  },
  notNow: ({ params }, access, who) => { if (access.went(who, params.id)) throw goneOut(); access.must(who, 'reply', { draft: params.id }); },
  dropDraft: ({ params }, access, who) => access.must(who, 'reply', { draft: params.id }),
  // A press whose answer was lost comes again when the draft is on its way already. It gets the same answer.
  send: ({ params, in: { key } }, access, who) => { if (!access.may(who, 'reply', { pressed: key, of: params.id })) access.must(who, 'reply', { draft: params.id }); },
  outgoing: nothing,
  takeBack: ({ params }, access, who) => access.must(who, 'reply', { outgoing: params.id }),
  hour: ({ params }, access, who) => access.must(who, 'reply', { outgoing: params.id }),
  settle: ({ params }, access, who) => access.must(who, 'reply', { outgoing: params.id }),
  replies: nothing,
  newReply: ({ in: { mailbox } }, access, who) => { if (mailbox) access.must(who, 'manage', { mailbox }); },
  changeReply: ({ params }, access, who) => access.must(who, 'manage', { reply: params.id }),
  dropReply: ({ params }, access, who) => access.must(who, 'manage', { reply: params.id }),
  addFile: ({ params }, access, who) => { if (access.went(who, params.id)) throw goneOut(); access.must(who, 'reply', { draft: params.id }); },
  draftFile: ({ params }, access, who) => access.must(who, 'read', { draft: params.id }),

  file: ({ params }, access, who) => access.must(who, 'read', { message: params.id }),
  message: ({ params }, access, who) => access.must(who, 'read', { message: params.id }),
  addresses: ({ params }, access, who) => access.must(who, 'read', { message: params.id }),
  source: ({ params }, access, who) => access.must(who, 'read', { message: params.id }),
  // auth.who() has read the signed address, asked for its thing here and put the person behind it into `who`.
  signed: 'open',
  unsubscribe: ({ params }, access, who) => access.must(who, 'reply', { message: params.id }),
  answerInvite: ({ params }, access, who) => access.must(who, 'reply', { message: params.id }),

  places: nothing,
  makeTask: ({ params }, access, who) => access.must(who, 'read', { thread: params.id }),
  makePage: ({ params }, access, who) => access.must(who, 'read', { thread: params.id }),
  keepFile: ({ params, in: given }, access, who) => { access.must(who, 'read', { thread: params.id }); access.must(who, 'read', { message: given.message }); },
  makeEvent: ({ params }, access, who) => access.must(who, 'read', { thread: params.id }),
  links: ({ params }, access, who) => access.must(who, 'read', { thread: params.id }),
  panel: ({ params }, access, who) => access.must(who, 'read', { thread: params.id }),
  askDefty: ({ params, in: given }, access, who) => {
    access.must(who, given.want === 'reply' ? 'reply' : 'read', { thread: params.id });
    for (const message of given.messages) access.must(who, 'read', { message });
  },

  notes: ({ params }, access, who) => access.must(who, 'read', { thread: params.id }),
  addNote: ({ params }, access, who) => access.must(who, 'read', { thread: params.id }),
  access: ({ params }, access, who) => access.must(who, 'read', { mailbox: params.id }),
  setAccess: ({ params }, access, who) => access.must(who, 'manage', { mailbox: params.id }),
  writing: ({ params }, access, who) => access.must(who, 'reply', { thread: params.id }),

  agents: nothing,
  newAgent: ({ in: given }, access, who) => { for (const mailbox of given.mailboxes) access.must(who, 'manage', { mailbox }); },
  dropAgent: ({ params }, access, who) => access.must(who, 'manage', { agent: params.id }),
  agentLog: nothing,

  events: nothing,
};

/**
 * A draft names a mailbox, a thread and the message it answers. As it will be, all three must be in the same mailbox.
 * Each must be there and theirs only when it is new in it: what somebody wrote can still be saved when the mail they answer is gone.
 */
function named(will: Names, was: Names | null, access: Access, who: Who): void {
  // What a draft answers is filled in from the mail and can be read in it, so an agent needs the right to read for that. With `draft` alone it writes new mail.
  if (who.is === 'agent' && !who.may.includes('read') && ((will.thread && will.thread !== was?.thread) || (will.answers && will.answers !== was?.answers))) throw notAllowed('This agent may not read mail, so it can not answer any.', 'Write a new mail, or give the agent the right to read.');
  if (will.mailbox !== was?.mailbox) access.must(who, 'reply', { mailbox: will.mailbox });
  if (will.thread && will.thread !== was?.thread) access.must(who, 'reply', { thread: will.thread });
  if (will.answers && will.answers !== was?.answers) access.must(who, 'reply', { message: will.answers });
  if ([will.thread, will.answers].some((one) => one && mailboxOf(one) !== will.mailbox)) throw new Refusal(400, 'not-understood', 'This answer belongs to another mailbox.', 'Open the mail and answer it there.');
}

/** Where a request can name a thread. */
type Named = { params: Record<string, string>; in: { thread?: string | null; ids?: string[]; threads?: { id: string }[] } | undefined };
export function createAccess(store: Store, options: { gmailApiAgents?: boolean } = {}): Access {
  const { db } = store;
  const mailboxRow = db.prepare<[string], { workspace: string; deft: string; person: string; shared: number; kind: string }>(
    'SELECT m.workspace, p.deft, m.person, m.shared, m.kind FROM mailboxes m JOIN people p ON p.id = m.person WHERE m.id = ?');
  const shareRow = db.prepare<[string, string], { may: Right }>('SELECT may FROM access WHERE mailbox = ? AND person = ?');
  const agentMailbox = db.prepare<[string, string], { mailbox: string }>('SELECT mailbox FROM agent_mailboxes WHERE agent = ? AND mailbox = ?');
  // A person's own mailboxes first, then the shared ones, each in the order they came.
  const near = db.prepare<{ person: string }, { id: string }>(`SELECT id FROM mailboxes WHERE person = @person OR (shared = 1 AND id IN (SELECT mailbox FROM access WHERE person = @person)) ORDER BY person <> @person, made_at, rowid`);
  const draftRow = db.prepare<[string], { person: string; mailbox: string; agent: string | null; edited: number }>('SELECT person, mailbox, agent, edited FROM drafts WHERE id = ? AND sent_at IS NULL');
  const sentRow = db.prepare<[string, string], { mailbox: string }>('SELECT mailbox FROM drafts WHERE id = ? AND person = ? AND sent_at IS NOT NULL');
  const outgoingRow = db.prepare<[string], { person: string; mailbox: string }>('SELECT person, mailbox FROM outgoing WHERE id = ?');
  const pressedRow = db.prepare<[string, string], { mailbox: string; draft: string }>('SELECT mailbox, draft FROM outgoing WHERE person = ? AND key = ?');
  const namesRow = db.prepare<[string], Names>('SELECT mailbox, thread, answers FROM drafts WHERE id = ?');
  const actionRow = db.prepare<[string], { person: string; agent: string | null; did: string }>("SELECT person, agent, what ->> 'do' AS did FROM actions WHERE id = ?");
  const actionMailboxes = db.prepare<[string], { mailbox: string }>('SELECT DISTINCT mailbox FROM action_messages WHERE action = ?');
  const agentRow = db.prepare<[string], { person: string }>('SELECT person FROM agents WHERE id = ? AND ended_at IS NULL');

  const rightIn = (person: string, id: string, row: { person: string; shared: number } | undefined): Right | undefined => (row?.person === person ? 'manage' : row?.shared ? shareRow.get(id, person)?.may : undefined);
  const mailbox = (who: Who, right: Right, id: string): boolean => {
    const row = mailboxRow.get(id);
    if (!row || row.workspace !== who.person.workspace || row.deft !== who.person.deft) return false;
    const has = rightIn(who.person.id, id, row);
    if (!has || RANK[has] < RANK[right]) return false;
    if (who.is === 'person') return true;
    if (options.gmailApiAgents === false && row.kind === 'gmail') return false;
    // An agent: its own list of mailboxes, never more than its person, and it never manages anything.
    if (right === 'manage' || !agentMailbox.get(who.agent, id)) return false;
    return who.may.includes(right === 'read' ? 'read' : right === 'sort' ? 'file' : 'draft');
  };

  /** Two threads can turn out to be one while a page is open. What it still says about the one that is gone is meant for the one that stayed. */
  const follow = (name: keyof Api, { params, in: given }: Named, who: Who): void => {
    const now = (thread: string) => { const box = mailboxOf(thread); return (['read', 'sort', 'reply'] as const).some((right) => mailbox(who, right, box)) ? store.mail(box).nowThread(thread) : thread; };
    if (api[name].path.startsWith('/api/threads/:id')) params.id = now(params.id!);
    if (typeof given?.thread === 'string') given.thread = now(given.thread);
    if (given?.ids) given.ids = [...new Set(given.ids.map(now))];
    if (given?.threads) given.threads = given.threads.map((one) => ({ ...one, id: now(one.id) }));
  };

  const access: Access = {
    may(who, right, thing) {
      if ('mailbox' in thing) return mailbox(who, right, thing.mailbox);
      if ('thread' in thing) return mailbox(who, right, mailboxOf(thing.thread)) && store.mail(mailboxOf(thing.thread)).hasThread(thing.thread);
      if ('message' in thing) return mailbox(who, right, mailboxOf(thing.message)) && store.mail(mailboxOf(thing.message)).hasMessage(thing.message);
      if ('label' in thing) return mailbox(who, right, mailboxOf(thing.label)) && store.mail(mailboxOf(thing.label)).hasLabel(thing.label);
      if ('draft' in thing) {
        // What somebody is writing is theirs alone, also in a shared mailbox.
        const draft = draftRow.get(thing.draft);
        if (!draft || draft.person !== who.person.id) return false;
        // An agent that only drafts may read nothing else, but it sees what it wrote.
        const drafts = who.is === 'agent' && who.may.includes('draft');
        if (!mailbox(who, right === 'manage' || drafts ? 'reply' : right, draft.mailbox)) return false;
        if (who.is === 'agent' && (draft.agent !== who.agent || (right !== 'read' && !drafts))) return false;
        if (who.is === 'agent' && right !== 'read' && draft.edited) throw new Refusal(409, 'person-has-it', 'The person has changed this draft, so an agent can not change it any more.', 'Write a new draft.');
        return true;
      }
      if ('reply' in thing) {
        const reply = db.prepare('SELECT person, mailbox FROM replies WHERE id = ?').get(thing.reply) as { person: string; mailbox: string | null } | undefined;
        if (!reply) return false;
        return reply.mailbox === null ? reply.person === who.person.id && (who.is === 'person' || (right !== 'manage' && who.may.includes('draft'))) : mailbox(who, right === 'manage' ? 'manage' : 'reply', reply.mailbox);
      }
      if ('rule' in thing) return mailbox(who, right, mailboxOf(thing.rule)) && db.prepare("SELECT 1 FROM mailboxes m, json_each(m.rules) r WHERE m.id = ? AND r.value ->> 'id' = ?").get(mailboxOf(thing.rule), thing.rule) !== undefined;
      if ('outgoing' in thing) {
        const out = outgoingRow.get(thing.outgoing);
        if (!out || who.is === 'agent') return false;
        if (right === 'read') return mailbox(who, 'read', out.mailbox);
        return out.person === who.person.id ? mailbox(who, 'reply', out.mailbox) : mailbox(who, 'manage', out.mailbox);
      }
      if ('pressed' in thing) {
        const out = who.is === 'person' ? pressedRow.get(who.person.id, thing.pressed) : undefined;
        if (out && out.draft !== thing.of) throw new Refusal(409, 'not-understood', 'Not sent. This press belongs to another mail.', 'Load the page again, then send it.');
        return out !== undefined && mailbox(who, right, out.mailbox);
      }
      if ('action' in thing) {
        const action = actionRow.get(thing.action);
        if (!action || action.person !== who.person.id || (who.is === 'agent' && action.agent !== who.agent)) return false;
        // Whom somebody waits for touches no mail.
        return actionMailboxes.all(thing.action).every((one) => mailbox(who, action.did === 'remind' ? 'read' : 'sort', one.mailbox));
      }
      // Asked for when it is needed: the table belongs to a part of its own.
      if ('device' in thing) return who.is === 'person' && db.prepare('SELECT person FROM push_devices WHERE id = ?').pluck().get(thing.device) === who.person.id;
      return who.is === 'person' && agentRow.get(thing.agent)?.person === who.person.id;
    },
    must(who, right, thing) { if (!access.may(who, right, thing)) throw notFound(); },
    right: (person, id) => rightIn(person, id, mailboxRow.get(id)) ?? null,
    names: (draft) => namesRow.get(draft)!,
    went(who, draft) { const sent = who.is === 'person' ? sentRow.get(draft, who.person.id) : undefined; return sent !== undefined && mailbox(who, 'reply', sent.mailbox); },
    mailboxes: (who, right = 'read') => near.all({ person: who.person.id }).map((row) => row.id).filter((id) => mailbox(who, right, id)),
    guard(name, asked) {
      const check = guards[name];
      if (check === 'open') return;
      if (!asked.who) throw notFound();
      follow(name, asked as Named, asked.who);
      (check as (asked: unknown, access: Access, who: Who) => void)(asked, access, asked.who);
    },
  };
  return access;
}
