/** Email on one's own computer, from the start of the window to its end: a version, a Deft, a server, and what a person can ask for meanwhile. */
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { copyBefore, copyDeft, doneWithCopy, findBackups, hasData, putAside, putBack, takeBack } from './data.ts';
import { clean, look } from './deft.ts';
import { startAtLogin, startsAtLogin } from './login.ts';
import { openInBrowser, servePages, type Pages, type State } from './pages.ts';
import { isInside, makeHome, nameOf, readSettings, remove, saveSettings, Stop, takeLock, waitForLock, write, type Places, type Settings } from './places.ts';
import { choosePort, dataOf, NotStarted, serveSurely, task, type Serving } from './server.ts';
import type { Status } from './serve.ts';
import { fetchNewest } from './update.ts';
import { isReady, prepare, tidy, versionOf, type Version } from './versions.ts';
import { inWords, mailFolder, QUIT, typedPath, type Window } from './window.ts';

export type How = { /** The computer starts it: no page opens. */ login?: boolean; /** What to do first. */ first?: string };
const ISSUES = 'https://github.com/Maneek21/deft-email/issues';
/** What is here cannot be opened. The window stays, because a backup can help. */
class Locked extends Stop {}

type Told = { url?: string | null; wrong?: string | null };
/** Asks the Email that runs already. Null: it does not answer. */
export async function askRunning(places: Places, what: 'open' | 'stop'): Promise<Told | null> {
  for (let round = 0; round < 25; round++) {
    try {
      const { port, control } = JSON.parse(readFileSync(places.running, 'utf8')) as { port: number; control: string };
      const answer = await fetch(`http://127.0.0.1:${port}/${control}/${what}`, { method: 'POST', signal: AbortSignal.timeout(5000) });
      if (answer.ok) return await answer.json() as Told;
    } catch { /* It may be about to write down where it is. */ }
    await new Promise((done) => setTimeout(done, 200));
  }
  return null;
}

export class Email {
  readonly #places: Places; readonly #root: string; readonly #window: Window; readonly #how: How;
  #settings: Settings; #pages!: Pages; #free: () => void = () => {};
  #serving: Serving | null = null; #ending = false; #locked = false; #keyTold = false; #up = false; #port = 0;
  readonly #stopping = new AbortController();
  /** What is asked for is done one after the other. */
  #work: Promise<unknown> = Promise.resolve();
  readonly #state: State = { given: false, doing: 'Email is being put together.', url: null, wrong: null, seen: false };
  /** Waits until a Deft is known. */
  #known: (() => void) | null = null; #hasDeft: Promise<void> = Promise.resolve();
  /** What the person wants when Email has ended: it is taken away. */
  after: 'remove' | 'keep-data' | null = null;
  #over!: (code: number) => void; readonly #end = new Promise<number>((done) => { this.#over = done; });

  constructor(root: string, places: Places, window: Window, how: How = {}) { this.#root = root; this.#places = places; this.#window = window; this.#how = how; this.#settings = readSettings(places); }

  #say(text = '') { this.#window.say(text); }
  #note(text: string) { appendFileSync(this.#places.log, `${new Date().toISOString()} ${text}\n`); }
  #saved: Promise<void> = Promise.resolve();
  /** One after the other, each with all that is known by then. */
  #save(change: Partial<Settings>) { this.#settings = { ...this.#settings, ...change }; return this.#saved = this.#saved.catch(() => {}).then(() => saveSettings(this.#places, this.#settings)); }
  #version(stamp: string): Version { return { stamp, folder: join(this.#places.versions, stamp) }; }
  /** The version in use, when it is here. */
  get #current(): Version | null { const { version } = this.#settings, one = version ? this.#version(version) : null; return one && isReady(one) ? one : null; }

  /** Runs until the window is closed. Gives back 0 when all went well. */
  async run(): Promise<number> {
    const places = this.#places, { first, login } = this.#how;
    makeHome(places, this.#root);
    const free = takeLock(places);
    if (!free && !first) return this.#second();
    this.#say('\nEmail\n');
    if (!free) await askRunning(places, 'stop');
    this.#free = free ?? await waitForLock(places);
    // Read once more: whoever had it before may have changed something.
    this.#settings = readSettings(places);
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', ...(process.platform === 'win32' ? ['SIGBREAK' as const] : [])] as const) process.on(signal, () => void this.quit());
    this.#pages = await servePages({
      state: this.#state, keyFile: places.key, deft: (address) => this.#take(address), stop: () => { this.#say('\nEmail goes on in another window. You can close this one.'); void this.quit(); },
      open: () => ({ url: this.#state.url ?? (this.#settings.deft ? null : this.#pages.deft), wrong: this.#state.wrong }), keySeen: () => void this.#save({ keyShown: true }).catch((error: Error) => this.#note(error.message)),
    });
    await write(places.running, JSON.stringify({ port: this.#pages.port, control: this.#pages.control }));
    try {
      const target = this.#target();
      target.catch(() => {});
      this.#window.onLine = (line) => { if (QUIT.test(line)) void this.quit(); else if (line) void this.#queue(() => this.#command(line)); };
      if (!this.#settings.deft && first !== 'restore') this.#askForDeft();
      // `restore` brings the address of the Deft along.
      if (first === 'restore') { await target; await this.#restore(); if (!this.#settings.deft) this.#askForDeft(); }
      const [version] = await Promise.all([target, this.#hasDeft]);
      if (this.#ending) return await this.#end;
      const up = await this.#queue(() => this.#bringUp(version)).then(() => true, (error: unknown) => { if (!(error instanceof Locked)) throw error; this.#locked = true; this.#state.wrong = error.message; this.#say(`\n${error.message}\nIf you have a backup, you can type r to bring it back.`); return false; });
      if (up) this.#ready(!login && !this.#state.seen);
      if (first && first !== 'restore') await this.#queue(() => this.#command(first));
    } catch (error) {
      if (this.#ending) return this.#end;
      this.#state.wrong = error instanceof Stop ? error.message : 'Email did not start. The window of Email says more.';
      // The page asks once a second, and should still hear why.
      if (this.#state.seen) await new Promise((done) => setTimeout(done, 1500));
      await this.#close();
      throw error;
    }
    return this.#end;
  }

  /** It runs already: its page is opened, and nothing is started. */
  async #second(): Promise<number> {
    const there = await askRunning(this.#places, 'open');
    if (there?.url) { this.#say(`\nEmail is running already. Open it here: ${there.url}`); openInBrowser(there.url); }
    else this.#say(there?.wrong ? `\nEmail runs in another window, but it cannot go on: ${there.wrong}` : '\nEmail is just starting in another window. It opens its page by itself when it is ready.');
    return 0;
  }

  /** The version to run: the one in this folder, or the one in use when that one is newer or this one cannot be put together. */
  async #target(): Promise<Version> {
    const mine = versionOf(this.#root, this.#places), now = this.#current;
    if (isReady(mine)) return mine;
    this.#say(now ? 'This is a new version. It is put together first.' : 'Getting ready for the first time.');
    try { await prepare(mine, this.#root, this.#places, (line) => { this.#state.doing = line; this.#say(line); }, this.#stopping.signal); return mine; }
    catch (error) {
      if (!now || !(error instanceof Stop)) throw error;
      this.#say(`${error.message}\nUntil then Email goes on with the version you had.`);
      return now;
    }
  }

  // ── Which Deft ────────────────────────────────────────────────
  #askForDeft() {
    this.#hasDeft = new Promise((done) => { this.#known = done; });
    this.#say('What is the address of your Deft? Type it in the page that opens now, or here in this window.');
    // Somebody may see no page: then the address of it helps.
    setTimeout(() => { if (!this.#state.seen && !this.#settings.deft && !this.#ending) this.#say(`If no page opened, open this one yourself:\n  ${this.#pages.deft}`); }, openInBrowser(this.#pages.deft) ? 10_000 : 0).unref();
  }
  /** Looks whether Deft is there, and keeps the address. Gives back what is wrong. */
  async #take(typed: string): Promise<string | null> {
    if (this.#settings.deft) { this.#state.given = true; return null; }
    const found = await look(typed);
    if (!found.ok) return found.text;
    await this.#save({ deft: found.deft, api: found.api === found.deft ? null : found.api });
    this.#state.given = true;
    this.#say(`Your Deft is ${found.deft}.`);
    this.#known?.();
    return null;
  }

  // ── Starting ──────────────────────────────────────────────────
  async #serve(version: Version): Promise<Serving> {
    for (let round = 0; ; round++) {
      try {
        const serving = await serveSurely(this.#places, version, this.#settings, this.#port, () => this.#firstMailbox());
        void serving.ended.then(() => this.#fell(serving));
        return serving;
      } catch (error) {
        // Between the look and the start somebody else took it: another person on this computer, say.
        if (!(error instanceof NotStarted) || error.kind !== 'port' || round === 4) throw error;
        await this.#save({ port: this.#port = await choosePort(null) });
      }
    }
  }
  /** Starts a version, and goes back to the one before when it does not start. */
  async #bringUp(version: Version): Promise<void> {
    if (this.#ending) return;
    const { port } = this.#settings, before = this.#current;
    if (hasData(this.#places) && !existsSync(this.#places.key)) throw new Locked(`The key that opens your mail is missing. It should lie here:\n  ${this.#places.key}\nPut your copy of it there under this name, then start Email again.`);
    this.#port = await choosePort(port);
    if (port && port !== this.#port) this.#say(`Another program uses the door Email had (${port}), so Email has another address from now on. In the browser you sign in once more.`);
    await this.#save({ port: this.#port });
    if (before && before.stamp !== version.stamp) return this.#change(before, version);
    try { this.#serving = await this.#serve(version); } catch (error) { throw this.#explain(error); }
    await this.#save({ version: version.stamp, replaced: this.#settings.replaced.filter((one) => one !== version.stamp) });
  }
  #explain(error: unknown): unknown {
    if (!(error instanceof NotStarted)) return error;
    this.#note(`did not start: ${error.message}`);
    if (error.kind === 'key') return new Locked(`This key does not open your mail:\n  ${this.#places.key}\nPut your copy of the right key there under this name, then start Email again. If it is the right key, the data is damaged.`);
    if (error.kind === 'newer') return new Stop('Your mail was last opened by a newer version of Email. Start that one again, or fetch the newest one.');
    if (error.kind === 'held') return new Stop('Another program holds the files of Email, most often a virus scanner or a backup program. Wait a minute, then start Email again.');
    return new Stop(`Email did not start: ${error.message}\nStart it once more. If that does not help, look at ${ISSUES} and send this file along:\n  ${this.#places.log}`);
  }
  /** From one version to another. The server is stopped, and the data is copied before the new one touches it. */
  async #change(from: Version, to: Version): Promise<void> {
    let copy: string | null, next = to;
    try { copy = await copyBefore(this.#places); }
    catch (error) {
      this.#note(`the data could not be copied: ${(error as Error).message}`);
      this.#say('Your data could not be copied, so the new version is not used yet, and Email goes on with the one you had. Is the disk full?');
      this.#serving = await this.#serve(from).catch((why: unknown) => { throw this.#explain(why); });
      return;
    }
    try { this.#serving = await this.#serve(to); }
    catch (error) {
      if (!(error instanceof NotStarted)) throw error;
      this.#note(`the new version did not start: ${error.message}`);
      next = from;
      this.#serving = await this.#goBack(from, copy);
    } finally { await doneWithCopy(this.#places); }
    // Whichever of the two is not in use is never started again by itself.
    const other = next === to ? from : to;
    await this.#save({ version: next.stamp, replaced: [...this.#settings.replaced.filter((one) => one !== next.stamp && one !== other.stamp), other.stamp] });
    await tidy(this.#places, [from.stamp, to.stamp]);
    this.#say(next === to ? 'The new version is in use. The one before and a copy of your data are kept for a while.' : 'The new version did not start, so Email went back to the one before. Nothing is lost.');
  }
  async #goBack(from: Version, copy: string | null): Promise<Serving> {
    // Mostly the data is as it was. What happened in it since then stays.
    try { return await this.#serve(from); }
    catch (error) {
      if (!(error instanceof NotStarted) || error.kind !== 'newer' || !copy) throw this.#explain(error);
      const name = nameOf(this.#settings.deft!), data = dataOf(this.#places, this.#settings.deft!), workspace = 'workspace.db';
      // The new version may have sent something before it ended. Then the copy is handled like any backup: nothing that waited in it goes out by itself.
      const same = await task<boolean>(this.#places, from, 'went', this.#places.key, join(copy, name, workspace), join(data, workspace)).catch(() => false);
      await putBack(this.#places, name, copy);
      if (!same) { await task(this.#places, from, 'restore', data, this.#places.key, join(copy, name, workspace)); this.#say('Mail that waited to go out is on hold now. Look at it in Email.'); }
      return this.#serve(from).catch((again: unknown) => { throw this.#explain(again); });
    }
  }
  #falls: number[] = [];
  /** The server ended, and nobody asked for it. */
  #fell(serving: Serving) {
    if (this.#serving !== serving) return;
    this.#serving = null;
    this.#falls = [...this.#falls.filter((at) => Date.now() - at < 600_000), Date.now()];
    this.#say(this.#falls.length > 4 ? `Email stops again and again. Close this window and start it anew. If that does not help, look at ${ISSUES} and send this file along:\n  ${this.#places.log}` : 'Email stopped by itself. It is started again.');
    if (this.#falls.length > 4) return;
    void this.#queue(async () => { await new Promise((done) => setTimeout(done, 1000 * this.#falls.length)); await this.#bringUp(serving.version); }).catch((error: unknown) => this.#say((error as Error).message));
  }
  async #halt(): Promise<void> { const one = this.#serving; this.#serving = null; this.#state.url = null; await one?.stop(); }
  /** Something that needs the files for itself. Afterwards the server runs, whatever happened. */
  async #alone(work: (version: Version) => Promise<void>): Promise<void> {
    const version = this.#serving?.version ?? this.#current ?? versionOf(this.#root, this.#places), on = this.#serving !== null || this.#locked;
    await this.#halt();
    try { await work(version); } finally { if (on) { await this.#bringUp(version); this.#locked = false; this.#state.wrong = null; this.#state.url = this.#serving?.url ?? null; } }
  }

  // ── What the window says ──────────────────────────────────────
  #ready(open: boolean) {
    const { url } = this.#serving!;
    this.#state.url = url;
    this.#up = true;
    this.#say(`\nOpen Email here: ${url}\n`);
    if (open) openInBrowser(url);
    if (this.#settings.backups && !existsSync(this.#settings.backups)) this.#say(`The disk with your backups is not connected. Connect it, and the next backup lies there again:\n  ${this.#settings.backups}\n`);
    this.#menu();
  }
  #menu() {
    this.#say('Keep this window open while you use Email. Closing it stops Email, and nothing is lost.\n\nType a letter, then press Enter:');
    for (const line of [`o  open the page               b  backup: make one, see where it lies`, `k  where your key lies         r  bring a backup back`, `u  get the new version         d  change your Deft`, `s  start with the computer: ${startsAtLogin(this.#places) ? 'yes' : 'no '} x  take Email away again`, `q  stop Email`]) this.#say(`  ${line}`);
  }
  #firstMailbox() {
    // Told once in this window. That it was seen is kept when the page was really shown.
    if (this.#settings.keyShown || this.#keyTold || this.#ending) return;
    this.#keyTold = true;
    this.#say(`\nYour first mailbox is connected. Read this page once, it is about your key:\n  ${this.#pages.key}`);
    openInBrowser(this.#pages.key);
  }
  #queue<T>(work: () => Promise<T>): Promise<T> { const one = this.#work.then(work); this.#work = one.catch(() => {}); return one; }
  async #command(line: string): Promise<void> {
    if (this.#ending) return;
    try {
      if (!this.#settings.deft && line.length > 1 && line !== 'restore') { const wrong = await this.#take(line); if (wrong) this.#say(wrong); return; }
      if (/^k(ey)?$/i.test(line)) return this.#say(keyWords(this.#places));
      if (/^s$/i.test(line)) return await this.#login();
      if (/^x$/i.test(line)) return await this.#away();
      if (/^(r|restore)$/i.test(line)) { await this.#restore(); return; }
      if (!this.#serving) return this.#say(this.#up ? 'Email is not running right now. Close this window and start it again.' : this.#settings.deft ? 'Email is still being put together. Try that again when its address stands here.' : 'First Email needs the address of your Deft.');
      if (/^o$/i.test(line)) openInBrowser(this.#serving.url);
      else if (/^(b|backup)$/i.test(line)) await this.#backup();
      else if (/^(u|update)$/i.test(line)) await this.#update();
      else if (/^(d|deft)$/i.test(line)) await this.#otherDeft();
      else this.#menu();
    } catch (error) {
      if (!(error instanceof Stop)) { this.#note(`${String((error as Error).stack ?? error)}`); this.#say(`That did not work. What happened is written here:\n  ${this.#places.log}`); } else this.#say(error.message);
    }
  }

  async #login(): Promise<void> {
    const on = await this.#window.yes(`Should Email start with your computer? ${startsAtLogin(this.#places) ? 'It does now.' : 'It does not now.'}`);
    startAtLogin(this.#places, on);
    this.#say(on ? 'Email starts by itself from now on, when you sign in to this computer.' : 'Email starts only when you start it.');
  }
  async #away(): Promise<void> {
    const what = await this.#window.ask('Take Email away from this computer? Type 1 to remove everything, or 2 to remove the program and keep your data. Press Enter to leave it.');
    if (what !== '1' && what !== '2') return this.#say('Nothing was removed.');
    this.after = what === '1' ? 'remove' : 'keep-data';
    void this.quit();
  }
  async #update(): Promise<void> {
    this.#say('Looking for a new version at github.com/Maneek21/deft-email.');
    const { root, version } = await fetchNewest(this.#places);
    try {
      if (version.stamp === this.#serving!.version.stamp) return this.#say('You have the newest version.');
      await prepare(version, root, this.#places, (line) => this.#say(line), this.#stopping.signal);
    } finally { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
    await this.#halt();
    await this.#bringUp(version);
    this.#ready(false);
  }

  // ── Backup ────────────────────────────────────────────────────
  #standing({ backup }: Status) {
    this.#say(`\nBackups are made every five minutes while Email runs.\nThey lie here:\n  ${backup.to}\nThe newest: ${inWords(backup.lastAt)}${backup.problem ? `\nLook at this: ${backup.problem}` : ''}`);
  }
  async #backup(): Promise<void> {
    this.#standing(await this.#serving!.backup());
    this.#say('Your key is not in the backup. Keep a copy of it in another place: type k to see where it lies.');
    const typed = await this.#window.ask('To keep the backups on another disk, connect it and type its folder, for example ' + (process.platform === 'win32' ? 'E:\\' : process.platform === 'darwin' ? '/Volumes/My disk' : '/media/my disk') + '. To leave them where they are, press Enter.');
    if (!typed) return;
    const chosen = typedPath(typed);
    if (!existsSync(chosen) || !statSync(chosen).isDirectory()) throw new Stop(`There is no folder ${chosen}. Is the disk connected? Nothing was changed.`);
    if (isInside(this.#places.data, chosen)) throw new Stop('That is where your mail itself lies. Choose a folder on another disk.');
    const folder = mailFolder(chosen);
    try { mkdirSync(join(folder, nameOf(this.#settings.deft!)), { recursive: true }); } catch { throw new Stop(`Email may not write to ${chosen}. Choose another folder. Nothing was changed.`); }
    await this.#alone(() => this.#save({ backups: folder }));
    this.#standing(await this.#serving!.backup());
  }
  async #restore(): Promise<void> {
    const version = this.#serving?.version ?? this.#current ?? versionOf(this.#root, this.#places), window = this.#window;
    if (!isReady(version)) throw new Stop('Email is still being put together. Type r again in a few minutes.');
    const typed = await window.ask('Bringing back a backup. Connect the disk with it, then type its folder, or pull the folder into this window. Press Enter to leave it.');
    if (!typed) return;
    const [newest] = findBackups(typedPath(typed));
    if (!newest) throw new Stop(`There is no backup in ${typedPath(typed)}. The name of a backup begins with email- and ends with .backup. Nothing was changed.`);
    if (!await window.yes(`The newest backup there is of ${inWords(newest.at)}. Bring it back? ${hasData(this.#places) ? 'What you have here now is put aside and kept.' : ''}`)) return this.#say('Nothing was changed.');
    // The key that is here may be the right one. On a new computer it is not.
    const about = (key: string) => task<string[]>(this.#places, version, 'about', key, newest.file);
    let key: string | null = null, defts = existsSync(this.#places.key) ? await about(this.#places.key).catch(() => null) : null;
    if (!defts) {
      const given = await window.ask('Where is your copy of the key? Type its place, or pull the file (deft-email-key.txt) into this window.');
      key = given ? typedPath(given) : null;
      if (!key || !existsSync(key) || !statSync(key).isFile()) throw new Stop('Without the key the backup cannot be opened. Nothing was changed.');
      defts = await about(key).catch(() => null);
      if (!defts) throw new Stop('This key does not open this backup. Look for the right one, or for another backup. Nothing was changed.');
    }
    const deft = clean(defts[0] ?? '');
    if (!deft) throw new Stop('Nobody ever signed in to the Email of this backup, so there is nothing in it. Nothing was changed.');
    const bring = async () => { await task(this.#places, version, 'restore', dataOf(this.#places, deft), this.#places.key, newest.file).catch(() => { throw new Stop('This backup is damaged. Try another one: type r, and pull the file of an older one into this window. What you have here is as it was.'); }); };
    await this.#alone(async () => {
      if (key) {
        // Read first: it may lie in the very place that is put aside now.
        const words = readFileSync(key), aside = await putAside(this.#places);
        try { await write(this.#places.key, words); await bring(); } catch (error) { await takeBack(this.#places, aside); throw error; }
        if (existsSync(join(aside, 'data'))) this.#say(`What was here is kept in this folder:\n  ${aside}`);
      } else await bring();
      if (deft !== this.#settings.deft) await this.#save({ deft, api: null });
    });
    this.#say(`Your mail is back as it was on ${inWords(newest.at)}, for ${deft}. Sign in again. Mail that was waiting to go out has not been sent: Email shows it to you, and you decide.`);
    this.#state.given = true;
    this.#known?.();
  }

  // ── Another Deft ──────────────────────────────────────────────
  async #otherDeft(): Promise<void> {
    const old = this.#settings.deft!, window = this.#window;
    const typed = await window.ask(`Your Deft is ${old}. Everything here belongs to it: your mailboxes, drafts, snoozes and notes. If you go to another Deft you begin anew there, and what you have here is kept. It comes back when you change back.\nType the address of the other Deft, or press Enter to leave it.`);
    if (!typed) return;
    const found = await look(typed);
    if (!found.ok) throw new Stop(`${found.text} Nothing was changed.`);
    if (found.deft === old) return this.#say('That is the Deft you have.');
    const there = existsSync(join(dataOf(this.#places, found.deft), 'workspace.db'));
    const moved = !there && await window.yes(`Is ${found.deft} the same Deft as before, only with a new address? Then everything stays, and you only sign in again.`);
    if (!moved && !await window.yes(`Go to ${found.deft}${there ? ', with what you had there before' : ' and begin anew there'}? What you have now is kept on this computer.`)) return this.#say('Nothing was changed.');
    const next = { deft: found.deft, api: found.api === found.deft ? null : found.api };
    await this.#alone(async (version) => {
      if (!moved) return this.#save(next);
      // A copy is changed, and only when that is done it counts.
      const from = dataOf(this.#places, old), to = dataOf(this.#places, found.deft);
      await copyDeft(from, to);
      try { await task(this.#places, version, 'moved', to, this.#places.key, old, found.deft); } catch (error) { await remove(to); throw error; }
      await this.#save(next);
      await remove(from);
    });
    this.#say(`Your Deft is ${found.deft} now. Open Email and sign in: ${this.#serving!.url}`);
  }
  // ── The end ───────────────────────────────────────────────────
  async #close(): Promise<void> {
    this.#ending = true;
    this.#stopping.abort();
    await this.#halt();
    this.#pages?.close();
    rmSync(this.#places.running, { force: true });
    this.#free();
  }
  async quit(): Promise<void> {
    if (this.#ending) return;
    this.#say('\nEmail stops. What is on its way out is finished first.');
    await this.#close();
    this.#over(0);
  }
}

export const keyWords = (places: Places) => (existsSync(places.key)
  ? `Your key lies here:\n  ${places.key}\nIt opens everything Email keeps on this computer, and every backup. Keep a copy of this file in another place, for example on a USB stick or in your password manager, and never beside the backup. Show it to nobody.`
  : `There is no key yet. Email makes it when it is started for the first time, and puts it here:\n  ${places.key}`);
