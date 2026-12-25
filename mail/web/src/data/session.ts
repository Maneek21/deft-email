/** Who is signed in on this device. The session is a secret, so nothing but this file reads or writes it. */
import type { Who } from './copy.ts';

export type Session = { session: string; until: number; /** How long it lasts from its last use, in milliseconds. */ days?: number; /** Known after the first answer of the server. */ who: Who | null; name: string };
/** After an ended session: whose copy is locked here, and how much of it was never sent. */
export type Locked = { who: Who; name: string; unsent: number };
/** A sign-in that is on its way. `browser` is the secret that only this browser knows. */
export type Asked = { browser: string; state: string | null; at: number; /** Not a sign-in, but one more permission for somebody who is signed in. */ alsoFor?: 'files' | 'events' };

const read = <T>(storage: Storage, key: string): T | null => { try { return JSON.parse(storage.getItem(key) ?? 'null') as T | null; } catch { return null; } };
export const SESSION = 'deft-email:session', LOCKED = 'deft-email:locked', ASKED = 'deft-email:asked', LEAVING = 'deft-email:leaving';

export class Keeper {
  private readonly storage: Storage;
  constructor(storage: Storage) { this.storage = storage; }
  private write(key: string, value: unknown) { try { if (value === null) this.storage.removeItem(key); else this.storage.setItem(key, JSON.stringify(value)); } catch { /* A browser that keeps nothing: signed in until the page is closed. */ } }
  session(now: number): Session | null { const one = read<Session>(this.storage, SESSION); return one && one.until > now ? one : null; }
  keep(session: Session) { this.write(SESSION, session); this.write(LOCKED, null); this.write(ASKED, null); this.write(LEAVING, null); }
  /** The server took it just now, so it lasts its whole time again. */
  longer(now: number) { const one = this.session(now); if (one?.days) this.write(SESSION, { ...one, until: now + one.days }); }
  forget() { this.write(SESSION, null); }
  /** The person signs out by hand, in one of the pages of this browser. */
  leaving() { this.write(LEAVING, true); }
  isLeaving() { return read<boolean>(this.storage, LEAVING) === true; }
  locked() { return read<Locked>(this.storage, LOCKED); }
  lock(one: Locked | null) { this.write(LOCKED, one); }
  asked(now: number) { const one = read<Asked>(this.storage, ASKED); return one && now - one.at < 3_600_000 ? one : null; }
  ask(state: string | null, browser: string, now: number, alsoFor?: Asked['alsoFor']) { this.write(ASKED, { browser, state, at: now, ...(alsoFor ? { alsoFor } : {}) } satisfies Asked); }
  answered() { this.write(ASKED, null); }
}
/** 256 random bits, made here and never shown to Deft. */
export const secret = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
