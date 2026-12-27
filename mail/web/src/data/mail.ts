/**
 * The mail of one person, as the page knows it. It shows the local copy first and lets the server correct it, follows the event
 * stream, and sends what the person pressed, in order. The screens only read from here and call its methods.
 */
import type { Numbered } from '../../../shared/events.ts';
import type { Address, DeftLink, DeftPerson, Label, Mailbox, Message, Note, Outgoing, PersonPanel, Reply, Thread, ThreadRow } from '../../../shared/types.ts';
import { Book, type Press } from './book.ts';
import { call, load, request, Trouble, type Ask, type Wire } from './client.ts';
import { bringWritten, Copy, nameOf, whoIs, wipeCopy, type Me, type Who } from './copy.ts';
import { Drafts, type DraftHost } from './drafts.ts';
import type { Names } from './names.ts';
import type { Name, Out } from './routes.ts';
import { before, keyOf, type Before, type Do, type Query, type Seen } from './rows.ts';
import { Keeper, type Locked, type More, type Session } from './session.ts';
import { listen, type Listening } from './stream.ts';
import type { Tabs } from './tabs.ts';
import type { Card } from '../deft/drafts.ts';
import { Uploads, type UploadHost } from './uploads.ts';
import type { Writing } from './versions.ts';
import { ELSEWHERE, laneOf, makes, OPEN, pressOf, sends, type Lane, type LaterAsk, type Making, type Pressed, type Saw, type Waiting } from './waiting.ts';

/** `asking`: before it is known whose mail may be shown. Nothing of the mail is shown in any phase but `in`. */
export type Phase = 'starting' | 'asking' | 'signed-out' | 'in';
export type Out_ = { why: 'ended' | 'refused' | 'by-hand' | 'new'; locked: Locked | null; problem: { text: string; fix: string | null } | null };
/** `sign-in`: the way to sign in out of a frame. `apart`: this browser keeps the frame apart. `going`, `again` and `done`: a window that Deft has opened, on its way to Deft, back without a sign-in, and back with one. */
export type Gate = { is: 'said' | 'sign-in' | 'apart' | 'going' | 'again' | 'done'; names?: Names; said?: { text: string; fix: string | null } | null; /** The link was pressed. */ pressed?: () => void; again?: () => void };
export type Line = { up: boolean; since: number; /** The device has no network, or the server does not answer. */ why: 'device' | 'server' };
export type Say = { text: string; fix?: string | null; /** Deft must give one more permission first, for this. */ needs?: { for: 'files' | 'events'; ask: Making; thread: string }; /** Set for what the person can take back. */ undo?: () => void; action?: { label: string; run: () => void }; /** Actions that did not happen: what was said about them is not true any more. */ not?: string[]; /** About this draft: its editor says the same when it is open. */ draft?: string };
export type World = { fetch: typeof fetch; /** Sends a file and says how far it is. Without it `fetch` does. */ upload?: Wire['upload']; /** Null: this browser keeps nothing. `second`: for this tab alone. */ storage: Storage | null; second?: Storage | null; indexedDB: IDBFactory | null; /** The other tabs of this browser, where it can say which are open. */ tabs?: Tabs | null; now: () => number; /** What the browser itself knows about its network. */ online: () => boolean; /** Shorter waits, for tests. */ hurry?: boolean };

const PAGE = 50, MORE = 200;
/** So many threads are kept in memory. */
export const KEEP_IN_MEMORY = 120;
/** After a page was out of sight for longer than this, or the computer slept, the stream may have died without a word. */
const AWAY = 60_000;
const OTHER = { text: 'Somebody else has signed in to Email in this browser.', fix: 'Load this page again to see their mail, or sign in yourself.' };
const uuid = () => crypto.randomUUID();
/** What becomes of something for Deft. `open`: nobody can say whether it was made. `elsewhere`: another page of this person has seen to it. */
export type Became = { is: 'made'; link: DeftLink } | { is: 'not' } | { is: 'open' } | { is: 'elsewhere' };

type Reading = typeof import('./reading.ts');

export class Mail {
  readonly world: World;
  readonly book = new Book();
  readonly drafts: Drafts;
  readonly uploads: Uploads;
  phase: Phase = 'starting';
  out: Out_ = { why: 'new', locked: null, problem: null };
  me: Me | null = null;
  deft: Out<'places'> | null = null;
  /** When Deft was last asked for that. */
  deftAsked = 0;
  line: Line;
  /** The copy was too old to show, and the server has not answered yet. */
  tooOld = false;
  waiting: Waiting[] = [];
  /** The numbers of what is waiting and this browser did not keep. */
  private unkept = new Set<number>();
  /** Things for Deft of which nobody can say whether they are there. They stay, also over a reload, until they are found or the person has seen to them. */
  unsure: Waiting[] = [];
  readonly threads = new Map<string, Thread>();
  /** Why a thread cannot be shown. */
  readonly missing = new Map<string, Trouble>();
  readonly outgoing = new Map<string, Outgoing>();
  readonly notes = new Map<string, Note[]>();
  readonly links = new Map<string, DeftLink[]>();
  readonly panels = new Map<string, PersonPanel>();
  /** Threads for which Deft could not say who this is. */
  readonly unknown = new Set<string>();
  /** Who is writing an answer, by thread. */
  readonly writers = new Map<string, Set<string>>();
  /** Threads with mail that came in and was not looked at yet. */
  readonly arrived = new Set<string>();
  /** The saved replies this person can call. Null until somebody asked for them (`askReplies`). */
  replies: Reply[] | null = null; /** How often they were asked for: an older answer is no news. */ asksReplies = 0;
  /** How often mail has come in, also into threads that were here. */
  news = 0;
  /** The drafts and the mail on its way are known. Before that nobody can say that there are none. */
  written = false;
  /** The first list of drafts is here. Before that nobody can say what became of one in another place, and no mail goes. */
  /** The list of drafts is here. */
  drafted = false; private drafting: Promise<void> | null = null;
  /** How often a search at a provider came to its end, and how often the rules of a mailbox have changed. */
  searched = 0; ruled = 0;
  /** How many people the server counts for a draft it asked about. */
  readonly counted = new Map<string, number>();
  /** Senders whose pictures from outside are shown without a question, by their address. This device knows them. */
  shows: ReadonlySet<string> = new Set();
  /** Two threads are one now: the first name is not there any more. */
  onJoined: (from: string, to: string) => void = () => {};
  rev = 0;
  onSay: (one: Say) => void = () => {};
  onArrived: (rows: ThreadRow[]) => void = () => {};
  /** A colleague has given these threads to this person. */
  onGiven: (by: string, threads: string[]) => void = () => {};
  /** The server offers a rule for what this action did. */
  declare onOffer?: (offer: NonNullable<Out<'act'>['offer']>, action: string) => void; /** One that came before the page could ask. */ declare offered?: Parameters<NonNullable<Mail['onOffer']>>;
  /** The session is over. */
  onLocked: () => void = () => {};
  /** A mailbox is not here any more, and neither is anything of it. `told`: somebody else has taken it away. */
  onGone: (mailbox: Mailbox, told: boolean) => void = () => {};

  readonly keeper: Keeper;
  private readonly wire: Wire;
  private readonly listeners = new Set<() => void>();
  session: Session | null = null;
  copy: Copy | null = null;
  stream: Listening | null = null;
  event: number | null = null;
  /** The newest event when this session began. A sign-out before it was another session's. */
  private began = 0;
  /** Goes up when the person changes or goes, and with a restore. What was asked before it is not taken any more. */
  life = 0;
  /** The same without a restore. Whoever asked before it hears nothing any more. */
  visit = 0;
  private may: ((who: Who) => boolean) | undefined;
  /** Who was here when another tab began a session of which nobody can say yet whose it is. */
  private was: Who | null = null;
  /** For each of the two lines: is it moving, how often was its first one tried, and when is it tried again. */
  running = new Set<Lane>();
  tries: Record<Lane, number> = { mail: 0, deft: 0 };
  retry: Partial<Record<Lane, ReturnType<typeof setTimeout>>> = {};
  private recount: ReturnType<typeof setTimeout> | undefined;
  restoring = false;
  /** Asks by itself while the line is said to be down, with growing pauses. */
  private pulse: ReturnType<typeof setTimeout> | undefined; private pulses = 0;
  /** When the server last answered. `stale`: the line was away since `me` was read. */
  heardAt = 0; stale = false;
  private hiddenAt: number | null = null; private clock: ReturnType<typeof setInterval> | undefined;
  /** What was asked too often without an answer waits for its time and holds nobody up. */
  aside = new Map<number, number>(); fails = new Map<number, number>();
  /** The last word of the stream about each mail on its way: when, and whether it is still there. */
  private outs = new Map<string, { at: number; here: boolean }>();
  /** When something that waited was asked for the first time, on each of the clocks. */
  asked_ = new Map<number, { beat: number; drafts: number; rows: number }>();
  /** Until which event the labels of each mailbox are known, and how often a setting was chosen. */
  labelled = new Map<string, number>(); private choices = 0; private choosing = 0;
  /** Said to the other tabs: how much there is that only this one has. */
  private atRisk_ = { n: 0, free: () => {} };
  /** What else holds something of the mail, and lets go of it with the rest. */
  private readonly forgets = new Set<() => void>();
  befores = new Map<string, Record<string, Before>>();
  /** `left`: those that were found in the store and that nobody has touched here since. They lie there still, or another window has said them. */
  begun_ = { session: '', left: {} as Record<string, string>, texts: new Map<string, string>() };
  private answers = new Map<number, (one: unknown) => void>();
  /** This page, for the other pages of the same person. */
  readonly name = uuid();
  /** Whether this device could write down what waits. */
  keeping = new Map<number, Promise<boolean>>();
  /** What came in beside threads, in its order. An answer that was asked for before it does not take it away again. */
  came: { at: number; link?: DeftLink; note?: Note }[] = [];
  beat = 0;
  /** For each thread the newest question for what stands beside it, and those that had no answer because there was no line. */
  asks = new Map<string, number>();
  unasked = new Set<string>();
  loading = new Set<string>();
  filling = false;
  /** When the copy was last put in order. */
  trimmedAt = 0;

  constructor(world: World) {
    this.world = world;
    this.keeper = new Keeper(world.storage, world.second ?? null);
    world.tabs?.hold(`tab ${this.name}`);
    this.line = { up: world.online(), since: world.now(), why: 'device' };
    this.wire = { fetch: (...args) => world.fetch(...args), ...(world.upload ? { upload: world.upload } : {}), session: () => this.session?.session ?? null, heard: (trouble, session) => { if (session === (this.session?.session ?? null)) this.heard(trouble); } };
    const host: DraftHost = {
      call: (name, ask) => this.call(name, ask), busy: (id, others) => this.uploads.of(id).some((one) => one.by === undefined || one.by === this.name || !others?.has(one.by)), took: () => this.takeLeft(), tab: this.name, open: () => this.open_(),
      keep: async (one, saw, aside, from, own) => await this.copy?.keepWriting(one, this.name, saw, aside, from, own) ?? { is: 'not' },
      forget: (id, mark) => { void this.copy?.dropWriting(id, mark); this.uploads.forget(id); },
      hear: async (draft) => await this.copy?.hearWriting(draft, this.me?.server ?? '') ?? null,
      throw: async (one, until) => { await this.copy?.throwWriting(one, until); }, bring: async (one, from) => { await this.copy?.bringWriting(one, from); },
      end: async (id, draft, other) => await this.copy?.endWriting(id, draft, other) ?? null, look: () => void this.catchUp(), rest: (id, on) => this.uploads.rest(id, on),
      renamed: (from, to) => { this.uploads.move(from, to); this.waiting = this.waiting.map((one) => (one.what.is === 'send' && one.what.draft === from ? { ...one, what: { ...one.what, draft: to } } : one)); const n = this.counted.get(from); if (n !== undefined) { this.counted.delete(from); this.counted.set(to, n); } },
      parted: (from, to) => {
        this.uploads.move(from, to, true);
        // What was pressed here was pressed on the words of this tab.
        this.waiting = this.waiting.map((one) => { if (one.what.is !== 'send' || this.drafts.all.now(one.what.draft) !== from || one.by !== this.name || one.what.request) return one; const now: Waiting = { ...one, what: { ...one.what, draft: to } }; this.keepWaiting(now); return now; });
        this.onParted(from, to);
      },
      went: (draft) => [...this.outgoing.values()].some((one) => one.draft === draft && one.state !== 'refused'), leaves: (id) => Boolean(this.sending(id)?.left) && !host.went(this.drafts.all.get(id)?.draft?.id ?? id),
      gap: world.hurry ? 30 : 800, retry: world.hurry ? 30 : 5000, server: () => this.me?.server ?? '', now: world.now, up: () => this.line.up && this.phase === 'in', away: (is) => { if (is !== undefined) this.waitsForDeft(is); return this.deftAway; }, changed: () => this.changed(), say: (text, fix, draft) => this.onSay({ text, fix, ...(draft ? { draft } : {}) }),
    };
    this.drafts = new Drafts(host);
    const files: UploadHost = {
      draft: async (id) => (await this.drafts.save(id) === 'gone' ? null : this.drafts.all.get(id)?.draft?.id ?? null),
      send: (id, file, signal, sent) => this.call('addFile', { at: { id }, file, signal, sent }),
      has: (id) => this.drafts.all.has(id), anew: (id) => { this.drafts.write(id, {}); }, arrived: (id, up, file) => this.drafts.arrived(id, up, file), now: (id) => this.drafts.all.now(id),
      keep: async (one) => await this.copy?.keepFile(one) ?? false, forget: (ids) => void this.copy?.dropFiles(ids), still: async ({ id, by }) => (await this.copy?.hasFile(id) === false ? 'gone' : by !== undefined && (await this.open_())?.has(by) ? 'busy' : 'here'), tab: this.name, up: host.up, changed: host.changed, wait: (n) => this.wait(n),
    };
    this.uploads = new Uploads(files);
  }
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  changed() { this.rev++; this.sayRisk(); this.listeners.forEach((one) => one()); }
  /** A question that changes nothing, or one the caller waits for. Whoever waits for it hears nothing any more once the session is over: what is here then belongs to nobody, or to somebody else. */
  call<K extends Name>(name: K, ask: Ask<K> = {}): Promise<Out<K>> {
    const { visit } = this;
    return new Promise((done, fail) => { call(this.wire, name, { server: this.me?.server, ...ask }).then((one) => { if (visit === this.visit) done(one); }, (error: unknown) => { if (visit === this.visit) fail(error); }); });
  }
  /** Something that holds a piece of the mail outside of here, and lets go of it when this does. */
  onForget(run: () => void) { this.forgets.add(run); }

  // ── The other tabs, and what only this one has ──────────────────
  /** The tabs that are open now, by their names. Null: this browser cannot say it. */
  async open_(): Promise<ReadonlySet<string> | null> { try { const held = await this.world.tabs?.held(); return held ? new Set(held.flatMap((one) => (one.startsWith('tab ') ? [one.slice(4)] : []))) : null; } catch { return null; } }
  /** What is kept nowhere but in this page: the browser is full, or keeps nothing. It is lost when the page is left. */
  atRisk(): number { return new Set([...this.drafts.atRisk(), ...this.uploads.atRisk(), ...this.unkept]).size; }
  private sayRisk() {
    const n = this.phase === 'in' ? this.atRisk() : 0;
    if (n === this.atRisk_.n) return;
    this.atRisk_.free();
    this.atRisk_ = { n, free: (n && this.session?.who && this.world.tabs?.hold(`risk ${this.name} ${n} ${nameOf(this.session.who)}`)) || (() => {}) };
  }
  /** What a sign-out would lose: here, in the store that all tabs write into, and in tabs whose words the store did not take. */
  async unsentAll(): Promise<{ drafts: number; presses: number }> { return (await load(() => import('./signing.ts'))).unsentAll(this); }
  /** Takes what other tabs have written and added since. */
  async catchUp(): Promise<void> {
    const { life } = this, safe = this.uploads.kept(), all = await this.copy?.written();
    if (!all || life !== this.life) return;
    this.drafts.look(all.writing);
    this.uploads.look(all.files, safe);
  }
  onParted: (from: string, to: string) => void = () => {};
  private readonly fields = new Set<() => void>();
  /** A field whose words nobody has yet. It is asked for them right before the sign-in ends. */
  field(take: () => void): () => void { this.fields.add(take); return () => { this.fields.delete(take); }; }
  /** The page goes in this moment, and with it what the store has not taken yet. */
  leaveWords(from?: string[]) {
    const who = this.session?.who;
    if (who) this.keeper.leaveWords(nameOf(who), this.name, this.left = this.drafts.pending(), from);
  }
  /** What was left last, as long as the store does not have it. */
  private left: Writing[] = [];
  /** The page was only put away and lives on. What the store has by now does not stay here: at the next start it would be older than what was written since. */
  private takeLeft() {
    const who = this.session?.who, all = this.drafts.pending().map((one) => one.id), still = this.left.filter((one) => all.includes(this.drafts.all.now(one.id)));
    if (who && still.length < this.left.length) this.keeper.leaveWords(nameOf(who), this.name, this.left = still);
  }

  // ── Coming in ───────────────────────────────────────────────────
  /** Who is signed in on this device, before anything is asked. */
  kept(): Session | null { return this.keeper.session(this.world.now()); }

  /** Shows what is here, then asks the server. `may`: only this person in this workspace, for whoever has to look first whose it is. */
  async enter(may?: (who: Who) => boolean): Promise<void> {
    const session = this.kept(), life = ++this.life;
    this.visit++; this.may = may; this.was = null;
    if (!session) return this.leave('new');
    this.session = session;
    // Nobody is signed out any more, and it is not known yet whether this one is let in.
    if (this.phase === 'signed-out') { this.phase = 'asking'; this.out = { why: 'new', locked: null, problem: null }; this.changed(); }
    if (session.who && may && !may(session.who)) return this.hide();
    if (session.who) {
      const copy = await Copy.open(session.who, this.world.indexedDB);
      if (life !== this.life) return copy.close();
      this.copy = copy;
      await this.recall(copy, life);
      if (life !== this.life) return;
    }
    await this.come(session, life);
  }
  /** Asks who this is until there is an answer, and then for everything else. */
  private async come(session: Session, life: number): Promise<void> {
    for (let n = 0; ; n++) {
      try {
        const me = await this.askMe();
        if (life !== this.life) return;
        const who = whoIs(me);
        this.keeper.longer(this.world.now(), session.session, me.server);
        // It is somebody else's, and stays theirs.
        if (this.may && !this.may(who)) return this.hide();
        if (!this.copy || JSON.stringify(who) !== JSON.stringify(session.who)) {
          this.copy?.close(); this.clear();
          const copy = await Copy.open(who, this.world.indexedDB);
          if (life !== this.life) return copy.close();
          this.copy = copy;
          // Another tab can have begun another session since. That one is not touched, and this page hears of it.
          const mine = this.keeper.has(session.session);
          this.session = { ...((mine && this.kept()) || session), who, name: me.person.name };
          if (mine) this.keeper.keep(this.session);
          await this.recall(copy, life);
          if (life !== this.life) return;
        }
        const old = this.me;
        this.phase = 'in'; this.began = me.event;
        if (old && old.server !== me.server) await this.restored();
        else { this.take(me); await this.follow(); }
        return;
      } catch (error) {
        if (life !== this.life || !(error instanceof Trouble) || !error.passing) { if (life === this.life && this.phase !== 'signed-out') this.leave('ended', error instanceof Trouble ? error : null); return; }
        // Not reached: what is here can be read and changed, and the server is asked again. With nothing here it is said.
        if (this.phase === 'asking' && !this.out.problem) { this.out = { ...this.out, problem: error }; this.changed(); }
        await new Promise<void>((go) => { const timer = setTimeout(go, this.wait(n)); this.nudge = () => { clearTimeout(timer); go(); }; });
        this.nudge = null;
        if (life !== this.life) return;
      }
    }
  }
  /** Who this is. A setting that was chosen meanwhile is newer than the answer. */
  async askMe(): Promise<Me> { const { choices } = this, busy = this.choosing > 0, me = await this.call('me'); return (busy || choices !== this.choices) && this.me ? { ...me, settings: this.me.settings } : me; }
  wait(n: number) { return this.world.hurry ? 5 : Math.min(15_000, 1000 * 2 ** n); }
  /** Ends a wait: the network is back. */
  private nudge: (() => void) | null = null;

  private async recall(copy: Copy, life: number) {
    const kept = await copy.read(this.world.now());
    if (life !== this.life) return;
    const waiting = kept.waiting.sort((a, b) => a.n - b.n);
    this.waiting = waiting.filter((one) => !one.open); this.unsure = waiting.filter((one) => one.open);
    this.shows = new Set(kept.shows);
    this.drafts.recall(kept.writing);
    const late = this.keeper.words<Writing>(nameOf(copy.who));
    for (const [, all] of late) for (const one of all) void this.drafts.late(one);
    // They lie there as words of this page now, until the store or the server has them.
    if (late.length) this.leaveWords(late.map(([tab]) => tab));
    for (const one of [...kept.writing, ...this.drafts.all.values()]) for (const [up, file] of Object.entries(one.names ?? {})) this.uploads.names.set(up, file);
    const written = new Set(kept.writing.map((one) => one.id));
    this.uploads.recall(kept.files.filter((one) => written.has(one.draft) || this.drafts.all.has(one.draft)));
    this.tooOld = this.drafts.locked = kept.tooOld;
    if (kept.me) {
      this.me = kept.me; this.event = kept.event; this.phase = 'in';
      this.tellBook(kept.me);
      this.book.recall(kept.rows);
      this.lay();
    }
    this.changed();
  }
  take(me: Me) {
    // What the stream has said of a mailbox since this was written is newer.
    const newer = (id: string) => (this.boxes.get(id)?.n ?? 0) > me.event, old = this.me?.mailboxes ?? [];
    for (const one of old) if (!newer(one.id) && !me.mailboxes.some((x) => x.id === one.id)) this.disconnected(one.id, true);
    me = { ...me, mailboxes: [...me.mailboxes.filter((one) => !(newer(one.id) && this.isGone(one.id))), ...old.filter((one) => newer(one.id) && !this.isGone(one.id) && !me.mailboxes.some((x) => x.id === one.id))] };
    for (const one of me.mailboxes) this.boxes.delete(one.id);
    const labelled = (id: string) => (this.labelled.get(id) ?? 0) > me.event;
    me = { ...me, labels: [...me.labels.filter((one) => !labelled(one.mailbox)), ...(this.me?.labels ?? []).filter((one) => labelled(one.mailbox))] };
    this.me = me; this.tooOld = this.drafts.locked = false; this.stale = false;
    this.event ??= me.event;
    this.tellBook(me);
    this.lay();
    void this.copy?.save({ me, event: this.event }, this.world.now());
    this.changed();
  }

  /** After `me`: the stream, what waits, and the lists that are on the screen. */
  async follow() {
    this.stream?.stop();
    clearInterval(this.clock);
    // The clock of a computer that sleeps stands still, and then it jumps.
    let last = this.world.now();
    this.clock = setInterval(() => { const now = this.world.now(), slept = now - last > AWAY; last = now; if (slept) this.back_(); }, this.world.hurry ? 20 : 15_000);
    const life = this.life;
    this.stream = listen({
      after: () => this.event ?? 0,
      open: (after, signal) => request(this.wire, 'events', { in: { after }, signal }, null),
      tell: (one) => { if (life === this.life) this.hear(one); },
      opened: (again) => { if (again && life === this.life) void this.again(false); },
      cut: (error) => life === this.life && !(error instanceof Trouble && !error.passing && error.status > 0),
      ...(this.world.hurry ? { wait: () => 5 } : {}),
    });
    if (!this.line.up) this.beat_();
    void this.run();
    this.drafts.saveAll(); this.uploads.run();
    this.countAgain();
    // While the lists are on their way: a thread can be opened as soon as they are there.
    void import('./reading.ts').catch(() => {}); void bringWritten();
    await Promise.all([...[...this.wanted.values()].map((q) => this.load(q)), this.others()]);
    void this.fill();
    // Here before it is needed, so that a press goes out at once.
    for (const part of [import('./out.ts'), import('./saving.ts'), import('./upload.ts'), import('./signing.ts')]) void part.catch(() => {});
    if (this.copy && this.world.indexedDB) { const { indexedDB, now } = this.world, { who } = this.copy; void import('./tidy.ts').then(({ sweep }) => sweep(indexedDB, who, now())).catch(() => {}); }
  }
  private async others() {
    // What is told, saved or sent while these lists are on their way is newer than they are.
    const life = this.life, was = new Map(this.outgoing);
    this.deftAsked = this.world.now();
    const quiet = async <T>(ask: Promise<T>, take: (one: T) => void) => { try { const one = await ask; if (life === this.life) { take(one); this.changed(); } } catch { /* the screen says when there is no line */ } };
    await Promise.all([
      this.readDrafts().catch(() => {}),
      quiet(this.call('outgoing'), ({ outgoing }) => {
        const same = (id: string) => this.outgoing.get(id) === was.get(id);
        for (const id of was.keys()) if (same(id) && !outgoing.some((one) => one.id === id)) this.outgoing.delete(id);
        for (const one of outgoing) { if (same(one.id)) this.outgoing.set(one.id, one); this.drafts.known(one.draft); }
      }),
      quiet(this.call('places'), (one) => { this.deft = one; }),
    ]);
    if (life === this.life && !this.written) { this.written = true; this.changed(); }
  }
  private readDrafts(): Promise<void> {
    const { life } = this, asked = this.drafts.asking(), run: Promise<void> = this.call('drafts').then(({ drafts, server }) => {
      if (life !== this.life) return;
      // One that came back from a backup lacks what was written since, and that is not to be forgotten here.
      if (this.me && server !== this.me.server) return void this.restored();
      // The line was cut since. This says nothing about what came meanwhile, and whoever waits for it waits for the newer one.
      if (this.drafting !== run) return this.drafted ? undefined : this.drafting ?? this.readDrafts();
      this.drafts.toldAll(drafts, asked); this.drafted = true; this.changed();
    }).finally(() => { if (this.drafting === run) this.drafting = null; });
    return this.drafting = run;
  }
  /** Waits for the first list of drafts, or for the first one after a cut. */
  async draftsHere(): Promise<void> { if (!this.drafted) await (this.drafting ?? this.readDrafts()); }
  /** After a cut line, or when the server lost the thread of the events. */
  private async again(all: boolean) {
    const life = this.life;
    try {
      const me = await this.askMe();
      if (life !== this.life) return;
      if (this.me && me.server !== this.me.server) return await this.restored();
      if (all) { this.event = me.event; this.drafted = false; this.book.forgetLists(); }
      this.take(me);
      void this.run();
      if (all) { this.repliesAgain(); this.countAgain(); await Promise.all([...[...this.wanted.values()].map((q) => this.load(q)), this.others()]); if (this.current) { void this.fetchThread(this.current); void this.beside(this.current); } }
    } catch { /* the stream tries again, and then this does too */ }
  }

  // ── Going out ───────────────────────────────────────────────────
  /** Everything of the mail that is in memory. What the person wrote and pressed stays. */
  forgetMail() {
    this.book.clear(); this.came = []; this.deft = this.replies = null; this.asksReplies = 0; this.drafted = false; this.drafting = null;
    for (const one of [this.threads, this.missing, this.outgoing, this.notes, this.links, this.panels, this.unknown, this.writers, this.arrived, this.counted, this.asks, this.unasked, this.outs]) one.clear();
    this.forgets.forEach((run) => run());
  }
  private clear() {
    this.stream?.stop(); this.stream = null;
    clearTimeout(this.retry.mail); clearTimeout(this.retry.deft); clearTimeout(this.recount); clearTimeout(this.pulse); clearInterval(this.clock);
    this.forgetMail(); this.drafts.clear(); this.uploads.clear();
    for (const one of [this.befores, this.answers, this.keeping, this.boxes, this.unkept, this.aside, this.fails, this.asked_, this.labelled]) one.clear();
    this.loading.clear();
    this.shows = new Set(); this.left = []; this.waiting = []; this.unsure = []; this.me = null; this.event = null; this.current = null; this.running = new Set(); this.tries = { mail: 0, deft: 0 }; this.tooOld = this.drafts.locked = false; this.written = false;
    this.filling = this.restoring = false; this.trimmedAt = 0; this.pulses = this.choosing = 0; this.stale = false;
  }
  unsent() { return this.drafts.unsent() + this.waiting.length; }
  /** The session is over. The copy stays on this device, locked: nothing shows it until the same person signs in again. */
  leave(why: Out_['why'], problem: Out_['problem'] = null) {
    // Signed out by hand in another tab: nothing of this person stays here, and nothing is put here any more.
    if (why === 'ended' && this.keeper.isLeaving()) why = 'by-hand';
    // `new`: somebody else has signed in, in another page. What was written here is still the one's who wrote it.
    if (why === 'ended' || (why === 'new' && this.session)) this.lastWords();
    const { session, copy } = this, who = session?.who ?? null, theirs = this.foreign();
    const locked = why === 'ended' && who ? { who, name: session!.name, unsent: this.unsent() } : this.keeper.locked();
    // What other tabs wrote is locked with it, and lies in the store.
    const mine = locked && who ? new Set([...this.drafts.unsaved(), ...this.waiting.map((one) => String(one.n))]) : null, kept = mine ? copy?.unsent() : undefined;
    this.life++; this.visit++;
    this.copy = null;
    if (kept) void kept.finally(() => copy!.close()); else copy?.close();
    this.clear();
    this.session = null;
    // A session that another tab has begun since is not this one's to end.
    // First that it is locked: another tab looks for that in the moment in which the session is gone.
    if (why === 'ended' && !theirs) this.keeper.lock(locked);
    if (session ? !theirs : !this.kept()) this.keeper.forget();
    this.phase = 'signed-out';
    this.out = { why: why === 'new' && locked ? 'ended' : why, locked, problem };
    const { life } = this;
    if (why === 'ended') void kept?.then((all) => {
      if (!all || life !== this.life || !locked) return;
      for (const one of [...all.drafts, ...all.presses.map(String)]) mine!.add(one);
      const now = { ...locked, unsent: mine!.size };
      if (!theirs) this.keeper.lock(now);
      this.out = { ...this.out, locked: now }; this.changed();
    });
    this.changed();
    this.onLocked();
  }
  /** What no other place has yet goes to the one who wrote it, right before nothing of theirs is here any more. */
  private lastWords() {
    const one = this.session, { session, texts, left: found } = this.begun_;
    // The notes first: whoever hears of the other words can ask for them, and by then the sign-in is another one's.
    if (one?.who && session === one.session && texts.size) {
      const name = nameOf(one.who), left = { ...this.keeper.notes(name) };
      // Another window can have left its own words for the same thread.
      for (const [id, text] of texts) if (text !== found[id]) { const was = left[id]; left[id] = was && !text.includes(was) ? `${was}\n${text}` : text; }
      this.keeper.keepNotes(name, left);
    }
    this.fields.forEach((take) => take()); this.leaveWords();
  }
  /** Nothing of the mail on the screen while it is not clear who is there. The session stays. */
  hide(text = '', fix: string | null = null) {
    this.lastWords();
    this.life++; this.visit++;
    this.copy?.close(); this.copy = null;
    this.clear();
    this.session = null; this.phase = 'asking';
    this.out = { why: 'new', locked: null, problem: text ? { text, fix } : null };
    this.changed();
  }
  /** Whether the session that is kept in this browser now is another person's. */
  foreign(): boolean { const kept = this.kept(), mine = this.session; return Boolean(kept && mine && kept.session !== mine.session && !(kept.who && mine.who && nameOf(kept.who) === nameOf(mine.who))); }
  is(phase: Phase) { return this.phase === phase; }
  /** Stands in place of the mail: in a frame of Deft, and in a window that Deft has opened for somebody. */
  gate: Gate | null = null;
  /** Everything of this person goes from this device, at once. */
  async wipe(why: 'refused' | 'by-hand', problem: Out_['problem'] = null, who = this.session?.who ?? null) {
    const { copy } = this;
    this.copy = null;
    if (!this.foreign()) { this.keeper.lock(null); this.keeper.forgetPlaces(); }
    if (who) this.keeper.forgetWords(nameOf(who));
    this.leave(why, problem);
    if (copy) await copy.wipe(); else if (who && this.world.indexedDB) await wipeCopy(who, this.world.indexedDB);
  }
  /** The person signs out. The screen has asked about unsent writing before. */
  async signOut(): Promise<void> { const how = await load(() => import('./signing.ts')).catch(() => null); if (how) await how.signOut(this); else await this.wipe('by-hand'); }
  leaving = false;
  /** Something about the session was changed in another tab. This one shows nothing any more when the session that is kept is not its own. */
  outElsewhere() {
    const mine = this.session ?? (this.was && { session: '', who: this.was }), kept = this.kept(), { locked } = this.out;
    // Locked here, and the same person has signed in again in another tab.
    if (!mine) { if (this.phase === 'signed-out' && kept?.who && locked && nameOf(kept.who) === nameOf(locked.who)) void this.enter(this.may); return; }
    if (!kept) { this.was = null; if (this.phase !== 'signed-out') this.leave(this.keeper.locked() ? 'ended' : 'by-hand'); return; }
    if (kept.session === mine.session) return;
    const again = this.session === null;
    // The same person has signed in anew, or has given one more permission.
    if (kept.who && mine.who && nameOf(kept.who) === nameOf(mine.who)) { if (again) void this.enter(this.may); else this.session = kept; return; }
    if (kept.who || !mine.who) { this.was = null; this.leave('new', OTHER); return; }
    if (again) return;
    // Nobody can say yet whose it is. Until then nothing is shown.
    this.hide();
    this.was = mine.who;
    const { life } = this;
    setTimeout(() => { if (life === this.life && this.was) { this.was = null; this.leave('new', OTHER); } }, this.world.hurry ? 300 : 10_000);
  }
  /** The mail may not be shown when the server was silent for 30 days. What the person wrote is kept, and locked with it. */
  checkAge() {
    if (this.phase !== 'in' || !this.copy?.tooOld(this.world.now())) return;
    void this.copy.forgetMail();
    const life = ++this.life;
    this.visit++;
    this.stream?.stop(); this.stream = null;
    clearTimeout(this.retry.mail); clearTimeout(this.retry.deft); clearTimeout(this.recount); clearTimeout(this.pulse); clearInterval(this.clock);
    this.running = new Set(); this.loading.clear(); this.filling = this.restoring = false; this.choosing = 0; this.current = null;
    this.forgetMail(); this.drafts.lock(); this.uploads.restart();
    this.tooOld = true; this.phase = 'asking';
    this.out = { why: 'new', locked: null, problem: { text: 'Email was not reached for 30 days, so your mail is not shown.', fix: 'It comes back when you are online. What you wrote is kept.' } };
    this.changed();
    void this.come(this.session!, life);
  }
  /** The page is on the screen, or not any more. */
  seen(on: boolean) {
    if (!on) { this.hiddenAt = this.world.now(); return; }
    const away = this.hiddenAt !== null && this.world.now() - this.hiddenAt >= AWAY;
    this.hiddenAt = null;
    this.outElsewhere(); this.checkAge();
    if (this.phase !== 'in') { this.nudge?.(); return; }
    if (away) this.back_(); else if (!this.line.up) this.network(true);
    void this.catchUp();
  }
  /** The stream can have died without a word: it is begun again at once, from the last event that was heard. */
  private back_() { this.checkAge(); this.nudge?.(); this.stream?.anew(); if (this.phase === 'in') void this.network_(); }

  // ── Signing in ──────────────────────────────────────────────────
  /** Gives the address of Deft's own page. The person says yes there and comes back with a code. */
  async signIn(alsoFor?: More): Promise<string> { return (await load(() => import('./signing.ts'))).signIn(this, alsoFor); }
  /** True when this browser asked for the code that came back, and nobody has signed out since. */
  asked(state: string) { const one = this.keeper.asked(this.world.now(), state); return one !== null && !one.over; }
  /** Trades the code of Deft for a session. */
  async finish(code: string, state: string): Promise<boolean> { return (await load(() => import('./signing.ts'))).finish(this, code, state); }

  // ── The line ────────────────────────────────────────────────────
  /** The server takes nothing now, because it cannot ask Deft whether this person still may. What is here can be read, and what is done waits. It is said once. */
  deftAway = false;
  waitsForDeft(away: boolean) { if (away === this.deftAway) return; this.deftAway = away; if (away) this.onSay({ text: 'Deft can not be reached right now.', fix: 'What you write and do is kept here. It goes on by itself when Deft is back.' }); this.changed(); }
  private heard(trouble: Trouble | null) {
    if (this.leaving) return;
    // The server's words for a session that is over: `sign-in`, `sign-in-again` when it was Deft's grant, `refused` when Deft lets this person in no more.
    if (trouble && this.session && (trouble.status === 401 || (trouble.status === 403 && trouble.code === 'refused'))) {
      // Another tab has begun a new session by now: it says whose.
      if (this.kept() && !this.keeper.has(this.session.session)) { this.outElsewhere(); return; }
      if (trouble.code === 'refused') void this.wipe('refused', trouble); else this.leave('ended', null);
      return;
    }
    const down = trouble?.silent ?? false;
    if (!down) { this.heardAt = this.world.now(); this.away = false; }
    if (trouble?.code === 'server-restored') { void this.restored(); return; }
    // The device has its line, and still nobody answers.
    if (down && !this.line.up && this.line.why === 'device' && this.world.online()) { this.line = { ...this.line, why: 'server' }; this.changed(); }
    if (down === !this.line.up) return;
    this.line = { up: !down, since: this.world.now(), why: down && this.world.online() ? 'server' : 'device' };
    if (down) { this.stale = true; this.beat_(); }
    // The thread on the screen was opened without a line: what stands beside it is asked for now.
    // Meanwhile somebody can have made another version of a draft that waits to be sent: the list is read anew before it goes.
    else { this.drafted = false; this.drafting = null; clearTimeout(this.pulse); this.pulses = 0; this.stream?.now(); const { life } = this; queueMicrotask(() => { if (life !== this.life) return; if (this.phase === 'in') void this.readDrafts().catch(() => {}); void this.run(); this.drafts.saveAll(); this.uploads.run(); if (this.current && this.unasked.has(this.current)) void this.beside(this.current); if (this.current && this.missing.get(this.current)?.silent) this.tryAgain(this.current); }); }
    this.changed();
  }
  /** One request that was slow or failed says little. So the page asks by itself until there is an answer. */
  private beat_() {
    clearTimeout(this.pulse);
    if (this.phase !== 'in') return;
    const { life } = this;
    this.pulse = setTimeout(() => { if (life !== this.life || this.line.up) return; void this.network_().finally(() => { if (life === this.life && !this.line.up) this.beat_(); }); }, this.wait(this.pulses++));
  }
  /** Proves the line with a question whose answer is of use. */
  private async network_(): Promise<void> {
    const { life } = this;
    try { const me = await this.askMe(); if (life !== this.life || !this.me) return; if (me.server === this.me.server) this.take(me); else void this.restored(); } catch (error) { if (!(error instanceof Trouble)) throw error; }
  }
  /** What the browser says about its network. */
  network(up: boolean) {
    // The lines break before the browser says why, and until then it looked as if the server were away.
    const { line } = this, turn = (why: Line['why']) => { this.line = { ...line, why }; this.changed(); };
    if (!up && !line.up && line.why === 'server') { this.away = this.world.now() - line.since > 5000; turn('device'); }
    if (!up && this.line.up) { this.away = false; this.line = { up: false, since: this.world.now(), why: 'device' }; this.stale = true; this.pulses = 0; this.beat_(); this.changed(); }
    // The server was away before the device was. That is what is true again.
    if (up && !line.up && line.why === 'device' && this.away) turn('server');
    if (up) { this.nudge?.(); this.stream?.now(); if (this.phase === 'in') void this.network_(); }
  }
  private away = false;

  // ── What the server tells ───────────────────────────────────────
  private hear({ n, event }: Numbered) {
    if (this.leaving) return;
    if (n > (this.event ?? 0)) this.event = n;
    const save = (change: { rows?: ThreadRow[]; gone?: string[]; me?: Me } = {}) => void this.copy?.save({ ...change, event: this.event ?? n }, this.world.now());
    switch (event.is) {
      case 'start-again': void this.again(true); return;
      case 'threads': {
        // One of a mailbox that was taken away can still be on its way.
        const rows = this.stay(event.rows), fresh = rows.filter((row) => event.arrived.includes(row.id) && (this.book.base.get(row.id)?.version ?? -1) < row.version);
        if (this.book.tell(rows, event.gone)) this.countAgain();
        // The one on the screen stays until the server has said whether it is one with another now.
        event.gone.forEach((id) => { if (id !== this.current) this.threads.delete(id); this.missing.delete(id); });
        // It may be one with another thread now. The server knows both names.
        if (this.current && event.gone.includes(this.current)) void this.fetchThread(this.current);
        save({ rows, gone: event.gone });
        const { current } = this;
        if (current && rows.some((row) => row.id === current && row.version > (this.threads.get(current)?.version ?? 0))) void this.fetchThread(current);
        fresh.forEach((row) => this.arrived.add(row.id)); this.news += fresh.length;
        if (fresh.length) this.onArrived(fresh);
        void this.fill();
        break;
      }
      // One that is new here comes with its lists and labels, and one that is shared now, or not any more, stands in other lists. Whoever may do something else in it finds other saved replies.
      case 'mailbox': { const known = this.mailbox(event.mailbox.id); this.connected(event.mailbox); this.boxes.set(event.mailbox.id, { n, gone: false }); if (known?.shared !== event.mailbox.shared) void this.again(true); else if (known?.may !== event.mailbox.may) this.repliesAgain(); break; }
      case 'mailbox-gone': this.disconnected(event.id, true); this.boxes.set(event.id, { n, gone: true }); break;
      case 'labels': this.labelled.set(event.mailbox, n); this.patchMe((me) => ({ labels: [...me.labels.filter((one) => one.mailbox !== event.mailbox), ...event.labels] })); break;
      case 'draft': this.drafts.told(event.draft); break;
      case 'draft-gone': this.drafts.gone(event.id); break;
      case 'outgoing': this.outs.set(event.outgoing.id, { at: ++this.beat, here: true }); this.outgoing.set(event.outgoing.id, event.outgoing); this.drafts.known(event.outgoing.draft); break;
      case 'outgoing-gone': this.outs.set(event.id, { at: ++this.beat, here: false }); this.outgoing.delete(event.id); break;
      case 'link': this.cameIn({ link: event.link }); break;
      case 'note': this.cameIn({ note: event.note }); break;
      // Somebody else's thing is new, or stands otherwise. What this person may see of it the server says to them alone.
      case 'look-again': void this.reading('lookAgain', event.thread); break;
      case 'writing': { const who = new Set(this.writers.get(event.thread)); if (event.on) who.add(event.who); else who.delete(event.who); this.writers.set(event.thread, who); break; }
      case 'refused': this.onSay({ text: event.text, fix: event.fix, ...(event.action ? { not: [event.action] } : {}) }); break;
      case 'searched': this.searched++; break;
      case 'replies': this.repliesAgain(); break;
      case 'rules': this.ruled++; break;
      case 'given': this.onGiven(event.by, event.threads); break;
      case 'signed-out': if (n < this.began) break; if (event.why === 'refused') void this.wipe('refused'); else this.leave('ended'); return;
    }
    if (event.is !== 'threads') save(this.me && ['mailbox', 'mailbox-gone', 'labels'].includes(event.is) ? { me: this.me } : {});
    this.changed();
  }
  /** What was said last of a mailbox, and at which event. An answer that was on its way by then does not bring back what went. */
  boxes = new Map<string, { n: number; gone: boolean }>();
  isGone(mailbox: string) { return this.boxes.get(mailbox)?.gone ?? false; }
  stay<T extends { mailbox: string }>(all: T[]): T[] { return all.filter((one) => !this.isGone(one.mailbox)); }
  /** A mailbox as it is now: a new one, or one with other settings. */
  connected(box: Mailbox) { this.boxes.delete(box.id); this.patchMe((me) => ({ mailboxes: me.mailboxes.some((one) => one.id === box.id) ? me.mailboxes.map((one) => (one.id === box.id ? box : one)) : [...me.mailboxes, box] })); this.changed(); }
  /** A mailbox was taken away: its threads and all that stood beside them leave the page and this device, also the ones that are open. */
  disconnected(id: string, told = false) {
    const box = this.mailbox(id), threads = new Set([...this.book.base.values(), ...this.threads.values()].filter((row) => row.mailbox === id).map((row) => row.id)), is = (thread: string) => threads.has(thread) || thread.startsWith(`${id}.`);
    this.patchMe((me) => ({ mailboxes: me.mailboxes.filter((one) => one.id !== id), labels: me.labels.filter((one) => one.mailbox !== id) }));
    this.boxes.set(id, { n: (this.event ?? 0) + 1, gone: true });
    for (const all of [this.threads, this.missing, this.notes, this.links, this.panels, this.unknown, this.writers, this.arrived, this.asks, this.unasked]) for (const thread of [...all.keys()]) if (is(thread)) all.delete(thread);
    this.came = this.came.filter(({ link, note }) => !is((link ?? note)!.thread));
    this.replies = this.replies?.filter((one) => one.mailbox !== id) ?? null; this.repliesAgain();
    // Beside mail of other mailboxes too.
    const here = (links: DeftLink[]) => links.filter((one) => !is(one.thread));
    for (const [thread, panel] of this.panels) this.panels.set(thread, { ...panel, threads: panel.threads.filter((one) => one.mailbox !== id), tasks: here(panel.tasks), pages: here(panel.pages), files: here(panel.files) });
    for (const [out, one] of this.outgoing) if (one.mailbox === id) this.outgoing.delete(out);
    if (this.current && is(this.current)) this.current = null;
    this.book.tell([], [...threads]);
    void this.copy?.forgetMailbox(id);
    if (this.me) void this.copy?.save({ me: this.me, gone: [...threads] }, this.world.now());
    // An answer that is on its way can still name something of it.
    for (const [thread, turn] of this.asks) this.asks.set(thread, turn + 1);
    if (this.current) void this.beside(this.current);
    this.countAgain(); this.changed();
    if (box) this.onGone(box, told);
  }
  /** A label as it is now: a new one, or one with another name. Null: it is gone. The other pages hear of it from the server. */
  labelIs(was: string | null, now: Label | null) { this.patchMe(({ labels }) => ({ labels: [...labels.filter((one) => one.id !== was && one.id !== now?.id), ...(now ? [now] : [])] })); this.changed(); }
  private patchMe(change: (me: Me) => Partial<Me>) { if (this.me) { this.me = { ...this.me, ...change(this.me) }; this.tellBook(this.me); } }
  private tellBook({ person, mailboxes, labels }: Me) { this.book.whose = { me: person.id, shared: new Set(mailboxes.filter((one) => one.shared).map((one) => one.id)) }; this.book.setLabels(labels); }
  // ── Links and notes ─────────────────────────────────────────────
  /** Everything of Deft that is shown beside a thread. */
  beside_(id: string): DeftLink[] { const panel = this.panels.get(id); return [...this.links.get(id) ?? [], ...(panel ? [...panel.tasks, ...panel.pages, ...panel.files] : [])]; }
  /** Something came in, over the stream or as the answer to a press. */
  cameIn(one: { link?: DeftLink; note?: Note }) {
    this.came = [...this.came.slice(-200), { at: ++this.beat, ...one }];
    this.put_(one);
    const key = one.link?.key ?? null, found = key === null ? [] : this.unsure.filter((x) => makes(x)?.in.key === key);
    // It was made after all.
    for (const x of found) this.settled(x);
  }
  put_({ link, note }: { link?: DeftLink; note?: Note }) {
    if (note) { const old = this.notes.get(note.thread); if (old) this.notes.set(note.thread, old.some((one) => one.id === note.id) ? old.map((one) => (one.id === note.id ? note : one)) : [...old, note].sort((a, b) => a.at - b.at)); }
    if (!link) return;
    const old = this.links.get(link.thread), fresh = (all: DeftLink[]) => (all.some((one) => one.id === link.id) ? all.map((one) => (one.id === link.id ? link : one)) : all);
    // It keeps its place. What is new stands first.
    if (old) this.links.set(link.thread, old.some((one) => one.id === link.id) ? fresh(old) : [link, ...old]);
    for (const [id, panel] of this.panels) this.panels.set(id, { ...panel, tasks: fresh(panel.tasks), pages: fresh(panel.pages), files: fresh(panel.files) });
  }

  /** The server has another number: it came back from a backup. */
  async restored() {
    if (this.restoring) return;
    this.restoring = true;
    // From here on nobody but the restored server is believed. What it says until then comes with the lists after that.
    this.stream?.stop(); this.drafting = null;
    const { life } = this, how = await load(() => import('./restored.ts')).catch(() => null);
    if (life !== this.life) return;
    if (how) await how.restored(this); else { this.restoring = false; setTimeout(() => { if (life === this.life) void this.restored(); }, this.wait(3)); }
  }
  onRestored: (what: { lost: string; kept: number; not: string[]; /** What the person is told. */ text: string }) => void = () => {};

  /** Notes that were begun and not said yet, by thread. They go with the session, so the next person never sees them, and come back with the one who wrote them. */
  begun(): Map<string, string> { const now = this.kept(), session = now?.session ?? ''; if (this.begun_.session !== session) { const left = now?.who ? this.keeper.notes(nameOf(now.who)) : {}; this.begun_ = { session, left, texts: new Map(Object.entries(left)) }; } return this.begun_.texts; }

  // ── Lists ───────────────────────────────────────────────────────
  private wanted = new Map<string, Query>();
  private numbers: Query[] = [];
  /** Lists of which only the numbers are on the screen, in the menu. */
  count(queries: Query[]) { this.numbers = queries; if (this.phase === 'in' && queries.some((q) => !this.book.lists.get(keyOf(q))?.read)) this.countAgain(0); }
  /** The lists on the screen. They are read when they were not, and kept up to date after that. */
  look(queries: Query[]) {
    this.wanted = new Map(queries.map((q) => [keyOf(q), q]));
    for (const q of queries) if (!this.book.list(q).read) void this.load(q);
  }
  async load(q: Query, more = false): Promise<void> {
    const key = keyOf(q), list = this.book.list(q), life = this.life;
    if (this.phase !== 'in' || !this.session || this.loading.has(key) || (more && !list.cursor)) return;
    this.loading.add(key);
    const asked = this.book.asking();
    try {
      const page = await this.call('threads', { in: { ...q, limit: more ? MORE : PAGE, ...(more ? { cursor: list.cursor! } : {}) } });
      if (life !== this.life) return;
      page.threads = this.stay(page.threads);
      if (!this.book.page(q, page, !more, asked)) this.countAgain();
      // As the page holds them: one that was told anew while the list was on its way is not written down as it was before.
      void this.copy?.save({ rows: page.threads.flatMap(({ id }) => this.book.base.get(id) ?? []) }, this.world.now());
      this.changed();
      if (more) void this.fill();
    } catch (error) {
      if (life !== this.life || !(error instanceof Trouble)) return;
      if (!error.passing) { if (error.status !== 401 && error.code !== 'server-restored') this.onSay(error); return; }
      setTimeout(() => { if (life === this.life && this.wanted.has(key) && (more ? list.cursor && this.line.up : !list.read)) void this.load(q, more); }, this.world.hurry ? 5 : 3000);
    } finally { this.loading.delete(key); }
  }
  busy(q: Query) { return this.loading.has(keyOf(q)); }
  /** Something changed that is not on this page: the numbers are asked again, once, a moment later. */
  countAgain(wait = 1500) {
    clearTimeout(this.recount);
    this.recount = setTimeout(() => {
      const life = this.life, done = new Set<string>();
      for (const q of [...this.wanted.values(), ...this.numbers]) {
        const { group, ...whole } = q, key = keyOf(whole);
        if (done.has(key)) continue;
        done.add(key);
        const asked = this.book.asking();
        // Something was told while the numbers were on their way: they are asked for once more.
        void this.call('threads', { in: { ...whole, limit: 1 } }).then((page) => { if (life !== this.life) return; if (!this.book.counts(group ? whole : q, page, asked)) this.countAgain(); this.changed(); }).catch(() => {});
      }
    }, this.world.hurry ? 5 : wait);
  }

  // ── Threads ─────────────────────────────────────────────────────
  /** The thread on the screen. */
  current: string | null = null;
  put(thread: Thread) {
    const old = this.threads.get(thread.id);
    if ((old && old.version > thread.version) || this.isGone(thread.mailbox)) return;
    this.threads.delete(thread.id);
    this.threads.set(thread.id, thread);
    this.missing.delete(thread.id);
    if (this.threads.size > KEEP_IN_MEMORY) for (const id of this.threads.keys()) { if (id !== this.current) { this.threads.delete(id); break; } }
  }
  /** Shows a thread: from here when it is here, and from the server when that is newer. */
  async open(id: string | null): Promise<void> {
    this.current = id;
    if (!id) return;
    const row = this.book.base.get(id);
    if (row) void this.copy?.open(row, this.world.now());
    const { life } = this, here = this.threads.get(id) ?? await this.bring(id);
    if (life === this.life && (!here || here.version < (row?.version ?? 0) || here.messages.some((one) => one.missing))) await this.fetchThread(id);
  }
  /** From the disk into memory. Used ahead for the threads next to the open one. */
  async bring(id: string): Promise<Thread | null> {
    const here = this.threads.get(id);
    if (here) return here;
    const { life } = this, thread = await this.copy?.thread(id) ?? null;
    if (life !== this.life) return null;
    if (thread && !this.threads.has(id)) { this.put(thread); this.changed(); }
    return thread;
  }
  /** What reads from the server for the thread that is open is in reading.ts, which is loaded right after the first picture. Nothing comes back when it can not be had, or when the session has ended meanwhile. */
  private async reading<K extends keyof Reading>(what: K, ...all: Reading[K] extends (m: Mail, ...all: infer A) => unknown ? A : never): Promise<Awaited<ReturnType<Reading[K]>> | undefined> {
    const { life } = this, how = await load(() => import('./reading.ts')).catch(() => null);
    return how && life === this.life ? await (how[what] as (m: Mail, ...all: unknown[]) => ReturnType<Reading[K]>)(this, ...all) : undefined;
  }
  async fetchThread(id: string): Promise<void> { await this.reading('fetchThread', id); }
  private async fill(): Promise<void> { await this.reading('fill'); }
  /** A mail that could not be read is read once more at once when it is asked for by itself. */
  async tryAgain(id: string): Promise<void> {
    const { life } = this;
    this.missing.delete(id); this.changed();
    await Promise.all((this.threads.get(id)?.messages ?? []).map((one) => one.missing && this.call('message', { at: { id: one.id } }).catch(() => {})));
    if (life === this.life) await this.fetchThread(id);
  }

  // ── Beside the thread ───────────────────────────────────────────
  async beside(id: string): Promise<void> { await this.reading('beside', id); }
  /** Whoever shares a mailbox is known also when Deft has not answered. */
  person(id: string): (Address & { id: string }) | undefined { const is = (one: { id: string }) => one.id === id; return this.me?.person.id === id ? this.me.person : this.deft?.people.find(is) ?? this.me?.mailboxes.flatMap((one) => one.people ?? []).find(is); }
  mailbox(id: string): Mailbox | undefined { return this.me?.mailboxes.find((one) => one.id === id); }

  // ── Pictures of a mail ──────────────────────────────────────────
  /** The mail's own pictures: from the copy, or from the server and then into the copy. */
  async pictures(message: Message, files: string[], show: (file: string, blob: Blob) => void): Promise<void> { await this.reading('pictures', message, files, show); }

  /** From now on pictures of this sender are shown without a question, or are asked about again. */
  showFrom(email: string, on: boolean) { const one = email.toLowerCase(), all = new Set(this.shows); if (on) all.add(one); else all.delete(one); this.shows = all; void this.copy?.show(one, on); this.changed(); }

  /** The saved replies as they are now. Without a line those that were here last. */
  async askReplies(): Promise<void> { await this.reading('askReplies'); }
  private repliesAgain() { if (this.asksReplies) void this.askReplies(); }
  /** What the person did with them shows at once. */
  setReplies(all: Reply[]) { this.replies = all; this.changed(); }
  /** A picture that stands in the text of a draft. */
  async draftPicture(draft: string, file: string): Promise<string | null> { return await this.reading('draftPicture', draft, file) ?? null; }

  // ── What the person presses ─────────────────────────────────────
  lay() {
    const presses: Press[] = [];
    for (const { what } of this.waiting) if (what.is === 'act') presses.push({ id: what.id, do: what.do, threads: what.threads }); else if (what.is === 'undo') presses.push({ id: what.id, undo: what.back });
      // One for a later hour takes the thread along when it goes.
      else if (what.is === 'send' && what.archive && !what.goAt) presses.push({ id: what.key, do: { do: 'move', to: 'archive' }, threads: [{ ...what.archive, seen: 0 }] });
    this.book.setPresses(presses);
  }
  /** `tried`: an earlier press for the same may have been done. */
  private wait_(what: Pressed, tried = false): Waiting {
    const last = this.waiting.at(-1)?.n ?? 0, at = this.world.now();
    const one: Waiting = { n: Math.max(at * 1000 + Math.floor(Math.random() * 1000), last + 1), by: this.name, server: this.me?.server ?? '', at, offline: !this.line.up, what, ...(tried ? { tried } : {}) };
    this.waiting = [...this.waiting, one];
    this.keepWaiting(one);
    this.lay(); this.changed();
    void this.run();
    return one;
  }
  keepWaiting(one: Waiting) {
    if (!this.copy) { this.unkept.add(one.n); return; }
    const { life } = this, here = () => [...this.waiting, ...this.unsure].find((x) => pressOf(x.what) === pressOf(one.what));
    this.keeping.set(one.n, this.copy.keepWaiting(one).then((n) => {
      if (life !== this.life) return n !== null;
      if (n === null) {
        // It waits in this page alone, and is tried again until the browser takes it.
        if (here()) { this.unkept.add(one.n); this.changed(); setTimeout(() => { const now = here(); if (life === this.life && now && this.unkept.has(now.n)) this.keepWaiting(now); }, this.world.hurry ? 30 : 5000); }
        return false;
      }
      if (this.unkept.delete(one.n)) this.changed();
      if (n !== one.n) this.renumber(one, n);
      return true;
    }));
  }
  /** Another tab had this number in the same moment. The one that was there first keeps it. */
  private renumber(one: Waiting, n: number) {
    this.waiting = this.waiting.map((x) => (x.n === one.n && pressOf(x.what) === pressOf(one.what) ? { ...x, n } : x));
    for (const all of [this.answers, this.keeping, this.aside, this.fails, this.asked_] as Map<number, unknown>[]) if (all.has(one.n)) { all.set(n, all.get(one.n)); all.delete(one.n); }
    this.changed();
  }
  /** Says what became of a press to whoever waits for it. */
  tell_(n: number, what: unknown) { this.answers.get(n)?.(what); this.answers.delete(n); }
  /** One thing done to threads. It shows at once. Gives back the way to undo it, and the ids of the actions. */
  act(ids: string[], what: Do): { undo: () => void; acts: string[] } | null {
    // In a mailbox of others somebody may only read. That a mail was read is not worth a word.
    const mine = ids.filter((id) => what.do === 'remind' || this.mailbox(this.book.row(id)?.mailbox ?? '')?.may !== 'read');
    if (mine.length < ids.length && what.do !== 'read') this.onSay({ text: 'You may only read this mailbox.', fix: 'Ask whoever shares it with you for more.' });
    ids = mine;
    const threads: Seen[] = [], back: Record<string, Before> = {};
    for (const id of ids) { const row = this.book.row(id); if (row) { threads.push({ id, seen: this.book.base.get(id)!.version, at: row.at }); back[id] = before(row); } }
    if (!threads.length) return null;
    const acts: string[] = [];
    for (let i = 0; i < threads.length; i += 500) {
      const part = threads.slice(i, i + 500), id = uuid();
      acts.push(id);
      this.befores.set(id, Object.fromEntries(part.map((one) => [one.id, back[one.id]!])));
      this.wait_({ is: 'act', id, do: what, threads: part, back: this.befores.get(id)! });
    }
    return { acts, undo: () => [...acts].reverse().forEach((id) => this.takeBack(id)) };
  }
  /** Takes back an action of this person, by its id. */
  takeBack(id: string) {
    const line = this.waiting.filter((one) => laneOf(one) === 'mail'), n = line.findIndex((one) => one.what.is === 'act' && one.what.id === id), mine = line[n], back = this.befores.get(id) ?? (mine?.what.is === 'act' ? mine.what.back : undefined) ?? {}, undo = () => { this.wait_({ is: 'undo', id, back }); };
    if (!mine || (n === 0 && this.running.has('mail'))) return undo();
    // Not sent yet, so it was never done. When it may have left, here or from another page, it goes first and is taken back at the server after it.
    const { life } = this;
    this.waiting = this.waiting.filter((one) => one !== mine); this.lay(); this.changed();
    void this.withdraw(mine).then((stopped) => { if (life !== this.life) return; if (stopped) { this.finish_(mine); this.changed(); return; } this.waiting = [...this.waiting, mine].sort((a, b) => a.n - b.n); undo(); });
  }
  /** Stops it in the browser's store, where the other pages look too. */
  private async withdraw(one: Waiting): Promise<boolean> {
    const kept = await this.keeping.get(one.n) ?? true, now = this.waiting.find((x) => pressOf(x.what) === pressOf(one.what)) ?? one;
    // An action whose answer was lost may be done: then only the server can take it back.
    return (kept ? await this.copy?.withdraw(now.n) : null) ?? !(now.left || (!sends(now) && now.tried));
  }
  /** Something else that may wait for the line. Resolves with the server's answer, with null when it was refused, and with nothing when another tab has seen to it. */
  later<A extends LaterAsk>(ask: A, thread: string | null = null): Promise<Out<A['name']> | null | undefined> {
    const one = this.wait_({ is: 'ask', ask, thread });
    return new Promise((done) => { this.answers.set(one.n, (what) => done(typeof what === 'symbol' ? undefined : what as Out<A['name']> | null)); });
  }
  /** Something for Deft. Whoever asked hears what became of it. */
  make(ask: Making, thread: string, card?: Card, tried = false): Promise<Became> {
    const one = this.wait_({ is: 'ask', ask, thread, ...(card ? { card } : {}) }, tried);
    return new Promise((done) => { this.answers.set(one.n, (what) => done(what === OPEN ? { is: 'open' } : what === ELSEWHERE ? { is: 'elsewhere' } : what ? { is: 'made', link: what as DeftLink } : { is: 'not' })); });
  }
  unsureFor(thread: string) { return this.unsure.filter((one) => one.what.is === 'ask' && one.what.thread === thread); }
  /** The same wish once more. The server looks for it first. Deft has no key for a file, so there the person says that they have looked. */
  tryAgainFor(one: Waiting): Promise<Became> {
    const ask = makes(one)!, { thread, card } = one.what as Extract<Pressed, { is: 'ask' }>;
    this.settled(one);
    return ask.name === 'keepFile' ? this.make({ ...ask, in: { ...ask.in, key: uuid(), sure: true } }, thread ?? '') : this.make(ask, thread ?? '', card, true);
  }
  /** Found, or the person has seen to it. */
  settled(one: Waiting) { this.unsure = this.unsure.filter((x) => x.n !== one.n); void this.copy?.dropWaiting(one.n); this.changed(); }
  /** What stands in the editor of this draft: with its files, also those that still go up, the signature that goes along, and the warning over it. */
  sees({ body, draft, id, mayHaveGone }: Writing): Saw {
    return { body, files: [...body.files ?? [], ...this.uploads.of(id)].map(({ id, name, inline }) => ({ id, name, inline })), signature: body.signature === false ? null : this.mailbox(body.mailbox)?.signature ?? null, revision: draft?.revision ?? null, warning: mayHaveGone };
  }
  /**
   * Sends a draft, now or later. Pressed offline, the server decides whether it may still go. What goes is what stands there in this moment, or nothing.
   * Resolves with the mail, with null when it did not go, and with nothing when another tab has seen to it.
   */
  send(draft: string, how: { goAt?: number; sure?: boolean; people?: number; /** The answered thread leaves the inbox when it has gone, and here at once. */ archive?: boolean } = {}): Promise<Outgoing | null | undefined> {
    const now = this.drafts.all.get(draft), thread = now?.body.thread, row = thread ? this.book.base.get(thread) : undefined;
    const one = this.wait_({ is: 'send', draft: this.drafts.all.now(draft), key: uuid(), goAt: how.goAt ?? null, sure: how.sure ?? false, seen: row?.version ?? null, ...(how.people ? { people: how.people } : {}), ...(how.archive && row ? { archive: { id: row.id, at: row.at } } : {}), ...(now ? { saw: this.sees(now) } : {}) });
    return new Promise((done) => { this.answers.set(one.n, (what) => done(typeof what === 'symbol' ? undefined : what as Outgoing | null)); });
  }
  /** A send that has no answer yet: the line is away, or a file still goes up. */
  sending(draft: string): Waiting | undefined { const id = this.drafts.all.now(draft); return this.waiting.find((one) => one.what.is === 'send' && this.drafts.all.now(one.what.draft) === id); }
  /** It has left, and nobody can say yet what became of it. */
  inDoubt(one: Waiting): boolean { return Boolean(one.left && (one.tried || !this.line.up)); }
  unsend(draft: string): Promise<boolean> { return this.stop(this.sending(draft)); }
  /** Stops something that still waits, for every page of this person. False when it may have reached the server, from here or from another page: then only taking it back helps. */
  async stop(one: Waiting | undefined): Promise<boolean> {
    if (!one || one.left) return false;
    const { life } = this;
    if (!await this.withdraw(one)) return false;
    const now = this.waiting.find((x) => pressOf(x.what) === pressOf(one.what));
    if (life === this.life && now) { this.finish_(now); this.changed(); this.tell_(now.n, null); }
    return true;
  }
  waitingFor(thread: string, name: LaterAsk['name']) { return this.waiting.filter((one) => one.what.is === 'ask' && one.what.thread === thread && one.what.ask.name === name); }

  /** What waits goes out, each kind in its own line. How is in out.ts, which is loaded right after the first picture. */
  async run(): Promise<void> {
    if (!this.waiting.length || !this.line.up) return;
    const { life } = this, out = await load(() => import('./out.ts')).catch(() => null);
    if (life !== this.life) return;
    if (out) await Promise.all([out.runLane(this, 'mail'), out.runLane(this, 'deft')]);
    else setTimeout(() => { if (life === this.life) void this.run(); }, this.wait(3));
  }
  finish_(one: Waiting) { for (const all of [this.keeping, this.aside, this.fails, this.unkept]) all.delete(one.n); this.waiting = this.waiting.filter((x) => x.n !== one.n); void this.copy?.dropWaiting(one.n); this.lay(); }

  /** An answer to something that was asked at `asked`. What the stream has said of the same mail since is newer. Null: it is not on its way any more. */
  took(out: Outgoing, asked = this.beat): Outgoing | null {
    const last = this.outs.get(out.id);
    if (!last || last.at <= asked) { this.outgoing.set(out.id, out); return out; }
    return last.here ? this.outgoing.get(out.id) ?? out : null;
  }
  /** Asks the mail servers now. */
  async check(mailboxes: Mailbox[]) { await Promise.all(mailboxes.map((one) => this.call('checkNow', { at: { id: one.id } }))); }
  /** It counts at once. When it could not be saved it is as before, and that is said. */
  async setting(change: Partial<Me['settings']>) {
    if (!this.me) return;
    const old = this.me.settings, mine = ++this.choices, last = () => mine === this.choices;
    this.choosing++;
    this.patchMe((me) => ({ settings: { ...me.settings, ...change } })); this.changed();
    try { const settings = await this.call('settings', { in: change }); if (last()) this.patchMe(() => ({ settings })); }
    catch (error) {
      if (!(error instanceof Trouble)) throw error;
      this.patchMe(({ settings }) => ({ settings: { ...settings, ...Object.fromEntries(Object.entries(change).filter(([name, value]) => settings[name as keyof typeof settings] === value).map(([name]) => [name, old[name as keyof typeof old]])) } }));
      this.onSay({ text: `This setting was not saved. ${error.text}`, fix: error.silent ? 'Choose it again when Email can be reached.' : error.fix });
    } finally { this.choosing--; }
    this.changed();
  }
}
export type { Address };
