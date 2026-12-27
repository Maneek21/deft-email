/** Email on one's own computer, from the start of the window to its end: a version, a Deft, a server. What a person can ask for meanwhile stands in letters.ts and restore.ts. */
import { appendFileSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { deftsIn } from './data.ts';
import { look } from './deft.ts';
import { copyKey } from './key.ts';
import { away, backup, deft, giveKey, key, login, newest, update, type Desk } from './letters.ts';
import { startsAtLogin } from './login.ts';
import { openInBrowser, servePages, type Pages } from './pages.ts';
import { Ending, inWords, makeHome, remove, Stop, takeLock, waitForLock, write, type Places } from './places.ts';
import { restore } from './restore.ts';
import { microsoftOf } from './server.ts';
import { Locked, Service, Trouble } from './service.ts';
import { Memory, newId, openSettings } from './settings.ts';
import { isReady, isWhole, mend, numberOf, prepare, versionOf, type Version } from './versions.ts';
import { dayOf, QUIT, type Window } from './window.ts';

export type How = { /** The computer starts it: no page opens. */ login?: boolean; /** What to do first. */ first?: string };
type Told = { url?: string | null; wrong?: string | null; /** It waits for an answer in its window. */ asks?: boolean; /** It was started with the computer and nobody can type there. */ windowless?: boolean; /** It finishes what is under way, and then it is gone. */ ending?: boolean };
/** Asks the Email that runs already, until `enough`. Null: it does not answer. */
export async function askRunning(places: Places, what: 'open' | 'stop', enough: () => boolean = () => false): Promise<Told | null> {
  for (let round = 0; round < 25 && !enough(); round++) {
    try {
      const { port, control } = JSON.parse(readFileSync(places.running, 'utf8')) as { port: number; control: string };
      const answer = await fetch(`http://127.0.0.1:${port}/${control}/${what}`, { method: 'POST', signal: AbortSignal.timeout(5000) });
      if (answer.ok) return await answer.json() as Told;
    } catch { /* It may be about to write down where it is. */ }
    await new Promise((done) => setTimeout(done, 200));
  }
  return null;
}
const LETTERS: Record<string, (desk: Desk) => Promise<void>> = { k: key, key, s: login, x: away, r: restore, restore, u: update, update, b: backup, backup, d: deft, deft };
const HOUR = 60 * 60_000;

export class Email {
  readonly #places: Places; readonly #root: string; readonly #window: Window; readonly #how: How; readonly #windowless: boolean;
  #memory!: Memory; #service!: Service; #desk!: Desk; #pages: Pages | null = null; #free: () => void = () => {};
  readonly #stopping = new AbortController();
  /** What is asked for is done one after the other. */
  #work: Promise<unknown> = Promise.resolve(); #starting = false;
  #doing = 'Email is being put together.'; #wrong: string | null = null; #helps = ''; #locked = false;
  #target: Promise<Version> | null = null; #taking: Promise<unknown> = Promise.resolve();
  /** Until when the page about the key is there. Null: it was not there yet. */
  #keyUntil: number | null = null;
  /** What the person wants when Email has ended: it is taken away. */
  after: 'remove' | 'keep-data' | null = null;
  #over!: (code: number) => void; readonly #end = new Promise<number>((done) => { this.#over = done; });

  constructor(root: string, places: Places, window: Window, how: How = {}) { this.#root = root; this.#places = places; this.#window = window; this.#how = how; this.#windowless = how.login === true && process.platform !== 'win32'; }

  #say(text = '') { this.#window.say(text); }
  #note(text: string) { appendFileSync(this.#places.log, `${new Date().toISOString()} ${text}\n`); }
  #queue<T>(work: () => Promise<T>): Promise<T> { const one = this.#work.then(() => { if (this.#ending) throw new Ending(); return work(); }); this.#work = one.catch(() => {}); return one; }
  get #ending() { return this.#stopping.signal.aborted; }

  /** Runs until the window is closed. Gives back 0 when all went well, and null when there is something to read before the window goes. */
  async run(): Promise<number | null> {
    const places = this.#places, { first } = this.#how, { signal } = this.#stopping;
    makeHome(places, this.#root);
    for (const one of ['SIGINT', 'SIGTERM', 'SIGHUP', ...(process.platform === 'win32' ? ['SIGBREAK' as const] : [])] as const) process.on(one, () => void this.quit());
    this.#window.onLine = (line) => { if (QUIT.test(line)) void this.quit(); };
    // Whoever has the lock and does not answer is only just starting, or it has just ended.
    let free = takeLock(places.lock);
    const told = free || first ? null : await askRunning(places, 'open', () => (free ??= takeLock(places.lock)) !== null || this.#ending);
    if (this.#ending) { free?.(); return this.#end; }
    if (!free && !first && !told?.windowless && !told?.ending) return this.#second(told);
    this.#say('\nEmail\n');
    if (told?.windowless) this.#say('Email was started with your computer, without a window. From now on it runs in this one. Closing this window stops Email until the next start of the computer.');
    if (!free && !told?.ending) await askRunning(places, 'stop');
    try { this.#free = free ?? await waitForLock(places.lock, { signal, late: () => this.#say('Email still runs in another window and finishes what it does. This one goes on after that.') }); }
    catch (error) { if (error instanceof Ending) return this.#end; throw error; }
    // Where the one from before could be reached. Whoever answers there now is somebody else.
    rmSync(places.running, { force: true });
    this.#window.onLine = (line) => { if (QUIT.test(line)) void this.quit(); else if (line) void this.#queue(() => this.#command(line)).catch(() => {}); };
    this.#window.onOver = () => { if (this.#wrong !== null) void this.quit(1); };
    void this.#start(first);
    return this.#end;
  }
  /** It runs already: its page is opened, and nothing is started. */
  #second(told: Told | null): number | null {
    // Whoever answers there says where to go. It is never another computer.
    if (told?.url && /^http:\/\/127\.0\.0\.1:\d+(\/[\w/-]*)?$/.test(told.url)) { this.#say(`\nEmail is running already. Open it here: ${told.url}`); openInBrowser(told.url); return 0; }
    if (told?.asks) { this.#say('\nEmail runs in another window, and it waits there for your answer. Go to that window.'); return null; }
    if (!told?.wrong) { this.#say('\nEmail is just starting in another window. It opens its page by itself when it is ready.'); return 0; }
    this.#say(`\nEmail runs in another window, but it cannot go on: ${told.wrong}\nGo to that window. It says what helps.`);
    return null;
  }

  // ── Starting ──────────────────────────────────────────────────
  /** From a folder of files to a server that can be used. What does not work is said, and can be tried again. */
  async #start(first?: string): Promise<void> {
    if (this.#starting) return;
    this.#starting = true; this.#wrong = null; this.#locked = false;
    try {
      await this.#queue(() => this.#open());
      await this.#queue(() => this.#service.settle());
      if (first === 'restore') void this.#queue(() => this.#command(first)).then(() => { if (!this.#memory.now.deft) this.#askForDeft(); }, () => {});
      else if (!this.#memory.now.deft) this.#askForDeft();
      await Promise.all([this.#version(), this.#memory.hasDeft]);
      // Both once more: a change can only be settled when the Deft is known, and meanwhile the person may have fetched another version.
      await this.#queue(async () => { await this.#service.settle(); if (!await this.#askBack(true)) await this.#service.up(await this.#version()); });
      this.#ready(!this.#how.login && !this.#pages!.seen('deft'));
      if (first && first !== 'restore') void this.#queue(() => this.#command(first)).catch(() => {});
    } catch (error) { await this.#failed(error); } finally { this.#starting = false; }
  }
  /** Once, before anything else: nobody else works with the data, and what is remembered is known. */
  async #open(): Promise<void> {
    if (this.#pages) return;
    const places = this.#places, { signal } = this.#stopping;
    let said = false;
    // A window that was killed leaves a server behind. That one may still finish a mail, and ends itself after 20 seconds at the latest.
    const late = () => { if (!said) this.#say('The Email from before is still finishing its work, a mail perhaps. This one goes on when that is done.'); said = true; };
    for (const lock of [places.busy, ...deftsIn(places.data).map((name) => join(places.data, name, '.lock')).filter((path) => existsSync(path))]) (await waitForLock(lock, { signal, late }))();
    const { settings, broken } = await openSettings(places), memory = this.#memory = new Memory(places, settings);
    if (broken) this.#say(`The settings of Email could not be read, so it asks again for your Deft. Your mail is still here. If your backups lay on another disk, type b afterwards and name it once more. The old file is kept here:\n  ${broken}`);
    if (!settings.id) await memory.save({ id: newId() });
    const microsoft = microsoftOf(settings);
    if (microsoft !== settings.microsoft) await memory.save({ microsoft });
    // A key that was being tried when everything ended.
    await remove(places, places.trying);
    this.#service = new Service(places, this.#root, memory, { say: (text) => this.#say(text), note: (text) => this.#note(text), mailbox: () => this.#firstMailbox(), fell: (version, falls) => this.#fell(version, falls) }, signal);
    this.#desk = {
      places, window: this.#window, memory, service: this.#service, signal, version: () => this.#inUse(), use: (version) => { this.#target = Promise.resolve(version); },
      start: () => void this.#start(), ready: (open) => this.#ready(open), leave: (what) => { this.after = what; void this.quit(); },
    };
    this.#pages = await servePages({
      state: () => ({ given: memory.now.deft !== null, doing: this.#doing, url: this.#service.url, wrong: this.#wrong }), deft: (address) => this.#take(address),
      key: { path: places.key, open: () => this.#keyOpen(), copy: async () => { const path = await copyKey(places); await this.#keyDone(); return path; }, done: () => void this.#keyDone() },
      again: (which) => this.#say(`The page about your ${which === 'key' ? 'key' : 'Deft'} was opened a second time with the same address, and that is refused. Type o to open it anew. If you did not open it twice, somebody else on this computer was faster.${which === 'deft' && memory.now.deft ? ` Your Deft is now ${memory.now.deft}. If that is not yours, type d before you sign in.` : ''}`),
      open: () => ({ url: this.#service.url ?? (this.#wrong || memory.now.deft ? null : this.#pages!.link('deft')), wrong: this.#wrong, asks: this.#window.asks, windowless: this.#windowless, ending: this.#ending } satisfies Told),
      stop: () => { this.#say('\nEmail goes on in another window. You can close this one.'); void this.quit(); },
    });
    await write(places.running, JSON.stringify({ port: this.#pages.port, control: this.#pages.control }));
  }
  /** What works with the data is of the version in use. Another one may be fetched already, and may never come into use. */
  async #inUse(): Promise<Version> {
    const { version } = this.#memory.now, now = this.#service.serving?.version ?? (version ? this.#service.version(version) : null);
    return now && isWhole(now) ? now : this.#version();
  }
  /** The one that is to run. One that another version took the place of meanwhile does not count any more. */
  async #version(): Promise<Version> {
    for (;;) {
      if (!this.#target) { const one = this.#target = this.#putTogether(); one.catch(() => { if (this.#target === one) this.#target = null; }); }
      const version = await this.#target, { version: now, replaced } = this.#memory.now;
      if (!now || !replaced.includes(version.stamp)) return version;
      this.#target = null;
    }
  }
  /** The version to run: the one in this folder, or the one in use when that one took its place, or when this one cannot be put together. */
  async #putTogether(): Promise<Version> {
    const { version, replaced } = this.#memory.now, places = this.#places, { signal } = this.#stopping, say = (line: string) => { this.#doing = line; this.#say(line); };
    const mine = versionOf(this.#root, places), now = version ? this.#service.version(version) : null, wanted = now && replaced.includes(mine.stamp) ? now : mine;
    if (isWhole(wanted)) return wanted;
    try {
      if (isReady(wanted) || wanted !== mine) {
        say('A part of Email is gone or damaged. Most often a virus scanner took it. Email is put together again.');
        if (!await mend(wanted, this.#root, places, say, signal)) throw new Trouble('A part of Email is gone or damaged, and the folder you started has another version.', 'Type u to fetch the newest version. Your data stays as it is.');
      } else {
        say(now ? 'This is a new version. It is put together first.' : 'Getting ready for the first time.');
        await prepare(mine, this.#root, places, say, signal);
      }
      return wanted;
    } catch (error) {
      if (this.#ending) throw new Ending();
      if (!now || wanted === now || !(error instanceof Stop) || !isWhole(now)) throw error;
      say(`${error.message}\nUntil then Email goes on with the version you had.`);
      return now;
    }
  }
  /** It does not start. The window stays, and says what helps. */
  async #failed(error: unknown): Promise<void> {
    if (error instanceof Ending || this.#ending) return;
    if (!(error instanceof Stop)) this.#note(String((error as Error).stack ?? error));
    const text = error instanceof Stop ? error.message : inWords(error) ?? `Something went wrong, and it is not your fault. What happened is written here:\n  ${this.#places.log}`;
    // It runs all the same: something beside it did not work, a setting on a full disk perhaps.
    if (this.#service?.serving) { this.#say(`\n${text}`); return this.#ready(false); }
    this.#locked = error instanceof Locked;
    this.#wrong = text;
    this.#helps = error instanceof Trouble ? error.helps : 'Type o to try again. Also u (get the new version) and r (bring a backup back) work now.';
    this.#say(`\n${text}\n${this.#helps}\nType q to stop Email.`);
    if (!this.#window.over && !this.#windowless) return;
    // Nobody can type here. The page asks once a second, and should still hear why.
    if (this.#pages?.seen('deft')) await new Promise((done) => setTimeout(done, 1500));
    void this.quit(1);
  }
  /**
   * A version that ended again and again. The person is asked before it goes back to the one before, and before it runs once more. True: another version runs now.
   * `anew`: this is a new start. Then a no means that it is tried again. Whoever ends Email or closes the window has not answered, and is asked again at the next start.
   */
  async #askBack(anew = false): Promise<boolean> {
    const { fell, version } = this.#memory.now, window = this.#window, service = this.#service;
    if (!fell || (anew && fell !== version)) return false;
    const why = 'This version of Email ended again and again.';
    // The next start with the computer finds the same, and does not run it either.
    const nobody = () => { if (this.#ending) throw new Ending(); throw new Trouble(why, 'Start Email yourself: it asks you then what to do.'); };
    if (this.#windowless) nobody();
    const way = await service.wayBack(), copied = way?.back?.parts.length ? Date.parse(way.copy.replace('version-', '').replace(/T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z$/, 'T$1:$2:$3.$4Z')) : null;
    const answer = !way ? null : copied === null
      ? await window.yes(`${why} Go back to the one before? Everything you have stays as it is.`) && '2'
      : await window.ask(`${why} Best is a newer one. Type 1, and Email fetches the newest: everything you have stays as it is.\nType 2 to go back to the version before. That one cannot read your data as it is now, so it goes on with the copy of ${dayOf(copied)}. Mail that waited to go out is on hold then. What you wrote since that day is not in Email any more, and is kept aside in this folder:\n  ${join(this.#places.before, way.back!.aside)}\nPress Enter to do neither.`);
    if (this.#ending || (way && window.over)) nobody();
    if (way && answer === '2') { await service.goBack(way, 'Email went back to the version before.'); return true; }
    const newer = answer === '1' ? await newest(this.#desk) : null;
    if (newer) { await service.up(newer); return true; }
    if (anew && answer !== '1') { await this.#memory.save({ fell: null }); return false; }
    throw new Trouble(why, way ? 'Type o to try it again, or u to fetch the newest version.' : 'There is no version before it to go back to. Type u to fetch the newest one, or o to try again.');
  }
  /** The server ended, and nobody asked for it. */
  #fell(version: Version, falls: number): void {
    const often = falls > 4;
    // Nobody's mail waits for the answer to a question.
    this.#window.drop();
    if (!often) this.#say('Email stopped by itself. It is started again.');
    this.#queue(async () => {
      if (often) { await this.#service.ran(version); await this.#memory.save({ fell: version.stamp }); if (await this.#askBack()) this.#ready(false); return; }
      await new Promise((done) => setTimeout(done, 1000 * falls));
      if (!this.#service.serving) await this.#service.up(version);
    }).catch((error: unknown) => this.#failed(error));
  }

  // ── Which Deft ────────────────────────────────────────────────
  #askForDeft(): void {
    this.#say('What is the address of your Deft? Type it in the page that opens now, or here in this window.');
    // Somebody may see no page: then the address of it helps.
    setTimeout(() => { if (!this.#pages!.seen('deft') && !this.#memory.now.deft && !this.#ending) this.#say(`If no page opened, open this one yourself:\n  ${this.#pages!.link('deft')}`); }, openInBrowser(this.#pages!.link('deft')) ? 10_000 : 0).unref();
  }
  /** Looks whether Deft is there, and keeps the address. Gives back what is wrong. Of two answers the first one counts. */
  #take(typed: string): Promise<string | null> {
    const one = this.#taking.then(async () => {
      if (this.#memory.now.deft) { this.#say(`Your Deft is ${this.#memory.now.deft}. Type d to change it.`); return null; }
      const found = await look(typed, this.#stopping.signal);
      if (!found.ok) return found.text;
      try { await this.#memory.save({ deft: found.deft, api: found.api === found.deft ? null : found.api }); }
      catch (error) { this.#note((error as Error).message); return `The address could not be kept. ${inWords(error) ?? 'Try again.'}`; }
      this.#say(`Your Deft is ${found.deft}. If that is not your Deft, type d and change it before you sign in.`);
      // Whoever gave it on the page does not go on with a question in the window.
      this.#window.drop();
      return null;
    });
    this.#taking = one.catch(() => {});
    return one;
  }

  // ── The key ───────────────────────────────────────────────────
  #keyOpen(): boolean { return this.#keyUntil !== null && Date.now() < this.#keyUntil && !this.#memory.now.keyShown; }
  #keyDone(): Promise<void> { return this.#memory.now.keyShown ? Promise.resolve() : this.#memory.save({ keyShown: true }).catch((error: Error) => this.#note(error.message)); }
  /** Told once in this window. The next start tells it again, until the person has a copy or goes on without one. */
  #firstMailbox(): void {
    if (this.#memory.now.keyShown || this.#keyUntil !== null || this.#ending) return;
    this.#keyUntil = Date.now() + HOUR;
    this.#say(`\nYour first mailbox is connected. Read this page once, it is about your key:\n  ${this.#pages!.link('key')}`);
    openInBrowser(this.#pages!.link('key'));
  }

  // ── What the window says ──────────────────────────────────────
  #ready(open: boolean): void {
    const { url, serving } = this.#service, { backups } = this.#memory.now, number = serving && numberOf(serving.version.folder);
    if (!url) return;
    this.#wrong = null; this.#locked = false;
    this.#say(`\nOpen Email here: ${url}\n${number ? `This is version ${number}.\n` : ''}`);
    if (open) openInBrowser(url);
    if (backups && !existsSync(backups)) this.#say(`The disk with your backups is not connected. Connect it, and the next backup lies there again:\n  ${backups}\n`);
    this.#menu();
  }
  #menu(): void {
    this.#say('Keep this window open while you use Email. Closing it stops Email, and nothing is lost.\n\nType a letter, then press Enter:');
    for (const line of [`o  open the page               b  backup: make one, see where it lies`, `k  your key: where it lies,    r  bring a backup back`, `   and a copy of it            d  change your Deft`, `u  get the new version         x  take Email away again`, `s  start with the computer: ${startsAtLogin(this.#places) ? 'yes' : 'no '} q  stop Email`]) this.#say(`  ${line}`);
  }
  /** The mail, or the page that comes before it. When nothing runs, it is tried again. */
  #openPage(): void {
    const { url } = this.#service;
    if (!url && this.#wrong !== null) return void this.#start();
    const where = this.#keyOpen() ? this.#pages!.link('key') : url ?? this.#pages!.link('deft');
    if (!openInBrowser(where)) this.#say(`Open this address in your browser:\n  ${where}`);
  }
  async #command(line: string): Promise<void> {
    const word = line.toLowerCase(), letter = LETTERS[word];
    try {
      if (!this.#pages) { if (word === 'o') void this.#start(); else this.#say('First type o to try again.'); }
      else if (word === 'o') {
        // While the Deft is asked for, a backup that could not be finished is tried again.
        if (!this.#memory.now.deft && this.#starting) await this.#service.inPlace();
        this.#openPage();
      }
      else if (this.#locked && LETTERS[word] === key) this.#say(`${this.#wrong}\n${this.#helps}`);
      else if (letter) await letter(this.#desk);
      else if (this.#locked) await giveKey(this.#desk, line);
      else if (!this.#memory.now.deft && line.length > 1) { const wrong = await this.#take(line); if (wrong) this.#say(wrong); }
      else this.#menu();
    } catch (error) {
      if (error instanceof Ending || this.#ending) return;
      if (error instanceof Trouble && !this.#service.serving) {
        // The start is still under way, and goes on when it can. Only the key is needed at once.
        if (this.#starting && !(error instanceof Locked)) return this.#say(`${error.message}\n${error.helps}`);
        return await this.#failed(error);
      }
      if (!(error instanceof Stop)) this.#note(String((error as Error).stack ?? error));
      const words = error instanceof Stop ? error.message : inWords(error) ?? `That did not work. What happened is written here:\n  ${this.#places.log}`;
      // Nothing runs, and nobody has said so yet.
      if (!this.#service.serving && !this.#starting && this.#wrong === null) return this.#failed(new Trouble(words, 'Email does not run now. Type o to start it again.'));
      this.#say(words);
    }
  }

  // ── The end ───────────────────────────────────────────────────
  /** What can be stopped is stopped, what changes data is finished, and only then the next one may begin. */
  async quit(code = 0): Promise<void> {
    if (this.#ending) return;
    this.#say('\nEmail stops. What is on its way out is finished first.');
    this.#stopping.abort();
    this.#window.end();
    await this.#service?.halt();
    for (let last; last !== this.#work;) { last = this.#work; await last; }
    await this.#target?.catch(() => {});
    await this.#taking;
    await this.#service?.halt();
    await this.#memory?.quiet();
    // Whoever has no pages has not had its turn yet: what is written there is of another window.
    if (this.#pages) { this.#pages.close(); rmSync(this.#places.running, { force: true }); }
    this.#free();
    this.#over(code);
  }
}
