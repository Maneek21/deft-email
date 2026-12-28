/**
 * A made-up server that answers the whole contract from memory. For tests, pictures and work on the screens; the built client does not hold it.
 * It keeps to the contract message by message, on its own, so that the page is measured against something it did not write itself:
 * every question and every answer goes through the schemas of `shared/api.ts`.
 */
import { api, MANY_PEOPLE, type Me as MeSchema } from '../../../../shared/api.ts';
import type { Event, Numbered } from '../../../../shared/events.ts';
import type { Address, Away, DeftLink, Draft, DraftBody, Group, Label, Mailbox, MailboxHealth, Message, May, Note, Outgoing, Place, Reply, Rule, RuleThen, RuleWhen, Thread, ThreadRow } from '../../../../shared/types.ts';
import { hasName, nameOutside, namesFor } from '../../../../shared/outside.ts';
import type { z } from 'zod';
import type { In, Name, Out } from '../routes.ts';
import { newest, standsAt } from '../rows.ts';
import { LABELS, talk, work } from './deft.ts';
import { many } from './many.ts';
import { NEWSLETTERS, PICTURES } from './newsletters.ts';
import { BOXES, ME, PEOPLE, person, TEAM } from './people.ts';
import { arrivals, seeds, type At, type Seed, type SeedFile } from './seeds.ts';
import { REPLIES } from './replies.ts';
import { file, fits, senderOf, type Kept, type Ruled } from './rules.ts';
import { esc, md, plain } from './text.ts';

const faces = import.meta.glob<string>('./faces/*.webp', { eager: true, import: 'default' });
type Mail = Message & { /** The version of the thread when it came. */ since: number };
type Held = { id: string; mailbox: string; subject: string; group: Group; why: string | null; due: number | null; starred: boolean; labels: string[]; snoozedUntil: number | null; owner: string | null; /** When it was given last. */ givenAt?: number; draft: string | null; version: number; client: string; hidden: boolean; messages: Mail[]; /** Until when the person waits for an answer here. `back`: when they were told. */ waits?: { since: number; until: number; back: number | null; automatic: boolean } | null; /** What rules did here, as long as it stands. */ ruled?: Ruled | null; /** New mail in it skips the inbox. */ muted?: boolean };
type No = { status: number; code: string; text: string; fix: string | null; people?: number; at?: number };
class Refuse extends Error { readonly no: No; constructor(status: number, code: string, text: string, fix: string | null = null, people?: number, at?: number) { super(text); this.no = { status, code, text, fix, ...(people === undefined ? {} : { people }), ...(at === undefined ? {} : { at }) }; } }
/** The same words as the real server, for what is not there and for what is somebody else's. */
const changedSince = (reply: Reply, seen: number | undefined) => { if (seen !== reply.version) throw new Refuse(409, 'changed-since', 'Somebody has changed this reply meanwhile.', null); };
const notHere = () => new Refuse(404, 'not-found', 'This is not here.', 'It may have been moved or deleted. Go back to the list.');
/** What was done, so that a reload brings the same state back. */
export type Entry = { at: number } & ({ method: string; url: string; body: string | null; session: string | null } | { turn: Turn; args: unknown[] });
export type Turn = 'offline' | 'signOutAll' | 'backup' | 'restore' | 'arrive' | 'arriveOn' | 'mailboxOut' | 'mailboxBack' | 'fillStart' | 'fillStep' | 'empty' | 'writingOn' | 'signInAs' | 'changeDraft' | 'nextSend' | 'askProvider' | 'onItsWay' | 'draftBy' | 'agentChanges' | 'agentsHere' | 'noMailboxes' | 'trouble' | 'plant' | 'stands' | 'may' | 'cannotSend' | 'largest' | 'refuse' | 'keepBack' | 'stopReading' | 'long' | 'join' | 'shareWith' | 'waitHere' | 'rulesHere' | 'answers' | 'mailFrom' | 'gives';
export type Options = { now?: () => number; rows?: number; slow?: number; /** This Deft has Defty for apps. */ defty?: boolean; /** Deft must first be asked for the permissions to save files, to make events and to ask Defty. */ asks?: boolean; /** Deft can not be reached. */ away?: boolean; theme?: 'light' | 'dark'; /** Deft's address. */ deft?: string; /** Where a sign-in on Deft's page comes back to. */ home?: string; note?: (entry: Entry) => void };

const TYPES = { pdf: 'application/pdf', image: 'image/jpeg', doc: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', sheet: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', zip: 'application/zip' };
const TOTAL = 4310;
const address = (id: string): Address => { const one = person(id); return { name: one.name, email: one.email }; };
const drawn = (name: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 540" width="960" height="540"><rect width="960" height="540" fill="#d8d2c4"/><rect x="90" y="70" width="330" height="250" fill="#f7f4ec"/><rect x="480" y="70" width="180" height="250" fill="#${[...name].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 0xaaaaaa, 7).toString(16).padStart(6, '4')}"/><rect y="400" width="960" height="140" fill="#a89678"/><circle cx="780" cy="250" r="70" fill="#5b7f73"/></svg>`;
/** What the browser fetches by itself never passes here, so it gets the whole picture as its address. */
const photo = (name: string) => `data:image/svg+xml,${encodeURIComponent(drawn(name))}`;

export class StandIn {
  /** Milliseconds added to every answer. */
  slow: number;
  /** The next changing request is refused with these words. */
  refuseNext: { text: string; fix: string | null; /** Only this route. */ of?: Name; /** Not only the next one: until it is taken back. */ stays?: true } | null = null;
  /** The answer of the next thing for Deft is lost: it was made, or it was not. */
  loseDeft: 'made' | 'not made' | 'too much since' | null = null;
  /** Deft can not be reached. What it said a moment ago is still known: the first projects and people, but nothing can be looked for. */
  deftAway = false;
  /** What stands in mails whose reading was stopped. */
  private readonly stopped = new Map<string, Partial<Mail>>();
  /** More projects than Deft lists at once: one of them is found only by its name. */
  moreProjects = false;
  /** Every file is refused with these words. */
  refuseFile: { text: string; fix: string | null } | null = null;
  /** What is wrong with the backup. */
  backup: Partial<Out<'server'>['backup']> = {};
  /** A search still asks the provider this many times. After that these threads are here too. */
  provider: { asks: number; shows: string[] } | null = null;
  /** Milliseconds a file takes to go up, on the page. */
  fileMs = 60;
  readonly now: () => number;
  /** The number of this server, and of its last event. */
  number = 1; n = 1000;
  offline = false;
  /** All requests, for tests: "POST /api/actions". */
  readonly heard: { line: string; server: string | null; body: unknown }[] = [];
  private readonly options: Options;
  private at: At;
  private clock = 0;
  private threads = new Map<string, Held>();
  private drafts = new Map<string, Draft>();
  /** The bytes of small pictures in drafts, to show them again. */
  private pictures = new Map<string, string>();
  /** New mails on their way. As at the real server, they have no thread before their copy lies in Sent. */
  private fresh = new Map<string, Held>();
  /** What becomes of the next mails, in place of a yes for everyone. */
  private outcomes: Partial<Outgoing>[] = [];
  /** The number of its draft that each file came with. A save that does not know of it yet is no second version. */
  private filedAt = new Map<string, number>();
  /** The address that was asked about last, and who went to the page of a provider. */
  private asked = '';
  private atProvider = new Map<string, { browser: string; email: string; again: string | null; away?: boolean }>();
  private tryPassword(password: string) { if (password === 'wrong') throw new Refuse(400, 'signed-out', 'The mail server did not take this password.', 'Many providers ask you to make one just for apps.'); }
  /** A new mailbox. The first one brings the made-up mail with it, a little at a time. */
  private bring(email: string): Mailbox {
    if (this.boxes.some((one) => one.email === email)) throw new Refuse(409, 'have-it', 'This mailbox is here already.', 'Look for it in the menu.');
    const first = !this.boxes.length, id = first ? 'ines' : this.id('box');
    this.boxes.push({ id, name: email, email, shared: false, folders: !/gmail/.test(email), signature: '', sendAs: [{ name: 'Ines Marlow', email, from: 'provider' }] });
    this.health.set(id, first ? { state: 'filling', done: 0, total: TOTAL } : { state: 'live', checkedAt: this.now() });
    if (first) for (const seed of seeds(this.at)) if (!seed.box || seed.box === 'ines') this.plant(seed).hidden = !this.clock;
    this.tell({ is: 'mailbox', mailbox: this.box(id) });
    if (first && !this.clock) { const go = () => { if (!this.offline) this.turned('fillStep', [3]); if (this.health.get('ines')?.state === 'filling') setTimeout(go, 170); }; setTimeout(go, 400); } else if (first) this.health.set(id, { state: 'live', checkedAt: this.now() });
    return this.box(id);
  }
  /** The draft of each mail, for the way back. */
  private sent = new Map<string, Draft>();
  private outgoing = new Map<string, Outgoing>();
  /** Mails that take their thread out of the inbox: as much of it as was seen, by the version it had then. */
  private leaves = new Map<string, number>();
  private notes: Note[] = [];
  private links: DeftLink[] = [];
  private labels: Omit<Label, 'unread'>[] = [];
  private health = new Map<string, MailboxHealth>();
  private boxes: { id: string; name: string; email: string; shared: boolean; folders: boolean; signature: string; sendAs: Mailbox['sendAs']; names?: Mailbox['names'] }[] = [];
  private replies: Reply[] = [];
  private blocked = new Map<string, Set<string>>();
  /** The rules of all mailboxes, the upper one first, what each has done, and the senders for whom one was offered. */
  private rules: Kept[] = []; private filed: { rule: string; at: number; thread: string }[] = []; private offered = new Set<string>(); private byHand: { act: string; what: string; email: string }[] = [];
  /** What is set at the provider of each mailbox, and those where it lets this page set it. */
  private away_ = new Map<string, Away>(); private readonly mayAnswer = new Set<string>();
  private cannotSend = new Map<string, { text: string; fix: string }>();
  private largest: number | null = null;
  private access = new Map<string, Map<string, May>>();
  /** Whom this person gave a thread to, the last one first. */
  private gaveTo: string[] = [];
  private agents: Out<'agents'>['agents'] = [];
  private did: Out<'agentLog'>['did'] = [];
  private settings: z.infer<typeof MeSchema>['settings'] = { undoSeconds: 10, pictures: 'ask', theme: 'system', notify: 'needs', archive: false };
  /** The browsers that are told of new mail, each with the sign-in it belongs to. A test puts others beside this one. */
  devices: (Omit<Out<'addDevice'>, 'here'> & { root: string })[] = [];
  private device({ root, ...one }: StandIn['devices'][number], session: string | null): Out<'addDevice'> { return { ...one, here: root === this.sessions.get(session!)?.root }; }
  private done = new Map<string, unknown>();
  private undos = new Map<string, { id: string; back: Omit<Held, 'version'> }[]>();
  private sessions = new Map<string, { person: string; over: 'ended' | 'grant' | 'refused' | null; /** The sign-in it came from. */ root: string }>();
  /** Defty in the made-up Deft: whose AI writes, what (null: something that fits), how long it takes, and `hold` keeps it writing. `no`: the next question is refused. `newer`: somebody of this name has written since, and Defty has not read it. `asked`: how many there were, and `cut` how many of them were stopped. */
  defty = { place: { provider: 'Anthropic', to: 'place-1' }, says: null as string | null, notes: [] as string[], no: null as No | null, newer: null as string | null, hold: false, ms: 250, asked: 0, cut: 0 };
  private codes = new Map<string, { person: string; browser: string; state: string; alsoFor?: string; root?: string }>();
  private deftPerson = ME;
  /** The permissions that were given on top of the first. */
  private allowed = new Set<string>();
  private made = 0; private signedIn = 0;
  private log: Numbered[] = [];
  private streams = new Set<{ send: (one: Numbered) => void; cut: () => void }>();
  private came = 0;

  constructor(options: Options = {}) {
    this.options = options; this.slow = options.slow ?? 0; this.now = () => this.clock || (options.now ?? Date.now)();
    const day = new Date(this.now());
    this.at = (days, clock) => { const [h = 0, m = 0] = clock.split(':').map(Number); return new Date(day.getFullYear(), day.getMonth(), day.getDate() + days, h, m).getTime(); };
    this.sessions.set('stand-in', { person: ME, over: null, root: 'stand-in' });
    if (options.theme) this.settings.theme = options.theme;
    this.begin();
  }
  private id(kind: string) { return `${kind}-${++this.made}`; }

  private begin() {
    const { at } = this;
    this.made = 0;
    this.threads.clear(); this.outgoing.clear(); this.leaves.clear(); this.drafts.clear(); this.done.clear(); this.undos.clear(); this.log = [];
    for (const seed of [...seeds(at), ...many(at, this.options.rows ?? 0)]) this.plant(seed);
    this.boxes = BOXES.map((one) => ({ ...one, signature: `<p>Ines Marlow<br>Saltmarsh Studio${one.id === 'accounts' ? ', Accounts' : ''}</p>`, sendAs: [{ name: 'Ines Marlow', email: one.email, from: 'provider' }] }));
    for (const one of this.boxes) this.health.set(one.id, { state: 'live', checkedAt: this.now() });
    this.labels = LABELS.map((one) => ({ ...one }));
    this.notes = talk(at).map((one, i) => ({ id: `n${i}`, mentions: [], own: false, key: null, ...one }));
    this.links = []; this.replies = REPLIES.map((one) => ({ ...one })); this.rules = []; this.filed = []; this.offered.clear(); this.byHand = [];
    this.access.set('hello', new Map(TEAM.map((one) => [one.id, one.id === ME ? 'manage' : 'reply'])));
    this.access.set('accounts', new Map([[ME, 'manage'], ['tomas', 'manage']]));
    this.addDraft({ mode: 'new', mailbox: 'ines', to: [address('colette')], subject: 'Labels for spring', html: '<p>Hi Colette,</p><p>While the first six labels are at the printer, let us talk about spring. I was thinking of</p>' }, at(-1, '18:20'));
  }
  private plant(seed: Seed): Held {
    const box = seed.box ?? 'ines', mailbox = BOXES.find((one) => one.id === box)!;
    const outside = [...new Set(seed.m.map(([from]) => from).filter((id) => !person(id).team))];
    const held: Held = { id: seed.id, mailbox: box, subject: seed.subject, group: seed.group ?? 'rest', why: seed.why ?? null, due: seed.due ?? null, starred: seed.starred ?? false, labels: seed.labels ?? [], snoozedUntil: seed.until ?? null, owner: null, draft: null, version: 10, client: seed.client ?? '', hidden: false, messages: [] };
    seed.m.forEach(([from, when, text, more = {}], i) => {
      const to = more.to ?? (outside.includes(from) ? [mailbox.email] : outside.length ? outside : [ME]), ours = from === ME || (mailbox.shared && Boolean(person(from).team));
      const id = `${seed.id}-${i + 1}`, html = more.page ?? md(text), place: Place = ours ? 'sent' : seed.place ?? 'inbox';
      const out: Outgoing | null = more.out ? {
        id: `out-${seed.id}`, draft: `gone-${seed.id}`, thread: seed.id, mailbox: box, state: more.out.state, hold: null, kind: 'mail', to: to.map(address), subject: seed.subject, goesAt: more.out.state === 'scheduled' ? more.out.goesAt : when, startedAt: null, settledAt: null,
        people: to.map((one) => ({ email: person(one).email, is: more.out!.state === 'refused' ? 'refused' as const : 'waiting' as const, text: null })), copy: 'waiting', text: more.out.state === 'refused' ? more.out.text : null, fix: more.out.state === 'refused' ? more.out.fix : null, closed: false, words: null,
      } : null;
      if (out) this.outgoing.set(out.id, out);
      held.messages.push({
        id, thread: seed.id, place, unread: Boolean(seed.unread) && i === seed.m.length - 1 && !ours, from: address(from), to: to.map(address), cc: (more.cc ?? []).map(address), bcc: [], replyTo: [], at: Math.min(when, this.now()),
        html, quoted: more.quoted ? `<p>${esc(more.quoted).replace(/\n/g, '<br>')}</p>` : null, text: plain(md(text.replace(/\[picture:.*?\]\s*/g, ''))), files: (more.files ?? []).map((one) => this.attach(one)),
        invite: more.invite ? { uid: id, title: more.invite.title, start: more.invite.start, end: more.invite.end, allDay: false, place: more.invite.place, organiser: address(more.invite.organiser), method: 'request', answer: null, repeats: more.invite.repeats ?? null } : null,
        pictures: more.pictures ?? 0, unsubscribe: more.leave ?? null, warning: more.warning ?? null, mine: ours, draftedBy: null, sentBy: ours ? { id: from, name: person(from).name } : null, outgoing: out, missing: null, copies: 1, since: held.version,
      });
    });
    this.threads.set(seed.id, held);
    return held;
  }
  private attach({ id, name, size, kind, inline }: SeedFile) { return { id, name, size, type: name.endsWith('.png') ? 'image/png' : TYPES[kind], inline: inline ?? false }; }

  // ── What a list shows ───────────────────────────────────────────
  row(held: Held): ThreadRow {
    const last = held.messages.at(-1)!, writers = new Map<string, Address>();
    // The latest writer last. A mail that only we wrote shows who it went to.
    const theirs = held.messages.some((one) => !one.mine), ours = ({ email }: Address) => email === person(ME).email || this.boxes.some((one) => one.email === email);
    for (const one of held.messages) for (const who of theirs || !ours(one.from) ? [one.from] : [one.from, ...one.to]) { writers.delete(who.email); writers.set(who.email, who); }
    const sending = held.messages.find((one) => one.outgoing && one.outgoing.state !== 'accepted')?.outgoing?.state ?? null, back = held.waits?.back ?? null, asks = [...this.drafts.values()].findLast((one) => one.thread === held.id && one.askedToSend)?.askedToSend, places = [...new Set(held.messages.map((one) => this.placeNow(held, one)))];
    return {
      ...this.plainRow(held, last, writers, sending), places, ...(places.includes('snoozed') ? {} : { snoozedUntil: null }), ...(held.muted ? { muted: true as const } : {}), ...(held.waits ? { waits: { since: held.waits.since, until: held.waits.until, back, automatic: held.waits.automatic } } : {}),
      // What came back stands on top, whatever stood there before.
      ...(asks ? { asks } : {}),
      ...(back !== null || asks ? { group: 'needs' as const, why: null, due: null, places: places.includes('inbox') ? places : ['inbox' as const, ...places] } : {}),
    };
  }
  /** Where a mail stands: an answer that is on its way takes what was seen out of the inbox here already, and the provider hears of it when that has gone. */
  private placeNow(held: Held, { place, since }: Mail): Place {
    return (place === 'inbox' || place === 'snoozed') && [...this.leaves].some(([id, seen]) => { const out = this.outgoing.get(id); return out?.thread === held.id && since <= seen && ['held', 'queued', 'sending'].includes(out.state); }) ? 'archive' : place;
  }
  /** It has gone, so now they are archived. When some did not get it the person has the word first. */
  private archived(held: Held, out: Outgoing): Outgoing {
    const { archive: _, ...gone } = out, seen = this.leaves.get(out.id);
    if (seen === undefined || !(out.state === 'accepted' || (out.state === 'partly' && out.closed))) return out;
    this.leaves.delete(out.id);
    for (const one of held.messages) if (one.since <= seen && (one.place === 'inbox' || one.place === 'snoozed')) one.place = 'archive';
    held.snoozedUntil = null;
    return gone;
  }
  private plainRow(held: Held, last: Mail, writers: Map<string, Address>, sending: ThreadRow['sending']): Omit<ThreadRow, 'places'> {
    // A mail that has not gone yet moves nothing in the list, as on the real server.
    const { at } = held.messages.findLast((one) => !/held|queued|sending|scheduled/.test(one.outgoing?.state ?? '')) ?? last;
    return {
      id: held.id, mailbox: held.mailbox, subject: held.subject, snippet: last.text.replace(/\s+/g, ' ').slice(0, 200), at, count: held.messages.length,
      people: [...writers.values()].map((who) => { const known = [...PEOPLE.values()].find((one) => one.email === who.email); return { ...who, team: Boolean(known?.team), me: this.boxes.some((one) => one.email === who.email) || known?.id === ME }; }),
      unread: held.messages.some((one) => one.unread), starred: held.starred, files: held.messages.reduce((n, one) => n + one.files.filter((x) => !x.inline).length, 0),
      labels: held.labels, group: held.group, why: sending === 'refused' ? 'Your reply was not sent' : held.why, due: held.due, snoozedUntil: held.snoozedUntil, owner: held.owner, draft: held.draft, sending,
      links: this.links.filter((one) => one.thread === held.id).length, notes: this.notes.filter((one) => one.thread === held.id).length, version: held.version,
    };
  }
  /** For tests: what the server holds, without asking it over the line. */
  private copies = new Map<unknown, { from: string; drafts: Draft[] }>();
  private copyOf: string | null = null;
  draftList(): Draft[] { return [...this.drafts.values()]; }
  messageOf(out: string): Message | undefined { for (const held of [...this.fresh.values(), ...this.threads.values()]) { const one = held.messages.find((x) => x.outgoing?.id === out); if (one) return one; } return undefined; }
  private whole(held: Held): Thread { return { ...this.row(held), ...(held.ruled ? { ruled: { rules: this.rulesHere(held.mailbox).map((one) => one.id).filter((id) => held.ruled!.rules.includes(id)), did: held.ruled.did } } : {}), messages: held.messages.map((mail) => { const { since: _, ...one } = mail; return { ...one, place: this.placeNow(held, mail) }; }) }; }
  private standsIn(row: ThreadRow, where: string) {
    // Whose it is counts where a mailbox is shared.
    if (where === 'mine' || where === 'nobody') return row.places.includes('inbox') && row.owner === (where === 'mine' ? ME : null) && this.isShared(row.mailbox);
    if (where === 'mine-elsewhere') return row.owner === ME && !row.places.includes('inbox') && !row.places.every((one) => one === 'bin' || one === 'spam') && this.isShared(row.mailbox);
    if (where === 'starred') return row.starred && !row.places.every((one) => one === 'bin' || one === 'spam');
    if (where === 'all') return !row.places.every((one) => one === 'bin' || one === 'spam');
    if (where === 'waiting') return row.waits?.back === null;
    if (where === 'drafts') return row.draft !== null;
    if (where === 'scheduled') return row.sending === 'scheduled';
    return row.places.includes(where as Place) && !(where === 'sent' && row.sending === 'scheduled');
  }
  /** A thread by its name, also by the one it had before it became one with another. */
  private get(id: string): Held { const held = this.threads.get(this.joined.get(id) ?? id); if (!held || held.hidden) throw notHere(); return held; }
  private joined = new Map<string, string>();
  private message(id: string): { held: Held; message: Mail } { for (const held of this.threads.values()) { const message = held.messages.find((one) => one.id === id); if (message) return { held, message }; } throw notHere(); }
  private box(id: string): Mailbox {
    const one = this.boxes.find((x) => x.id === id);
    if (!one) throw notHere();
    let unread = 0;
    for (const held of this.threads.values()) if (held.mailbox === id && !held.hidden && held.messages.some((m) => m.unread && this.placeNow(held, m) === 'inbox')) unread++;
    return { id, kind: id === 'accounts' ? 'imap' : 'fake', name: one.name, email: one.email, sendAs: one.sendAs, signature: one.signature, shared: one.shared, mine: !one.shared, health: this.health.get(id)!, can: { labels: !one.folders, searchAll: true }, unread, may: this.access.get(id)?.get(ME) ?? 'manage', ...(one.shared ? { people: this.usersOf(id) } : {}), cannotSend: this.cannotSend.get(id) ?? null, largest: this.largest, names: one.names ?? 'address', away: this.away_.get(id)?.on ? { from: this.away_.get(id)!.from, until: this.away_.get(id)!.until } : null };
  }
  private isShared(id: string) { return this.boxes.find((one) => one.id === id)?.shared === true; }
  private usersOf(id: string): NonNullable<Mailbox['people']> {
    const last = (one: string) => (this.gaveTo.includes(one) ? this.gaveTo.indexOf(one) : 99);
    return [...this.access.get(id) ?? []].map(([one, may]) => ({ id: one, name: person(one).name, email: person(one).email, may })).sort((a, b) => last(a.id) - last(b.id) || a.name.localeCompare(b.name));
  }
  private mayHave(mailbox: string, who: string) { return this.isShared(mailbox) && ['reply', 'manage'].includes(this.access.get(mailbox)?.get(who) ?? ''); }
  /** Whoever may not answer in a mailbox any more has nothing there. */
  private letGo(mailbox: string) { const all = [...this.threads.values()].filter((one) => one.mailbox === mailbox && one.owner !== null && !this.mayHave(mailbox, one.owner)); for (const one of all) { one.owner = null; one.version++; } this.changed(all); }
  private own(held: Held, who: string | null) { held.owner = who; held.givenAt = this.now(); }
  private label(one: Omit<Label, 'unread'>): Label { return { ...one, unread: [...this.threads.values()].filter((held) => held.labels.includes(one.id) && held.messages.some((m) => m.unread)).length }; }
  private deft(kind: DeftLink['kind'], id: string) { return `${this.options.deft ?? 'https://deft.example'}/${kind}/${id}`; }

  // ── Telling the page ────────────────────────────────────────────
  /** A page listens. What is said before is not heard by one that has only begun. */
  get listening(): boolean { return this.streams.size > 0; }
  tell(event: Event) { const one = { n: ++this.n, event }; this.log.push(one); this.streams.forEach((stream) => stream.send(one)); }
  private changed(held: Held[], arrived: string[] = []) {
    if (!held.length) return;
    this.tell({ is: 'threads', rows: held.map((one) => this.row(one)), gone: [], arrived });
    for (const id of new Set(held.map((one) => one.mailbox))) if (this.boxes.some((one) => one.id === id)) this.tell({ is: 'mailbox', mailbox: this.box(id) });
  }

  // ── The switches ────────────────────────────────────────────────
  /** Turns a switch, and notes it for the next reload. */
  turn(turn: Turn, ...args: unknown[]) { this.options.note?.({ at: this.now(), turn, args }); this.turned(turn, args); }
  private turned(turn: Turn, args: unknown[]) {
    switch (turn) {
      case 'offline': this.offline = Boolean(args[0]); if (this.offline) this.cutAll(); return;
      case 'signOutAll': { const why = args[0] as 'ended' | 'grant' | 'refused'; for (const one of this.sessions.values()) one.over = why; this.streams.forEach((one) => one.send({ n: this.n, event: { is: 'signed-out', why: why === 'refused' ? why : 'ended' } })); this.cutAll(); return; }
      // The drafts as they are now are in the backup that the next restore brings, or the one with this name. Without it that is how everything began.
      case 'backup': this.copies.set(args[0], { from: String(this.number), drafts: structuredClone([...this.drafts.values()]) }); return;
      // What is made from now on has ids that were never given before, as on the real server.
      case 'restore': { const { made } = this, copy = this.copies.get(args[0]) ?? { from: '1', drafts: [] }; this.copyOf = copy.from; this.number++; this.n = 400; this.begin(); this.made = Math.max(this.made, made); for (const one of copy.drafts) this.drafts.set(one.id, structuredClone(one)); for (const one of this.drafts.values()) { one.mayHaveGone = 'This may have gone out already. Look in Sent before you send it.'; one.restored = one.revision; } this.cutAll(); return; }
      case 'arrive': { const seed = arrivals(this.at)[this.came++]; if (seed) { const held = this.plant({ ...seed, m: seed.m.map(([from, , text, more]) => [from, this.now(), text, more]) }); this.came_(held); } return; }
      /** A new mail from somebody, in a thread of its own: `mailFrom('hello-1', 'lena', 'About Friday')`. */
      case 'mailFrom': { const [id, from, subject, text, more] = args as [string, string, string, string?, Partial<Seed>?], known = seeds(this.at).find((one) => one.m[0]![0] === from); this.came_(this.plant({ id, subject, ...(known?.box ? { box: known.box } : {}), unread: true, m: [[from, this.now(), text ?? 'Hi Ines, more about this tomorrow.']], ...more })); return; }
      case 'arriveOn': {
        const held = this.get(args[0] as string), theirs = held.messages.find((one) => !one.mine) ?? held.messages[0]!, html = md(args[1] as string);
        held.version++;
        held.messages.push({ ...theirs, id: this.id(`${held.id}-r`), at: this.now(), place: held.muted ? 'archive' : 'inbox', unread: true, html, text: plain(html), files: [], quoted: null, invite: null, warning: null, since: held.version });
        // An automatic answer is none.
        if (held.waits && args[2] === 'automatic') held.waits.automatic = true; else held.waits = null;
        this.came_(held);
        return;
      }
      case 'mailboxOut': this.setHealth(args[0] as string, { state: 'signed-out', since: this.at(0, '09:12'), text: 'The password was changed.', fix: 'Sign in again to get new mail.' }); return;
      case 'trouble': this.setHealth(args[0] as string, { state: 'trouble', since: this.at(0, '09:40'), text: 'The mail server does not answer.', fix: 'It is asked again by itself.', retryAt: this.now() + 60_000 }); return;
      case 'mailboxBack': this.setHealth(args[0] as string, { state: 'live', checkedAt: this.now() }); return;
      case 'fillStart': for (const held of this.threads.values()) held.hidden = true; this.boxes.splice(1); this.health.set('ines', { state: 'filling', done: 0, total: TOTAL }); return;
      case 'fillStep': {
        const hidden = [...this.threads.values()].filter((one) => one.hidden && one.mailbox === 'ines').sort((a, b) => b.messages.at(-1)!.at - a.messages.at(-1)!.at), next = hidden.slice(0, args[0] as number);
        for (const held of next) held.hidden = false;
        const all = [...this.threads.values()].filter((one) => one.mailbox === 'ines').length;
        this.health.set('ines', hidden.length > next.length ? { state: 'filling', done: Math.round((1 - (hidden.length - next.length) / all) * TOTAL), total: TOTAL } : { state: 'live', checkedAt: this.now() });
        this.changed(next);
        return;
      }
      case 'empty': for (const held of this.threads.values()) if (held.messages.some((one) => one.place === 'inbox')) held.messages.forEach((one) => { if (one.place === 'inbox') one.place = 'archive'; }); return;
      /** A mail with this HTML in it, exactly as given: no server has cleaned it. */
      case 'plant': { const held = this.plant({ id: args[0] as string, subject: args[0] as string, m: [['dana', this.now(), 'Planted.', { page: args[1] as string }]] }); this.changed([held], []); return; }
      case 'noMailboxes': this.threads.clear(); this.drafts.clear(); this.outgoing.clear(); this.boxes = []; return;
      case 'writingOn': this.tell({ is: 'writing', thread: args[0] as string, who: args[1] as string, on: args[2] !== false }); return;
      case 'signInAs': this.deftPerson = args[0] as string; return;
      // Somebody changed or deleted a thing in Deft, and this server has just learned it.
      case 'stands': { const link = this.links.find((one) => one.id === args[0]); if (link) { if (args[1] === 'gone') link.gone = true; else link.status = args[1] as string; this.tell({ is: 'link', link: { ...link } }); } return; }
      // Somebody else changes the list of people of a mailbox: `shareWith('hello', 'jonas', 'read')`, or null to take them out.
      case 'shareWith': { const all = this.access.get(args[0] as string) ?? new Map<string, May>([[ME, 'manage']]); if (args[2]) all.set(args[1] as string, args[2] as May); else all.delete(args[1] as string); this.access.set(args[0] as string, all); this.told(args[0] as string); return; }
      /** A colleague gives threads to somebody, or with null to nobody: `gives('tomas', ['lead'], 'ines')`. */
      case 'gives': { const [by, ids, to] = args as [string, string[], string | null], all = ids.map((id) => this.get(id)).filter((one) => one.owner !== to); for (const one of all) { this.own(one, to); one.version++; } this.changed(all); if (to === ME && by !== ME && all.length) this.tell({ is: 'given', by, threads: all.map((one) => one.id) }); return; }
      /** What the person may do in a mailbox. */
      case 'may': this.access.set(args[0] as string, new Map([...this.access.get(args[0] as string) ?? [], [ME, args[1] as May]])); this.letGo(args[0] as string); this.tell({ is: 'mailbox', mailbox: this.box(args[0] as string) }); return;
      case 'cannotSend': if (args[1] === false) this.cannotSend.delete(args[0] as string); else this.cannotSend.set(args[0] as string, { text: 'The server for outgoing mail did not take this password.', fix: 'Sign in to this mailbox again.' }); this.tell({ is: 'mailbox', mailbox: this.box(args[0] as string) }); return;
      case 'largest': this.largest = args[0] as number; for (const one of this.boxes) this.tell({ is: 'mailbox', mailbox: this.box(one.id) }); return;
      /** The person waits for an answer here since this many days, and is told in this many hours: `waitHere('ravi', 4, 0)`. */
      case 'waitHere': { const held = this.get(args[0] as string), hours = args[2] as number; held.waits = { since: this.now() - (args[1] as number) * 86_400_000, until: this.now() + hours * 3_600_000, back: hours > 0 ? null : this.now(), automatic: args[3] === 'automatic' }; held.version++; this.changed([held]); return; }
      /** The provider does not do the last thing that was done to this thread. */
      case 'refuse': {
        const [action, backs] = [...this.undos].findLast(([, all]) => all.some((one) => one.id === args[0]))!, held = this.get(args[0] as string);
        this.putBack(backs.filter((one) => one.id === args[0]));
        this.tell({ is: 'refused', mailbox: held.mailbox, action, threads: [held.id], text: `Your mail provider did not do what you did with “${held.subject}”. This mail is locked.`, fix: 'It is shown as it is there. Try it again, or do it on the site of your mail provider.' });
        return;
      }
      /** The provider does not hand over the text of the newest mail in this thread. */
      case 'keepBack': { const held = this.get(args[0] as string), last = held.messages.at(-1)!; Object.assign(last, { html: '', text: '', quoted: null, files: [], missing: 'Your mail provider does not hand over the text of this mail. Look at it on the site of your mail provider.' }); held.version++; this.changed([held]); return; }
      /** The reading of the newest mail in this thread was stopped. Whoever asks for that mail by itself has it read once more, and then its words are here. */
      case 'stopReading': { const held = this.get(args[0] as string), last = held.messages.at(-1)!, { html, text, quoted, files } = last; this.stopped.set(last.id, { html, text, quoted, files, missing: null }); Object.assign(last, { html: '', text: '', quoted: null, files: [], missing: 'This mail could not be read. Save the original to see what is in it.' }); held.version++; this.changed([held]); return; }
      /** The newest mail in this thread is too long to stand whole in one that passes it on. */
      case 'long': { const held = this.get(args[0] as string); held.messages.at(-1)!.original = { id: 'original', name: `${held.subject.replace(/[:/]/g, '_')}.eml`, type: 'message/rfc822', size: 1_400_000, inline: false }; held.version++; this.changed([held]); return; }
      /** Two threads turn out to be one. The second goes, and its mail stands in the first. */
      case 'join': {
        const stays = this.get(args[0] as string), goes = this.get(args[1] as string);
        for (const [old, now] of this.joined) if (now === goes.id) this.joined.set(old, stays.id);
        this.joined.set(goes.id, stays.id); this.threads.delete(goes.id);
        stays.messages = [...stays.messages, ...goes.messages.map((one) => ({ ...one, thread: stays.id }))].sort((a, b) => a.at - b.at); stays.draft ??= goes.draft; stays.version++;
        // Whoever was given one of the two last has both.
        if ((goes.givenAt ?? 0) > (stays.givenAt ?? 0)) { stays.owner = goes.owner; stays.givenAt = goes.givenAt; }
        for (const one of this.drafts.values()) if (one.thread === goes.id) one.thread = stays.id;
        this.tell({ is: 'threads', rows: [this.row(stays)], gone: [goes.id], arrived: [] });
        return;
      }
      case 'askProvider': this.provider = { asks: args[0] as number, shows: args.slice(1) as string[] }; for (const id of this.provider.shows) this.threads.get(id)!.hidden = true; this.tell({ is: 'threads', rows: [], gone: this.provider.shows, arrived: [] }); return;
      /** Some rules, and what they have done this month. One is off, and the label of another is gone. */
      case 'rulesHere': {
        const some: [string, Rule['when'], RuleThen, string | null, boolean, number][] = [['ines', { from: { name: 'Lena Quist', email: 'lena@quistphoto.example' } }, { label: 'clients', place: 'out' }, 'Clients', true, 12], ['ines', { from: { domain: 'coastlinerail.example' }, subject: 'tickets' }, { place: 'needs', star: true }, null, true, 2], ['ines', { list: true }, { place: 'out', read: true }, null, false, 0], ['ines', { from: { name: 'Petra Voss', email: 'petra@pressworks.example' }, file: true }, { label: 'gone', place: 'out' }, 'Printers', true, 0], ['accounts', { from: { name: 'Harbour Mutual', email: 'renewals@harbourmutual.example' } }, { label: 'contracts' }, 'Contracts', true, 1]];
        this.rules = some.filter(([box]) => this.boxes.some((one) => one.id === box)).map(([mailbox, when, then, labelName, on], i) => ({ id: `rule-${i + 1}`, key: `rule-key-${i + 1}`, mailbox, on, when, then, labelName, version: this.now() }));
        some.forEach(([, , , , , n], i) => { for (let k = 0; k < n; k++) this.filed.push({ rule: `rule-${i + 1}`, at: this.now(), thread: `before-${k}` }); });
        for (const one of this.boxes) this.tell({ is: 'rules', mailbox: one.id });
        return;
      }
      /** The automatic reply of a mailbox was set at its provider, or switched off with null. */
      case 'answers': { const [id, away] = args as [string, Partial<Away> | null]; this.away_.set(id, { on: away !== null, from: null, until: null, text: 'I am away and answer when I am back.', outside: null, who: 'everybody', ...away }); this.tell({ is: 'mailbox', mailbox: this.box(id) }); return; }
      case 'nextSend': this.outcomes.push(args[0] as Partial<Outgoing>); return;
      /** A mail of ours in this thread, or a new one, that stands as told: `onItsWay('ravi', { state: 'unsure' })`. */
      case 'onItsWay': {
        const held = args[0] ? this.threads.get(args[0] as string) : undefined, more = args[1] as Partial<Outgoing>, to = more.to ?? [held?.messages.find((one) => !one.mine)?.from ?? address('felix')], html = md('Thank you. Here is what we agreed.');
        const out = this.goOut('mail', held ?? null, held?.mailbox ?? 'ines', to, held ? `Re: ${held.subject}` : 'What we agreed', { startedAt: this.now(), ...more });
        if (held) { held.version++; held.messages.push({ id: this.id('mail'), thread: held.id, place: 'sent', unread: false, from: address(ME), to, cc: [], bcc: [], replyTo: [], at: this.now(), html, quoted: null, text: plain(html), files: [], invite: null, pictures: 0, unsubscribe: null, warning: null, mine: true, draftedBy: null, outgoing: out, missing: null, copies: 1, since: held.version }); this.changed([held]); }
        return;
      }
      /** An agent wrote a draft: an answer in this thread, or with null a new mail about `args[4]`. With a line for the person it also asks them to send it. */
      case 'draftBy': {
        const [thread, by, words, note, subject] = args as (string | null | undefined)[], held = thread ? this.threads.get(thread)! : null, last = held?.messages.findLast((one) => !one.mine);
        const draft = this.addDraft(held ? { mode: 'reply', mailbox: held.mailbox, thread: held.id, answers: last!.id, to: [last!.from], subject: `Re: ${held.subject}`, html: md(words!) } : { mode: 'new', mailbox: 'ines', to: [address('felix')], subject: subject ?? 'Hello', html: md(words!) });
        draft.writtenBy = by!; draft.askedToSend = note ? { by: by!, at: this.now(), note } : null; this.noteDraft(draft, draft.id); this.tell({ is: 'draft', draft: { ...draft } });
        return;
      }
      /** The agent that wrote this draft changes it, as `changeDraft` lets it: what it asked is over with that. `'agentChanges', 'proof', { html: '…' }`. */
      case 'agentChanges': {
        const draft = [...this.drafts.values()].find((one) => one.thread === args[0] || one.id === args[0] || one.subject === args[0])!;
        Object.assign(draft, args[1] as Partial<Draft>); draft.revision++; draft.savedAt = this.now(); draft.askedToSend = null; this.noteDraft(draft, draft.id); this.tell({ is: 'draft', draft: { ...draft } });
        return;
      }
      /** Two agents have a key, and have done something. */
      case 'agentsHere': {
        const ago = (minutes: number) => this.now() - minutes * 60_000, on = (id: string) => ({ thread: id, subject: this.get(id).subject }), none = { thread: null, subject: null }, sorted = crypto.randomUUID(), starred = crypto.randomUUID();
        this.agents = [{ id: 'a1', name: 'Claude Code', mailboxes: ['ines', 'hello'], may: ['read', 'file', 'draft'], madeAt: ago(9000), usedAt: ago(6) }, { id: 'a2', name: 'Codex', mailboxes: ['ines'], may: ['read'], madeAt: ago(400), usedAt: null }];
        const some = ['proof', 'quote', 'home', 'lead'].filter((id) => this.threads.has(id));
        const did = (agent: string, what: Out<'agentLog'>['did'][number]['what'], at: number, about: { thread: string | null; subject: string | null }, action: string | null = null, tried: Out<'agentLog'>['did'][number]['tried'] = null) => ({ id: this.id('did'), agent, what, at: ago(at), ...about, draft: null, action: action === null ? null : { id: action, until: ago(at) + 3_600_000, undone: false, threads: about.thread === null ? 0 : action === sorted ? some.length : 1 }, tried });
        this.did = [did('Claude Code', 'ask', 6, on('proof')), did('Claude Code', 'draft', 7, on('proof')), did('Claude Code', 'star', 9, on('quote'), starred), ...some.map((id) => did('Claude Code', 'mark-read', 11, on(id), sorted)), did('Claude Code', 'read', 12, on('proof')), did('Claude Code', 'list', 13, none), did('Codex', 'refused', 14, none, null, { tool: 'read_thread', why: 'closed' }), did('Old helper', 'archive', 4000, on('home'), crypto.randomUUID())];
        for (const id of [sorted, starred]) this.undos.set(id, (id === sorted ? some : ['quote']).map((name) => { const { version: _, ...back } = structuredClone(this.get(name)); return { id: name, back }; }));
        return;
      }
      case 'changeDraft': { const draft = this.drafts.get(args[0] as string); if (draft) { draft.html = args[1] as string; draft.revision++; draft.savedAt = this.now(); this.tell({ is: 'draft', draft: { ...draft } }); } return; }
    }
  }
  private setHealth(id: string, health: MailboxHealth) { this.health.set(id, health); this.tell({ is: 'mailbox', mailbox: this.box(id) }); }
  private cutAll() { this.streams.forEach((one) => one.cut()); this.streams.clear(); }
  /** Does again what was done before a reload. */
  replay(entries: Entry[]) {
    for (const one of entries) {
      this.clock = one.at;
      if ('turn' in one) this.turned(one.turn, one.args);
      else try { this.answer(one.method, one.url, one.body, one.session); } catch { /* it was refused then too */ }
    }
    this.clock = 0;
    this.settleAll();
  }

  // ── Answering ───────────────────────────────────────────────────
  fetch: typeof fetch = async (input, init = {}) => {
    const url = String(input instanceof Request ? input.url : input), signal = init.signal ?? null;
    if (!/^\/api\/|^https?:\/\/[^/]+\/api\//.test(url)) return globalThis.fetch(input, init);
    const aborted = () => { if (signal?.aborted) throw signal.reason; };
    if (this.slow) await new Promise((go) => setTimeout(go, this.slow));
    aborted();
    if (this.offline) throw new TypeError('Failed to fetch');
    const headers = new Headers(init.headers), session = headers.get('authorization')?.replace('Bearer ', '') ?? null, server = headers.get('x-email-server'), method = init.method ?? 'GET';
    const file = init.body instanceof Blob ? init.body : null, body = typeof init.body === 'string' ? init.body : file ? JSON.stringify({ size: file.size, type: file.type, name: decodeURIComponent(headers.get('x-file-name') ?? 'file'), ...(file.type.startsWith('image/') && file.size < 400_000 ? { data: `data:${file.type};base64,${btoa(Array.from(new Uint8Array(await file.arrayBuffer()), (byte) => String.fromCharCode(byte)).join(''))}` } : {}) }) : null;
    this.heard.push({ line: `${method} ${url}`, server, body: body && JSON.parse(body) as unknown });
    // Defty takes its time, and whoever hangs up hears nothing more.
    if (method === 'POST' && /\/defty$/.test(url)) {
      this.defty.asked++;
      for (const until = Date.now() + this.defty.ms; this.defty.hold || Date.now() < until;) { await new Promise((go) => setTimeout(go, 20)); if (signal?.aborted) this.defty.cut++; aborted(); }
      if (this.offline) throw new TypeError('Failed to fetch');
    }
    try {
      const name = this.check(method, url, session, server);
      if (name === 'events') return this.open(Number(new URL(url, 'http://x').searchParams.get('after')), signal);
      const kept = name === 'signed' && this.pictures.get(url.split('/').at(-1)!);
      if (kept) return new Response(Uint8Array.from(atob(kept.split(',')[1]!), (one) => one.charCodeAt(0)), { headers: { 'content-type': kept.slice(5, kept.indexOf(';')) } });
      if (name === 'signed') return new Response(drawn(decodeURIComponent(url.split('/').at(-1)!)), { headers: { 'content-type': 'image/svg+xml' } });
      const answer = this.answer(method, url, body, session);
      if (method !== 'GET') this.options.note?.({ at: this.now(), method, url, body, session });
      return Response.json(answer);
    } catch (error) {
      if (!(error instanceof Refuse)) { console.error('stand-in:', method, url, error); return Response.json({ error: { code: 'broken', text: 'The stand-in is broken.', fix: String(error) } }, { status: 500 }); }
      const { status, ...no } = error.no;
      return Response.json({ error: no }, { status });
    }
  };
  private find(method: string, url: string): { name: Name; at: Record<string, string>; query: Record<string, string> } {
    const { pathname, searchParams } = new URL(url, 'http://x');
    for (const [name, route] of Object.entries(api)) {
      if (route.method !== method) continue;
      const keys: string[] = [], hit = new RegExp(`^${route.path.replace(/:(\w+)/g, (_, key: string) => { keys.push(key); return '([^/]+)'; })}$`).exec(pathname);
      if (hit) return { name: name as Name, at: Object.fromEntries(keys.map((key, i) => [key, decodeURIComponent(hit[i + 1]!)])), query: Object.fromEntries(searchParams) };
    }
    throw new Refuse(404, 'no-route', `There is nothing at ${method} ${pathname}.`);
  }
  private check(method: string, url: string, session: string | null, server: string | null): Name {
    const { name } = this.find(method, url), route = api[name];
    if ('open' in route && route.open) return name;
    const mine = session ? this.sessions.get(session) : undefined;
    if (!mine || mine.over) throw new Refuse(401, mine?.over === 'refused' ? 'refused' : mine?.over === 'grant' ? 'sign-in-again' : 'sign-in', mine?.over === 'refused' ? 'Deft no longer lets you in.' : mine?.over === 'grant' ? 'Your sign-in at Deft has ended.' : 'You are not signed in.', mine?.over === 'refused' ? 'Ask the owner of your workspace.' : 'Sign in with Deft.');
    if (method === 'GET') return name;
    if (server === null) throw new Refuse(400, 'no-server-number', 'The page did not say which server it knows.');
    if (server !== String(this.number)) throw new Refuse(409, 'server-restored', 'The server was brought back from a backup.', 'Everything is read again.');
    if (this.refuseNext && (this.refuseNext.of ? this.refuseNext.of === name : !['threadsById', 'addresses', 'signOut', 'checkNow', 'writing'].includes(name))) { const { text, fix, stays } = this.refuseNext; if (!stays) this.refuseNext = null; throw new Refuse(409, 'not-now', text, fix); }
    return name;
  }
  private open(after: number, signal: AbortSignal | null): Response {
    const pack = new TextEncoder(), line = (one: Numbered) => pack.encode(`id: ${one.n}\ndata: ${JSON.stringify(one.event)}\n\n`);
    let stream: { send: (one: Numbered) => void; cut: () => void };
    return new Response(new ReadableStream<Uint8Array>({
      start: (c) => {
        stream = { send: (one) => { try { c.enqueue(line(one)); } catch { /* closed */ } }, cut: () => { try { c.error(new TypeError('network error')); } catch { /* closed */ } } };
        c.enqueue(pack.encode(': hello\n\n'));
        if (after > this.n || after < (this.log[0]?.n ?? this.n + 1) - 1) stream.send({ n: this.n, event: { is: 'start-again' } });
        else this.log.filter((one) => one.n > after).forEach((one) => stream.send(one));
        this.streams.add(stream);
        signal?.addEventListener('abort', () => { this.streams.delete(stream); stream.cut(); });
      },
      cancel: () => { this.streams.delete(stream); },
    }), { headers: { 'content-type': 'text/event-stream' } });
  }
  private answer(method: string, url: string, body: string | null, session: string | null): unknown {
    const { name, at, query } = this.find(method, url), route = api[name];
    let input: unknown = method === 'GET' || method === 'DELETE' ? query : body === null ? undefined : JSON.parse(body);
    if ('in' in route) { const checked = route.in.safeParse(input); if (!checked.success) throw new Refuse(400, 'wrong', 'The page asked in a way the contract does not know.', checked.error.message); input = checked.data; }
    const mine = (session && this.sessions.get(session)?.person) || ME;
    const answer = (this.routes[name] as (at: Record<string, string>, input: unknown, mine: string, session: string | null) => unknown)(at, input, mine, session);
    return typeof route.out === 'string' ? answer : route.out.parse(answer);
  }
  /** The same key twice is the same thing once. */
  private once<T>(key: string, make: () => T): T { if (!this.done.has(key)) this.done.set(key, make()); return this.done.get(key) as T; }

  private readonly cameBack = new Map<string, number>();
  /** What an agent asked about a draft, before an action took it away. */
  private readonly askedBefore = new Map<string, NonNullable<Draft['askedToSend']>>();
  private addDraft(body: Partial<DraftBody> & Pick<DraftBody, 'mode' | 'mailbox'>, savedAt = this.now(), key = `made-${this.made + 1}`, versionOf: string | null = null): Draft {
    const draft: Draft = { from: this.boxes.find((one) => one.id === body.mailbox)?.email ?? person(ME).email, thread: null, answers: null, to: [], cc: [], bcc: [], subject: '', html: '', files: [], signature: true, quote: true, ...body, id: this.id('draft'), revision: 1, savedAt, startedAt: savedAt, writtenBy: null, edited: false, mayHaveGone: null, askedToSend: null, versionOf, lacks: [], key };
    this.drafts.set(draft.id, draft);
    return draft;
  }
  /** Says so when this draft has gone out as a mail. */
  private notSent(is: (one: Draft) => boolean): void { if ([...this.sent].some(([out, one]) => is(one) && this.outgoing.has(out) && !this.drafts.has(one.id))) throw new Refuse(409, 'gone-out', 'This has gone out already.', 'Look in Sent.'); }
  /** A mail that is passed on whole holds all of its files, so it leaves the list with the first of them. */
  private withoutTaken(answers: string | null, files: Draft['files']): Draft['files'] {
    return !answers || this.message(answers).message.files.every((one) => one.inline || files.some((x) => x.id === one.id)) ? files : files.filter((one) => one.id !== 'original');
  }
  private link(kind: DeftLink['kind'], thread: string, key: string, title: string, seenBy: string, who: string | null = null, due: number | null = null, from: DeftLink['from'] = null): DeftLink {
    const id = this.id(kind), link: DeftLink = { id, kind, ref: id, title, url: this.deft(kind, id), status: kind === 'task' ? 'Backlog' : null, seenBy, who, due, thread, by: ME, at: this.now(), gone: false, from, key };
    this.links.push(link);
    const held = this.get(thread); held.version++;
    this.tell({ is: 'link', link }); this.changed([held]);
    return link;
  }
  private goOut(kind: Outgoing['kind'], held: Held | null, mailbox: string, to: Address[], subject: string, more: Partial<Outgoing> = {}): Outgoing {
    const out: Outgoing = { id: this.id('out'), draft: '', thread: held?.id ?? null, mailbox, state: 'held', hold: null, kind, to, subject, goesAt: this.now() + this.settings.undoSeconds * 1000, startedAt: null, settledAt: null, people: to.map((one) => ({ email: one.email, is: 'waiting', text: null })), copy: 'waiting', text: null, fix: null, closed: false, words: null, ...more };
    out.draft ||= `none-${out.id}`;
    this.outgoing.set(out.id, out);
    this.tell({ is: 'outgoing', outgoing: out });
    if (!this.clock) setTimeout(() => this.settleAll(), Math.max(0, Math.min(out.goesAt - this.now(), 2 ** 31 - 1)) + 5);
    return out;
  }
  /** Held mail whose time has come goes out. */
  private settleAll() {
    for (const [id, out] of this.outgoing) {
      if (!['held', 'scheduled'].includes(out.state) || out.goesAt > this.now()) continue;
      const other = out.kind === 'mail' ? this.outcomes.shift() : undefined, gone: Outgoing = { ...out, state: 'accepted', startedAt: this.now(), settledAt: this.now(), copy: other ? 'waiting' : 'filed', people: out.people.map((one) => ({ ...one, is: 'accepted' })), ...other };
      const own = this.fresh.get(id);
      if (own && gone.state === 'accepted') { this.fresh.delete(id); own.messages[0]!.outgoing = null; this.threads.set(own.id, own); this.outgoing.set(id, gone); this.tell({ is: 'outgoing', outgoing: gone }); this.waitFor(own, gone); this.changed([own]); continue; }
      this.outgoing.set(id, gone);
      this.tell({ is: 'outgoing', outgoing: gone });
      const held = out.thread ? this.threads.get(out.thread) : undefined, message = held?.messages.find((one) => one.outgoing?.id === id);
      if (held && message) { this.outgoing.set(id, message.outgoing = this.archived(held, gone)); held.version++; this.waitFor(held, gone); this.changed([held]); }
    }
    for (const held of this.threads.values()) if (held.waits?.back === null && held.waits.until <= this.now()) { held.waits.back = this.now(); held.version++; this.changed([held]); }
  }
  private doneWith(id: string, held: Held[], missing: string[], undoUntil: number | null, then: RuleThen | null = null) { const offer = then && this.offer(id, held, then); return { ...(offer ? { offer } : {}), id, threads: [...held.map((one) => ({ id: one.id, ok: true, text: null })), ...missing.map((one) => ({ id: one, ok: false, text: 'It is not here any more.' }))], rows: held.map((one) => this.row(one)), undoUntil }; }
  private patch<T extends object>(old: T, change: Partial<T>): T { return Object.assign(old, Object.fromEntries(Object.entries(change).filter(([, value]) => value !== undefined))); }

  private readonly routes: { [K in Name]: (at: Record<string, string>, input: In<K>, mine: string, session: string | null) => Out<K> } = {
    signInStart: (_, { browser, alsoFor }, __, asks) => {
      const code = `code-${++this.signedIn}`, state = `state-${this.signedIn}`;
      this.codes.set(code, { person: this.deftPerson, browser, state, ...(alsoFor ? { alsoFor, root: this.sessions.get(asks ?? '')?.root ?? '' } : {}) });
      const url = new URL(this.options.home ?? 'https://email.example/');
      url.searchParams.set('code', code); url.searchParams.set('state', state);
      return { url: url.href };
    },
    signInFinish: (_, { code, state, browser }) => {
      const one = this.codes.get(code);
      this.codes.delete(code);
      if (!one || one.state !== state || one.browser !== browser) throw new Refuse(400, 'used', 'This sign-in is over.', 'Start again.');
      if (one.alsoFor && ![...this.sessions.values()].some((it) => it.root === one.root && !it.over)) throw new Refuse(401, 'sign-in', 'You are signed out, so this permission was not kept.', 'Sign in with Deft, then ask for it again.');
      if (one.alsoFor) this.allowed.add(one.alsoFor);
      const session = `session-${++this.signedIn}`;
      this.sessions.set(session, { person: one.person, over: null, root: one.root ?? session });
      return { session, until: this.now() + 90 * 86_400_000 };
    },
    signOut: (_, __, ___, session) => { const root = this.sessions.get(session!)?.root; for (const [name, one] of this.sessions) if (one.root === root) this.sessions.delete(name); this.devices = this.devices.filter((one) => one.root !== root); this.streams.forEach((one) => { one.send({ n: this.n, event: { is: 'signed-out', why: 'ended' } }); one.cut(); }); this.streams.clear(); return { ok: true }; },
    me: (_, __, mine) => ({
      person: { id: mine, name: person(mine).name, email: person(mine).email, picture: faces[`./faces/${mine}.webp`] ?? null }, workspace: { id: 'saltmarsh', name: 'Saltmarsh Studio', url: `${this.options.deft ?? 'https://deft.example'}/saltmarsh` }, role: 'owner',
      mailboxes: this.boxes.map((one) => this.box(one.id)), labels: this.labels.filter((one) => this.boxes.some((box) => box.id === one.mailbox)).map((one) => this.label(one)), settings: this.settings, server: String(this.number), from: this.copyOf, event: this.n,
    }),
    settings: (_, change) => { this.settings = { ...this.settings, ...change }; return this.settings; },
    devices: (_, __, ___, session) => ({ devices: this.devices.map((one) => this.device(one, session)) }),
    deviceKey: () => ({ key: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8' }),
    addDevice: (_, { name, says, which, quiet }, __, session) => {
      const root = this.sessions.get(session!)!.root, old = this.devices.find((one) => one.root === root);
      if (!old && this.devices.length >= 10) throw new Refuse(409, 'many-devices', 'You have 10 devices already.', 'End one that you do not use any more, then switch it on here.');
      const one = { id: old?.id ?? this.id('device'), root, name, says, which, quiet, madeAt: this.now(), saidAt: null };
      this.devices = [...this.devices.filter((it) => it !== old), one];
      return this.device(one, session);
    },
    changeDevice: ({ id }, change, _, session) => { const one = this.devices.find((it) => it.id === id); if (!one) throw new Refuse(404, 'not-found', 'This is not here.', 'It may have been moved or deleted. Go back to the list.'); return this.device(this.patch(one, change), session); },
    dropDevice: ({ id }) => { this.devices = this.devices.filter((one) => one.id !== id); return { ok: true }; },
    server: () => ({ version: '0.1.0', backup: { to: '/backups/email', lastAt: this.at(0, '10:20'), sameDisk: false, problem: null, missing: 0, ...this.backup }, restoredAt: null }),

    guess: (_, { email }) => {
      const host = email.split('@')[1]?.toLowerCase() ?? '';
      this.asked = email;
      if (host === 'gmail.example') return { provider: 'Gmail', way: 'google', alsoPassword: true, steps: [{ text: 'Switch on 2-Step Verification for your Google account, if it is not on yet.', url: 'https://account.gmail.example/two-step' }, { text: 'Open “App passwords”, type a name such as Deft Email, and press Create.', url: 'https://account.gmail.example/app-passwords' }, { text: 'Copy the 16 letters Google shows and paste them here.', url: null }], servers: { imap: { host: 'imap.gmail.example', port: 993, tls: 'tls' }, smtp: { host: 'smtp.gmail.example', port: 465, tls: 'tls' } } };
      // Found from the address, and nobody can say that it is right.
      if (host === 'found.example') return { provider: host, way: 'servers', alsoPassword: false, steps: [{ text: 'We found these servers, but cannot be sure that they belong to your mail provider. Compare them with what it says, and correct them here.', url: null }], servers: { imap: { host: 'mail.host.example', port: 1993, tls: 'tls' }, smtp: { host: 'out.host.example', port: 587, tls: 'starttls' } } };
      if (host === 'outlook.example') return { provider: 'Microsoft', way: 'microsoft', alsoPassword: false, steps: [], servers: null };
      if (host.startsWith('own')) return { provider: host, way: 'servers', alsoPassword: false, steps: [{ text: 'We do not know this mail provider. Ask it for the names of its IMAP and SMTP servers and type them here.', url: null }], servers: null };
      return { provider: host, way: 'password', alsoPassword: false, steps: [{ text: 'Use the password of your mailbox. If your mail provider has app passwords, make one and use that.', url: null }], servers: { imap: { host: `imap.${host}`, port: 993, tls: 'tls' }, smtp: { host: `smtp.${host}`, port: 465, tls: 'tls' } } };
    },
    connect: (_, how) => {
      if (how.kind !== 'password') { const url = new URL(this.options.home ?? 'https://email.example/'), state = this.id('their-state'); url.searchParams.set('code', this.id('their-code')); url.searchParams.set('state', state); this.atProvider.set(state, { browser: how.browser, email: this.asked, again: null }); return { goTo: url.href }; }
      this.tryPassword(how.password);
      return { mailbox: this.bring(how.email) };
    },
    connectFinish: (_, { state, browser }) => {
      const one = this.atProvider.get(state);
      this.atProvider.delete(state);
      if (!one || one.browser !== browser) throw new Refuse(400, 'used', 'This sign-in is over.', 'Start again.');
      if (one.away) this.mayAnswer.add(one.again!);
      if (!one.again) return { mailbox: this.bring(one.email) };
      this.setHealth(one.again, { state: 'live', checkedAt: this.now() });
      return { mailbox: this.box(one.again) };
    },
    reconnect: ({ id }, how) => {
      if (how.kind !== 'password') { const url = new URL(this.options.home ?? 'https://email.example/'), state = this.id('their-state'); url.searchParams.set('code', this.id('their-code')); url.searchParams.set('state', state); this.atProvider.set(state, { browser: how.browser, email: '', again: id!, away: how.alsoFor === 'away' }); return { goTo: url.href }; }
      this.tryPassword(how.password);
      this.setHealth(id!, { state: 'live', checkedAt: this.now() });
      return { mailbox: this.box(id!) };
    },
    changeMailbox: ({ id }, change) => { if (change.names === 'mailbox' && !hasName({ name: change.name ?? this.box(id!).name })) throw new Refuse(409, 'no-name', 'This mailbox has no name yet, only its address.', 'Give it a name first.'); this.patch(this.boxes.find((one) => one.id === id)!, change); this.tell({ is: 'mailbox', mailbox: this.box(id!) }); return this.box(id!); },
    removeMailbox: ({ id }, given) => { const written = [...this.drafts.values()].filter((one) => one.mailbox === id).length; if (written && given?.sure !== 'yes') throw new Refuse(409, 'has-writing', `${written === 1 ? 'A draft' : `${written} drafts`} would go with this mailbox.`, 'Look at them first, or disconnect it all the same.'); this.boxes = this.boxes.filter((one) => one.id !== id); this.replies = this.replies.filter((one) => one.mailbox !== id); for (const held of this.threads.values()) if (held.mailbox === id) this.threads.delete(held.id); for (const out of this.outgoing.values()) if (out.mailbox === id) this.outgoing.delete(out.id); this.tell({ is: 'mailbox-gone', id: id! }); return { ok: true }; },
    addSendAs: ({ id }, { address: one }) => { if (this.boxes.find((x) => x.id === id)!.sendAs.some((x) => x.email === one.email)) throw new Refuse(409, 'have-it', 'This address is here already.'); this.boxes.find((x) => x.id === id)!.sendAs.push({ ...one, from: 'person' }); return this.box(id!); },
    dropSendAs: ({ id, email }) => { const box = this.boxes.find((x) => x.id === id)!; box.sendAs = box.sendAs.filter((one) => one.email !== email); return this.box(id!); },
    makeLabel: ({ id }, { name, color }) => { const label = { id: this.id('label'), mailbox: id!, kind: this.boxes.find((one) => one.id === id)!.folders ? 'folder' as const : 'label' as const, name, color }; this.labels.push(label); this.tellLabels(id!); return this.label(label); },
    changeLabel: ({ id }, change) => { const label = this.labels.find((one) => one.id === id)!; this.patch(label, change); this.tellLabels(label.mailbox); return this.label(label); },
    dropLabel: ({ id }) => {
      const label = this.labels.find((one) => one.id === id)!, inside = [...this.threads.values()].filter((held) => held.labels.includes(id!)).length;
      if (label.kind === 'folder' && inside) throw new Refuse(409, 'not-empty', `There are ${inside} threads in ${label.name}.`, 'Move them first.');
      this.labels = this.labels.filter((one) => one !== label); this.tellLabels(label.mailbox); return { ok: true };
    },
    checkNow: ({ id }) => { const health = this.health.get(id!); if (health?.state === 'live') this.setHealth(id!, { state: 'live', checkedAt: this.now() }); return { ok: true }; },

    threads: (_, { where, mailbox, label, group, cursor, limit }) => {
      const rows = [...this.threads.values()].filter((one) => !one.hidden && (!mailbox || one.mailbox === mailbox) && (!label || one.labels.includes(label))).map((one) => this.row(one)).filter((one) => this.standsIn(one, where)).sort(newest({ where })), at = (one: ThreadRow) => `${standsAt(one, { where })}:${one.id}`;
      const mine = group ? rows.filter((one) => one.group === group) : rows, from = cursor ? mine.findIndex((one) => at(one) === cursor) + 1 : 0, threads = mine.slice(from, from + Number(limit)), last = threads.at(-1);
      const count = (id: Group) => { const all = rows.filter((one) => one.group === id); return { count: all.length, unread: all.filter((one) => one.unread).length }; };
      return { threads, cursor: last && from + threads.length < mine.length ? at(last) : null, total: mine.length, groups: where === 'inbox' ? { needs: count('needs'), waiting: count('waiting'), rest: count('rest') } : null };
    },
    thread: ({ id }) => this.whole(this.get(id!)),
    threadsById: (_, { ids }) => ({ threads: [...new Set(ids.map((id) => this.joined.get(id) ?? id))].flatMap((id) => { const held = this.threads.get(id); return held && !held.hidden ? [this.whole(held)] : []; }) }),
    act: (_, { id, threads, ...what }) => this.once(`act ${id}`, () => {
      const who = what.do === 'own' ? what.person : null, all = threads.flatMap((one) => { const here = this.threads.get(this.joined.get(one.id) ?? one.id); return here ? [{ here, seen: one.seen }] : []; });
      // Whoever may not answer in the mailbox of a thread is not given it. The others go.
      const no = who === null ? [] : all.filter(({ here }) => !this.mayHave(here.mailbox, who)), held = all.filter((one) => !no.includes(one));
      if (who !== null && held.length) this.gaveTo = [who, ...this.gaveTo.filter((one) => one !== who)];
      this.undos.set(id, held.map(({ here }) => { const { version: _, ...back } = structuredClone(here); return { id: here.id, back }; }));
      for (const { here, seen } of held) {
        // Only the mail that was there when the person looked. Our own stays in Sent, but for the bin.
        const folder_ = what.do === 'label' && this.labels.find((one) => one.id === what.label)?.kind === 'folder';
        // What somebody does by hand counts, and an answer that is on its way takes nothing along any more.
        if (['move', 'snooze', 'mute'].includes(what.do) || folder_) for (const id of this.leaves.keys()) if (this.outgoing.get(id)?.thread === here.id) this.leaves.delete(id);
        if ((what.do === 'move' && what.to === 'inbox') || what.do === 'snooze' || (folder_ && !what.on) || (what.do === 'own' && what.person !== null)) here.muted = false;
        const put = (place: Place) => { for (const one of here.messages) if (one.since <= seen && (one.place !== 'sent' || place === 'bin')) one.place = place; };
        switch (what.do) {
          case 'move': put(what.to); here.snoozedUntil = null; break;
          case 'snooze': put('snoozed'); here.snoozedUntil = what.until; break;
          case 'read': if (what.read) here.messages.forEach((one) => { if (one.since <= seen) one.unread = false; }); else here.messages.findLast((one) => !one.mine)!.unread = true; break;
          case 'star': here.starred = what.star; break;
          case 'label': {
            const folder = this.labels.find((one) => one.id === what.label)?.kind === 'folder';
            here.labels = [...here.labels.filter((one) => one !== what.label && !(folder && this.labels.find((x) => x.id === one)?.kind === 'folder')), ...(what.on ? [what.label] : [])];
            if (folder) put(what.on ? 'archive' : 'inbox');
            break;
          }
          case 'group': here.group = what.group; here.why = what.group === 'rest' ? null : what.group === 'needs' ? 'You moved it here' : 'You are waiting for an answer'; break;
          case 'own': this.own(here, what.person); break;
          case 'mute': here.muted = what.on; if (what.on) { for (const one of here.messages) if (one.place === 'inbox' || one.place === 'snoozed') one.place = 'archive'; here.snoozedUntil = null; } break;
          case 'remind': { const mine = here.waits?.since ?? here.messages.findLast((one) => one.mine)?.at; if (what.at !== null && mine === undefined) throw new Refuse(409, 'not-waiting', 'There is no mail of yours in this thread that still waits for an answer.', 'Write one first.'); here.waits = what.at === null ? null : { since: mine!, until: what.at, back: null, automatic: false }; this.wake(what.at); break; }
        }
        // Whoever deals with what came back is done with it, and what is thrown away needs no answer.
        if (here.waits && (what.do === 'mute' ? what.on && here.waits.back !== null : what.do === 'move' ? what.to === 'bin' || what.to === 'spam' || (what.to === 'archive' && here.waits.back !== null) : what.do === 'label' && what.on && here.waits.back !== null && this.labels.find((one) => one.id === what.label)?.kind === 'folder')) here.waits = null;
        if (here.waits?.back && what.do === 'snooze') { here.waits = { ...here.waits, until: what.until, back: null, automatic: false }; this.wake(what.until); }
        // Whoever puts it away is done with what an agent asks about the draft in it.
        if (what.do === 'mute' ? what.on : what.do === 'move' || what.do === 'snooze' ? !('to' in what) || what.to !== 'inbox' : what.do === 'group' ? what.group !== 'needs' : what.do === 'label' && what.on && this.labels.find((one) => one.id === what.label)?.kind === 'folder') for (const draft of this.drafts.values()) if (draft.thread === here.id && draft.askedToSend) { this.askedBefore.set(`${id} ${draft.id}`, draft.askedToSend); draft.askedToSend = null; this.tell({ is: 'draft', draft: { ...draft } }); }
        if (!['read', 'own', 'remind'].includes(what.do)) here.ruled = null;
        here.version++;
      }
      this.changed(held.map((one) => one.here));
      if (what.do === 'label') this.tellLabels(held[0]?.here.mailbox ?? 'ines');
      const done = this.doneWith(id, held.map((one) => one.here), threads.filter((one) => !this.threads.has(one.id)).map((one) => one.id), this.now() + 300_000, what.do === 'move' && what.to === 'archive' ? { place: 'out' } : what.do === 'label' && what.on ? { label: what.label } : null);
      return { ...done, threads: [...done.threads, ...no.map(({ here }) => ({ id: here.id, ok: false, text: this.access.get(here.mailbox)?.has(who!) ? 'This person may not answer in this mailbox. Choose somebody else.' : 'This person can not open this mailbox. Share it with them first.' }))] };
    }),
    undo: ({ id }) => this.once(`undo ${id}`, () => {
      const backs = this.undos.get(id!);
      if (!backs) throw new Refuse(404, 'gone', 'There is nothing to undo.');
      for (const draft of this.drafts.values()) { const asked = this.askedBefore.get(`${id} ${draft.id}`); if (asked && !draft.askedToSend) { draft.askedToSend = asked; this.tell({ is: 'draft', draft: { ...draft } }); } }
      return this.doneWith(id!, this.putBack(backs), [], null);
    }),
    blocked: ({ id }) => ({ blocked: [...this.blocked.get(id!) ?? []] }),
    block: ({ id }, { email, on }) => { const all = this.blocked.get(id!) ?? new Set(); if (on) all.add(email); else all.delete(email); this.blocked.set(id!, all); return { blocked: [...all] }; },

    search: (_, { q, mailbox, cursor }) => {
      const terms = [...q.matchAll(/(-)?(?:([a-z_]+):)?(?:"([^"]*)(?:"|$)|([^\s"]+))/gi)].map(([, minus, key = '', quoted, word = '']) => ({ not: Boolean(minus), key, value: (quoted ?? word).toLowerCase() })).filter((one) => one.value);
      if (this.provider && this.provider.asks-- <= 0) { const { shows } = this.provider, [first] = shows; this.provider = null; for (const id of shows) this.threads.get(id)!.hidden = false; this.tell({ is: 'searched', mailbox: this.threads.get(first ?? '')?.mailbox ?? this.boxes[0]!.id }); }
      const begins = (text: string, value: string) => new RegExp(`(?<![\\p{L}\\p{N}])${value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'iu').test(text), who = (all: Address[]) => all.map((one) => `${one.name} ${one.email}`).join(' '), day = (value: string) => new Date(`${value}T00:00`).getTime(), back = (value: string) => this.now() - Number.parseInt(value, 10) * 86_400_000 * ({ d: 1, w: 7, m: 30, y: 365 }[value.at(-1)!] ?? 1);
      const fits = (held: Held, one: Mail) => terms.every(({ not, key, value }) => {
        // That nobody has a thread says nothing where nobody else could.
        if (key === 'with' && value === 'nobody' && !this.isShared(held.mailbox)) return false;
        const label = this.labels.find((x) => x.name.toLowerCase() === value), is = key === 'from' ? begins(who([one.from]), value) || (value === 'me' && one.mine) : key === 'with' ? this.with(held, value) : key === 'to' ? begins(who([...one.to, ...one.cc]), value) : key === 'subject' ? begins(held.subject, value) : key === 'has' ? one.files.length > 0
          : key === 'is' ? (value === 'starred' ? held.starred : value === 'muted' ? Boolean(held.muted) : one.unread === (value === 'unread')) : key === 'in' || key === 'label' ? value === 'anywhere' || one.place === value || Boolean(label && held.labels.includes(label.id)) : key === 'before' ? one.at < day(value) : key === 'after' ? one.at >= day(value) : key === 'newer_than' ? one.at >= back(value) : key === 'older_than' ? one.at < back(value)
            : begins(`${held.subject} ${who([one.from, ...one.to])} ${one.text} ${one.files.map((x) => x.name).join(' ')}`, value);
        return is !== not;
      }) && ((one.place !== 'spam' && one.place !== 'bin') || terms.some((x) => x.key === 'in'));
      const plain = terms.filter((one) => !one.key && !one.not).map((one) => one.value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), marks = plain.length ? new RegExp(`(?<![\\p{L}\\p{N}])(${plain.join('|')})`, 'giu') : null;
      const hits = terms.length ? [...this.threads.values()].filter((one) => !one.hidden && (!mailbox || one.mailbox === mailbox)).flatMap((held) => {
        const message = held.messages.findLast((one) => fits(held, one));
        if (!message) return [];
        const text = message.text.replace(/\s+/g, ' '), at = marks ? text.search(marks) : -1, from = at > 40 ? text.indexOf(' ', at - 24) + 1 : 0, piece = `${from ? '…' : ''}${text.slice(from, from + 160)}`;
        return [{ thread: this.row(held), message: message.id, text: marks ? piece.replace(marks, '\u0001$1\u0002') : piece }];
      }) : [];
      const all = hits.sort((a, b) => b.thread.at - a.thread.at), start = Number(cursor ?? 0);
      return { hits: all.slice(start, start + 50), cursor: start + 50 < all.length ? String(start + 50) : null, more: this.provider ? 'asking-provider' : 'no' };
    },
    people: (_, { q }) => ({ people: [...PEOPLE.values()].filter((one) => `${one.name} ${one.email} ${one.org ?? ''}`.toLowerCase().split(/[\s@.]+/).some((part) => part.startsWith(q.toLowerCase()))).slice(0, 8).map((one) => ({ name: one.name, email: one.email, team: Boolean(one.team), count: 1 })) }),

    drafts: () => ({ drafts: [...this.drafts.values()], server: String(this.number) }),
    // A key that is known gets its draft as it is now, whoever has changed it since.
    newDraft: (_, { key, versionOf, ...body }) => {
      const known = [...this.drafts.values()].find((one) => one.key === key), first = versionOf ? this.drafts.get(versionOf) : undefined;
      if (known) return { ...known };
      this.notSent((one) => one.key === key);
      if (body.files?.some((one) => one.id === 'original')) body.files = this.withoutTaken(body.answers ?? null, body.files);
      const draft = this.addDraft(body as Partial<DraftBody> & Pick<DraftBody, 'mode' | 'mailbox'>, this.now(), key, first ? first.versionOf ?? first.id : null);
      this.noteDraft(draft, draft.id); this.tell({ is: 'draft', draft: { ...draft } });
      return { ...draft };
    },
    saveDraft: ({ id }, { revision: named, ...body }) => {
      const revision = this.cameBack.get(id!) === named + 1 ? named + 1 : named;
      const draft = this.drafts.get(id!);
      this.notSent((one) => one.id === id);
      if (!draft) throw notHere();
      if (body.thread) body.thread = this.joined.get(body.thread) ?? body.thread;
      let also: Draft | null = null;
      const added = draft.files.filter((one) => (this.filedAt.get(one.id) ?? 0) > revision);
      if (body.files) body.files = [...body.files, ...added.filter((one) => !body.files!.some((x) => x.id === one.id))];
      if (body.files?.some((one) => one.id === 'original')) body.files = this.withoutTaken(body.answers === undefined ? draft.answers : body.answers, body.files);
      if (draft.revision - revision !== added.length) {
        // The same words once more, because the answer to the first save was lost.
        if (JSON.stringify({ ...draft, ...body }) === JSON.stringify(draft)) return { draft: { ...draft }, also: null };
        const id = this.id('draft');
        also = { ...draft, id, revision: 1, versionOf: draft.versionOf ?? draft.id, key: `made-${id}` }; this.drafts.set(also.id, also); this.tell({ is: 'draft', draft: also });
      }
      this.patch(draft, body as Partial<Draft>); draft.revision++; draft.savedAt = this.now(); draft.edited = true;
      this.tell({ is: 'draft', draft: { ...draft } });
      return { draft: { ...draft }, also };
    },
    notNow: ({ id }) => {
      const draft = this.drafts.get(id!);
      this.notSent((one) => one.id === id);
      if (!draft) throw notHere();
      if (draft.askedToSend) { draft.askedToSend = null; this.tell({ is: 'draft', draft: { ...draft } }); this.noteDraft(draft, draft.id); }
      return { ...draft };
    },
    dropDraft: ({ id }, given) => { const draft = this.drafts.get(id!); if (draft && (given?.seen === undefined || Number(given.seen) === draft.revision)) { this.drafts.delete(id!); this.noteDraft(draft, null); this.tell({ is: 'draft-gone', id: id! }); } return { ok: true }; },
    // A key that is known is answered before anybody looks at the draft.
    send: ({ id }, { revision, key, at, pressedAt, seen, sureItDidNotGo, people, signature, archive }) => {
      const known = this.done.get(`send ${key}`) as Outgoing | undefined;
      if (known && this.takenBack.has(known.id)) throw new Refuse(409, 'taken-back', 'This was taken back, so it does not go out.', 'Look in Drafts.');
      return known ? this.outgoing.get(known.id) ?? known : this.once(`send ${key}`, () => {
      const draft = this.drafts.get(id!);
      if (!draft) throw notHere();
      if (draft.revision !== revision) throw new Refuse(409, 'newer-draft', 'Not sent. This draft was changed somewhere else.', 'Look at it, then send it.');
      if (draft.mayHaveGone && !sureItDidNotGo) throw new Refuse(409, 'may-have-gone', draft.mayHaveGone, 'Send it all the same, if you are sure.');
      if (draft.answers && ![...this.threads.values()].some((one) => one.messages.some((m) => m.id === draft.answers))) throw new Refuse(409, 'answered-gone', 'The mail you answer is not here any more.', 'Write a new message instead.');
      if (draft.signature && signature !== undefined && signature !== this.boxes.find((one) => one.id === draft.mailbox)?.signature) throw new Refuse(409, 'other-signature', 'Not sent. The signature of this mailbox was changed after you pressed Send.', 'Look at it, then send it.');
      const everyone = new Map([...draft.to, ...draft.cc, ...draft.bcc].map((one) => [one.email.toLowerCase(), one])), to = [...everyone.values()], heavy = draft.files.reduce((sum, one) => sum + one.size * 1.37, 0), mb = (some: number) => (some / 1024 / 1024).toLocaleString('en-GB', { maximumFractionDigits: 1 });
      if (!to.length) throw new Refuse(409, 'no-people', 'This mail has nobody to go to.', 'Add an address.');
      if (this.largest !== null && heavy > this.largest) throw new Refuse(409, 'mail-too-big', `This mail is ${mb(heavy)} MB. Your mail server takes ${mb(this.largest)} MB at the most.`, 'Take a file out, or put it online and send a link.');
      if (to.length > MANY_PEOPLE && people !== to.length) throw new Refuse(409, 'many-people', `Not sent yet. This mail goes to ${to.length} people.`, 'If that is right, send it to all of them.', to.length);
      let held = draft.thread ? this.threads.get(this.joined.get(draft.thread) ?? draft.thread) : undefined;
      const newer = pressedAt !== undefined && held && seen !== undefined && held.messages.some((one) => one.since > seen && !one.mine), late = pressedAt !== undefined && this.now() - pressedAt > 3_600_000;
      const alone = !held;
      if (!held) { held = { id: this.id('thread'), mailbox: draft.mailbox, subject: draft.subject || '(no subject)', group: 'rest', why: null, due: null, starred: false, labels: [], snoozedUntil: null, owner: null, draft: null, version: 1, client: '', hidden: false, messages: [] }; }
      const out = this.goOut('mail', alone ? null : held, draft.mailbox, draft.to.length ? draft.to : to, draft.subject, { people: to.map((one) => ({ email: one.email, is: 'waiting', text: null })), draft: draft.id, words: alone ? plain(draft.html) : null, ...(archive && !alone ? { archive: true as const } : {}), ...(newer || late ? { state: 'on-hold', hold: late ? 'late' : 'newer-mail', text: late ? 'You pressed Send more than an hour ago.' : 'New mail came to this thread after you pressed Send.', fix: 'Look at it again, then send it.' } : at ? { state: 'scheduled', goesAt: at } : {}) });
      if (out.archive) this.leaves.set(out.id, seen ?? held.version);
      held.version++; held.draft = null;
      const signed = draft.signature && this.boxes.find((one) => one.id === draft.mailbox)?.signature, html = `${draft.html}${signed ? `<br>${signed}` : ''}`;
      held.messages.push({ id: this.id('mail'), thread: held.id, place: 'sent', unread: false, from: this.from(draft.mailbox, draft.from), to: draft.to, cc: draft.cc, bcc: draft.bcc, replyTo: [], at: this.now(), html, quoted: null, text: plain(html), files: draft.files, invite: null, pictures: 0, unsubscribe: null, warning: null, mine: true, draftedBy: draft.writtenBy, sentBy: { id: ME, name: person(ME).name }, outgoing: out, missing: null, copies: 1, since: held.version });
      this.drafts.delete(draft.id); this.sent.set(out.id, draft);
      this.tell({ is: 'draft-gone', id: draft.id });
      if (alone) this.fresh.set(out.id, held); else this.changed([held]);
      return out;
      });
    },
    outgoing: () => ({ outgoing: [...this.outgoing.values()] }),
    takeBack: ({ id }) => {
      const out = this.outgoing.get(id!);
      if (!out || !['held', 'scheduled', 'queued', 'on-hold', 'refused'].includes(out.state)) throw new Refuse(409, 'too-late', 'It is too late, this mail is on its way.', 'Write to the person if something was wrong.');
      return { draft: this.toDraft(out, null) };
    },
    hour: ({ id }, { at }) => {
      const out = this.outgoing.get(id!), held = out?.thread ? this.threads.get(out.thread) : undefined, message = held?.messages.find((one) => one.outgoing?.id === id);
      if (out?.state !== 'scheduled') throw new Refuse(409, 'too-late', 'This mail does not wait for its hour any more.', 'Look at how it stands now.');
      const next: Outgoing = { ...out, state: at === undefined ? 'held' : 'scheduled', goesAt: at ?? this.now() + this.settings.undoSeconds * 1000 };
      this.outgoing.set(next.id, next);
      if (held && message) { message.outgoing = next; held.version++; this.changed([held]); }
      this.tell({ is: 'outgoing', outgoing: next });
      if (!this.clock) setTimeout(() => this.settleAll(), Math.max(0, Math.min(next.goesAt - this.now(), 2 ** 31 - 1)) + 5);
      return next;
    },
    settle: ({ id }, { key, say }) => this.once(`settle ${key}`, () => {
      const out = this.outgoing.get(id!)!;
      if (say === 'back-to-draft') return { draft: this.toDraft(out, out.state === 'unsure' || out.hold === 'restored' ? 'This may have gone out already. Look in Sent before you send it.' : null) };
      const held = out.thread ? this.threads.get(out.thread) : undefined, message = held?.messages.find((one) => one.outgoing?.id === out.id);
      if (say === 'release' && (out.state !== 'on-hold' || out.hold === 'restored')) throw new Refuse(409, 'not-allowed', 'That does not fit how this mail stands now.', 'Look at it again.');
      if (say === 'it-went' || say === 'send-again') { this.outgoing.delete(out.id); this.tell({ is: 'outgoing-gone', id: out.id }); }
      if (say === 'it-went') { const over: Outgoing = { ...out, state: out.state === 'partly' ? 'partly' : 'accepted', hold: null, text: null, fix: null, closed: true, settledAt: out.settledAt ?? this.now() }; if (held && message) { message.outgoing = this.archived(held, over); held.version++; this.waitFor(held, over); this.changed([held]); } return { outgoing: over }; }
      // Only those with a clear no, as a mail of its own.
      const no = out.people.filter((one) => one.is === 'refused'), next: Outgoing = { ...out, ...(say === 'send-again' ? { id: this.id('out'), people: no.map((one) => ({ ...one, is: 'waiting' as const, text: null })) } : {}), state: 'held', hold: null, text: null, fix: null, goesAt: this.now() + (say === 'send-again' ? 300 : 0) };
      this.outgoing.set(next.id, next);
      // The wish goes with the mail that is still to go.
      const seen = this.leaves.get(out.id);
      if (seen !== undefined && next.id !== out.id) { this.leaves.delete(out.id); this.leaves.set(next.id, seen); }
      if (held && message) { message.outgoing = next; held.version++; this.changed([held]); }
      this.tell({ is: 'outgoing', outgoing: next });
      if (!this.clock) setTimeout(() => this.settleAll(), 320);
      return { outgoing: next };
    }),
    addFile: ({ id }, given) => {
      const { name, type, size, data } = given as unknown as { name: string; type: string; size: number; data?: string }, draft = this.drafts.get(id!), file = { id: this.id('file'), name, type: type || 'application/octet-stream', size, inline: false };
      this.notSent((one) => one.id === id);
      if (!draft) throw notHere();
      if (this.refuseFile) throw new Refuse(409, 'no-file', this.refuseFile.text, this.refuseFile.fix);
      if (size > 25 * 1024 * 1024) throw new Refuse(413, 'too-large', `${name} is too big.`, 'Put it online and send a link.');
      // The same file once more, because the answer was lost. It is in the draft already.
      const same = draft.files.find((one) => one.name === name && one.size === size && this.filedAt.has(one.id) && this.pictures.get(one.id) === data);
      if (same) return same;
      if (data) this.pictures.set(file.id, data);
      draft.files = [...draft.files, file];
      draft.revision++; draft.savedAt = this.now(); this.filedAt.set(file.id, draft.revision);
      this.tell({ is: 'draft', draft: { ...draft } });
      return file;
    },
    draftFile: ({ id, file }) => { const one = this.drafts.get(id!)?.files.find((x) => x.id === file); if (!one) throw new Refuse(404, 'no-file', 'This file is not in the mail.', 'Open the mail again.'); return { show: this.pictures.has(one.id) ? `/api/signed/${one.id}` : null, save: 'data:text/plain,Stand-in', until: this.now() + 300_000 }; },

    file: ({ id, file }) => { const one = this.message(id!).message.files.find((x) => x.id === file); if (!one) throw new Refuse(404, 'no-file', 'This file is not in the mail.', 'Open the mail again.'); return { show: one.type.startsWith('image/') ? photo(one.name) : null, save: `data:text/plain,${encodeURIComponent(`${one.name}\n\nA stand-in. There is no real file here.`)}`, until: this.now() + 300_000 }; },
    message: ({ id }) => {
      const { held, message } = this.message(id!), words = this.stopped.get(id!);
      if (words) { this.stopped.delete(id!); Object.assign(message, words); held.version++; this.changed([held]); }
      const { since: _, ...one } = message;
      return one;
    },
    addresses: ({ id }, { outside }) => {
      const { message } = this.message(id!), until = this.now() + 300_000;
      return { files: Object.fromEntries(message.files.filter((one) => one.inline).map((one) => [one.id, `/api/signed/${encodeURIComponent(one.name)}`])), pictures: outside ? Object.fromEntries(Array.from({ length: message.pictures }, (_, i) => [String(i + 1), PICTURES[`${message.thread}/${i + 1}`] ?? photo(String(i))])) : {}, until };
    },
    source: ({ id }) => { const { message } = this.message(id!); return { save: `data:message/rfc822,${encodeURIComponent(`From: ${message.from.name} <${message.from.email}>\nTo: ${message.to.map((one) => one.email).join(', ')}\n\n${message.text}`)}`, until: this.now() + 300_000 }; },
    signed: () => { throw new Refuse(404, 'gone', 'This address has run out.'); },
    unsubscribe: ({ id }, { key, to }) => this.once(`leave ${key}`, () => {
      const { message, held } = this.message(id!), way = message.unsubscribe;
      if (!way || way.to !== to) throw new Refuse(409, 'changed', 'This is not the address you were shown.', 'Look again, then press it once more.');
      return way.way === 'press' ? { done: true as const } : way.way === 'page' ? { goTo: way.to } : { outgoing: this.goOut('unsubscribe', null, held.mailbox, [{ name: '', email: to }], 'Unsubscribe') };
    }),
    answerInvite: ({ id }, { key, answer }) => this.once(`invite ${key}`, () => {
      const { held, message } = this.message(id!);
      if (!message.invite) throw new Refuse(409, 'gone', 'There is no invitation in this message.');
      message.invite.answer = answer; held.version++; held.group = 'rest'; held.why = null; held.due = null;
      this.changed([held]);
      // Only the last answer goes.
      for (const out of [...this.outgoing.values()]) if (out.kind === 'invite-answer' && out.state === 'held' && out.subject === message.invite.title) { this.outgoing.delete(out.id); this.tell({ is: 'outgoing-gone', id: out.id }); }
      return this.goOut('invite-answer', null, held.mailbox, [message.invite.organiser], message.invite.title);
    }),

    places: (_, { person: name, project }) => (this.options.away && this.away(), {
      projects: [['studio', 'Studio'], ['brightwell', 'Brightwell Dental'], ['kestrel', 'Kestrel Housing'], ...(this.moreProjects && project ? [['harbour', 'Harbour office']] : [])].filter((one) => !project || (!this.deftAway && one[1]!.toLowerCase().includes(project.toLowerCase()))).map(([id, name]) => ({ id: id!, name: name!, seenBy: 'Everyone in Saltmarsh Studio, and guests of the project' })), people: TEAM.filter((one) => !name || one.name.toLowerCase().includes(name.toLowerCase())).map((one) => ({ id: one.id, name: one.name, email: one.email, picture: faces[`./faces/${one.id}.webp`] ?? null })),
      pages: [{ audience: 'me', seenBy: 'Only you' }, { audience: 'team', seenBy: 'Everyone in Saltmarsh Studio, but no guests' }], defty: this.options.defty ? { ...this.defty.place, ask: this.asks('defty') } : null, filesAsk: this.asks('files'), eventsAsk: this.asks('events'), away: this.deftAway && Boolean(name || project), moreProjects: this.moreProjects, firstFile: !this.links.some((one) => one.kind === 'file'),
    }),
    makeTask: ({ id }, { key, title, who, due, ...rest }) => this.inDeft(`task ${key}`, { title, who, due, ...rest }, () => this.link('task', id!, key, title, `Everyone in Saltmarsh Studio, ${who ? `guests of the project, and ${person(who).name}` : 'and guests of the project'}`, who && person(who).name, due && new Date(due).setUTCHours(12, 0, 0, 0))),
    makePage: ({ id }, { key, title, audience, ...rest }) => this.inDeft(`page ${key}`, { title, audience, ...rest }, () => this.link('page', id!, key, title, audience === 'me' ? 'Only you' : 'Everyone in Saltmarsh Studio, but no guests')),
    keepFile: ({ id }, { key, message, file }) => { this.need('files'); return this.inDeft(`keep ${key}`, { message, file }, () => this.link('file', id!, key, this.get(id!).messages.flatMap((one) => one.files).find((one) => one.id === file)?.name ?? 'File', 'You, and people you share your drive with', null, null, { message, file })); },
    makeEvent: ({ id }, { key, title, start, ...rest }) => { this.need('events'); return this.inDeft(`event ${key}`, { title, start, ...rest }, () => this.link('event', id!, key, title, 'Only you', null, start)); },
    links: ({ id }) => ({ links: this.links.filter((one) => one.thread === id).reverse() }),
    panel: ({ id }) => {
      const held = this.get(id!), them = (held.messages.findLast((one) => !one.mine && ![...PEOPLE.values()].some((x) => x.team && x.email === one.from.email)) ?? held.messages.findLast((one) => !one.mine))?.from ?? held.messages[0]!.to[0]!;
      const all = [...this.threads.values()].filter((one) => !one.hidden && one.messages.some((m) => m.from.email === them.email)), times = all.flatMap((one) => one.messages.filter((m) => m.from.email === them.email).map((m) => m.at)), team = TEAM.find((one) => one.email === them.email);
      const known = work(this.at).filter((one) => held.client && one.client === held.client).map((one): DeftLink => ({ id: one.id, kind: one.kind, ref: one.id, title: one.title, url: this.deft(one.kind, one.id), status: one.status ?? null, seenBy: 'Everyone in Saltmarsh Studio', who: one.who ? person(one.who).name : null, due: one.due ?? null, thread: id!, by: one.who ?? ME, at: one.at, gone: false, from: null, key: null }));
      const mine = [...this.links.filter((one) => one.thread === id).reverse(), ...known];
      return { address: them, team: team ? { id: team.id, name: team.name, email: team.email, picture: faces[`./faces/${team.id}.webp`] ?? null } : null, firstAt: times.length ? Math.min(...times) : null, lastAt: times.length ? Math.max(...times) : null, count: times.length, threads: all.filter((one) => one.id !== id).map((one) => this.row(one)).sort((a, b) => b.at - a.at).slice(0, 5), tasks: mine.filter((one) => one.kind === 'task'), pages: mine.filter((one) => one.kind === 'page'), files: mine.filter((one) => one.kind === 'file'), teamKnown: !held.messages.some((one) => !one.mine && one.from.email === them.email && one.warning) };
    },
    askDefty: ({ id }, { key, want, answers, to, begun }) => {
      this.need('defty');
      const { no, place, newer } = this.defty, notes = [...this.defty.notes, ...(newer ? [`Defty did not read ${newer}'s latest mail. Look at it before you use this.`] : [])], held = this.get(id!), answered = held.messages.find((one) => one.id === answers);
      this.defty.no = null;
      if (no) throw new Refuse(no.status, no.code, no.text, no.fix, undefined, no.at);
      if (to !== place.to) throw new Refuse(409, 'defty-moved', 'Your workspace has changed its AI provider, so nothing was sent to it.', 'Look where the text goes now, then ask again.');
      const text = this.defty.says ?? (want === 'reply' ? 'Yes, that works for us. Shall we say Thursday at 10?' : 'They agreed on Thursday at 10. The price is still open.');
      const draft = answered && !begun && !newer && ![...this.drafts.values()].some((one) => one.thread === id) ? this.addDraft({ mode: 'reply', mailbox: held.mailbox, thread: held.id, answers: answered.id, to: [answered.from], subject: `Re: ${held.subject}`, html: text.split('\n').map((line) => `<div>${line || '<br>'}</div>`).join('') }) : null;
      if (draft) { draft.writtenBy = 'Defty'; draft.key = key; this.noteDraft(draft, draft.id); this.tell({ is: 'draft', draft: { ...draft } }); }
      return { text, draft: draft && { ...draft }, notes };
    },

    notes: ({ id }) => ({ notes: this.notes.filter((one) => one.thread === id) }),
    addNote: ({ id }, { key, text, mentions, shared }, mine) => this.once(`note ${key}`, () => { const note: Note = { id: this.id('note'), thread: id!, who: mine, at: this.now(), text, mentions, own: !shared || !this.box(this.get(id!).mailbox).shared, key }, held = this.get(id!); this.notes.push(note); held.version++; if (mentions.length) held.muted = false; this.tell({ is: 'note', note }); this.changed([held]); return note; }),
    access: ({ id }) => ({ people: [...this.access.get(id!) ?? new Map([[ME, 'manage' as const]])].map(([one, may]) => ({ id: one, name: person(one).name, email: person(one).email, picture: faces[`./faces/${one}.webp`] ?? null, may })).sort((a, b) => Number(b.id === ME) - Number(a.id === ME) || a.name.localeCompare(b.name)), list: this.listOf(id!), notes: this.notes.filter((one) => !one.own && this.threads.get(one.thread)?.mailbox === id).length }),
    setAccess: ({ id }, { people, from }) => {
      if (from !== this.listOf(id!)) throw new Refuse(409, 'list-changed', 'Somebody else has changed this list meanwhile, so nothing was saved.', 'Look at it as it is now, then make your change again.');
      this.access.set(id!, new Map<string, May>([[ME, 'manage'], ...people.filter((one) => one.id !== ME).map((one): [string, May] => [one.id, one.may])]));
      this.told(id!);
      return { ok: true };
    },
    writing: () => ({ ok: true }),

    replies: () => ({ replies: this.replies.filter((one) => one.mailbox === null || ['reply', 'manage'].includes(this.box(one.mailbox).may)).map((one) => ({ ...one, mayChange: one.mailbox === null || this.box(one.mailbox).may === 'manage' })) }),
    newReply: (_, { key, before, ...one }) => this.once(`reply ${key}`, () => { const reply: Reply = { ...one, id: this.id('reply'), mayChange: true, version: this.now() }; this.putReply(reply, before ?? null); return reply; }),
    changeReply: ({ id }, { before, seen, ...change }) => { const reply = this.replies.find((one) => one.id === id); if (!reply) throw notHere(); if (change.name !== undefined || change.html !== undefined) { changedSince(reply, seen); this.patch(reply, { ...change, version: Math.max(reply.version + 1, this.now()) }); } if (before !== undefined) this.putReply(reply, before); else this.tell({ is: 'replies' }); return { ...reply }; },
    dropReply: ({ id }, given) => { const reply = this.replies.find((one) => one.id === id); if (reply) changedSince(reply, given?.seen as number | undefined); this.replies = this.replies.filter((one) => one.id !== id); this.tell({ is: 'replies' }); return { ok: true }; },

    rules: ({ id }, { since }) => ({ rules: this.rulesHere(id!).map((one) => this.rule(one, Number(since))) }),
    tryRule: ({ id }, { when, then }) => {
      this.ofOthers(id!, when);
      const since = this.now() - 91 * 86_400_000, all = [...this.threads.values()].filter((one) => one.mailbox === id && !one.hidden).flatMap((held) => held.messages.filter((mail) => mail.at >= since && !['spam', 'bin'].includes(mail.place) && fits(when, held, mail)).map((mail) => ({ held, mail }))).sort((a, b) => b.mail.at - a.mail.at);
      return { count: all.length, since, more: false, newest: all.slice(0, 3).map(({ held, mail }) => ({ thread: held.id, from: mail.from, subject: held.subject, at: mail.at })), inbox: Object.keys(then).length ? all.filter(({ held, mail }) => mail.place === 'inbox' && (Object.keys(then).join() !== 'give' || held.owner === null)).length : 0 };
    },
    newRule: ({ id }, { key, when, then, before, now }) => {
      const known = this.rules.find((one) => one.key === key), rule: Kept = known ?? { id: this.id('rule'), key, mailbox: id!, on: true, when, then, labelName: this.nameOf(then), version: this.now() };
      this.manages(id!); this.ofOthers(id!, when); this.givesTo(id!, then);
      if (known) delete known.dropped; else this.rules = before == null ? (before === null ? [...this.rules, rule] : [rule, ...this.rules]) : this.rules.flatMap((one) => (one.id === before ? [rule, one] : [one]));
      this.tell({ is: 'rules', mailbox: id! });
      return { rule: this.rule(rule, 0), did: now ? this.fileNow(rule, now) : null };
    },
    changeRule: ({ id }, { when, then, on, before, seen, now }) => {
      const rule = this.rules.find((one) => one.id === id && !one.dropped);
      if (!rule) throw notHere();
      this.manages(rule.mailbox); if (when) this.ofOthers(rule.mailbox, when); if (when || then) this.givesTo(rule.mailbox, then ?? rule.then);
      if ((when || then) && seen !== rule.version) throw new Refuse(409, 'changed-since', 'Somebody has changed this rule meanwhile.', 'Look at it as it is now.');
      if (when || then) { this.patch(rule, { when, then, version: Math.max(rule.version + 1, this.now()) }); if (then) rule.labelName = this.nameOf(then); }
      if (on !== undefined) rule.on = on;
      if (before !== undefined) { const rest = this.rules.filter((one) => one !== rule), at = before === null ? rest.length : rest.findIndex((one) => one.id === before); this.rules = rest.toSpliced(at, 0, rule); }
      this.tell({ is: 'rules', mailbox: rule.mailbox });
      return { rule: this.rule(rule, 0), did: now ? this.fileNow(rule, now) : null };
    },
    dropRule: ({ id }, given) => { const rule = this.rules.find((one) => one.id === id && !one.dropped); if (rule) { this.manages(rule.mailbox); if (given?.seen !== rule.version) throw new Refuse(409, 'changed-since', 'Somebody has changed this rule meanwhile.', 'Look at it as it is now.'); rule.dropped = true; this.tell({ is: 'rules', mailbox: rule.mailbox }); } return { ok: true }; },
    putBack: ({ id: thread }, { id }) => this.once(`act ${id}`, () => {
      const held = this.get(thread!), { ruled } = held;
      if (!ruled) throw new Refuse(409, 'nothing-left', 'There is nothing left to put back.', 'Somebody has moved this mail since.');
      const { version: _, ...back } = structuredClone(held), { was, did } = ruled;
      this.undos.set(id, [{ id: held.id, back }]);
      for (const one of held.messages) { const place = was.places.find(([name]) => name === one.id)?.[1]; if (place && did.place === 'out') one.place = place; if (did.read && was.unread.includes(one.id)) one.unread = true; }
      Object.assign(held, { labels: was.labels, starred: was.starred, group: was.group, why: was.why, ruled: null, ...(did.give && held.owner === did.give ? { owner: was.owner } : {}) }); held.version++;
      this.changed([held]);
      return this.doneWith(id, [held], [], this.now() + 300_000);
    }),
    away: ({ id }) => this.answers(id!),
    setAway: ({ id }, given) => {
      const now = this.answers(id!);
      if (now.at === 'there') throw new Refuse(409, 'not-there', 'This provider does not let us set an automatic reply.', 'Set it on the site of your mail provider.');
      if (this.options.asks && !this.mayAnswer.has(id!)) throw new Refuse(409, 'needs-away', `${now.provider} has to allow this server first to change your automatic reply.`, `Allow it on the page of ${now.provider}. What you wrote stays here.`);
      if (given.on && given.until !== null && given.until <= Math.max(this.now(), given.from ?? 0)) throw new Refuse(400, 'no-days', given.from !== null && given.until <= given.from ? 'It would end before it begins.' : 'This end has passed already.', 'Choose a later day.');
      this.away_.set(id!, { ...given, outside: now.two ? given.outside : null }); this.tell({ is: 'mailbox', mailbox: this.box(id!) });
      return this.answers(id!);
    },

    agents: () => ({ agents: this.agents }),
    newAgent: (_, one) => { const agent = { ...one, id: this.id('agent'), madeAt: this.now(), usedAt: null }; this.agents.push(agent); return { agent, key: 'ea_made-up-key-that-opens-nothing-0123456789a', address: 'https://email.example/mcp' }; },
    dropAgent: ({ id }) => { this.agents = this.agents.filter((one) => one.id !== id); return { ok: true }; },
    agentLog: (_, given) => { const from = Number(given?.cursor ?? 0); return { did: this.did.slice(from, from + 50).map((one) => ({ ...one, action: one.action && { ...one.action, undone: this.done.has(`undo ${one.action.id}`) } })), cursor: from + 50 < this.did.length ? String(from + 50) : null }; },
    events: () => { throw new Refuse(400, 'wrong', 'The stream is opened another way.'); },
  };
  private rulesHere(mailbox: string) { return this.rules.filter((one) => one.mailbox === mailbox && !one.dropped); }
  private rule({ dropped: _, ...one }: Kept, since: number): Rule { const label = this.labels.find((x) => x.id === one.then.label); return { ...one, labelName: label?.name ?? one.labelName, gone: one.then.label !== undefined && !label, gives: one.then.give === undefined ? null : { name: person(one.then.give).name, gone: !this.mayHave(one.mailbox, one.then.give) }, filed: this.filed.filter((x) => x.rule === one.id && x.at >= since).length }; }
  private with(held: Held, value: string) { const { owner } = held; return value === 'nobody' ? owner === null : owner !== null && (value === 'me' ? owner === ME : ` ${person(owner).name.toLowerCase()}`.includes(` ${value}`) || person(owner).email === value); }
  private nameOf(then: RuleThen) { return this.labels.find((one) => one.id === then.label)?.name ?? null; }
  private manages(mailbox: string) { if (this.box(mailbox).may !== 'manage') throw new Refuse(403, 'not-allowed', 'You may not do this here.', 'Ask whoever manages this mailbox.'); }
  private givesTo(mailbox: string, { give }: RuleThen) { if (give !== undefined && !this.mayHave(mailbox, give)) throw new Refuse(409, 'not-allowed', 'This person may not answer in this mailbox.', 'Choose somebody else.'); }
  private ofOthers(mailbox: string, { from }: RuleWhen) { if (from && 'email' in from && this.box(mailbox).sendAs.some((one) => one.email.toLowerCase() === from.email.toLowerCase())) throw new Refuse(400, 'half-a-rule', 'This is your own address, and rules are for the mail of others.', 'Choose another sender.'); }
  /** New mail has come: the rules see it before the page does, and what they take out of the inbox makes no noise. */
  private came_(held: Held) {
    for (const rule of file(held, this.rulesHere(held.mailbox), this.labels, (one) => this.mayHave(held.mailbox, one)) ?? []) this.filed.push({ rule, at: this.now(), thread: held.id });
    this.changed([held], held.messages.some((one) => one.place === 'inbox') ? [held.id] : []);
    if (held.ruled) this.tellLabels(held.mailbox);
  }
  /** The same with what lies in the inbox, as one action. */
  private fileNow(rule: Kept, id: string) {
    return this.once(`act ${id}`, () => {
      const all = [...this.threads.values()].filter((one) => one.mailbox === rule.mailbox && one.messages.some((mail) => mail.place === 'inbox' && fits(rule.when, one, mail))), backs = all.map((one) => { const { version: _, ...back } = structuredClone(one); return { id: one.id, back }; }), filed = all.reduce((n, one) => n + one.messages.filter((mail) => mail.place === 'inbox' && fits(rule.when, one, mail)).length, 0), done = all.filter((one) => file(one, [rule], this.labels, (who) => this.mayHave(one.mailbox, who), true));
      if (!done.length) return null;
      this.undos.set(id, backs);
      for (const one of done) { one.version++; this.filed.push({ rule: rule.id, at: this.now(), thread: one.id }); }
      this.changed(done); this.tellLabels(rule.mailbox);
      return { ...this.doneWith(id, done, [], this.now() + 300_000), filed };
    });
  }
  /** The third time that mail of one sender was filed in the same way by hand. */
  private offer(id: string, held: Held[], then: RuleThen) {
    const from = senderOf(held), mailbox = held[0]?.mailbox, what = JSON.stringify([mailbox, then]);
    if (!from || !mailbox || this.box(mailbox).may !== 'manage') return null;
    this.byHand.push({ act: id, what, email: from.email });
    if (this.byHand.filter((one) => one.what === what && one.email === from.email && !this.done.has(`undo ${one.act}`)).length < 3 || this.offered.has(`${mailbox} ${from.email}`) || this.rulesHere(mailbox).some(({ when }) => when.from && !('domain' in when.from) && when.from.email === from.email)) return null;
    this.offered.add(`${mailbox} ${from.email}`);
    return { mailbox, from: { name: from.name, email: from.email }, then };
  }
  private answers(id: string): Out<'away'> {
    const [at, provider, url, two] = id === 'accounts' ? ['there' as const, 'Harbour Post', 'https://harbourpost.example/automatic-replies', false] : ['here' as const, id === 'hello' ? 'Microsoft' : 'Google', null, id === 'hello'];
    return { at, provider, url, needs: false, two, away: at === 'there' ? null : this.away_.get(id) ?? { on: false, from: null, until: null, text: '', outside: null, who: 'everybody' } };
  }
  private listOf(mailbox: string) { return [...JSON.stringify([...this.access.get(mailbox) ?? []].sort())].reduce((n, one) => (n * 31 + one.charCodeAt(0)) >>> 0, 7).toString(36); }
  /** The list of people of a mailbox is another one now. */
  private told(mailbox: string) { const box = this.boxes.find((one) => one.id === mailbox)!; if (!box.shared && !box.names) box.names = namesFor(box); box.shared = this.access.get(mailbox)!.size > 1; this.letGo(mailbox); if (this.rulesHere(mailbox).some((one) => one.then.give !== undefined)) this.tell({ is: 'rules', mailbox }); this.tell({ is: 'mailbox', mailbox: this.box(mailbox) }); }
  private readonly wishes = new Map<string, string>();
  /** Makes a thing in Deft once. `loseDeft`: it is made, or not, and nobody can say which. `earlier`: it was made before, with another wish. */
  private inDeft(key: string, wish: object, make: () => DeftLink): DeftLink {
    const is = JSON.stringify(wish), made = () => { if (!this.wishes.has(key)) this.wishes.set(key, is); return this.once(key, make); };
    this.away();
    const lost = this.loseDeft;
    this.loseDeft = null;
    if (lost === 'made') made();
    if (lost === 'too much since') throw new Refuse(409, 'cannot-find', 'So much was made in Deft since that nobody can say whether this is there.', 'Look there. If it is missing, make it anew.');
    if (lost) throw new Refuse(409, 'not-known', 'Nobody can say whether this is in Deft already.', 'Look there. If it is missing, make it anew.');
    const link = made();
    return this.wishes.get(key) === is ? link : { ...link, earlier: true };
  }
  private away() { if (this.options.away || this.deftAway) throw new Refuse(503, 'deft-away', 'Deft can not be reached right now.', 'What is already here can be read. Try the rest again in a moment.'); }
  private asks(what: 'files' | 'events' | 'defty') { return (this.options.asks ?? false) && !this.allowed.has(what); }
  private need(what: 'files' | 'events' | 'defty') { if (this.asks(what)) throw new Refuse(403, `needs-${what}`, `Deft must first allow Email to ${what === 'files' ? 'save files' : what === 'events' ? 'make events' : 'ask Defty'}.`, 'Give the permission in Deft, then try again.'); }
  private tellLabels(mailbox: string) { this.tell({ is: 'labels', mailbox, labels: this.labels.filter((one) => one.mailbox === mailbox).map((one) => this.label(one)) }); }
  private noteDraft(draft: Draft, id: string | null) { const held = draft.thread ? this.threads.get(draft.thread) : undefined; if (held && held.draft !== id) { held.draft = id; held.version++; this.changed([held]); } }
  /** Threads as they stood before, as far as one press changed them. */
  private putBack(backs: { id: string; back: Omit<Held, 'version'> }[]): Held[] {
    const held = backs.flatMap(({ id, back }) => {
      const here = this.threads.get(id);
      if (!here) return [];
      const places = new Map(back.messages.map((m) => [m.id, m]));
      for (const m of here.messages) { const old = places.get(m.id); if (old) { m.place = old.place; m.unread = old.unread; } }
      Object.assign(here, { group: back.group, why: back.why, starred: back.starred, labels: back.labels, snoozedUntil: back.snoozedUntil, owner: back.owner !== null && this.mayHave(here.mailbox, back.owner) ? back.owner : null, waits: back.waits ?? null, ruled: back.ruled ?? null, muted: back.muted ?? false }); here.version++;
      return [here];
    });
    this.changed(held);
    return held;
  }
  /** The mail has gone: its thread needs the person no longer, and from now on they wait for an answer when they asked for that. */
  private waitFor(held: Held, out: Outgoing) {
    const wish = this.sent.get(out.id)?.remind, since = out.settledAt ?? this.now(), day = new Date(since);
    if (!['accepted', 'partly'].includes(out.state)) return;
    // Whoever answers out of a shared mailbox has the thread, when nobody has it.
    if (held.owner === null && out.kind === 'mail' && ['reply', 'all'].includes(this.sent.get(out.id)?.mode ?? '') && this.mayHave(held.mailbox, ME)) this.own(held, ME);
    if (held.waits?.back) held.waits = null;
    // Whoever writes in it wants to hear what comes back.
    if (out.kind === 'mail') held.muted = false;
    // Nobody waits for the person any more: it is somebody else's turn, or nobody's.
    if (held.group === 'needs' && out.kind === 'mail') Object.assign(held, plain(this.sent.get(out.id)?.html ?? '').includes('?') ? { group: 'waiting', why: `You asked ${(out.to[0]?.name || out.to[0]?.email || 'somebody').split(' ')[0]} a question`, due: null } : { group: 'rest', why: null, due: null });
    if (wish) { held.waits = { since, until: 'at' in wish ? wish.at : new Date(day.getFullYear(), day.getMonth(), day.getDate() + wish.days, 8).getTime(), back: null, automatic: false }; this.wake(held.waits.until); }
  }
  private wake(until: number | null) { if (until !== null && !this.clock) setTimeout(() => this.settleAll(), Math.max(0, Math.min(until - this.now(), 2 ** 31 - 1)) + 5); }
  /** Ours, with the name that others see. */
  private from(mailbox: string, email: string): Address { const box = this.box(mailbox), one = box.sendAs.find((x) => x.email === email); return { email, name: nameOutside(box, one?.name ?? '', person(ME).name) }; }
  /** In front of another one, or behind the last of its list. */
  private putReply(reply: Reply, before: string | null) { const rest = this.replies.filter((one) => one !== reply), at = before === null ? -1 : rest.findIndex((one) => one.id === before); this.replies = at < 0 ? [...rest, reply] : rest.toSpliced(at, 0, reply); this.tell({ is: 'replies' }); }
  /** Null for a mail nobody wrote: the answer to an invitation, or the one that leaves a list. */
  private takenBack = new Set<string>();
  private toDraft(out: Outgoing, mayHaveGone: string | null): Draft | null {
    this.takenBack.add(out.id);
    const held = out.thread ? this.threads.get(this.joined.get(out.thread) ?? out.thread) : undefined, message = held?.messages.find((one) => one.outgoing?.id === out.id), before = this.sent.get(out.id);
    this.outgoing.delete(out.id); this.fresh.delete(out.id); this.leaves.delete(out.id);
    this.tell({ is: 'outgoing-gone', id: out.id });
    if (out.kind !== 'mail') {
      // Nothing to write on: only the answer to the invitation is open again.
      for (const one of this.threads.values()) for (const m of one.messages) if (out.kind === 'invite-answer' && m.invite?.title === out.subject) { m.invite.answer = null; one.version++; this.changed([one]); }
      return null;
    }
    const alone = held?.messages.length === 1, draft = this.addDraft({ mode: alone || !held ? 'new' : 'reply', mailbox: out.mailbox, thread: alone ? null : held?.id ?? null, to: message?.to ?? out.to, cc: message?.cc ?? [], subject: out.subject, html: message?.html ?? '', files: message?.files ?? [] });
    // It is the same draft again, word for word, with a new number.
    if (before) { this.drafts.delete(draft.id); Object.assign(draft, before, { savedAt: this.now(), revision: before.revision + 1 }); this.cameBack.set(draft.id, draft.revision); this.drafts.set(draft.id, draft); }
    draft.mayHaveGone = mayHaveGone;
    if (held && message) { held.messages = held.messages.filter((one) => one !== message); if (held.messages.length) { held.version++; held.draft = draft.id; this.changed([held]); } else { this.threads.delete(held.id); this.tell({ is: 'threads', rows: [], gone: [held.id], arrived: [] }); } }
    this.tell({ is: 'draft', draft: { ...draft } });
    return draft;
  }
}
