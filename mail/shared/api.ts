/**
 * Every address of the server, with what goes in and what comes out.
 * A route here is served by exactly one folder under `server/` (its `by`), and that folder is the only one that changes it.
 * All routes want `Authorization: Bearer <session>`, except where `open` is true. There are no cookies.
 * What a browser fetches by itself (a picture, a download) has a signed address: made for one thing and one session, valid for minutes.
 * Every route is for signed-in people only, unless `agent` names the right that an agent's key needs for it. Then `/mcp` can ask it for that agent, and it works only for the mailboxes of that key. Sent to a route itself, the key opens nothing.
 * No route that sends, that puts something in Deft, or that writes a note has `agent`. With `file`, an agent can archive, bring back, snooze,
 * star, label, group and mark as read. It cannot use the bin, spam, `own`, `remind`, `mute` or `block`, and it sees and changes only drafts it made itself.
 * Every request that changes something carries `X-Email-Server: <number>`: the number the page had from `me` WHEN THE PERSON PRESSED. Waiting work keeps
 * that number, also over a new sign-in. The number is new after a restore from a backup: an older one is answered with code `server-restored` and
 * nothing is done. The page then drops waiting sends and actions, says so, keeps writing that was not saved as a new draft with `mayHaveGone`,
 * and reads everything again.
 */
import { z } from 'zod';
import { OWN_WORDS } from './defty.ts';
import {
  Action, Address, Attachment, Away, DeftLink, DeftPerson, Draft, DraftBody, Id, Label, Mailbox, May, Message, Note, Outgoing, PersonPanel, Reply, Rule, RuleThen, RuleWhen, Thread, ThreadRow, Time, Where, Group,
} from './types.ts';

type Route = {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; path: string; by: Folder;
  agent?: 'read' | 'file' | 'draft'; open?: boolean; in?: z.ZodType; out: z.ZodType | 'stream' | 'bytes';
};
export type Folder = 'auth' | 'mailboxes' | 'threads' | 'send' | 'content' | 'search' | 'deft' | 'agents' | 'team' | 'events' | 'push' | 'replies' | 'rules' | 'away';
const route = <const R extends Route>(one: R) => one;
const Ok = z.object({ ok: z.literal(true) });
const Cursor = z.string().max(500);

export const Me = z.object({
  /** Inside a frame, Deft names its current person and workspace. The page shows nothing until both are these. */
  person: DeftPerson, workspace: z.object({ id: Id, name: z.string(), url: z.string() }), role: z.enum(['owner', 'admin', 'member', 'guest']),
  mailboxes: z.array(Mailbox), labels: z.array(Label),
  settings: z.object({ undoSeconds: z.number().int().min(5).max(30), pictures: z.enum(['ask', 'show']), theme: z.enum(['system', 'light', 'dark']), notify: z.enum(['all', 'needs', 'none']), /** Send archives the thread that is answered. The page says so with each mail (`archive` in `send`). */ archive: z.boolean() }),
  /** See `X-Email-Server` above. */
  server: z.string(),
  /** The number of the server that the backup was made on, when this one was set back to a backup. What a page knows from any other server can not be told older or newer than what is here. */
  from: z.string().nullish(),
  /** The number of the newest event at the moment this was read. The event stream starts from it. */
  event: z.number().int(),
});

/** A mail server: its name, its port, and how the line is made safe. */
export const Door = z.object({ host: z.string(), port: z.number().int(), tls: z.enum(['tls', 'starttls']) });
/** How a mailbox is connected. Secrets go in and never come out. */
export const Connect = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('password'), email: z.string().max(320), password: z.string().max(500), name: z.string().max(200).optional(),
    /** Left out for the providers we know: found from the address. */
    servers: z.object({ imap: Door, smtp: Door, user: z.string().optional() }).optional() }),
  /** `browser`: a secret this browser made and keeps. `connectFinish` takes the answer only with the same one. */
  z.object({ kind: z.literal('google'), browser: z.string().min(20).max(200), alsoFor: z.literal('away').optional() }), z.object({ kind: z.literal('microsoft'), browser: z.string().min(20).max(200), /** One more permission for a mailbox that is here: to change the automatic reply. */ alsoFor: z.literal('away').optional() }),
]);
/** What the setup screen shows once an address is typed: whose mail it is, how to sign in, and the steps to get an app password. */
export const Guess = z.object({
  provider: z.string(), way: z.enum(['google', 'microsoft', 'password', 'servers']), alsoPassword: z.boolean(),
  steps: z.array(z.object({ text: z.string(), url: z.string().nullable() })), /** Found from the address. With `servers` they are a proposal: the page fills them in and the person looks at them. */ servers: z.object({ imap: Door, smtp: Door }).nullable(),
});

/**
 * The automatic reply of a mailbox. `at`: `here` when it is set from this page, `there` when only on the page of the provider (`url`, where the setup knows it). `away` null: nobody knows what is set there.
 * `needs`: the provider wants the person to allow it first (`reconnect` with `alsoFor`). `two`: it has other words for people outside of the company.
 */
const Answers = z.object({ at: z.enum(['here', 'there']), provider: z.string(), url: z.string().nullable(), needs: z.boolean(), two: z.boolean(), away: Away.nullable() });
const Page = z.object({ threads: z.array(ThreadRow), cursor: Cursor.nullable(), total: z.number().int(), groups: z.record(Group, z.object({ count: z.number().int(), unread: z.number().int() })).nullable() });
const Done = z.object({ id: z.uuid(), threads: z.array(z.object({ id: Id, ok: z.boolean(), text: z.string().nullable() })), rows: z.array(ThreadRow), undoUntil: Time.nullable(), /** This person has filed mail of this sender in the same way for the third time in two weeks. It is said once for each sender. */ offer: z.object({ mailbox: Id, from: Address, then: RuleThen }).optional() });
/** `filed`: with so many mails the rule has done something in this press. */
const Filed = Done.extend({ filed: z.number().int() });
const Hit = z.object({ thread: ThreadRow, message: Id, /** The found words are between \u0001 and \u0002. */ text: z.string() });
/** A mail to more people than this is asked about once. */
export const MANY_PEOPLE = 50;
/** A saved reply is short: this many letters, with its pictures. */
export const REPLY_SIZE = 500_000;

// ── What a device says of new mail while no page is open ────────
const Hour = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const Notices = z.object({
  /** `that`: only that there is mail. `who`: who wrote, and what about. */
  says: z.enum(['that', 'who']), which: z.enum(['needs', 'all']),
  /** Nothing is said between these two, by the clock of the zone the device is in. Mail that came meanwhile and is still unread is told in one notice afterwards. */
  quiet: z.object({ from: Hour, to: Hour, zone: z.string().max(100) }).nullable(),
});
export type Notices = z.infer<typeof Notices>;
/** A browser of this person that is told. Its address and its keys go in and never come out. `here`: the one that asks. */
export const Device = Notices.extend({ id: Id, name: z.string(), here: z.boolean(), madeAt: Time, saidAt: Time.nullable() });
export type Device = z.infer<typeof Device>;

/** What an agent did, in one word. `read` and `read-file`: once for a thread and an hour. `list`, `search` and `replies`: once for an hour. `refused`: it wanted something and did not get it, once for each tool, each reason and each hour. */
export const AgentDid = z.enum(['list', 'search', 'read', 'read-file', 'replies', 'archive', 'bring-back', 'snooze', 'star', 'unstar', 'mark-read', 'mark-unread', 'label', 'unlabel', 'group', 'undo', 'draft', 'change-draft', 'add-file', 'ask', 'refused']);
export type AgentDid = z.infer<typeof AgentDid>;
/** What was refused: the tool by its name, and why. `right`: the key does not have the right. `closed`: it is not there for this agent, because it belongs to somebody else or is gone. `theirs`: the person has the draft by now. `stays`: some threads stay as they are. What was asked for is not said, because the person may not see it either. */
export const AgentTried = z.object({ tool: z.string(), why: z.enum(['right', 'closed', 'theirs', 'stays']) });
export type AgentTried = z.infer<typeof AgentTried>;
/** The key of an assistant that a person has let in. It never may more than the person, and it never sends. */
export const Agent = z.object({ id: Id, name: z.string(), mailboxes: z.array(Id), may: z.array(z.enum(['read', 'file', 'draft'])), madeAt: Time, usedAt: Time.nullable() });

export const api = {
  // Sign-in with Deft. The page opens `start`, Deft asks the person, and `finish` trades the one-time code for a session.
  signInStart: route({ method: 'POST', path: '/api/auth/start', by: 'auth', open: true, in: z.object({ /** On the page of Deft, which is never in a frame. */ way: z.literal('page'), browser: z.string().min(20).max(200), /** One more permission for someone who is signed in: to save files, to make events, or to ask Defty. The answer comes back through `finish` like a sign-in. */ alsoFor: z.enum(['files', 'events', 'defty']).optional() }), out: z.object({ url: z.string() }) }),
  signInFinish: route({ method: 'POST', path: '/api/auth/finish', by: 'auth', open: true, in: z.object({ code: z.string(), state: z.string(), /** The same secret this browser gave to `start`. */ browser: z.string().min(20).max(200) }), out: z.object({ session: z.string(), until: Time }) }),
  signOut: route({ method: 'POST', path: '/api/auth/out', by: 'auth', out: Ok }),
  me: route({ method: 'GET', path: '/api/me', by: 'auth', agent: 'read', out: Me }),
  settings: route({ method: 'PATCH', path: '/api/me/settings', by: 'auth', in: Me.shape.settings.partial(), out: Me.shape.settings }),

  /** The browsers of this person that are told of new mail while no page is open. Each person sees only their own, and an agent none. */
  devices: route({ method: 'GET', path: '/api/me/devices', by: 'push', out: z.object({ devices: z.array(Device) }) }),
  /** What a browser asks its push service with. The server makes its pair of keys when somebody first asks for this. */
  deviceKey: route({ method: 'GET', path: '/api/me/devices/key', by: 'push', out: z.object({ key: z.string() }) }),
  /** The browser that asks is told from now on, until it is ended, or its sign-in is over. Asked for again it stays the same device, with what is chosen now. */
  addDevice: route({ method: 'POST', path: '/api/me/devices', by: 'push', in: Notices.extend({ name: z.string().max(100), /** What the browser got from its push service. */ endpoint: z.string().max(2000), keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }), /** This browser lets a push take a notice away without showing another one. */ clears: z.boolean(), /** The address this browser had, when the page asks by itself because that has changed or the sign-in was over. Refused with `ended` when the person has ended it meanwhile. */ before: z.string().max(2000).optional() }), out: Device }),
  changeDevice: route({ method: 'PATCH', path: '/api/me/devices/:id', by: 'push', in: Notices.partial(), out: Device }),
  dropDevice: route({ method: 'DELETE', path: '/api/me/devices/:id', by: 'push', out: Ok }),

  /** For the workspace's owner and admins: is the backup running, where to, and is anything wrong. No mail and no names of mailboxes. */
  server: route({ method: 'GET', path: '/api/server', by: 'auth', out: z.object({ version: z.string(), backup: z.object({ to: z.string().nullable(), lastAt: Time.nullable(), sameDisk: z.boolean(), problem: z.string().nullable(), /** Files that a copy names and that are neither in it nor in the data folder. */ missing: z.number().int() }), restoredAt: Time.nullable() }) }),

  guess: route({ method: 'POST', path: '/api/mailboxes/guess', by: 'mailboxes', in: z.object({ email: z.string().max(320) }), out: Guess }),
  connect: route({ method: 'POST', path: '/api/mailboxes', by: 'mailboxes', in: Connect, out: z.union([z.object({ mailbox: Mailbox }), z.object({ goTo: z.string() })]) }),
  /** The end of a sign-in at Google or Microsoft: tied to the browser that began it and used once. */
  connectFinish: route({ method: 'POST', path: '/api/mailboxes/finish', by: 'mailboxes', in: z.object({ code: z.string(), state: z.string(), browser: z.string().min(20).max(200) }), out: z.object({ mailbox: Mailbox }) }),
  /** The same choices again, for a mailbox that was signed out. Nothing kept is lost. */
  reconnect: route({ method: 'POST', path: '/api/mailboxes/:id/reconnect', by: 'mailboxes', in: Connect, out: z.union([z.object({ mailbox: Mailbox }), z.object({ goTo: z.string() })]) }),
  changeMailbox: route({ method: 'PATCH', path: '/api/mailboxes/:id', by: 'mailboxes', in: z.object({ name: z.string().max(200), signature: z.string().max(50_000), /** Whose name others see: see `Mailbox.names`. */ names: z.enum(['mailbox', 'writer']) }).partial(), out: Mailbox }),
  /** Forgets the mailbox here. Nothing at the provider changes. Refused while something is on its way out. With drafts in it, or mail that nobody is sure about, the first answer is `has-writing` and says how many; `sure` is the yes. */
  removeMailbox: route({ method: 'DELETE', path: '/api/mailboxes/:id', by: 'mailboxes', in: z.object({ sure: z.enum(['yes']).optional() }), out: Ok }),
  /** Adds an address by hand for a mailbox whose provider has no list of them. Refused when the provider has one. Only who may manage the mailbox. */
  addSendAs: route({ method: 'POST', path: '/api/mailboxes/:id/send-as', by: 'mailboxes', in: z.object({ address: Address }), out: Mailbox }),
  dropSendAs: route({ method: 'DELETE', path: '/api/mailboxes/:id/send-as/:email', by: 'mailboxes', out: Mailbox }),
  makeLabel: route({ method: 'POST', path: '/api/mailboxes/:id/labels', by: 'mailboxes', in: z.object({ name: z.string().min(1).max(200), color: z.string().max(20).nullable() }), out: Label }),
  changeLabel: route({ method: 'PATCH', path: '/api/labels/:id', by: 'mailboxes', in: z.object({ name: z.string().min(1).max(200), color: z.string().max(20).nullable() }).partial(), out: Label }),
  /** A folder with mail in it is not deleted: the answer says how much is in it. */
  dropLabel: route({ method: 'DELETE', path: '/api/labels/:id', by: 'mailboxes', out: Ok }),
  checkNow: route({ method: 'POST', path: '/api/mailboxes/:id/check', by: 'mailboxes', out: Ok }),

  threads: route({ method: 'GET', path: '/api/threads', by: 'threads', agent: 'read', in: z.object({ where: Where, mailbox: Id.optional(), label: Id.optional(), group: Group.optional(), cursor: Cursor.optional(), limit: z.coerce.number().int().min(1).max(200).default(50) }), out: Page }),
  thread: route({ method: 'GET', path: '/api/threads/:id', by: 'threads', agent: 'read', out: Thread }),
  /** Several threads with their messages at once, for the copy the page keeps. */
  threadsById: route({ method: 'POST', path: '/api/threads/read', by: 'threads', agent: 'read', in: z.object({ ids: z.array(Id).min(1).max(50) }), out: z.object({ threads: z.array(Thread) }) }),
  act: route({ method: 'POST', path: '/api/actions', by: 'threads', agent: 'file', in: Action, out: Done }),
  undo: route({ method: 'POST', path: '/api/actions/:id/undo', by: 'threads', agent: 'file', out: Done }),

  /** From now on mail from this address goes to the bin in this mailbox. */
  block: route({ method: 'POST', path: '/api/mailboxes/:id/blocked', by: 'threads', in: z.object({ email: z.string().max(320), on: z.boolean() }), out: z.object({ blocked: z.array(z.string()) }) }),
  /** Who is blocked in this mailbox, the newest first. */
  blocked: route({ method: 'GET', path: '/api/mailboxes/:id/blocked', by: 'threads', out: z.object({ blocked: z.array(z.string()) }) }),

  /**
   * The rules of a mailbox in their order, for everybody who may read it. `filed` counts since `since`. Whoever manages the mailbox makes and changes them. No agent sees one or has a hand in one.
   */
  rules: route({ method: 'GET', path: '/api/mailboxes/:id/rules', by: 'rules', in: z.object({ since: z.coerce.number().int().nonnegative() }), out: z.object({ rules: z.array(Rule) }) }),
  /** What a rule with these words would have done. `count`: the mails since `since` that fit, `more` when there was no time to look at all of them. `newest`: three of them. `inbox`: how many that lie in the inbox now it would do something with. */
  tryRule: route({ method: 'POST', path: '/api/mailboxes/:id/rules/try', by: 'rules', in: z.object({ when: RuleWhen, then: RuleThen }), out: z.object({ count: z.number().int(), since: Time, more: z.boolean(), newest: z.array(z.object({ thread: Id, from: Address, subject: z.string(), at: Time })), inbox: z.number().int() }) }),
  /** A known key gives the rule of that key, also one that was dropped a moment ago: then it is back in its place. `before`: the one it is put in front of. Left out, it stands on top. `now`: does the same with the mail that lies in the inbox, as one action with this id. */
  newRule: route({ method: 'POST', path: '/api/mailboxes/:id/rules', by: 'rules', in: z.object({ key: z.uuid(), when: RuleWhen, then: RuleThen, before: Id.nullable().optional(), now: z.uuid().optional() }), out: z.object({ rule: Rule, did: Filed.nullable() }) }),
  /** `before`: moves it in front of this one, or to the end with null. `seen`: the version the person was looking at. Other words need it, and so does throwing it away: without it, and when its words are others by now, the answer is `changed-since`. */
  changeRule: route({ method: 'PATCH', path: '/api/rules/:id', by: 'rules', in: z.object({ when: RuleWhen, then: RuleThen, on: z.boolean(), before: Id.nullable(), seen: Time, now: z.uuid() }).partial(), out: z.object({ rule: Rule, did: Filed.nullable() }) }),
  dropRule: route({ method: 'DELETE', path: '/api/rules/:id', by: 'rules', in: z.object({ seen: z.coerce.number().int().optional() }), out: Ok }),
  /** Turns around what rules did with the mail of this thread, where it still stands like that. It is an action like any other: `undo` with this id takes it back. No rule touches this mail again. */
  putBack: route({ method: 'POST', path: '/api/threads/:id/put-back', by: 'rules', in: z.object({ id: z.uuid() }), out: Done }),

  /** Asked of the provider at once: what is set there is what the page shows, also when it was set somewhere else. For whoever manages the mailbox; everybody else has `Mailbox.away`. */
  away: route({ method: 'GET', path: '/api/mailboxes/:id/away', by: 'away', out: Answers }),
  /** Refused with `needs-away` when the provider wants the person to allow it first. */
  setAway: route({ method: 'PUT', path: '/api/mailboxes/:id/away', by: 'away', in: Away, out: Answers }),

  search: route({ method: 'GET', path: '/api/search', by: 'search', agent: 'read', in: z.object({ q: z.string().max(1000), mailbox: Id.optional(), cursor: Cursor.optional() }), out: z.object({ hits: z.array(Hit), cursor: Cursor.nullable(), /** `provider-away`: the mailbox still fills, and its provider could not be asked, so there may be more. */ more: z.enum(['no', 'asking-provider', 'provider-away']) }) }),
  people: route({ method: 'GET', path: '/api/people', by: 'search', in: z.object({ q: z.string().max(200) }), out: z.object({ people: z.array(Address.extend({ team: z.boolean(), count: z.number().int() })) }) }),

  drafts: route({ method: 'GET', path: '/api/drafts', by: 'send', out: z.object({ drafts: z.array(Draft), /** The server that these are from, as in `me`. One that came back from a backup lacks what was written since. */ server: z.string() }) }),
  /** An agent's draft says who wrote it. An agent can change only its own drafts, and only until the person has touched them. It names a thread or a mail only with the right `read`: with `draft` alone it writes new mail. A key that is known gets its draft as it is now; when that has gone out, the answer is `gone-out`. */
  newDraft: route({ method: 'POST', path: '/api/drafts', by: 'send', agent: 'draft', in: DraftBody.partial().extend({ mode: DraftBody.shape.mode, mailbox: Id, key: z.uuid(), /** Written in another tab at the same time as this draft: the other version of it. Left out of account when that draft is not there. */ versionOf: Id.optional() }), out: Draft }),
  saveDraft: route({ method: 'PUT', path: '/api/drafts/:id', by: 'send', agent: 'draft', in: DraftBody.partial().extend({ revision: z.number().int() }), out: z.object({ draft: Draft, /** Set when someone else had saved: both are kept, this is the other one. */ also: Draft.nullable() }) }),
  /** The person does not send what an agent asks them to send, at least not now. The question goes, and the draft stays as it is. */
  notNow: route({ method: 'POST', path: '/api/drafts/:id/not-now', by: 'send', out: Draft }),
  /** `seen`: only as long as it is still this revision. */
  dropDraft: route({ method: 'DELETE', path: '/api/drafts/:id', by: 'send', in: z.object({ seen: z.coerce.number().int().optional() }), out: Ok }),
  /**
   * Freezes exactly this revision. A different newest revision is refused, so what goes out is what the person saw.
   * Pressed offline (`pressedAt`): it ends as `on-hold`, with the reason, when more than an hour has passed or the thread has mail newer than `seen`.
   * When a save of the same draft answered with `also`, the page does not send by itself: the person chooses first.
   */
  send: route({ method: 'POST', path: '/api/drafts/:id/send', by: 'send', in: z.object({ revision: z.number().int(), key: z.uuid(), at: Time.optional(), /** When the person pressed Send, if that was offline. */ pressedAt: Time.optional(), /** The version of the thread the person was looking at. */ seen: z.number().int().optional(), /** The person read `mayHaveGone` and sends it all the same. */ sureItDidNotGo: z.boolean().optional(), /** The person's time zone, `Europe/Berlin`: for the line over the quoted mail, "On 3 March 2026 at 10:15". */ zone: z.string().max(100).optional(), /** To more than `MANY_PEOPLE`: the number of people the person has seen and said yes to. Without it, or with another number, the answer is `many-people` and names the right one. */ people: z.number().int().optional(), /** The signature that stood under the words when the person pressed. When the mailbox has another one by the time the mail is made, nothing goes and the answer is `other-signature`. Left out when none goes along. */ signature: z.string().max(50_000).optional(), /** Archives the answered thread when this mail has gone, for certain and not before: the mail in it that was there at `seen`. Until then it stands outside of the inbox here, unless the mail goes at a later hour. Taken back, refused, held or unsure, it is in the inbox as before. */ archive: z.boolean().optional() }), out: Outgoing }),
  outgoing: route({ method: 'GET', path: '/api/outgoing', by: 'send', out: z.object({ outgoing: z.array(Outgoing) }) }),
  /** `draft` is null for an answer to an invitation and for a mail to a list: nobody wrote those. It is null too when somebody else wrote it: then the draft is back with them, and `writer` is their name. The same with `settle`. */
  takeBack: route({ method: 'POST', path: '/api/outgoing/:id/take-back', by: 'send', out: z.object({ draft: Draft.nullable(), writer: z.string().optional() }) }),
  /** Another hour for a mail that is `scheduled`. Without `at` it goes now, with the time to take it back. It stays the same mail, word for word, whoever wrote it. */
  hour: route({ method: 'POST', path: '/api/outgoing/:id/hour', by: 'send', in: z.object({ at: Time.optional() }), out: Outgoing }),
  /**
   * For `unsure`, `partly` and `on-hold`: the person looked and says what is true, or wants more done.
   * `send-again` makes a new operation for the people whose answer was a clear `refused`, and for nobody else. A mail from before a restore (`hold` is `restored`) is not sent again.
   * `back-to-draft` for `unsure` and for `restored` gives a draft with `mayHaveGone`. Whoever has the mail, or is in a second try of it, is not in that draft.
   * `release` is only for `late` and `newer-mail`, which certainly never started. When its hour is still to come it keeps it (`scheduled`). It is refused for `restored`, whatever the backup says
   * and even when Sent is empty: there the person says it went, or takes it back as a draft that warns.
   */
  settle: route({ method: 'POST', path: '/api/outgoing/:id/settle', by: 'send', in: z.object({ key: z.uuid(), say: z.enum(['it-went', 'send-again', 'back-to-draft', 'release']) }), out: z.union([z.object({ outgoing: Outgoing }), z.object({ draft: Draft.nullable(), writer: z.string().optional() })]) }),

  /** The saved replies this person can call: their own first, then those of each mailbox they may send from, in the order they were put in. An agent with the right to draft reads those of its person and of its mailboxes, and changes none. */
  replies: route({ method: 'GET', path: '/api/replies', by: 'replies', agent: 'draft', out: z.object({ replies: z.array(Reply) }) }),
  /** `mailbox`: for everybody who sends from it, by somebody who manages it. `before`: the one it is put in front of. Left out, it stands last. What is not words, looks, links or a small picture is left out of `html`. */
  newReply: route({ method: 'POST', path: '/api/replies', by: 'replies', in: z.object({ key: z.uuid(), name: z.string().trim().min(1).max(100), html: z.string().max(REPLY_SIZE), mailbox: Id.nullable(), before: Id.optional() }), out: Reply }),
  /** `before`: moves it in front of this one, or to the end with null. `seen`: the version the person was looking at. Other words, and throwing it away, need it. Without it, and when its words are others by now, the answer is `changed-since` and nothing is done. */
  changeReply: route({ method: 'PATCH', path: '/api/replies/:id', by: 'replies', in: z.object({ name: z.string().trim().min(1).max(100), html: z.string().max(REPLY_SIZE), before: Id.nullable(), seen: Time }).partial(), out: Reply }),
  dropReply: route({ method: 'DELETE', path: '/api/replies/:id', by: 'replies', in: z.object({ seen: z.coerce.number().int().optional() }), out: Ok }),

  /** A file for one draft: raw bytes, its name in `X-File-Name`. */
  addFile: route({ method: 'POST', path: '/api/drafts/:id/files', by: 'send', out: Attachment }),
  draftFile: route({ method: 'GET', path: '/api/drafts/:id/files/:file', by: 'send', out: z.object({ show: z.string().nullable(), save: z.string(), until: Time }) }),
  /** Signed addresses: one to show (only for safe kinds of file) and one to save. */
  file: route({ method: 'GET', path: '/api/messages/:id/files/:file', by: 'content', agent: 'read', out: z.object({ show: z.string().nullable(), save: z.string(), until: Time }) }),
  message: route({ method: 'GET', path: '/api/messages/:id', by: 'content', agent: 'read', out: Message }),
  /** Signed addresses for what `Message.html` names: the mail's own pictures, and the ones from outside when the person asked for them. */
  addresses: route({ method: 'POST', path: '/api/messages/:id/addresses', by: 'content', in: z.object({ outside: z.boolean() }), out: z.object({ files: z.record(z.string(), z.string()), pictures: z.record(z.string(), z.string()), until: Time }) }),
  source: route({ method: 'GET', path: '/api/messages/:id/source', by: 'content', out: z.object({ save: z.string(), until: Time }) }),
  /** What a signed address gives: a file, a source, or one picture from outside that the server fetched. */
  signed: route({ method: 'GET', path: '/api/signed/:what', by: 'content', open: true, out: 'bytes' }),
  /** By one press where the list allows it (https and public addresses only), by a mail through the one way out (the page shows first who it goes to), or by a page to open. */
  unsubscribe: route({ method: 'POST', path: '/api/messages/:id/unsubscribe', by: 'send', in: z.object({ key: z.uuid(), /** What the page showed as `to`. Refused when it is not the same. */ to: z.string() }), out: z.union([z.object({ done: z.literal(true) }), z.object({ goTo: z.string() }), z.object({ outgoing: Outgoing })]) }),
  answerInvite: route({ method: 'POST', path: '/api/messages/:id/invite', by: 'send', in: z.object({ key: z.uuid(), answer: z.enum(['yes', 'maybe', 'no']) }), out: Outgoing }),

  places: route({ method: 'GET', path: '/api/deft/places', by: 'deft', in: z.object({ /** Only projects with these words in their name. */ project: z.string().max(200).optional(), /** Only people with these words in their name. Deft lists 200 at once. */ person: z.string().max(200).optional() }), out: z.object({ projects: z.array(z.object({ id: Id, name: z.string(), seenBy: z.string() })), people: z.array(DeftPerson), pages: z.array(z.object({ audience: z.enum(['me', 'team']), seenBy: z.string() })), /** Whose AI writes when this person asks Defty: its name, and Deft's mark for the exact place. `ask`: Deft must be asked for the permission first. Null: Defty is not there for them, and nothing of it is shown. */ defty: z.object({ provider: z.string(), to: z.string(), ask: z.boolean() }).nullable(), /** True when Deft must be asked for one more permission first: `signInStart` with `alsoFor`. */ filesAsk: z.boolean(), eventsAsk: z.boolean(), /** Deft did not answer: what stands here is what it said before, and can be nothing. */ away: z.boolean(), /** Deft lists 100 projects at once. Then there may be more, and `project` finds them. */ moreProjects: z.boolean(), /** The first file makes a page "Files from mail" in the person's drive. */ firstFile: z.boolean() }) }),
  /**
   * `text` is exactly what goes to Deft. The page shows it, and who will see it, before the person presses Save. The way back to the mail stands at its end,
   * with a short mark of the press (`backTo` in shared/back.ts). Where it is missing the server adds it.
   * A key belongs to one person, one thread and one kind of thing: used for another one it is refused with `other-press`.
   * `not-known`: Deft's answer was lost, and nobody can say whether the thing is there. With 503 the same request may come again by itself, with 409 only when the person presses.
   */
  makeTask: route({ method: 'POST', path: '/api/threads/:id/task', by: 'deft', in: z.object({ key: z.uuid(), title: z.string().min(1).max(500), text: z.string().max(20_000), project: Id, who: Id.nullable(), due: Time.nullable() }), out: DeftLink }),
  makePage: route({ method: 'POST', path: '/api/threads/:id/page', by: 'deft', in: z.object({ key: z.uuid(), title: z.string().min(1).max(500), text: z.string().max(200_000), audience: z.enum(['me', 'team']) }), out: DeftLink }),
  keepFile: route({ method: 'POST', path: '/api/threads/:id/file', by: 'deft', in: z.object({ key: z.uuid(), message: Id, file: Id, /** The person was told that nobody knows whether this file is in the drive, and saves it once more. */ sure: z.boolean().optional() }), out: DeftLink }),
  makeEvent: route({ method: 'POST', path: '/api/threads/:id/event', by: 'deft', in: z.object({ key: z.uuid(), title: z.string().min(1).max(500), start: Time, end: Time, place: z.string().max(500) }), out: DeftLink }),
  links: route({ method: 'GET', path: '/api/threads/:id/links', by: 'deft', out: z.object({ links: z.array(DeftLink) }) }),
  panel: route({ method: 'GET', path: '/api/threads/:id/panel', by: 'deft', out: PersonPanel }),
  /**
   * Asks Defty once, only after a press. Defty reads the messages named here and nothing else, and what does not fit is said in `notes`, in words for a person. `key` belongs to one question: it is never asked a second time, whatever became of it, so after a lost answer
   * (`defty-lost`) the person presses again, and that is another key. `to` is the mark that came with the name of the provider that stood on the page. `answers`: the message that a reply is for, one of `messages`. `begun`: a reply of the person lies on their page already, perhaps not saved yet.
   * The end of the request ends the question. `draft`: the reply as a draft of the person. Null when it was no wish for one, when they have a reply here already, or when somebody has written since: then `text` alone has the words. They are kept nowhere.
   */
  askDefty: route({ method: 'POST', path: '/api/threads/:id/defty', by: 'deft', in: z.object({ key: z.uuid(), messages: z.array(Id).min(1).max(50), want: z.enum(['reply', 'agreed', 'ask']), answers: Id.nullable(), text: z.string().max(OWN_WORDS), to: z.string().min(1).max(200), begun: z.boolean() }), out: z.object({ text: z.string(), draft: Draft.nullable(), notes: z.array(z.string()) }) }),

  notes: route({ method: 'GET', path: '/api/threads/:id/notes', by: 'team', out: z.object({ notes: z.array(Note) }) }),
  /** `shared`: whether others could read this mailbox when the note was written, as the page said it then. The note is for them only with `true`, and only when others can read here now too. Otherwise it stays with its writer. */
  addNote: route({ method: 'POST', path: '/api/threads/:id/notes', by: 'team', in: z.object({ key: z.uuid(), text: z.string().min(1).max(10_000), mentions: z.array(Id).max(50), shared: z.boolean().optional() }), out: Note }),
  access: route({ method: 'GET', path: '/api/mailboxes/:id/access', by: 'team', out: z.object({ people: z.array(DeftPerson.extend({ may: May })), /** The name of this list as it is now, for `setAccess`. */ list: z.string(), /** How many notes in this mailbox were written for others too. Whoever is added sees them, also when nobody else is in it now. */ notes: z.number().int() }) }),
  /** The whole list, as it shall be. `from` names the list it was made from: when that one has changed meanwhile it is refused with `list-changed`. */
  setAccess: route({ method: 'PUT', path: '/api/mailboxes/:id/access', by: 'team', in: z.object({ people: z.array(z.object({ id: Id, may: May })).max(500), from: z.string().max(100) }), out: Ok }),
  /** "I am writing here." Sent every few seconds while an editor is open; it ends by itself. */
  writing: route({ method: 'POST', path: '/api/threads/:id/writing', by: 'team', in: z.object({ on: z.boolean() }), out: Ok }),

  agents: route({ method: 'GET', path: '/api/agents', by: 'agents', out: z.object({ agents: z.array(Agent) }) }),
  newAgent: route({ method: 'POST', path: '/api/agents', by: 'agents', in: Agent.pick({ name: true, mailboxes: true, may: true }), out: z.object({ agent: Agent, key: z.string(), address: z.string() }) }),
  dropAgent: route({ method: 'DELETE', path: '/api/agents/:id', by: 'agents', out: Ok }),
/** What the agents of this person did, the newest first. No word of a mail is written down in it: `subject` is the one that the thread has now, for those that this person may read. `draft`: the draft, while it has not gone and the person can open it. `action`: what `undo` can turn around until then, for whoever may, and how many threads it was in all: they can stand on two pages. `tried`: with `refused`. */
  agentLog: route({ method: 'GET', path: '/api/agents/log', by: 'agents', in: z.object({ cursor: Cursor.optional() }), out: z.object({ did: z.array(z.object({ id: Id, agent: z.string(), what: AgentDid, thread: Id.nullable(), subject: z.string().nullable(), at: Time, draft: Id.nullable(), action: z.object({ id: Id, until: Time, undone: z.boolean(), threads: z.number().int() }).nullable(), tried: AgentTried.nullable() })), cursor: Cursor.nullable() }) }),

  events: route({ method: 'GET', path: '/api/events', by: 'events', in: z.object({ after: z.coerce.number().int().nonnegative() }), out: 'stream' }),
} as const;
export type Api = typeof api;
