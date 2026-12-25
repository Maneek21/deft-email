/** Who is signed in on this device. The session is a secret, so nothing but this file reads or writes it. */
import type { Who } from './copy.ts';

export type Session = { session: string; until: number; /** How long it lasts from its last use, in milliseconds. */ days?: number; /** Known after the first answer of the server. */ who: Who | null; name: string };
/** After an ended session: whose copy is locked here, and how much of it was never sent. */
export type Locked = { who: Who; name: string; unsent: number };
/** A sign-in that is on its way. `browser` is the secret that only this browser knows. */
export type Asked = { browser: string; state: string | null; at: number; /** Not a sign-in, but one more permission for somebody who is signed in. */ alsoFor?: 'files' | 'events' };

const read = <T>(storage: Storage, key: string): T | null => { try { return JSON.parse(storage.getItem(key) ?? 'null') as T | null; } catch { return null; } };
export const SESSION = 'deft-email:session', LOCKED = 'deft-email:locked', ASKED = 'deft-email:asked', LEAVING = 'deft-email:leaving', PLACES = 'deft-email:places';

export class Keeper {
  private readonly storage: Storage;
  constructor(storage: Storage) { this.storage = storage; }
  private write(key: string, value: unknown) { try { if (value === null) this.storage.removeItem(key); else this.storage.setItem(key, JSON.stringify(value)); } catch { /* A browser that keeps nothing: signed in until the page is closed. */ } }
  session(now: number): Session | null { const one = read<Session>(this.storage, SESSION); return one && one.until > now ? one : null; }
  /** `state`: the sign-in it came from. Those that other pages are on their way with stay. */
  keep(session: Session, state: string | null = null) { this.write(SESSION, session); this.write(LOCKED, null); this.answered(state); this.write(LEAVING, null); }
  /** The server took it just now, so it lasts its whole time again. */
  longer(now: number) { const one = this.session(now); if (one?.days) this.write(SESSION, { ...one, until: now + one.days }); }
  forget() { this.write(SESSION, null); }
  /** The person signs out by hand, in one of the pages of this browser. */
  leaving() { this.write(LEAVING, true); }
  isLeaving() { return read<boolean>(this.storage, LEAVING) === true; }
  locked() { return read<Locked>(this.storage, LOCKED); }
  lock(one: Locked | null) { this.write(LOCKED, one); }
  /** The sign-ins that are on their way. Two pages can each be on theirs. */
  private asking(now: number): Asked[] { const all = read<Asked[] | Asked>(this.storage, ASKED); return (Array.isArray(all) ? all : all ? [all] : []).filter((one) => now - one.at < 3_600_000); }
  /** The one that this state belongs to. */
  asked(now: number, state: string): Asked | null { return this.asking(now).find((one) => one.state === null || one.state === state) ?? null; }
  ask(state: string | null, browser: string, now: number, alsoFor?: Asked['alsoFor']) { this.write(ASKED, [...this.asking(now).slice(-9), { browser, state, at: now, ...(alsoFor ? { alsoFor } : {}) } satisfies Asked]); }
  /** It works once. */
  answered(state: string | null) { const all = read<Asked[] | Asked>(this.storage, ASKED), left = (Array.isArray(all) ? all : []).filter((one) => one.state !== null && one.state !== state); this.write(ASKED, left.length ? left : null); }
  /** Where somebody was when they went to Deft, by the state they went with. */
  private places(now: number): Record<string, { at: number; place: unknown }> { return Object.fromEntries(Object.entries(read<Record<string, { at: number; place: unknown }>>(this.storage, PLACES) ?? {}).filter(([, one]) => now - one.at < 3_600_000)); }
  leaveAt(state: string, now: number, place: unknown) { this.write(PLACES, { ...this.places(now), [state]: { at: now, place } }); }
  /** Given back once. */
  backAt<T>(state: string, now: number): T | null { const { [state]: mine, ...others } = this.places(now); this.write(PLACES, Object.keys(others).length ? others : null); return (mine?.place as T | undefined) ?? null; }
  /** The person signs out: no page of theirs that is on its way to Deft for a permission brings anything back. */
  forgetPlaces() { this.write(PLACES, null); const all = read<Asked[] | Asked>(this.storage, ASKED), left = (Array.isArray(all) ? all : []).filter((one) => !one.alsoFor); this.write(ASKED, left.length ? left : null); }
}
/** 256 random bits, made here and never shown to Deft. */
export const secret = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
