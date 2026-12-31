/** A made-up browser for tests without one: several tabs over one store, a clock, tabs that die, and answers that get lost on their way. */
import { IDBFactory } from 'fake-indexeddb';
import { vi } from 'vitest';
import type { Copy } from '../copy.ts';
import { Mail, type Say } from '../mail.ts';
import type { Query } from '../rows.ts';
import { SESSION } from '../session.ts';
import type { Tabs } from '../tabs.ts';
import type { Waiting } from '../waiting.ts';
import { StandIn, type Options } from './server.ts';

const DAY = 86_400_000;
const LISTS: Query[] = [{ where: 'inbox', group: 'needs' }, { where: 'inbox', group: 'rest' }];
export const until = (what: () => unknown, timeout = 3000) => vi.waitFor(async () => { if (!await what()) throw new Error(`not yet: ${what}`); }, { timeout, interval: 2 });
export const settle = (ms = 40) => new Promise((go) => setTimeout(go, ms));
type Inside = { life: number; visit: number; name: string; stream: { stop: () => void } | null; copy: Copy | null };
export const inside = (mail: Mail) => mail as unknown as Inside;
export type Tab = { mail: Mail; said: Say[]; words: Set<string> };

export class Browser {
  clock = new Date(2026, 11, 8, 10, 24).getTime();
  readonly server: StandIn;
  indexedDB: IDBFactory | null = new IDBFactory();
  readonly kept = new Map<string, string>();
  readonly tabs: Tab[] = [];
  /** This browser can not say which tabs are open. */
  mute = false;
  constructor(options: Options = {}) { this.server = new StandIn({ now: () => this.clock, ...options }); }

  /** The same place for every tab. A change in one is told to the others, as a browser does it. */
  private storage(self: () => Mail | undefined): Storage {
    const tell = (key: string) => { if (key === SESSION) for (const { mail } of this.tabs) if (mail !== self()) queueMicrotask(() => mail.outElsewhere()); };
    return { getItem: (key: string) => this.kept.get(key) ?? null, setItem: (key: string, value: string) => { if (this.kept.get(key) === value) return; this.kept.set(key, value); tell(key); }, removeItem: (key: string) => { if (this.kept.delete(key)) tell(key); } } as unknown as Storage;
  }
  /** A tab that is open but has not begun. */
  page(more: Partial<Mail['world']> = {}): Tab {
    const words = new Set<string>(), tabs: Tabs = { hold: (one) => { words.add(one); return () => { words.delete(one); }; }, held: async () => this.tabs.flatMap((one) => [...one.words]) };
    let mail: Mail | undefined;
    mail = new Mail({ fetch: (...args) => this.server.fetch(...args), storage: this.storage(() => mail), indexedDB: this.indexedDB, now: () => this.clock, online: () => true, hurry: true, tabs: this.mute ? null : tabs, ...more });
    const tab: Tab = { mail, said: [], words };
    mail.onSay = (one) => tab.said.push(one);
    this.tabs.push(tab);
    return tab;
  }
  signedIn() { if (!this.kept.has(SESSION)) this.kept.set(SESSION, JSON.stringify({ session: 'stand-in', until: this.clock + 90 * DAY, who: null, name: '' })); }
  async open(more: Partial<Mail['world']> = {}): Promise<Tab> {
    this.signedIn();
    const tab = this.page(more);
    void tab.mail.enter();
    await until(() => tab.mail.phase === 'in' && tab.mail.me);
    tab.mail.look(LISTS);
    if (!this.server.offline) await until(() => LISTS.every((q) => tab.mail.book.list(q).read));
    return tab;
  }
  /** Closed, or killed in the middle of something: it does nothing any more. */
  kill(tab: Tab): void { const one = inside(tab.mail); one.life++; one.visit++; const drafts = tab.mail.drafts as unknown as { life: number; again?: ReturnType<typeof setTimeout> }; drafts.life++; clearTimeout(drafts.again); tab.mail.uploads.clear(); one.stream?.stop(); tab.mail.phase = 'signed-out'; tab.words.clear(); this.tabs.splice(this.tabs.indexOf(tab), 1); }
  /** From now on it can be cut off: `cut` kills it, and what it has not written to the end in the store is not there. */
  cuts(tab: Tab): { cut: () => void } {
    const { db } = inside(tab.mail).copy as unknown as { db: IDBDatabase }, real = db.transaction.bind(db), all = new Set<IDBTransaction>();
    db.transaction = ((...given: Parameters<typeof real>) => { const run = real(...given); all.add(run); for (const end of ['complete', 'abort']) run.addEventListener(end, () => all.delete(run)); return run; }) as typeof real;
    return { cut: () => { db.transaction = () => { throw new DOMException('gone', 'InvalidStateError'); }; for (const run of all) try { run.abort(); } catch { /* It is over already. */ } this.kill(tab); } };
  }
  async reload(tab: Tab): Promise<Tab> { await settle(); this.kill(tab); return this.open(); }
  close(): void { for (const one of [...this.tabs]) this.kill(one); }

  async offline(on = true): Promise<void> { this.server.turn('offline', on); await until(() => this.tabs.every(({ mail }) => mail.line.up === !on || mail.phase !== 'in')); }
  asked(what: RegExp) { return this.server.heard.filter((one) => what.test(one.line)); }
  /** The server does it, and nobody hears of it: the next `times` answers to this are lost. `mute`: its events are, too. */
  lose(what: RegExp, times = 1): { readonly lost: number } {
    const real = this.server.fetch, count = { lost: 0 };
    this.server.fetch = async (url, init) => { const answer = await real(url, init); if (count.lost < times && what.test(`${init?.method ?? 'GET'} ${String(url)}`)) { count.lost++; throw new TypeError('the answer was lost'); } return answer; };
    return count;
  }
  /** Answers to this are made at once and come when `go` is called. */
  hold(what: RegExp): { go: () => void; readonly held: number } {
    const real = this.server.fetch, one = { held: 0, go: () => {} }, wait = new Promise<void>((done) => { one.go = () => { this.server.fetch = real; done(); }; });
    this.server.fetch = async (url, init) => { const answer = await real(url, init); if (what.test(`${init?.method ?? 'GET'} ${String(url)}`)) { one.held++; await wait; } return answer; };
    return one;
  }
  /** What lies in the store, as the next tab would find it. */
  async store(tab: Tab) { return (await inside(tab.mail).copy!.written())!; }
  async waits(tab: Tab): Promise<Waiting[]> { return (await inside(tab.mail).copy!.in(['waiting'], 'readonly', (store) => new Promise<Waiting[]>((done) => { const ask = store('waiting').getAll(); ask.onsuccess = () => done(ask.result as Waiting[]); })))!; }
}
export const FELIX = { name: 'Felix Brandt', email: 'felix@northgatecycles.example' };
export const write = ({ mail }: Tab, more = {}) => mail.drafts.write(null, { mode: 'new', mailbox: 'ines', from: 'ines@saltmarsh.example', thread: null, answers: null, to: [FELIX], cc: [], bcc: [], subject: 'Plan', html: '<div>Here it is.</div>', files: [], signature: true, quote: true, ...more });
export const file = (name: string, size = 2000, type = 'application/pdf') => new File([new Uint8Array(size)], name, { type });
/** The words of all drafts with this subject. */
export const texts = ({ mail }: Tab, subject = 'Plan') => mail.drafts.list().filter((one) => one.body.subject === subject).map((one) => (one.body.html ?? '').replace(/<[^>]+>/g, '')).sort();
