/** Who is signed in on this device. The session is a secret, so nothing but this file reads or writes it. */
import type { Who } from './copy.ts';

export type Session = { session: string; until: number; /** How long it lasts from its last use, in milliseconds. */ days?: number; /** Known after the first answer of the server. */ who: Who | null; name: string; /** The number the server goes by. With it a session can be ended in the moment in which the page goes. */ server?: string };
/** After an ended session: whose copy is locked here, and how much of it was never sent. */
export type Locked = { who: Who; name: string; unsent: number };
/** A sign-in that is on its way. `browser` is the secret that only this browser knows. */
/** What Deft is asked for one more permission for. */
export type More = 'files' | 'events' | 'defty';
export type Asked = { browser: string; state: string | null; at: number; /** Not a sign-in, but one more permission for somebody who is signed in. */ alsoFor?: More; /** And who that is. */ who?: Who | null; /** They have signed out since. Nothing that comes back for it is taken. */ over?: true };

const DAY = 86_400_000;
/** How long the server keeps a session from its last use. Said here for a device whose clock tells something else than the server's. */
const LASTS = 30 * DAY;

/** A browser can refuse to give a place to keep something. Then there is none, and the page works all the same. */
export const placeOf = <T>(give: () => T): T | null => { try { return give() ?? null; } catch { return null; } };
export const SESSION = 'deft-email:session', LOCKED = 'deft-email:locked', ASKED = 'deft-email:asked', LEAVING = 'deft-email:leaving', PLACES = 'deft-email:places', WORDS = 'deft-email:words', NOTES = 'deft-email:notes';

type Notes = Record<string, string>;
const some = (all: Notes): Notes => Object.fromEntries(Object.entries(all).filter(([, text]) => text));

export class Keeper {
  private readonly storage: Storage | null; private readonly second: Storage | null;
  /** What no place took. It counts until the page is closed. */
  private readonly here = new Map<string, unknown>();
  /** `second`: for this tab alone, when the first one does not take something because it is full. It outlives the way to Deft and back. */
  constructor(storage: Storage | null, second: Storage | null = null) { this.storage = storage; this.second = second; }
  private read<T>(key: string): T | null {
    if (this.here.has(key)) return this.here.get(key) as T | null;
    for (const place of [this.second, this.storage]) try { const text = place?.getItem(key); if (text) return JSON.parse(text) as T | null; } catch { /* the next one */ }
    return null;
  }
  private put(place: Storage | null, key: string, value: unknown): boolean { try { if (value === null) place?.removeItem(key); else if (place) place.setItem(key, JSON.stringify(value)); return Boolean(place) || value === null; } catch { return false; } }
  private write(key: string, value: unknown) {
    this.here.delete(key);
    if (value !== null && this.put(this.storage, key, value)) { this.put(this.second, key, null); return; }
    // What stands there from before is not true any more, also where nothing new goes in.
    if (!this.put(this.storage, key, null)) this.here.set(key, value);
    if (!this.put(this.second, key, value)) this.here.set(key, value);
  }
  session(now: number): Session | null { const one = this.read<Session>(SESSION); return one && one.until > now ? one : null; }
  /** `state`: the sign-in it came from. Those that other pages are on their way with stay. */
  keep(session: Session, state: string | null = null) { this.write(SESSION, session); this.write(LOCKED, null); this.answered(state); this.write(LEAVING, null); }
  /** A new one from the server, by the clock of this device. That one can be wrong by weeks, and then what the server says would be over already, or last for years. */
  begin(session: string, until: number, now: number, who: Who | null, name: string, state: string | null, server?: string) { const says = until - now, days = says > DAY && says < 400 * DAY ? says : LASTS; this.keep({ session, until: now + days, days, who, name, ...(server ? { server } : {}) }, state); }
  /** Whether this is the one that is kept here now. Another page can have begun one for somebody else. */
  has(session: string | undefined): boolean { return session !== undefined && this.read<Session>(SESSION)?.session === session; }
  /** The server took it just now, so it lasts its whole time again. `server`: the number it goes by now. */
  longer(now: number, session: string, server: string) { const one = this.session(now); if (one?.days && one.session === session) this.write(SESSION, { ...one, until: now + one.days, server }); }
  forget() { this.write(SESSION, null); }
  /** It ended by itself, and is locked next. What is left in its place is so short that this word fits also where the browser is full, and says to a page that looks in between that nobody signed out by hand. */
  over() { this.write(SESSION, { until: 0 }); }
  /** Asked where there is no session any more. */
  isOver() { return this.locked() !== null || this.read(SESSION) !== null; }
  /** The person signs out by hand, in one of the pages of this browser. */
  leaving() { this.write(LEAVING, true); }
  isLeaving() { return this.read<boolean>(LEAVING) === true; }
  locked() { return this.read<Locked>(LOCKED); }
  lock(one: Locked | null) { this.write(LOCKED, one); }
  /** The sign-ins that are on their way. Two pages can each be on theirs. */
  private asking(now: number): Asked[] { const all = this.read<Asked[] | Asked>(ASKED); return (Array.isArray(all) ? all : all ? [all] : []).filter((one) => now - one.at < 3_600_000); }
  /** The one that this state belongs to. */
  asked(now: number, state: string): Asked | null { return this.asking(now).find((one) => one.state === null || one.state === state) ?? null; }
  ask(state: string | null, browser: string, now: number, alsoFor?: Asked['alsoFor'], who: Who | null = null) { this.write(ASKED, [...this.asking(now).slice(-9), { browser, state, at: now, ...(alsoFor ? { alsoFor, who } : {}) } satisfies Asked]); }
  /** It works once. */
  answered(state: string | null) { const all = this.read<Asked[] | Asked>(ASKED), left = (Array.isArray(all) ? all : []).filter((one) => one.state !== null && one.state !== state); this.write(ASKED, left.length ? left : null); }
  /** What each tab was still bringing into the store of the browser when it was closed. This place takes it at once, and the next page brings it in. `who`: whose it is. */
  private words_() { return Object.entries(this.read<Record<string, { who: string; all: unknown[] }>>(WORDS) ?? {}); }
  leaveWords(who: string, tab: string, all: unknown[], /** Tabs that were closed. This one looks after their words now. */ from: string[] = []) {
    const were = this.words_(), others = were.filter(([name]) => name !== tab && !from.includes(name)), left = all.length ? [...others, [tab, { who, all }]] : others;
    if (all.length || others.length < were.length) this.write(WORDS, left.length ? Object.fromEntries(left) : null);
  }
  words<T>(who: string): [tab: string, all: T[]][] { return this.words_().flatMap(([tab, one]): [string, T[]][] => (one.who === who ? [[tab, one.all as T[]]] : [])); }
  /** Notes and questions to Defty that somebody has begun, by thread. Each stays here until they say it, throw it away or sign out by hand (`noting` in deft/notes.ts). */
  notes(who: string): Notes { return some({ ...this.notesIn(this.storage)[who], ...this.notesHere()[who] }); }
  private notesIn(place: Storage | null): Record<string, Notes> { try { return JSON.parse(place?.getItem(NOTES) ?? '{}') as Record<string, Notes>; } catch { return {}; } }
  /** Those that go with this tab: there was no room for them. Only what was typed here is among them, so that nothing old is ever put over what another tab has kept since. An empty one is gone. */
  notesHere(): Record<string, Notes> { return this.here.get(NOTES) as Record<string, Notes> | undefined ?? this.notesIn(this.second); }
  /** `these`: what they are from now on. Null: none of this person stays. */
  keepNotes(who: string, these: Notes | null) {
    const { [who]: old, ...others } = this.notesIn(this.storage), { [who]: mine, ...theirs } = this.notesHere(), late = these && { ...mine, ...these }, now = some({ ...late && old, ...late }), full = <T extends object>(all: T) => (Object.keys(all).length ? all : null);
    const fits = this.put(this.storage, NOTES, full({ ...others, ...full(now) && { [who]: now } })), left = full(fits || !late ? theirs : { ...theirs, [who]: late });
    this.here.delete(NOTES);
    if (!this.put(this.second, NOTES, left)) this.here.set(NOTES, left);
  }
  forgetWords(who: string) { this.keepNotes(who, null); const all = this.words_(), left = all.filter(([, one]) => one.who !== who); if (left.length < all.length) this.write(WORDS, left.length ? Object.fromEntries(left) : null); }
  /** Where somebody was when they went to Deft, by the state they went with. */
  private places(now: number): Record<string, { at: number; place: unknown }> { return Object.fromEntries(Object.entries(this.read<Record<string, { at: number; place: unknown }>>(PLACES) ?? {}).filter(([, one]) => now - one.at < 3_600_000)); }
  leaveAt(state: string, now: number, place: unknown) { this.write(PLACES, { ...this.places(now), [state]: { at: now, place } }); }
  /** Given back once. */
  backAt<T>(state: string, now: number): T | null { const { [state]: mine, ...others } = this.places(now); this.write(PLACES, Object.keys(others).length ? others : null); return (mine?.place as T | undefined) ?? null; }
  /** The person signs out: no page of theirs that is on its way to Deft for a permission brings anything back. It is only known that there was one, to say so. */
  forgetPlaces() { this.write(PLACES, null); const all = this.read<Asked[] | Asked>(ASKED), left = (Array.isArray(all) ? all : []).flatMap(({ state, at, alsoFor, ...one }): Asked[] => (!alsoFor ? [{ ...one, state, at }] : state === null ? [] : [{ browser: '', state, at, alsoFor, over: true }])); this.write(ASKED, left.length ? left : null); }
}
/** 256 random bits, made here and never shown to Deft. */
export const secret = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
