/**
 * The mail of one person, as the page knows it. It shows the local copy first and lets the server correct it, follows the event
 * stream, and sends what the person pressed, in order. The screens only read from here and call its methods.
 */
import type { Numbered } from '../../../shared/events.ts';
import type { Address, DeftLink, DeftPerson, Mailbox, Message, Note, Outgoing, PersonPanel, Thread, ThreadRow } from '../../../shared/types.ts';
import { Book, type Press } from './book.ts';
import { call, request, Trouble, type Ask, type Wire } from './client.ts';
import { Copy, nameOf, whoIs, wipeCopy, type Me, type Who } from './copy.ts';
import { Drafts, type DraftHost } from './drafts.ts';
import type { Name, Out } from './routes.ts';
import { before, keyOf, type Before, type Do, type Query, type Seen } from './rows.ts';
import { Keeper, secret, type Locked, type Session } from './session.ts';
import { listen, type Listening } from './stream.ts';
import type { Tabs } from './tabs.ts';
import { Uploads, type UploadHost } from './uploads.ts';
import { differs, type Writing } from './versions.ts';
import { laneOf, makes, pressOf, sends, type Lane, type LaterAsk, type Making, type Pressed, type Saw, type SendRequest, type Waiting } from './waiting.ts';

/** `asking`: in a frame, before Deft has said who is there. Nothing of the mail is shown in any phase but `in`. */
export type Phase = 'starting' | 'asking' | 'signed-out' | 'in';
export type Out_ = { why: 'ended' | 'refused' | 'by-hand' | 'new'; locked: Locked | null; problem: { text: string; fix: string | null } | null };
export type Line = { up: boolean; since: number; /** The device has no network, or the server does not answer. */ why: 'device' | 'server' };
export type Say = { text: string; fix?: string | null; /** Deft must give one more permission first, for this. */ needs?: { for: 'files' | 'events'; ask: Making; thread: string }; /** Set for what the person can take back. */ undo?: () => void; action?: { label: string; run: () => void }; /** Actions that did not happen: what was said about them is not true any more. */ not?: string[]; /** About this draft: its editor says the same when it is open. */ draft?: string };
export type World = { fetch: typeof fetch; /** Sends a file and says how far it is. Without it `fetch` does. */ upload?: Wire['upload']; /** Null: this browser keeps nothing. `second`: for this tab alone. */ storage: Storage | null; second?: Storage | null; indexedDB: IDBFactory | null; /** The other tabs of this browser, where it can say which are open. */ tabs?: Tabs | null; now: () => number; /** What the browser itself knows about its network. */ online: () => boolean; /** Shorter waits, for tests. */ hurry?: boolean };

const PAGE = 50, MORE = 200, TEXTS = 25, KEEP_IN_MEMORY = 120;
/** Pressed this long ago, the world may have moved on, whether the line was gone or only seemed to be there. */
const OLD_PRESS = 60_000;
/** For so long an answer proves the line. After a page was out of sight for longer than `AWAY`, or the computer slept, the stream may have died without a word. */
const PROVED = 5000, AWAY = 60_000;
const OTHER = { text: 'Somebody else has signed in to Email in this browser.', fix: 'Load this page again to see their mail, or sign in yourself.' };
const uuid = () => crypto.randomUUID();
/** What becomes of something for Deft. `open`: nobody can say whether it was made. `elsewhere`: another page of this person has seen to it. */
export type Became = { is: 'made'; link: DeftLink } | { is: 'not' } | { is: 'open' } | { is: 'elsewhere' };
/** In place of an answer. */
const OPEN = Symbol('open'), ELSEWHERE = Symbol('elsewhere');
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

export class Mail {
  readonly world: World;
  readonly book = new Book();
  readonly drafts: Drafts;
  readonly uploads: Uploads;
  phase: Phase = 'starting';
  out: Out_ = { why: 'new', locked: null, problem: null };
  me: Me | null = null;
  deft: Out<'places'> | null = null;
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
  readonly defty = new Map<string, Extract<Numbered['event'], { is: 'defty' }>>();
  /** How often a search at a provider came to its end. */
  searched = 0;
  /** How many people the server counts for a draft it asked about. */
  readonly counted = new Map<string, number>();
  /** Two threads are one now: the first name is not there any more. */
  onJoined: (from: string, to: string) => void = () => {};
  rev = 0;
  onSay: (one: Say) => void = () => {};
  onArrived: (rows: ThreadRow[]) => void = () => {};
  /** The session is over. */
  onLocked: () => void = () => {};
  /** A mailbox is not here any more, and neither is anything of it. `told`: somebody else has taken it away. */
  onGone: (mailbox: Mailbox, told: boolean) => void = () => {};

  readonly keeper: Keeper;
  private readonly wire: Wire;
  private readonly listeners = new Set<() => void>();
  private session: Session | null = null;
  private copy: Copy | null = null;
  private stream: Listening | null = null;
  private event: number | null = null;
  /** The newest event when this session began. A sign-out before it was another session's. */
  private began = 0;
  /** Goes up when the person changes or goes, and with a restore. What was asked before it is not taken any more. */
  private life = 0;
  /** The same without a restore. Whoever asked before it hears nothing any more. */
  private visit = 0;
  private may: ((who: Who) => boolean) | undefined;
  /** Who was here when another tab began a session of which nobody can say yet whose it is. */
  private was: Who | null = null;
  /** For each of the two lines: is it moving, how often was its first one tried, and when is it tried again. */
  private running = new Set<Lane>();
  private tries: Record<Lane, number> = { mail: 0, deft: 0 };
  private retry: Partial<Record<Lane, ReturnType<typeof setTimeout>>> = {};
  private recount: ReturnType<typeof setTimeout> | undefined;
  private restoring = false;
  /** Asks by itself while the line is said to be down, with growing pauses. */
  private pulse: ReturnType<typeof setTimeout> | undefined; private pulses = 0;
  /** When the server last answered. `stale`: the line was away since `me` was read. */
  private heardAt = 0; private stale = false;
  private hiddenAt: number | null = null; private clock: ReturnType<typeof setInterval> | undefined;
  /** What was asked too often without an answer waits for its time and holds nobody up. */
  private aside = new Map<number, number>(); private fails = new Map<number, number>();
  /** The last word of the stream about each mail on its way: when, and whether it is still there. */
  private outs = new Map<string, { at: number; here: boolean }>();
  /** When a send was asked for, on both clocks. */
  private asked_ = new Map<number, { beat: number; drafts: number }>();
  /** Until which event the labels of each mailbox are known, and how often a setting was chosen. */
  private labelled = new Map<string, number>(); private choices = 0; private choosing = 0;
  /** Said to the other tabs: how much there is that only this one has. */
  private atRisk_ = { n: 0, free: () => {} };
  /** What else holds something of the mail, and lets go of it with the rest. */
  private readonly forgets = new Set<() => void>();
  private befores = new Map<string, Record<string, Before>>();
  private answers = new Map<number, (one: unknown) => void>();
  /** This page, for the other pages of the same person. */
  private readonly name = uuid();
  /** Whether this device could write down what waits. */
  private keeping = new Map<number, Promise<boolean>>();
  /** What came in beside threads, in its order. An answer that was asked for before it does not take it away again. */
  private came: { at: number; link?: DeftLink; note?: Note }[] = [];
  private beat = 0;
  /** For each thread the newest question for what stands beside it, and those that had no answer because there was no line. */
  private asks = new Map<string, number>();
  private unasked = new Set<string>();
  private loading = new Set<string>();
  private filling = false;

  constructor(world: World) {
    this.world = world;
    this.keeper = new Keeper(world.storage, world.second ?? null);
    world.tabs?.hold(`tab ${this.name}`);
    this.line = { up: world.online(), since: world.now(), why: 'device' };
    this.wire = { fetch: (...args) => world.fetch(...args), ...(world.upload ? { upload: world.upload } : {}), session: () => this.session?.session ?? null, heard: (trouble, session) => { if (session === (this.session?.session ?? null)) this.heard(trouble); } };
    const host: DraftHost = {
      call: (name, ask) => this.call(name, ask), busy: (id) => this.uploads.of(id).length > 0, tab: this.name, open: () => this.open_(),
      keep: async (one, saw, aside, from) => await this.copy?.keepWriting(one, this.name, saw, aside, from) ?? { is: 'not' },
      forget: (id, mark) => { void this.copy?.dropWriting(id, mark); this.uploads.forget(id); },
      hear: async (draft) => await this.copy?.hearWriting(draft, this.me?.server ?? '') ?? null,
      throw: async (one, until) => { await this.copy?.throwWriting(one, until); }, bring: async (one) => { await this.copy?.bringWriting(one); },
      end: async (id, draft) => await this.copy?.endWriting(id, draft) ?? null, look: () => void this.catchUp(), rest: (id, on) => this.uploads.rest(id, on),
      renamed: (from, to) => { this.uploads.move(from, to); this.waiting = this.waiting.map((one) => (one.what.is === 'send' && one.what.draft === from ? { ...one, what: { ...one.what, draft: to } } : one)); const n = this.counted.get(from); if (n !== undefined) { this.counted.delete(from); this.counted.set(to, n); } },
      parted: (from, to) => {
        this.uploads.move(from, to, true);
        // What was pressed here was pressed on the words of this tab.
        this.waiting = this.waiting.map((one) => { if (one.what.is !== 'send' || this.drafts.all.now(one.what.draft) !== from || one.by !== this.name || one.what.request) return one; const now: Waiting = { ...one, what: { ...one.what, draft: to } }; this.keepWaiting(now); return now; });
        this.onParted(from, to);
      },
      went: (draft) => [...this.outgoing.values()].some((one) => one.draft === draft && one.state !== 'refused'),
      gap: world.hurry ? 30 : 800, retry: world.hurry ? 30 : 5000, server: () => this.me?.server ?? '', now: world.now, up: () => this.line.up && this.phase === 'in', changed: () => this.changed(), say: (text, fix, draft) => this.onSay({ text, fix, ...(draft ? { draft } : {}) }),
    };
    this.drafts = new Drafts(host);
    const files: UploadHost = {
      draft: async (id) => (await this.drafts.save(id) === 'gone' ? null : this.drafts.all.get(id)?.draft?.id ?? null),
      send: (id, file, signal, sent) => this.call('addFile', { at: { id }, file, signal, sent }),
      has: (id) => this.drafts.all.has(id), arrived: (id, up, file) => this.drafts.arrived(id, up, file), now: (id) => this.drafts.all.now(id),
      keep: async (one) => await this.copy?.keepFile(one) ?? false, forget: (ids) => void this.copy?.dropFiles(ids), still: async (id) => await this.copy?.hasFile(id) ?? null, tab: this.name, up: host.up, changed: host.changed, wait: (n) => this.wait(n),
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
  private async open_(): Promise<ReadonlySet<string> | null> { try { const held = await this.world.tabs?.held(); return held ? new Set(held.flatMap((one) => (one.startsWith('tab ') ? [one.slice(4)] : []))) : null; } catch { return null; } }
  /** What is kept nowhere but in this page: the browser is full, or keeps nothing. It is lost when the page is left. */
  atRisk(): number { return new Set([...this.drafts.atRisk(), ...this.uploads.atRisk(), ...this.unkept]).size; }
  private sayRisk() {
    const n = this.phase === 'in' ? this.atRisk() : 0;
    if (n === this.atRisk_.n) return;
    this.atRisk_.free();
    this.atRisk_ = { n, free: (n && this.session?.who && this.world.tabs?.hold(`risk ${this.name} ${n} ${nameOf(this.session.who)}`)) || (() => {}) };
  }
  /** What a sign-out would lose: here, in the store that all tabs write into, and in tabs whose words the store did not take. */
  async unsentAll(): Promise<{ drafts: number; presses: number }> {
    const { visit } = this, who = this.session?.who, kept = await this.copy?.unsent(), held = who ? await this.world.tabs?.held().catch(() => []) ?? [] : [];
    if (visit !== this.visit) return { drafts: 0, presses: 0 };
    const others = held.reduce((sum, one) => { const [, tab, n, whose] = /^risk (\S+) (\d+) (.*)$/s.exec(one) ?? []; return tab && tab !== this.name && whose === nameOf(who!) ? sum + Number(n) : sum; }, 0);
    return { drafts: new Set([...this.drafts.unsaved(), ...(kept?.drafts ?? []).map((id) => this.drafts.all.now(id))]).size + others, presses: new Set([...this.waiting.map((one) => one.n), ...kept?.presses ?? []]).size };
  }
  /** Takes what other tabs have written and added since. */
  async catchUp(): Promise<void> {
    const { life } = this, all = await this.copy?.written();
    if (!all || life !== this.life) return;
    this.drafts.look(all.writing);
    this.uploads.look(all.files.filter((one) => this.drafts.all.has(one.draft)));
  }
  onParted: (from: string, to: string) => void = () => {};

  // ── Coming in ───────────────────────────────────────────────────
  /** Who is signed in on this device, before anything is asked. */
  kept(): Session | null { return this.keeper.session(this.world.now()); }

  /** Shows what is here, then asks the server. `may`: in a frame, only this person in this workspace. */
  async enter(may?: (who: Who) => boolean): Promise<void> {
    const session = this.kept(), life = ++this.life;
    this.visit++; this.may = may; this.was = null;
    if (!session) return this.leave('new');
    this.session = session;
    if (session.who && may && !may(session.who)) return this.leave('ended');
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
        this.keeper.longer(this.world.now(), session.session);
        if (this.may && !this.may(who)) return this.leave('ended');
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
        // Not reached: what is here can be read and changed, and the server is asked again.
        await new Promise<void>((go) => { const timer = setTimeout(go, this.wait(n)); this.nudge = () => { clearTimeout(timer); go(); }; });
        this.nudge = null;
        if (life !== this.life) return;
      }
    }
  }
  /** Who this is. A setting that was chosen meanwhile is newer than the answer. */
  private async askMe(): Promise<Me> { const { choices } = this, busy = this.choosing > 0, me = await this.call('me'); return (busy || choices !== this.choices) && this.me ? { ...me, settings: this.me.settings } : me; }
  private wait(n: number) { return this.world.hurry ? 5 : Math.min(15_000, 1000 * 2 ** n); }
  /** Ends a wait: the network is back. */
  private nudge: (() => void) | null = null;

  private async recall(copy: Copy, life: number) {
    const kept = await copy.read(this.world.now());
    if (life !== this.life) return;
    const waiting = kept.waiting.sort((a, b) => a.n - b.n);
    this.waiting = waiting.filter((one) => !one.open); this.unsure = waiting.filter((one) => one.open);
    this.drafts.recall(kept.writing);
    for (const one of kept.writing) for (const [up, file] of Object.entries(one.names ?? {})) this.uploads.names.set(up, file);
    const written = new Set(kept.writing.map((one) => one.id));
    this.uploads.recall(kept.files.filter((one) => written.has(one.draft) || this.drafts.all.has(one.draft)));
    this.tooOld = this.drafts.locked = kept.tooOld;
    if (kept.me) {
      this.me = kept.me; this.event = kept.event; this.phase = 'in';
      this.book.setLabels(kept.me.labels);
      this.book.recall(kept.rows);
      this.lay();
    }
    this.changed();
  }
  private take(me: Me) {
    // What the stream has said of a mailbox since this was written is newer.
    const newer = (id: string) => (this.boxes.get(id)?.n ?? 0) > me.event, old = this.me?.mailboxes ?? [];
    for (const one of old) if (!newer(one.id) && !me.mailboxes.some((x) => x.id === one.id)) this.disconnected(one.id, true);
    me = { ...me, mailboxes: [...me.mailboxes.filter((one) => !(newer(one.id) && this.isGone(one.id))), ...old.filter((one) => newer(one.id) && !this.isGone(one.id) && !me.mailboxes.some((x) => x.id === one.id))] };
    for (const one of me.mailboxes) this.boxes.delete(one.id);
    const labelled = (id: string) => (this.labelled.get(id) ?? 0) > me.event;
    me = { ...me, labels: [...me.labels.filter((one) => !labelled(one.mailbox)), ...(this.me?.labels ?? []).filter((one) => labelled(one.mailbox))] };
    this.me = me; this.tooOld = this.drafts.locked = false; this.stale = false;
    this.event ??= me.event;
    this.book.setLabels(me.labels);
    this.lay();
    void this.copy?.save({ me, event: this.event }, this.world.now());
    this.changed();
  }

  /** After `me`: the stream, what waits, and the lists that are on the screen. */
  private async follow() {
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
    await Promise.all([...[...this.wanted.values()].map((q) => this.load(q)), this.others()]);
    void this.fill();
    if (this.copy && this.world.indexedDB) void Copy.sweep(this.world.indexedDB, this.copy.who, this.world.now());
  }
  private async others() {
    // What is told, saved or sent while these lists are on their way is newer than they are.
    const life = this.life, asked = this.drafts.asking(), was = new Map(this.outgoing);
    const quiet = async <T>(ask: Promise<T>, take: (one: T) => void) => { try { const one = await ask; if (life === this.life) { take(one); this.changed(); } } catch { /* the screen says when there is no line */ } };
    await Promise.all([
      quiet(this.call('drafts'), ({ drafts }) => this.drafts.toldAll(drafts, asked)),
      quiet(this.call('outgoing'), ({ outgoing }) => {
        const same = (id: string) => this.outgoing.get(id) === was.get(id);
        for (const id of was.keys()) if (same(id) && !outgoing.some((one) => one.id === id)) this.outgoing.delete(id);
        for (const one of outgoing) if (same(one.id)) this.outgoing.set(one.id, one);
      }),
      quiet(this.call('places'), (one) => { this.deft = one; }),
    ]);
  }
  /** After a cut line, or when the server lost the thread of the events. */
  private async again(all: boolean) {
    const life = this.life;
    try {
      const me = await this.askMe();
      if (life !== this.life) return;
      if (this.me && me.server !== this.me.server) return await this.restored();
      if (all) { this.event = me.event; this.book.forgetLists(); }
      this.take(me);
      void this.run();
      if (all) { this.countAgain(); await Promise.all([...[...this.wanted.values()].map((q) => this.load(q)), this.others()]); if (this.current) { void this.fetchThread(this.current); void this.beside(this.current); } }
    } catch { /* the stream tries again, and then this does too */ }
  }

  // ── Going out ───────────────────────────────────────────────────
  /** Everything of the mail that is in memory. What the person wrote and pressed stays. */
  private forgetMail() {
    this.book.clear(); this.came = []; this.deft = null;
    for (const one of [this.threads, this.missing, this.outgoing, this.notes, this.links, this.panels, this.unknown, this.writers, this.defty, this.arrived, this.counted, this.asks, this.unasked, this.outs]) one.clear();
    this.forgets.forEach((run) => run());
  }
  private clear() {
    this.stream?.stop(); this.stream = null;
    clearTimeout(this.retry.mail); clearTimeout(this.retry.deft); clearTimeout(this.recount); clearTimeout(this.pulse); clearInterval(this.clock);
    this.forgetMail(); this.drafts.clear(); this.uploads.clear();
    for (const one of [this.befores, this.answers, this.keeping, this.boxes, this.unkept, this.aside, this.fails, this.asked_, this.labelled]) one.clear();
    this.loading.clear();
    this.waiting = []; this.unsure = []; this.me = null; this.event = null; this.current = null; this.running = new Set(); this.tries = { mail: 0, deft: 0 }; this.tooOld = this.drafts.locked = false;
    this.filling = this.restoring = false; this.pulses = this.choosing = 0; this.stale = false;
  }
  unsent() { return this.drafts.unsent() + this.waiting.length; }
  /** The session is over. The copy stays on this device, locked: nothing shows it until the same person signs in again. */
  leave(why: Out_['why'], problem: Out_['problem'] = null) {
    const { session, copy } = this, who = session?.who ?? null, theirs = this.foreign();
    if (why === 'ended' && this.keeper.isLeaving()) why = 'by-hand';
    const locked = why === 'ended' && who ? { who, name: session!.name, unsent: this.unsent() } : this.keeper.locked();
    // What other tabs wrote is locked with it, and lies in the store.
    const mine = locked && who ? new Set([...this.drafts.unsaved(), ...this.waiting.map((one) => String(one.n))]) : null, kept = mine ? copy?.unsent() : undefined;
    this.life++; this.visit++;
    copy?.close(); this.copy = null;
    this.clear();
    this.session = null;
    // A session that another tab has begun since is not this one's to end.
    if (session ? !theirs : !this.kept()) this.keeper.forget();
    if (why === 'ended' && !theirs) this.keeper.lock(locked);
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
  /** In a frame: nothing of the mail on the screen while it is not clear who is there. The session stays. */
  hide(text = '', fix: string | null = null) {
    this.life++; this.visit++;
    this.copy?.close(); this.copy = null;
    this.clear();
    this.session = null; this.phase = 'asking';
    this.out = { why: 'new', locked: null, problem: text ? { text, fix } : null };
    this.changed();
  }
  /** Whether the session that is kept in this browser now is another person's. */
  private foreign(): boolean { const kept = this.kept(), mine = this.session; return Boolean(kept && mine && kept.session !== mine.session && !(kept.who && mine.who && nameOf(kept.who) === nameOf(mine.who))); }
  is(phase: Phase) { return this.phase === phase; }
  /** Set in a frame, where Deft hands over the code. */
  signInAgain: (() => void) | null = null;
  /** Everything of this person goes from this device, at once. */
  private async wipe(why: 'refused' | 'by-hand', problem: Out_['problem'] = null, who = this.session?.who ?? null) {
    const { copy } = this;
    this.copy = null;
    if (!this.foreign()) { this.keeper.lock(null); this.keeper.forgetPlaces(); }
    this.leave(why, problem);
    if (copy) await copy.wipe(); else if (who && this.world.indexedDB) await wipeCopy(who, this.world.indexedDB);
  }
  /** The person signs out. The screen has asked about unsent writing before. */
  async signOut() {
    this.outElsewhere();
    const { session, life } = this, who = session?.who ?? null, atMost = (what: Promise<unknown>, ms: number) => Promise.race([what.catch(() => {}), new Promise((go) => setTimeout(go, ms))]);
    // What was thrown away goes first: without a session nothing can be deleted.
    await atMost(this.drafts.dropNow(), 2000);
    if (life !== this.life) return;
    // The server ends the stream too, and says so. That is not a session that ran out, here or in another page.
    this.leaving = true; if (!this.foreign()) this.keeper.leaving();
    this.stream?.stop();
    try { await atMost(this.call('signOut'), 3000); } finally { this.leaving = false; }
    if (life !== this.life) return;
    await this.wipe('by-hand', null, who);
  }
  private leaving = false;
  /** Something about the session was changed in another tab. This one shows nothing any more when the session that is kept is not its own. */
  outElsewhere() {
    const mine = this.session ?? (this.was && { session: '', who: this.was }), kept = this.kept();
    if (!mine) return;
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
  async signIn(way: 'page' | 'frame', alsoFor?: 'files' | 'events'): Promise<string> {
    const browser = secret(), { url } = await this.call('signInStart', { in: { way, browser, ...(alsoFor ? { alsoFor } : {}) } });
    let state: string | null = null;
    try { state = new URL(url).searchParams.get('state'); } catch { /* the server knows it */ }
    this.keeper.ask(state, browser, this.world.now(), alsoFor, alsoFor ? this.session?.who ?? null : null);
    return url;
  }
  /** True when this browser asked for the code that came back. */
  asked(state: string) { return this.keeper.asked(this.world.now(), state) !== null; }
  async finish(code: string, state: string): Promise<boolean> {
    const asked = this.keeper.asked(this.world.now(), state);
    if (!asked) return false;
    this.keeper.answered(state);
    const known = this.keeper.locked();
    try {
      const { session, until } = await this.call('signInFinish', { in: { code, state, browser: asked.browser } });
      // One more permission is for the same person, so the copy on this device is still theirs, also when the server can not be asked right now.
      const kept = asked.alsoFor ? this.kept() : null, same = kept?.who && (!asked.who || nameOf(kept.who) === nameOf(asked.who)) ? kept : null;
      this.keeper.begin(session, until, this.world.now(), same?.who ?? null, same?.name ?? '', state);
      return true;
    } catch (error) {
      this.out = { why: known ? 'ended' : 'new', locked: known, problem: error instanceof Trouble ? error : null };
      // One more permission was not given: the session is as good as before.
      if (!asked.alsoFor || !this.kept()) this.phase = 'signed-out';
      this.changed();
      return false;
    }
  }

  // ── The line ────────────────────────────────────────────────────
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
    if (!down) this.heardAt = this.world.now();
    if (trouble?.code === 'server-restored') { void this.restored(); return; }
    if (down === !this.line.up) return;
    this.line = { up: !down, since: this.world.now(), why: down && this.world.online() ? 'server' : 'device' };
    if (down) { this.stale = true; this.beat_(); }
    // The thread on the screen was opened without a line: what stands beside it is asked for now.
    else { clearTimeout(this.pulse); this.pulses = 0; this.stream?.now(); const { life } = this; queueMicrotask(() => { if (life !== this.life) return; void this.run(); this.drafts.saveAll(); this.uploads.run(); if (this.current && this.unasked.has(this.current)) void this.beside(this.current); if (this.current && this.missing.get(this.current)?.silent) this.tryAgain(this.current); }); }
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
    if (!up && this.line.up) { this.line = { up: false, since: this.world.now(), why: 'device' }; this.stale = true; this.pulses = 0; this.beat_(); this.changed(); }
    if (up) { this.nudge?.(); this.stream?.now(); if (this.phase === 'in') void this.network_(); }
  }

  // ── What the server tells ───────────────────────────────────────
  private hear({ n, event }: Numbered) {
    if (this.leaving) return;
    if (n > (this.event ?? 0)) this.event = n;
    const save = (change: { rows?: ThreadRow[]; gone?: string[]; me?: Me } = {}) => void this.copy?.save({ ...change, event: this.event ?? n }, this.world.now());
    switch (event.is) {
      case 'start-again': void this.again(true); return;
      case 'threads': {
        const fresh = event.rows.filter((row) => event.arrived.includes(row.id) && (this.book.base.get(row.id)?.version ?? -1) < row.version);
        if (this.book.tell(event.rows, event.gone)) this.countAgain();
        // The one on the screen stays until the server has said whether it is one with another now.
        event.gone.forEach((id) => { if (id !== this.current) this.threads.delete(id); this.missing.delete(id); });
        // It may be one with another thread now. The server knows both names.
        if (this.current && event.gone.includes(this.current)) void this.fetchThread(this.current);
        save({ rows: event.rows, gone: event.gone });
        const { current } = this;
        if (current && event.rows.some((row) => row.id === current && row.version > (this.threads.get(current)?.version ?? 0))) void this.fetchThread(current);
        fresh.forEach((row) => this.arrived.add(row.id));
        if (fresh.length) this.onArrived(fresh);
        void this.fill();
        break;
      }
      // One that is new here comes with its lists and labels.
      case 'mailbox': { const known = this.mailbox(event.mailbox.id); this.connected(event.mailbox); this.boxes.set(event.mailbox.id, { n, gone: false }); if (!known) void this.again(true); break; }
      case 'mailbox-gone': this.disconnected(event.id, true); this.boxes.set(event.id, { n, gone: true }); break;
      case 'labels': this.labelled.set(event.mailbox, n); this.patchMe((me) => ({ labels: [...me.labels.filter((one) => one.mailbox !== event.mailbox), ...event.labels] })); break;
      case 'draft': this.drafts.told(event.draft); break;
      case 'draft-gone': this.drafts.gone(event.id); break;
      case 'outgoing': this.outs.set(event.outgoing.id, { at: ++this.beat, here: true }); this.outgoing.set(event.outgoing.id, event.outgoing); break;
      case 'outgoing-gone': this.outs.set(event.id, { at: ++this.beat, here: false }); this.outgoing.delete(event.id); break;
      case 'link': this.cameIn({ link: event.link }); break;
      case 'note': this.cameIn({ note: event.note }); break;
      // Somebody else's thing is new, or stands otherwise. What this person may see of it the server says to them alone.
      case 'look-again': if (this.current && (event.thread === this.current || this.beside_(this.current).some((one) => one.thread === event.thread))) void this.beside(this.current); break;
      case 'writing': { const who = new Set(this.writers.get(event.thread)); if (event.on) who.add(event.who); else who.delete(event.who); this.writers.set(event.thread, who); break; }
      case 'defty': this.defty.set(event.thread, event); break;
      case 'refused': this.onSay({ text: event.text, fix: event.fix, ...(event.action ? { not: [event.action] } : {}) }); break;
      case 'searched': this.searched++; break;
      case 'signed-out': if (n < this.began) break; if (event.why === 'refused') void this.wipe('refused'); else this.leave('ended'); return;
    }
    if (event.is !== 'threads') save(this.me && ['mailbox', 'mailbox-gone', 'labels'].includes(event.is) ? { me: this.me } : {});
    this.changed();
  }
  /** What was said last of a mailbox, and at which event. An answer that was on its way by then does not bring back what went. */
  private boxes = new Map<string, { n: number; gone: boolean }>();
  private isGone(mailbox: string) { return this.boxes.get(mailbox)?.gone ?? false; }
  private stay<T extends { mailbox: string }>(all: T[]): T[] { return all.filter((one) => !this.isGone(one.mailbox)); }
  /** A mailbox as it is now: a new one, or one with other settings. */
  connected(box: Mailbox) { this.boxes.delete(box.id); this.patchMe((me) => ({ mailboxes: me.mailboxes.some((one) => one.id === box.id) ? me.mailboxes.map((one) => (one.id === box.id ? box : one)) : [...me.mailboxes, box] })); this.changed(); }
  /** A mailbox was taken away: its threads and all that stood beside them leave the page and this device, also the ones that are open. */
  disconnected(id: string, told = false) {
    const box = this.mailbox(id), threads = new Set([...this.book.base.values(), ...this.threads.values()].filter((row) => row.mailbox === id).map((row) => row.id)), is = (thread: string) => threads.has(thread) || thread.startsWith(`${id}.`);
    this.patchMe((me) => ({ mailboxes: me.mailboxes.filter((one) => one.id !== id), labels: me.labels.filter((one) => one.mailbox !== id) }));
    this.boxes.set(id, { n: (this.event ?? 0) + 1, gone: true });
    for (const all of [this.threads, this.missing, this.notes, this.links, this.panels, this.unknown, this.writers, this.arrived, this.defty, this.asks, this.unasked]) for (const thread of [...all.keys()]) if (is(thread)) all.delete(thread);
    this.came = this.came.filter(({ link, note }) => !is((link ?? note)!.thread));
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
  private patchMe(change: (me: Me) => Partial<Me>) { if (this.me) { this.me = { ...this.me, ...change(this.me) }; this.book.setLabels(this.me.labels); } }
  // ── Links and notes ─────────────────────────────────────────────
  /** Everything of Deft that is shown beside a thread. */
  private beside_(id: string): DeftLink[] { const panel = this.panels.get(id); return [...this.links.get(id) ?? [], ...(panel ? [...panel.tasks, ...panel.pages, ...panel.files] : [])]; }
  /** Something came in, over the stream or as the answer to a press. */
  private cameIn(one: { link?: DeftLink; note?: Note }) {
    this.came = [...this.came.slice(-200), { at: ++this.beat, ...one }];
    this.put_(one);
    const key = one.link?.key ?? null, found = key === null ? [] : this.unsure.filter((x) => makes(x)?.in.key === key);
    // It was made after all.
    for (const x of found) this.settled(x);
  }
  private put_({ link, note }: { link?: DeftLink; note?: Note }) {
    if (note) { const old = this.notes.get(note.thread); if (old) this.notes.set(note.thread, old.some((one) => one.id === note.id) ? old.map((one) => (one.id === note.id ? note : one)) : [...old, note].sort((a, b) => a.at - b.at)); }
    if (!link) return;
    const old = this.links.get(link.thread), fresh = (all: DeftLink[]) => (all.some((one) => one.id === link.id) ? all.map((one) => (one.id === link.id ? link : one)) : all);
    // It keeps its place. What is new stands first.
    if (old) this.links.set(link.thread, old.some((one) => one.id === link.id) ? fresh(old) : [link, ...old]);
    for (const [id, panel] of this.panels) this.panels.set(id, { ...panel, tasks: fresh(panel.tasks), pages: fresh(panel.pages), files: fresh(panel.files) });
  }

  /**
   * The server came back from a backup. What waits here was meant for the server as it was, so it is dropped, and said so.
   * Writing the server does not have is kept as a new draft. Then everything is read again.
   */
  private async restored() {
    if (this.restoring) return;
    this.restoring = true;
    let { life } = this;
    try {
      const [me, { drafts }, open] = await Promise.all([this.askMe(), this.call('drafts'), this.open_()]);
      // Only what was pressed for the server as it was. A second answer that says the same comes too late to matter.
      const old = (one: { server: string }) => one.server !== me.server, dropped = this.waiting.filter(old), left = this.waiting.filter((one) => !old(one));
      if (life !== this.life) return;
      if (this.me?.server === me.server && !dropped.length && ![...this.drafts.all.values()].some((one) => one.unsaved && old(one))) { setTimeout(() => void this.run(), this.wait(0)); return; }
      // What was for Deft may be there all the same: this server does not know of it any more, and nobody else says so.
      const things = dropped.filter(makes), mails = dropped.filter(sends).length, others = dropped.length - mails - things.length;
      this.stream?.stop();
      // Answers that are still under way were given by the server as it was. Nobody waits for them any more.
      life = ++this.life; this.loading.clear(); this.running = new Set(); this.tries = { mail: 0, deft: 0 }; this.filling = false;
      clearTimeout(this.retry.mail); clearTimeout(this.retry.deft);
      this.waiting = left;
      this.forgetMail(); this.labelled.clear(); this.boxes.clear(); this.uploads.restart();
      this.me = null; this.event = null;
      const copy = this.copy;
      void copy?.dropWaiting(...dropped.filter((one) => !makes(one)).map((one) => one.n));
      for (const one of dropped) if (makes(one)) this.lose(one, { text: 'The server was set back to an earlier copy, so nobody knows whether this was saved in Deft.', fix: null }); else this.tell_(one.n, null);
      const forgotten = copy?.forgetMail();
      this.me = me;
      const kept = this.drafts.restored(new Set(dropped.flatMap((one) => (one.what.is === 'send' ? [one.what.draft] : []))), drafts, open);
      await forgotten;
      if (life !== this.life) return;
      this.take(me);
      const lost = [mails && `${many(mails, 'message')} that waited to be sent did not go`, others && `${many(others, 'change')} you made ${others === 1 ? 'was' : 'were'} not done`].filter(Boolean).join(', and '), unsure = things.length ? `Nobody knows whether ${many(things.length, 'thing')} for Deft ${things.length === 1 ? 'was' : 'were'} saved: look beside ${things.length === 1 ? 'its thread' : 'their threads'}. ` : '';
      this.onRestored({ not: dropped.flatMap((one) => (one.what.is === 'act' ? [one.what.id] : [])), lost: `${lost ? `${lost[0]!.toUpperCase()}${lost.slice(1)}. ` : ''}${unsure}`, kept });
      this.drafts.saveAll();
      if (this.current) { void this.fetchThread(this.current); void this.beside(this.current); }
      await this.follow();
    } catch {
      // The line was cut in the middle. Nothing was changed here yet.
      if (life === this.life) setTimeout(() => { if (life === this.life) void this.restored(); }, this.wait(2));
    } finally {
      this.restoring = false;
      // What was pressed on the server as it is now waited for this.
      if (life === this.life) void this.run();
    }
  }
  onRestored: (what: { lost: string; kept: number; not: string[] }) => void = () => {};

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
      void this.copy?.save({ rows: page.threads }, this.world.now());
      this.changed();
    } catch (error) {
      if (life !== this.life || !(error instanceof Trouble)) return;
      if (!error.passing) { if (error.status !== 401 && error.code !== 'server-restored') this.onSay(error); return; }
      setTimeout(() => { if (life === this.life && this.wanted.has(key) && (more ? list.cursor && this.line.up : !list.read)) void this.load(q, more); }, this.world.hurry ? 5 : 3000);
    } finally { this.loading.delete(key); }
  }
  busy(q: Query) { return this.loading.has(keyOf(q)); }
  /** Something changed that is not on this page: the numbers are asked again, once, a moment later. */
  private countAgain(wait = 1500) {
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
  private put(thread: Thread) {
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
    const here = this.threads.get(id) ?? await this.bring(id);
    if (!here || here.version < (row?.version ?? 0)) await this.fetchThread(id);
  }
  /** From the disk into memory. Used ahead for the threads next to the open one. */
  async bring(id: string): Promise<Thread | null> {
    const here = this.threads.get(id);
    if (here) return here;
    const thread = await this.copy?.thread(id) ?? null;
    if (thread && !this.threads.has(id)) { this.put(thread); this.changed(); }
    return thread;
  }
  /** `n`: how often it came older than what is known of it. The server gives an older one on purpose while it cannot fetch a mail, so the pauses grow. */
  private async fetchThread(id: string, n = 0) {
    const key = `thread ${id}`, life = this.life;
    if (this.loading.has(key) || !this.session) return;
    this.loading.add(key);
    try {
      const thread = await this.call('thread', { at: { id } });
      if (life !== this.life || this.isGone(thread.mailbox)) return;
      this.put(thread);
      const { messages: _, ...row } = thread;
      this.book.show([row]);
      if (thread.id !== id) { this.drafts.moved(id, thread.id); if (this.current === id) this.current = thread.id; this.onJoined(id, thread.id); this.threads.delete(id); }
      void this.copy?.keepThreads([thread], this.world.now(), true);
      this.changed();
      // It has changed while it was read.
      if (n < 5 && thread.version < (this.book.base.get(thread.id)?.version ?? 0)) setTimeout(() => { if (life === this.life && this.current === thread.id && (this.threads.get(thread.id)?.version ?? 0) < (this.book.base.get(thread.id)?.version ?? 0)) void this.fetchThread(thread.id, n + 1); }, n ? this.wait(n) : 0);
    } catch (error) {
      if (life !== this.life || !(error instanceof Trouble)) return;
      if (error.status === 404) this.threads.delete(id);
      if (!this.threads.has(id)) { this.missing.set(id, error); this.changed(); }
    } finally { this.loading.delete(key); }
  }
  tryAgain(id: string) { this.missing.delete(id); this.changed(); void this.fetchThread(id); }

  /** Texts for the inbox, a few at a time while nothing else is going on, so that opening does not wait and works offline. */
  private async fill() {
    if (this.filling || !this.copy) return;
    this.filling = true;
    const life = this.life;
    try {
      await new Promise((go) => setTimeout(go, this.world.hurry ? 0 : 400));
      for (;;) {
        if (life !== this.life || !this.line.up || this.phase !== 'in' || !this.copy) return;
        const { copy } = this, now = this.world.now(), missing = copy.missing(this.book.base.values(), now, TEXTS);
        if (!missing.length) break;
        const threads = this.stay((await this.call('threadsById', { in: { ids: missing } })).threads);
        if (life !== this.life) return;
        await copy.keepThreads(threads, now);
        for (const thread of threads) if (this.threads.size < KEEP_IN_MEMORY || this.threads.has(thread.id)) this.put(thread);
        // What the server does not give, or what the copy does not keep, is not asked for again and again.
        if (missing.some((id) => (copy.texts.get(id) ?? -1) < (this.book.base.get(id)?.version ?? 0))) break;
        this.changed();
      }
      await this.copy?.trim(this.world.now());
    } catch { /* the next event starts it again */ } finally { this.filling = false; }
  }

  // ── Beside the thread ───────────────────────────────────────────
  async beside(id: string) {
    const { life, beat } = this, turn = (this.asks.get(id) ?? 0) + 1;
    this.asks.set(id, turn); this.unasked.delete(id);
    // An answer to an older question comes too late. And what came in since this one was asked is newer than the answer.
    const quiet = async <T>(ask: Promise<T>, take: (one: T) => void) => {
      try { const one = await ask; if (life !== this.life || this.asks.get(id) !== turn) return; take(one); for (const it of this.came) if (it.at > beat) this.put_(it); this.changed(); }
      catch (error) { if (life === this.life && error instanceof Trouble && error.passing) this.unasked.add(id); /* shown as not known */ }
    };
    await Promise.all([
      quiet(this.call('panel', { at: { id } }).then((one) => { this.unknown.delete(id); return one; }, (error: unknown) => { if (life === this.life && error instanceof Trouble && !error.silent && !this.unknown.has(id)) { this.unknown.add(id); this.changed(); } throw error; }), (one) => this.panels.set(id, one)),
      quiet(this.call('notes', { at: { id } }), ({ notes }) => this.notes.set(id, notes)),
      quiet(this.call('links', { at: { id } }), ({ links }) => { this.links.set(id, links); for (const one of this.unsure) if (links.some((link) => link.key === makes(one)!.in.key)) this.settled(one); }),
    ]);
  }
  person(id: string): DeftPerson | undefined { return this.me?.person.id === id ? this.me.person : this.deft?.people.find((one) => one.id === id); }
  mailbox(id: string): Mailbox | undefined { return this.me?.mailboxes.find((one) => one.id === id); }

  // ── Pictures of a mail ──────────────────────────────────────────
  /** The mail's own pictures: from the copy, or from the server and then into the copy. */
  async pictures(message: Message, files: string[], show: (file: string, blob: Blob) => void): Promise<void> {
    const missing: string[] = [], { life } = this;
    for (const file of files) { const blob = await this.copy?.picture(message, file); if (life !== this.life) return; if (blob) show(file, blob); else missing.push(file); }
    if (!missing.length) return;
    const { files: addresses } = await this.call('addresses', { at: { id: message.id }, in: { outside: false } });
    await Promise.all(missing.map(async (file) => {
      if (!addresses[file]) return;
      const answer = await this.world.fetch(addresses[file]);
      if (!answer.ok) return;
      const blob = await answer.blob();
      if (life !== this.life) return;
      show(file, blob);
      await this.copy?.keepPicture(message, file, blob);
    }));
  }

  /** A picture that stands in the text of a draft. */
  async draftPicture(draft: string, file: string): Promise<string | null> {
    const { urls } = this.uploads, id = this.drafts.all.get(draft)?.draft?.id, name = this.uploads.names.get(file) ?? this.drafts.all.get(draft)?.names?.[file] ?? file, known = urls.get(file) ?? urls.get(name), life = this.life;
    if (known || !id) return known ?? null;
    try {
      const { show } = await this.call('draftFile', { at: { id, file: name } }), answer = show ? await this.world.fetch(show) : null;
      if (!answer?.ok) return null;
      const bytes = await answer.blob();
      return life === this.life && this.drafts.all.has(draft) ? urls.get(name) ?? this.uploads.show(draft, name, bytes) : null;
    } catch { return null; }
  }

  // ── What the person presses ─────────────────────────────────────
  private lay() {
    const presses: Press[] = [];
    for (const { what } of this.waiting) if (what.is === 'act') presses.push({ id: what.id, do: what.do, threads: what.threads }); else if (what.is === 'undo') presses.push({ id: what.id, undo: what.back });
    this.book.setPresses(presses);
  }
  private wait_(what: Pressed): Waiting {
    const last = this.waiting.at(-1)?.n ?? 0, at = this.world.now();
    const one: Waiting = { n: Math.max(at * 1000 + Math.floor(Math.random() * 1000), last + 1), by: this.name, server: this.me?.server ?? '', at, offline: !this.line.up, what };
    this.waiting = [...this.waiting, one];
    this.keepWaiting(one);
    this.lay(); this.changed();
    void this.run();
    return one;
  }
  private keepWaiting(one: Waiting) {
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
  private tell_(n: number, what: unknown) { this.answers.get(n)?.(what); this.answers.delete(n); }
  /** One thing done to threads. It shows at once. Gives back the way to undo it, and the ids of the actions. */
  act(ids: string[], what: Do): { undo: () => void; acts: string[] } | null {
    // In a mailbox of others somebody may only read. That a mail was read is not worth a word.
    const mine = ids.filter((id) => this.mailbox(this.book.row(id)?.mailbox ?? '')?.may !== 'read');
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
  private takeBack(id: string) {
    const line = this.waiting.filter((one) => laneOf(one) === 'mail'), n = line.findIndex((one) => one.what.is === 'act' && one.what.id === id), mine = line[n], back = this.befores.get(id) ?? (mine?.what.is === 'act' ? mine.what.back : undefined) ?? {}, undo = () => { this.wait_({ is: 'undo', id, back }); };
    if (!mine || (n === 0 && this.running.has('mail'))) return undo();
    // Not sent yet, so it was never done. When it may have left, here or from another page, it goes first and is taken back at the server after it.
    const { life } = this;
    this.waiting = this.waiting.filter((one) => one !== mine); this.lay(); this.changed();
    void this.withdraw(mine).then((stopped) => { if (stopped || life !== this.life) return; this.waiting = [...this.waiting, mine].sort((a, b) => a.n - b.n); undo(); });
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
  make(ask: Making, thread: string): Promise<Became> {
    const one = this.wait_({ is: 'ask', ask, thread });
    return new Promise((done) => { this.answers.set(one.n, (what) => done(what === OPEN ? { is: 'open' } : what === ELSEWHERE ? { is: 'elsewhere' } : what ? { is: 'made', link: what as DeftLink } : { is: 'not' })); });
  }
  unsureFor(thread: string) { return this.unsure.filter((one) => one.what.is === 'ask' && one.what.thread === thread); }
  /** The same wish once more. The server looks for it first. Deft has no key for a file, so there the person says that they have looked. */
  tryAgainFor(one: Waiting): Promise<Became> {
    const ask = makes(one)!;
    this.settled(one);
    return this.make(ask.name === 'keepFile' ? { ...ask, in: { ...ask.in, key: uuid(), sure: true } } : ask, one.what.is === 'ask' ? one.what.thread! : '');
  }
  /** Found, or the person has seen to it. */
  settled(one: Waiting) { this.unsure = this.unsure.filter((x) => x.n !== one.n); void this.copy?.dropWaiting(one.n); this.changed(); }
  /** Nobody can say whether it was made. It is kept with these words, and goes out no more by itself. */
  private lose(one: Waiting, { text, fix }: { text: string; fix: string | null }) {
    const { taken: _, ...rest } = one, open: Waiting = { ...rest, open: { text, fix } }, { key } = makes(one)!.in;
    this.waiting = this.waiting.filter((x) => x.n !== one.n);
    // The stream has told of it before: then it is there.
    const there = [...this.came.map((x) => x.link), ...this.beside_(one.what.is === 'ask' ? one.what.thread ?? '' : '')].find((link) => link?.key === key);
    if (there) { void this.copy?.dropWaiting(one.n); this.tell_(one.n, there); return; }
    // Two pages can come to this for the same press.
    this.unsure = [...this.unsure.filter((x) => makes(x)!.in.key !== key), open];
    this.keepWaiting(open);
    this.tell_(one.n, OPEN);
  }
  /** What stands in the editor of this draft: with its files, also those that still go up, and the signature that goes along. */
  private sees({ body, draft, id }: Writing): Saw {
    return { body, files: [...body.files ?? [], ...this.uploads.of(id)].map(({ id, name, inline }) => ({ id, name, inline })), signature: body.signature === false ? null : this.mailbox(body.mailbox)?.signature ?? null, revision: draft?.revision ?? null };
  }
  /**
   * Sends a draft, now or later. Pressed offline, the server decides whether it may still go. What goes is what stands there in this moment, or nothing.
   * Resolves with the mail, with null when it did not go, and with nothing when another tab has seen to it.
   */
  send(draft: string, how: { goAt?: number; sure?: boolean; people?: number } = {}): Promise<Outgoing | null | undefined> {
    const now = this.drafts.all.get(draft), thread = now?.body.thread, row = thread ? this.book.base.get(thread) : undefined;
    const one = this.wait_({ is: 'send', draft, key: uuid(), goAt: how.goAt ?? null, sure: how.sure ?? false, seen: row?.version ?? null, ...(how.people ? { people: how.people } : {}), ...(now ? { saw: this.sees(now) } : {}) });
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

  private async run(): Promise<void> { await Promise.all([this.runLane('mail'), this.runLane('deft')]); }
  private async runLane(lane: Lane): Promise<void> {
    const mine = () => this.waiting.filter((one) => laneOf(one) === lane), again = (ms: number) => { clearTimeout(this.retry[lane]); this.retry[lane] = setTimeout(() => void this.runLane(lane), ms); };
    if (this.running.has(lane) || !mine().length) return;
    this.running.add(lane);
    clearTimeout(this.retry[lane]);
    const { life } = this, soon = this.world.hurry ? 5 : 1500;
    try {
      // Without a line nothing is taken, so that it can be stopped in every page. When it is back, this runs again.
      while (life === this.life && this.phase === 'in' && this.session && !this.restoring && this.line.up) {
        const now = Date.now(), all = mine(), next = all.find((one) => (this.aside.get(one.n) ?? 0) <= now);
        if (!next) { if (all.length) again(Math.max(5, Math.min(...all.map((one) => this.aside.get(one.n)!)) - now)); return; }
        // The store may have given it another number.
        await this.keeping.get(next.n);
        if (life !== this.life) return;
        const one = this.waiting.find((x) => pressOf(x.what) === pressOf(next.what));
        if (!one) continue;
        // In one step with a look at it: it may have been stopped or done in another page.
        const is = await this.claim(one.n);
        // Signed out meanwhile: what waited belongs to that session and not to the next one.
        if (life !== this.life) return;
        if (is === 'busy') { if (one.what.is === 'send') { this.aside.set(one.n, Date.now() + soon); continue; } again(soon); return; }
        try {
          if (is === 'gone') {
            // Another page has seen to it. What became of a mail is asked, and until then it is not known here.
            const out = one.what.is === 'send' ? await this.became(one.what) : null;
            if (life !== this.life) return;
            this.waiting = this.waiting.filter((x) => x.n !== one.n); this.lay(); this.changed();
            if (out) this.answered(one, out); else this.tell_(one.n, ELSEWHERE);
            continue;
          }
          const answer = await this.doIt(one);
          if (life !== this.life) return;
          this.tries[lane] = 0;
          this.finish_(one);
          this.answered(one, answer);
        } catch (error) {
          if (life !== this.life) return;
          // Stopped by the person while it got ready, here or in another page.
          const now = this.waiting.find((x) => x.n === one.n);
          if (!now) { this.tries[lane] = 0; continue; }
          if (!(error instanceof Trouble)) throw error;
          if (error.code === 'server-restored') return;
          if (error.code === 'busy') { this.aside.set(one.n, Date.now() + soon); continue; }
          // Deft was certainly not asked when the server says that it is away. Any other silence leaves it open what was done.
          const tried = now.tried || (error.passing && error.code !== 'deft-away'), left = sends(one) && now.left;
          if (tried || is === 'gone') { this.waiting = this.waiting.map((x) => (x.n === one.n ? { ...x, tried: true, ...(is === 'gone' ? { left: true } : {}) } : x)); this.changed(); }
          if (error.passing && error.silent) { void this.copy?.release(one.n, this.name, tried); if (this.line.up) again(this.wait(this.tries[lane]++)); return; }
          // A server that answers but cannot do it is asked a few times, so that it does not hold up the rest for ever.
          // A mail that has left is asked about for as long as it takes, with growing pauses, and the rest goes on meanwhile.
          if (error.passing && (left || is === 'gone' || this.tries[lane] < 5)) {
            void this.copy?.release(one.n, this.name, tried);
            const n = this.fails.get(one.n) ?? 0;
            this.fails.set(one.n, n + 1);
            if ((left || is === 'gone') && n >= 2) { this.tries[lane] = 0; this.aside.set(one.n, Date.now() + this.wait(n)); continue; }
            again(this.wait(this.tries[lane]++));
            return;
          }
          this.tries[lane] = 0;
          // Only Deft itself can say no to something that may have been made before.
          if (makes(one) && (error.code === 'not-known' || (tried && error.code !== 'deft-said-no' && !error.code.startsWith('needs-')))) { this.lose(one, error.code === 'not-known' ? error : { text: 'Email gave no clear answer, so nobody knows whether this was saved in Deft.', fix: 'Look in Deft, or try the same once more.' }); this.changed(); continue; }
          this.finish_(one);
          this.refused(one, error, tried);
        }
      }
    } finally { if (life === this.life) this.running.delete(lane); }
  }
  /** Takes a waiting thing for this page. A browser that keeps nothing has no other page. */
  private async claim(n: number, leaves = false, request?: SendRequest): Promise<'mine' | 'gone' | 'busy'> {
    const kept = await (this.keeping.get(n) ?? true), is = kept ? await this.copy?.claim(n, this.name, this.world.now(), leaves, request, await this.open_()) ?? null : null;
    if (is === 'gone' || is === 'busy') return is;
    // What another page has asked for before counts, and not what this one would ask for.
    const asked = is?.what.is === 'send' ? is.what.request : request;
    if (is?.tried || leaves || asked) { this.waiting = this.waiting.map((one) => (one.n === n ? { ...one, ...(is?.tried ? { tried: true } : {}), ...(leaves || is?.left ? { left: true } : {}), ...(asked && one.what.is === 'send' ? { what: { ...one.what, request: asked } } : {}) } : one)); this.changed(); }
    return 'mine';
  }
  private finish_(one: Waiting) { for (const all of [this.keeping, this.aside, this.fails, this.unkept]) all.delete(one.n); this.waiting = this.waiting.filter((x) => x.n !== one.n); void this.copy?.dropWaiting(one.n); this.lay(); }

  private async doIt({ n, what, server, offline, at }: Waiting): Promise<unknown> {
    this.asked_.set(n, { beat: this.beat, drafts: this.drafts.asking() });
    switch (what.is) {
      case 'act': return this.call('act', { in: { id: what.id, threads: what.threads.map(({ id, seen }) => ({ id, seen })), ...what.do }, server });
      case 'undo': return this.call('undo', { at: { id: what.id }, server });
      case 'ask': {
        // What goes out as mail must prove the line first, so that it can be stopped for as long as nothing left.
        if (sends({ what })) { if (!this.waiting.find((one) => one.n === n)?.left) await this.prove(); await this.leaves(n); }
        return this.call(what.ask.name, { at: what.ask.at, in: what.ask.in, server } as Ask<typeof what.ask.name>);
      }
      case 'send': {
        const old = this.waiting.find((one) => one.n === n)?.what, asked = (old?.is === 'send' ? old.request : undefined) ?? await this.ready(n, what, offline, at);
        if (!('in' in asked)) return asked;
        // The same request, word for word. Only when it was pressed is added once that is long ago, so that nobody is surprised by a mail of the day before.
        const ask = asked.in.pressedAt === undefined && this.world.now() - at > OLD_PRESS ? { ...asked.in, pressedAt: at } : asked.in;
        try { return await this.call('send', { at: { id: asked.draft }, server, in: ask }); }
        catch (error) {
          // This press made no mail, and the draft is not there. It can have gone out by another one.
          const out = error instanceof Trouble && error.status === 404 ? await this.became(what) : null;
          if (out) return out;
          throw error instanceof Trouble && error.status === 404 ? new Trouble('gone', 'Not sent. The draft was deleted.', null, 404) : error;
        }
      }
    }
  }
  /** Gets a draft ready to leave, and writes down exactly what is asked of the server. Nothing goes when it is another mail by now than the one that was seen. */
  private async ready(n: number, what: Extract<Pressed, { is: 'send' }>, offline: boolean, at: number): Promise<SendRequest | Outgoing> {
    await this.uploads.ready(what.draft);
    this.drafts.tidy(what.draft);
    await this.catchUp();
    const saved = await this.drafts.save(what.draft);
    await this.prove();
    const one = this.drafts.all.get(what.draft);
    if (saved === 'gone' || !one?.draft) { const out = await this.became(what); if (out) return out; throw new Trouble('gone', 'Not sent. The draft was deleted.', null, 404); }
    // Whoever saved it, and whenever: as long as there is another version, the person chooses.
    if (saved === 'two' || this.drafts.twins(one.id).length) throw new Trouble('two-drafts', 'Not sent. This draft was also changed somewhere else.', 'Both are kept in Drafts. Choose one, then send it.', 409);
    const other = what.saw ? differs(what.saw, this.sees(one), { ...one.names, ...Object.fromEntries(this.uploads.names) }) : null;
    if (other) throw new Trouble('changed', other === 'signature' ? 'Not sent. The signature of this mailbox was changed after you pressed Send.' : other === 'words' ? 'Not sent. This draft was changed after you pressed Send.' : `Not sent. ${other.file} is not in it any more.`, typeof other === 'object' ? 'Add it again, then send it.' : 'Look at it, then send it.', 409);
    if (one.unsaved) throw new Trouble('busy', '', null, 409);
    const request: SendRequest = { draft: one.draft.id, in: { revision: one.draft.revision, key: what.key, ...(what.goAt ? { at: what.goAt } : {}), ...(offline || this.world.now() - at > OLD_PRESS ? { pressedAt: at } : {}), ...(what.seen !== null ? { seen: what.seen } : {}), ...(what.sure ? { sureItDidNotGo: true } : {}), ...(what.people ? { people: what.people } : {}), zone: Intl.DateTimeFormat().resolvedOptions().timeZone } };
    await this.leaves(n, request);
    const now = this.waiting.find((x) => x.n === n)?.what;
    return (now?.is === 'send' ? now.request : undefined) ?? request;
  }
  /** Until here everything can be stopped. So the line is asked first whether it is there, unless it has just said so. */
  private async prove() {
    if (this.line.up && !this.stale && this.world.now() - this.heardAt < PROVED) return;
    const { life } = this, me = await this.askMe();
    if (life === this.life && this.me?.server === me.server) this.take(me);
  }
  /** What became of the mail of a draft, whichever press it went with. */
  private async became({ draft, request }: Extract<Pressed, { is: 'send' }>): Promise<Outgoing | null> {
    const ids = new Set([request?.draft, draft, this.drafts.all.now(draft), this.drafts.all.get(draft)?.draft?.id]);
    return (await this.call('outgoing')).outgoing.find((one) => ids.has(one.draft) && !one.closed && one.state !== 'refused') ?? null;
  }
  /** Written down before it leaves: also after a reload nobody may believe that it can still be stopped here. */
  private async leaves(n: number, request?: SendRequest) {
    const { life } = this, is = this.waiting.some((one) => one.n === n) ? await this.claim(n, true, request) : 'gone';
    if (is === 'mine') return;
    // Its files took their time, and another page has stopped it or is at it meanwhile.
    if (is === 'gone' && life === this.life) this.waiting = this.waiting.filter((one) => one.n !== n);
    throw new Trouble(is === 'busy' ? 'busy' : 'stopped', '', null, 409);
  }
  /** An answer to something that was asked at `asked`. What the stream has said of the same mail since is newer. Null: it is not on its way any more. */
  took(out: Outgoing, asked = this.beat): Outgoing | null {
    const last = this.outs.get(out.id);
    if (!last || last.at <= asked) { this.outgoing.set(out.id, out); return out; }
    return last.here ? this.outgoing.get(out.id) ?? out : null;
  }
  private answered({ n, what }: Waiting, answer: unknown) {
    const asked = this.asked_.get(n) ?? { beat: this.beat, drafts: this.drafts.asking() };
    this.asked_.delete(n);
    if (what.is === 'act' || what.is === 'undo') {
      const done = answer as Out<'act'>, rows = this.stay(done.rows), not = done.threads.filter((one) => !one.ok);
      if (this.book.tell(rows)) this.countAgain();
      void this.copy?.save({ rows }, this.world.now());
      if (not.length) this.onSay({ text: `${not.length === done.threads.length && not.length === 1 ? 'That did not work.' : `${many(not.length, 'thread')} did not change.`} ${not[0]!.text ?? ''}`.trim() });
      if (what.is === 'undo') this.befores.delete(what.id);
    } else if (what.is === 'send') {
      const out = answer as Outgoing, now = this.took(out, asked.beat);
      // Taken back or refused by the time the answer is here: the draft is there again, and stays.
      if (!((!now || now.state === 'refused') && this.drafts.isBack(out.draft, asked.drafts))) this.drafts.forget(what.draft);
      answer = now ?? ELSEWHERE;
    } else {
      const { name } = what.ask;
      if (name === 'addNote') this.cameIn({ note: answer as Note });
      if (name === 'answerInvite') answer = this.took(answer as Outgoing, asked.beat) ?? ELSEWHERE;
      if (name === 'settle' && 'outgoing' in (answer as object)) { const { outgoing } = answer as { outgoing: Outgoing }; answer = { outgoing: this.took(outgoing, asked.beat) ?? { ...outgoing, closed: true } }; }
      if (makes({ what }) && what.thread) { const { earlier: _, ...link } = answer as DeftLink; if (!this.links.has(what.thread)) this.links.set(what.thread, []); this.cameIn({ link }); }
    }
    this.changed();
    this.tell_(n, answer);
  }
  /** The server said no: what was shown goes back, and the person hears why. */
  private refused({ n, what }: Waiting, trouble: Trouble, tried = false) {
    this.asked_.delete(n);
    // It may have been done all the same. Then its undo still goes to the server.
    if (what.is === 'act' && !(tried && trouble.passing)) { this.waiting.filter((one) => one.what.is === 'undo' && one.what.id === what.id).forEach((one) => this.finish_(one)); this.befores.delete(what.id); }
    if (what.is === 'send' && trouble.people !== null) this.counted.set(what.draft, trouble.people);
    this.lay(); this.changed();
    // The action was never done there, so there is nothing to take back.
    if (what.is === 'undo' && trouble.status === 404) { this.tell_(n, null); return; }
    const ask = makes({ what }), need = trouble.code === 'needs-files' ? 'files' : trouble.code === 'needs-events' ? 'events' : null;
    this.onSay({ text: trouble.text, fix: trouble.fix, ...(need && ask && what.is === 'ask' && what.thread ? { needs: { for: need, ask, thread: what.thread } } : {}), ...(what.is === 'act' ? { not: [what.id] } : {}) });
    this.tell_(n, null);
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
      this.onSay({ text: `This setting was not saved. ${error.text}`, fix: error.silent ? 'Choose it again when you are back online.' : error.fix });
    } finally { this.choosing--; }
    this.changed();
  }
}
export type { Address };
