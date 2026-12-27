/**
 * What the server and the page tell each other about mail. One place, for every part.
 * The schemas are the contract: requests are checked with them on the server, and the types come out of them.
 * Times are milliseconds since 1970. Ids are opaque strings.
 */
import { z } from 'zod';

export const Id = z.string().min(1).max(200);
export const Time = z.number().int().nonnegative();

export const Address = z.object({ name: z.string().max(300), email: z.string().max(320) });
export type Address = z.infer<typeof Address>;

// ── Mailboxes ───────────────────────────────────────────────────
export const ProviderKind = z.enum(['imap', 'gmail', 'graph', 'fake']);
export type ProviderKind = z.infer<typeof ProviderKind>;

/** How a mailbox is doing. `text` and `fix` are written for a person. */
export const MailboxHealth = z.discriminatedUnion('state', [
  z.object({ state: z.literal('filling'), done: z.number().int(), total: z.number().int().nullable() }),
  z.object({ state: z.literal('live'), checkedAt: Time }),
  z.object({ state: z.literal('signed-out'), since: Time, text: z.string(), fix: z.string() }),
  z.object({ state: z.literal('trouble'), since: Time, text: z.string(), fix: z.string(), retryAt: Time.nullable() }),
]);
export type MailboxHealth = z.infer<typeof MailboxHealth>;

/** What somebody may do in a mailbox: read it; read and sort the mail; also send from it; also decide who else may. */
export const May = z.enum(['read', 'sort', 'reply', 'manage']);
export type May = z.infer<typeof May>;

export const Mailbox = z.object({
  id: Id, kind: ProviderKind, name: z.string(), email: z.string(),
  /**
   * The addresses the person can choose from, the main one first. `from: 'provider'`: the provider says it may be used.
   * `from: 'person'`: added by hand. Nothing here proves that it is theirs: their mail server decides whether it lets them send from it, as with any mail program.
   */
  sendAs: z.array(Address.extend({ from: z.enum(['provider', 'person']) })), signature: z.string(),
  /** False: private to the person who connected it. True: open to the people in its access list. */
  shared: z.boolean(), mine: z.boolean(), health: MailboxHealth,
  /** What the provider can do. The page hides what is not there. */
  can: z.object({ labels: z.boolean(), searchAll: z.boolean() }),
  unread: z.number().int(),
  /** What this person may do in it. The page offers nothing that is refused anyway. */
  may: May,
  /** Set when mail comes in and only the server that sends refuses the sign-in: why, in words for a person. */
  cannotSend: z.object({ text: z.string(), fix: z.string() }).nullable(),
  /** The largest finished mail its provider takes, in bytes. Files grow by a third on the way. Null: not known. */
  largest: z.number().int().nullable(),
  /** Whose name others see on mail out of a shared mailbox: `mailbox` its own, `writer` that of the one who pressed Send, `address` the one that stands beside the address. The rule is in shared/outside.ts. A mailbox of one person always uses the last. */
  names: z.enum(['address', 'mailbox', 'writer']).optional(),
  /** Its provider answers by itself from then until then, as it said last. Null in `until`: until somebody switches it off. A time that is over says that it answers no more. */
  away: z.object({ from: Time.nullable(), until: Time.nullable() }).nullable().optional(),
  /** Set when it is shared: who uses it, by the ids Deft has for them. First those whom this person gave a thread to last, then the others by name. Whoever may `reply` can be given one. A guest is told of nobody else. */
  people: z.array(z.object({ id: Id, name: z.string(), email: z.string(), may: May })).optional(),
});
export type Mailbox = z.infer<typeof Mailbox>;

/**
 * A label (Gmail) or a folder (other servers). A thread can carry many labels and stay where it is.
 * A folder holds a thread instead of the inbox: putting it on moves the thread there, taking it off brings the thread back to the inbox.
 */
export const Label = z.object({ id: Id, mailbox: Id, kind: z.enum(['label', 'folder']), name: z.string(), color: z.string().nullable(), unread: z.number().int() });
export type Label = z.infer<typeof Label>;

// ── Threads and messages ────────────────────────────────────────
/**
 * Where a message is. Each message has one place; a thread is in the place of every message in it.
 * An answer in the inbox and our first mail in Sent: the thread stands in both lists. Labels are extra.
 */
export const Place = z.enum(['inbox', 'snoozed', 'archive', 'spam', 'bin', 'sent']);
export type Place = z.infer<typeof Place>;
/** The three parts of the inbox: needs the person, waits for someone else, the rest. */
export const Group = z.enum(['needs', 'waiting', 'rest']);
export type Group = z.infer<typeof Group>;

export const Attachment = z.object({
  id: Id, name: z.string(), type: z.string(), size: z.number().int(), inline: z.boolean(),
});
export type Attachment = z.infer<typeof Attachment>;

export const Invite = z.object({
  uid: z.string(), title: z.string(), start: Time, end: Time, allDay: z.boolean(), place: z.string(), organiser: Address,
  method: z.enum(['request', 'cancel', 'reply', 'publish']), answer: z.enum(['yes', 'maybe', 'no']).nullable(),
  /** How it repeats, in words: "Every week on Monday, until 3 March 2027". Null when it is once. `start` and `end` are the first time. */
  repeats: z.string().nullable(),
});
export type Invite = z.infer<typeof Invite>;

/** A message of ours on its way out. See SendState for what each word means. */
export const SendState = z.enum([
  'held',       // the undo time is running
  'scheduled',  // goes out later
  'queued',     // its time has come, waits for a free worker or for the connection
  'sending',    // written down BEFORE the first byte leaves
  'accepted',   // the provider said yes for everyone
  'partly',     // yes for some people, a clear no for others: see `people`
  'refused',    // a clear no for everyone: nothing went out, the draft is back
  'unsure',     // no clear answer: never sent again by itself, the person decides
  'on-hold',    // waits for the person: restored from a backup (it may have gone out already), or pressed offline and the world has moved on
]);
export type SendState = z.infer<typeof SendState>;
export const Outgoing = z.object({
  id: Id, draft: Id, thread: Id.nullable(), mailbox: Id, state: SendState,
  /** Why it is `on-hold`. `restored` stands on a `partly` and an `unsure` mail too when it is from before a restore: then it is not sent again, and can be taken back as a draft that warns. */
  hold: z.enum(['restored', 'late', 'newer-mail']).nullable(),
  /** An answer to an invitation and a mail to leave a list go the same way as any other mail. */
  kind: z.enum(['mail', 'invite-answer', 'unsubscribe']), /** The people of its To line. `people` below has everyone. */ to: z.array(Address), subject: z.string(),
  /** When the hold ends, or when a scheduled one goes. */
  goesAt: Time, startedAt: Time.nullable(), settledAt: Time.nullable(),
  /** One answer for each person it goes to. Only `refused` ones can be offered again, and only the person can do it. All of them stay as they were answered. */
  people: z.array(z.object({ email: z.string(), is: z.enum(['waiting', 'accepted', 'refused', 'unsure']), text: z.string().nullable() })),
  /** The copy in Sent is a step of its own. A missing copy never means that the mail did not go. */
  copy: z.enum(['waiting', 'filed', 'failed']),
  text: z.string().nullable(), fix: z.string().nullable(),
  /** The person has taken it back or said what is true. It asks nothing any more. */
  closed: z.boolean(),
  /** Its words, plain, when it stands in no thread yet. So it can be read before it goes. */
  words: z.string().nullable(),
  /** Its thread is archived when it has gone. */
  archive: z.literal(true).optional(),
});
export type Outgoing = z.infer<typeof Outgoing>;

export const Message = z.object({
  id: Id, thread: Id, place: Place, unread: z.boolean(), from: Address, to: z.array(Address), cc: z.array(Address), bcc: z.array(Address), replyTo: z.array(Address), at: Time,
  /**
   * Cleaned HTML. The page cleans it once more and shows it in a frame without scripts.
   * It holds no address that runs out: a picture in the mail is `mail-file:<id of the file>`, one from outside is `mail-picture:<number>`.
   * The page asks `addresses` for what it shows, and may keep the pictures of the mail itself in its local copy.
   */
  html: z.string(),
  /** The older mail quoted under it, cleaned, folded away by the page. */
  quoted: z.string().nullable(),
  /** The words of `html` without any looks. The older mail quoted under it is left out here too: it is only in `quoted`. */
  text: z.string(), files: z.array(Attachment), invite: Invite.nullable(),
  /** The whole mail as a file, when it is too long to stand whole in a mail that passes it on. It is none of `files`: the page puts it behind them in a new draft that passes this mail on. */
  original: Attachment.optional(),
  /** How many pictures from outside it has. They are shown only when the person asks. */
  pictures: z.number().int(),
  /** A list a person can leave: by one press, by mail, or by a page. `to` is the mail address or the site it goes to; the page shows it before the person agrees. */
  unsubscribe: z.object({ way: z.enum(['press', 'mail', 'page']), to: z.string() }).nullable(),
  /** Set when something about the sender does not add up, in words for a person. */
  warning: z.string().nullable(),
  /** It came over a mailing list. Many lists write themselves into Reply-To, and an answer is still for whoever wrote the mail. */
  list: z.literal(true).optional(),
  mine: z.boolean(), draftedBy: z.string().nullable(),
  /** Who pressed Send, for a mail that went out of a shared mailbox, as far as this server knows it. A Deft person's id and name. It is for the team only and never in the mail. A guest is told of nobody they do not know from Deft. */
  sentBy: z.object({ id: Id, name: z.string() }).nullable().optional(),
  /**
   * Set on a mail of ours that this server sent or is about to send. An answer that is still on its way stands in its thread too, with place `sent`, before the mailbox has it.
   * When its copy in Sent comes in, that one takes its place, under another id. Until then its files, pictures and source cannot be asked for by the message.
   */
  outgoing: Outgoing.nullable(),
  /** Set when the words of the mail are not here: why, in words for a person. Only its head is true then, `html` and `text` are empty, and nothing may take this line for the words of the mail. */
  missing: z.string().nullable(),
  /** How many true copies of it lie in the mailbox. They are shown as one. */
  copies: z.number().int(),
});
export type Message = z.infer<typeof Message>;

/**
 * This person waits for an answer in this thread. It is theirs alone, also in a shared mailbox. `since`: when their mail went. `until`: when they are told that nobody has answered.
 * `back`: when they were told. The thread stands in their inbox because of it, and there it stands at that time; `at` is that of its last mail, as in every other list. `automatic`: all that came since is an automatic answer, a bounce or a receipt.
 */
export const Waits = z.object({ since: Time, until: Time, back: Time.nullable(), automatic: z.boolean() });
export type Waits = z.infer<typeof Waits>;
/** One line of a list. Everything a row shows, and nothing it does not. */
export const ThreadRow = z.object({
  id: Id, mailbox: Id, subject: z.string(), snippet: z.string(), at: Time,
  /** Who wrote in it, the latest writer last. Where only we did, also who it went to. `team` is a member of this Deft workspace. */
  people: z.array(Address.extend({ team: z.boolean(), me: z.boolean() })), count: z.number().int(),
  unread: z.boolean(), starred: z.boolean(), files: z.number().int(), places: z.array(Place), labels: z.array(Id),
  group: Group,
  /** Why it is in its group, in a few words. */
  why: z.string().nullable(), due: Time.nullable(), snoozedUntil: Time.nullable(),
  /** Who has it, in a shared mailbox. A Deft person's id. Nobody has it: null. For a guest it is `somebody` when Deft does not show them who that is. */
  owner: Id.nullable(), draft: Id.nullable(), sending: SendState.nullable(),
  /** New mail in it stays out of the inbox and makes no notice, for everybody who reads the mailbox. */
  muted: z.literal(true).optional(),
  /** How many tasks, pages, files and events came out of it that Deft shows to this person, and how many notes they may read. */
  links: z.number().int(), notes: z.number().int(),
  waits: Waits.optional(),
  /** An agent of this person asks them to send the draft that lies in this thread. It is theirs alone, also in a shared mailbox. The thread stands in their inbox because of it, at the time of the question. `note`: what the agent says about it. */
  asks: z.object({ by: z.string(), at: Time, note: z.string() }).optional(),
  /** Goes up with every change, also when mail comes in. A row with a lower number is old. */
  version: z.number().int(),
});
export type ThreadRow = z.infer<typeof ThreadRow>;

// ── Out of office ───────────────────────────────────────────────
/**
 * What the provider answers by itself. `from` null: from now on. `until` null: until somebody switches it off. `outside`: other words for people outside of the company, where the provider has two texts.
 * `who`: everybody, only people the person knows, or only the people of their company. The last one can only have been chosen at the provider.
 */
export const Away = z.object({ on: z.boolean(), from: Time.nullable(), until: Time.nullable(), text: z.string().max(20_000), outside: z.string().max(20_000).nullable(), who: z.enum(['everybody', 'known', 'team']) });
export type Away = z.infer<typeof Away>;

// ── Rules ───────────────────────────────────────────────────────
/**
 * When a rule fits: all that is named here must be so. `from`: one address, or everything of a domain and what lies under it. `to`: one of the addresses of the mailbox. `subject`: these words stand in it, one after the other,
 * the last one perhaps as the beginning of a longer one. `file`: with a file. `list`: from a mailing list.
 */
export const RuleWhen = z.object({
  from: z.union([Address, z.object({ domain: z.string().min(1).max(255) })]).optional(),
  to: z.string().max(320).optional(), subject: z.string().max(200).optional(), file: z.literal(true).optional(), list: z.literal(true).optional(),
});
export type RuleWhen = z.infer<typeof RuleWhen>;
/** What it does. `place`: where the mail stands, out of the inbox, or in it under "Needs you" or not. `label`: a label is put on, a folder takes the mail out of the inbox. */
export const RuleThen = z.object({ place: z.enum(['out', 'needs', 'rest']).optional(), label: Id.optional(), star: z.literal(true).optional(), read: z.literal(true).optional(), /** Who has the thread from then on, when nobody has it yet: somebody who may answer in this shared mailbox, by the id Deft has for them. */ give: Id.optional() });
export type RuleThen = z.infer<typeof RuleThen>;
/** One sentence that new mail in the inbox is held against. Of two that want different things the upper one wins. */
export const Rule = z.object({
  id: Id, mailbox: Id, on: z.boolean(), when: RuleWhen, then: RuleThen,
  /** The press that made it. Sent once more after the rule was removed, it brings it back to its place. */
  key: z.string(),
  /** The name of its label or folder. `gone`: that is not there any more, and until it is changed the rule does nothing. */
  labelName: z.string().nullable(), gone: z.boolean(),
  /** Whom it gives threads to. `gone`: they may not answer in the mailbox any more. Then it gives them nothing, and does the rest. */
  gives: z.object({ name: z.string(), gone: z.boolean() }).nullable(),
  /** How many mails it has filed since the time that was asked for. */
  filed: z.number().int(),
  /** Whoever changes its words names the one they were looking at. */
  version: Time,
});
export type Rule = z.infer<typeof Rule>;
/** What rules did with the mail of a thread, as far as it still stands like that. `rules`: those of them that are still there. */
export const Ruled = z.object({ rules: z.array(Id), did: RuleThen });
export type Ruled = z.infer<typeof Ruled>;

export const Thread = ThreadRow.extend({ messages: z.array(Message), ruled: Ruled.optional() });
export type Thread = z.infer<typeof Thread>;

export const Where = z.enum(['inbox', 'snoozed', 'archive', 'spam', 'bin', 'sent', 'starred', 'all', 'drafts', 'scheduled', /** Where this person waits for an answer. */ 'waiting',
  /** Over all shared mailboxes: what this person has and lies in their inbox, what they have and lies elsewhere, but not in spam or in the bin, and what lies in the inbox and nobody has. */ 'mine', 'mine-elsewhere', 'nobody']);
export type Where = z.infer<typeof Where>;

// ── Changes to threads ──────────────────────────────────────────
/**
 * One thing a person does to one or more threads. `id` is made by the page: the same id twice does nothing twice.
 * `seen` is the version of the row the person was looking at. It works on the mail that was there then: mail that came later stays where it is.
 */
export const Action = z.object({ id: z.uuid(), threads: z.array(z.object({ id: Id, seen: z.number().int() })).min(1).max(500) }).and(z.discriminatedUnion('do', [
  z.object({ do: z.literal('move'), to: z.enum(['inbox', 'archive', 'spam', 'bin']) }),
  z.object({ do: z.literal('snooze'), until: Time }),
  z.object({ do: z.literal('read'), read: z.boolean() }),
  z.object({ do: z.literal('star'), star: z.boolean() }),
  z.object({ do: z.literal('label'), label: Id, on: z.boolean() }),
  z.object({ do: z.literal('group'), group: Group }),
  /** Gives them to somebody who may answer in their mailbox, or to nobody. The later one counts. */
  z.object({ do: z.literal('own'), person: Id.nullable() }),
  /** Tells this person at that time that nobody has answered their last mail in the thread, or null: not any more. Reading the thread is enough for it. */
  z.object({ do: z.literal('remind'), at: Time.nullable() }),
  /**
   * Takes the thread out of the inbox, and new mail in it does not come back there and is told to nobody. `on: false` ends that and moves nothing. It ends by itself when somebody writes a mail in the thread, is named in a private note in it,
   * puts it back into the inbox, or chooses a time at which it comes back.
   */
  z.object({ do: z.literal('mute'), on: z.boolean() }),
]));
export type Action = z.infer<typeof Action>;

// ── Writing ─────────────────────────────────────────────────────
/** When to say that nobody has answered: so many days after the mail went, in the morning, or at this time. */
export const Remind = z.union([z.object({ days: z.number().int().min(1).max(365) }), z.object({ at: Time })]);
export type Remind = z.infer<typeof Remind>;
export const DraftMode = z.enum(['new', 'reply', 'all', 'forward']);
export const DraftBody = z.object({
  mode: DraftMode, mailbox: Id, from: z.string(), thread: Id.nullable(), answers: Id.nullable(),
  to: z.array(Address), cc: z.array(Address), bcc: z.array(Address), subject: z.string().max(2000), html: z.string().max(2_000_000),
  files: z.array(Attachment), signature: z.boolean(),
  /** False: the answered mail is not quoted under an answer. A mail that is passed on always goes along. */
  quote: z.boolean(),
  /** A wish for the mail that comes out of it. Nothing runs before that mail has gone, and its time counts from then. */
  remind: Remind.nullable().optional(),
});
export const Draft = DraftBody.extend({
  id: Id,
  /** Goes up with each save. A save names the revision it changes; if that is not the newest, both versions are kept. */
  revision: z.number().int(), savedAt: Time, startedAt: Time,
  /** Who wrote the first version, when it was not the person: Defty or a named agent. */
  writtenBy: z.string().nullable(), edited: z.boolean(),
  /** Words that say it may have gone out already. Set on every unsent draft after a restore, and when a send of it ended as `unsure`.
   * Not finding it in Sent does not take the words away. The person must agree before it is sent. */
  mayHaveGone: z.string().nullable(),
  /** An agent asks the person to send it. Only the person can. */
  askedToSend: z.object({ by: z.string(), at: Time, note: z.string() }).nullable(),
  /** The draft that this one is the other version of. Both are kept until the person chooses. */
  versionOf: Id.nullable(),
  /** Files that stood in it in another mail program and could not be taken in, by name: too large, empty, or not to be read. The person adds them again here. */
  lacks: z.array(z.string()),
  /** The revision it had in the backup that the server was set back to. A later one that a page saved on the server the backup was made on (`from` in Me) is not in what is here now. */
  restored: z.number().int().nullish(),
  /** The key it was begun with. A page that has not heard the answer to its first save knows its draft by it, and so does every other tab of the same browser. */
  key: z.string().optional(),
});
export type DraftBody = z.infer<typeof DraftBody>;
export type Draft = z.infer<typeof Draft>;

/** A short text a person keeps and calls while writing. `mailbox`: it is kept for everybody who sends from this mailbox. Null: it is theirs alone. Its pictures stand in it as data. `{first name}` stands for whoever it goes to. */
export const Reply = z.object({ id: Id, name: z.string().min(1).max(100), html: z.string(), mailbox: Id.nullable(), /** This person may change it, and nobody who only sends from the mailbox may. */ mayChange: z.boolean(), /** Its name and its words are of this version. It is never less than the time they are from. */ version: Time });
export type Reply = z.infer<typeof Reply>;

// ── Work in Deft ────────────────────────────────────────────────
export const DeftPerson = z.object({ id: Id, name: z.string(), email: z.string(), picture: z.string().nullable() });
export type DeftPerson = z.infer<typeof DeftPerson>;
export const DeftLink = z.object({
  id: Id, kind: z.enum(['task', 'page', 'file', 'event']), ref: Id, title: z.string(), url: z.string(), status: z.string().nullable(),
  /** Who can see it in Deft, in a few words: "Only you", "Everyone in Studio". */
  seenBy: z.string(),
  who: z.string().nullable(), due: Time.nullable(), thread: Id, by: Id, at: Time,
  /** Deft does not have it any more, or does not show it to its maker any more. `status` is how it stood last. */
  gone: z.boolean(),
  /** For a file: the message and the file it came from. */
  from: z.object({ message: Id, file: Id }).nullable(),
  /** The key of the press that made it. Only its maker gets it. */
  key: z.uuid().nullable(),
  /** Only in the answer to a press: an earlier try of the same press had made it, with another wish than the one that came now. Nothing was changed. */
  earlier: z.boolean().optional(),
});
export type DeftLink = z.infer<typeof DeftLink>;
export const Note = z.object({ id: Id, thread: Id, who: Id, at: Time, text: z.string().max(10_000), mentions: z.array(Id),
  /** Written while the mailbox was one person's alone: only its writer sees it, also after the mailbox was shared. */
  own: z.boolean(),
  /** The key of the press that wrote it. Only its writer gets it. */
  key: z.uuid().nullable(),
});
export type Note = z.infer<typeof Note>;
/** What stands beside a thread: who this is, and what we have with them. */
export const PersonPanel = z.object({
  address: Address, team: DeftPerson.nullable(), firstAt: Time.nullable(), lastAt: Time.nullable(), count: z.number().int(),
  threads: z.array(ThreadRow), tasks: z.array(DeftLink), pages: z.array(DeftLink), files: z.array(DeftLink),
  /** False where nobody can say whether they are in the team: for a guest, in a list of people that is too long, and for a mail whose sender does not add up. */
  teamKnown: z.boolean(),
});
export type PersonPanel = z.infer<typeof PersonPanel>;

// ── Problems ────────────────────────────────────────────────────
/** Every failed answer looks like this. `text` says what happened and `fix` what to do, in words for a person. */
export const Problem = z.object({ error: z.object({ code: z.string(), text: z.string(), fix: z.string().nullable(), /** With `many-people`: how many. `send` gives it back as the yes. */ people: z.number().int().optional(), /** With `defty-day`: when a new day begins in the workspace. */ at: Time.optional() }) });
export type Problem = z.infer<typeof Problem>;
