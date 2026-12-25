/** The server behind the window: which version runs, with which data and at which address, and every change of these. One thing after the other: the window sees to that. */
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { bringIn, build, changeIsOver, clearNext, Gone, isOpen, Lost, noteChange, readChange, swapOver, takeBack, Unknown, type Change, type Swap } from './change.ts';
import { copyBefore, copyDeft, dataToTry, deftsIn, foldersIn, hasData, holdsData, holdsNothing, tidyCopies } from './data.ts';
import { isKey, keyAside } from './key.ts';
import { Ending, inWords, isHeld, move, nameOf, remove, stampOf, Stop, write, type Places } from './places.ts';
import { addressOf, chooseDoor, NotStarted, serve, task, type Serving } from './server.ts';
import type { Memory } from './settings.ts';
import { isWhole, mend, stampIn, tidy, type Version } from './versions.ts';

/** Email cannot start. `helps`: what the person can do about it in the window. */
export class Trouble extends Stop { readonly helps: string; constructor(text: string, helps: string) { super(text); this.helps = helps; } }
/** What is here cannot be opened without its key. */
export class Locked extends Trouble {}
const ISSUES = 'https://github.com/Maneek21/deft-email/issues';

type Hears = {
  say(text: string): void; note(text: string): void;
  /** There is a mailbox. It can be said more than once. */
  mailbox(): void;
  /** The server ended, and nobody asked for it. `falls`: how often that was in the last ten minutes. */
  fell(version: Version, falls: number): void;
};
type NewVersion = Change & { is: 'version' };
type Restored = Change & { is: 'restore' };
type Moved = Change & { is: 'moved' };
/** The folder for what the version before cannot read. */
const asideNow = () => `not-used-${stampOf(Date.now())}`;
/** Where the newer writing lies when the data is from the copy that another version was to have. */
const keptBy = (left: Change | null): string | undefined => (left?.is !== 'version' ? undefined : left.back?.built && left.back.parts.length ? left.back.aside : left.kept);

export class Service {
  readonly #places: Places; readonly #root: string; readonly #memory: Memory; readonly #hears: Hears; readonly #signal: AbortSignal;
  /** The one that was begun, and the same when it can be used. */
  #begun: Serving | null = null; #serving: Serving | null = null; #falls: number[] = [];
  /** The backup or the new address of a Deft that came to its end last, by the name under which it puts things aside. */
  #did = '';
  constructor(places: Places, root: string, memory: Memory, hears: Hears, signal: AbortSignal) { this.#places = places; this.#root = root; this.#memory = memory; this.#hears = hears; this.#signal = signal; }

  get serving(): Serving | null { return this.#serving; }
  /** The one place for the address that is handed out: it is there while a server can be used, and at no other time. */
  get url(): string | null { return this.#serving?.url ?? null; }
  version(stamp: string): Version { return { stamp, folder: join(this.#places.versions, stamp) }; }

  // ── Starting ──────────────────────────────────────────────────
  /** Lets this version run, through a change when another one was in use. */
  async up(version: Version): Promise<void> {
    if (this.#serving?.version.stamp === version.stamp) return;
    await this.halt();
    try {
      await this.#inPlace(this.#hears.say, version);
      const left = await readChange(this.#places), { version: now, replaced } = this.#memory.now, from = now ?? (left?.is === 'version' ? left.from : null);
      if (from && from !== version.stamp) return await this.#change(from, version);
      if (left?.is === 'version') {
        // The one from before is asked for, and another one may have had the data since.
        if (left.from === version.stamp) return await this.#goBack(left, 'Email goes on with the version you had.');
        const older = this.#older(keptBy(left));
        if (older) this.#hears.say(older.trim());
        await changeIsOver(this.#places);
      }
      await this.#run(version);
      // Somebody may have fetched another version before the one in their folder ever ran. From here on that one has been replaced: opened once more, it does not go back.
      const folder = now ? null : stampIn(this.#root), other = folder === null || folder === version.stamp ? [] : [folder];
      if (!now || replaced.includes(version.stamp)) await this.#memory.save({ version: version.stamp, replaced: [...replaced.filter((one) => one !== version.stamp && !other.includes(one)), ...other] });
      await this.#tidy();
    } catch (error) { throw this.#explain(error); }
  }
  async #run(version: Version): Promise<void> {
    if (hasData(this.#places) && !existsSync(this.#places.key)) throw new NotStarted('no key', 'the key is missing');
    // A first start that was cut off can leave a file without a key in it. Nothing was locked with it, so a new one is made.
    if (!hasData(this.#places) && existsSync(this.#places.key) && !isKey(this.#places.key)) await keyAside(this.#places);
    if (!isWhole(version)) await this.#mend(version);
    for (let tries = 0, looked = false; ; tries++) {
      const had = this.#memory.now, door = await chooseDoor(had);
      try {
        // Whoever has the old address could have asked the browser for what it keeps there.
        await this.#signOut(version, door.signOut || had.signOut);
        if (this.#signal.aborted) throw new Ending();
        const one = this.#begun = serve(this.#places, version, this.#memory.now, door.port, () => { if (this.#serving === one) this.#hears.mailbox(); });
        await one.ready;
        if (this.#signal.aborted) throw new Ending();
        this.#serving = one;
        void one.ended.then(() => this.#fell(one));
      } catch (error) {
        if (this.#signal.aborted) throw new Ending();
        if (!(error instanceof NotStarted)) throw error;
        // Between the look and the start somebody else took the door. Or a file is held for a moment.
        if (/^(port|held)$/.test(error.kind) && tries < 5) { await new Promise((done) => setTimeout(done, error.kind === 'held' ? 1000 : 0)); continue; }
        if (error.kind === 'other' && !looked && !isWhole(version, true)) { looked = true; this.#hears.note(`not whole: ${error.message}`); await this.#mend(version); continue; }
        throw error;
      }
      if (door.keep) await this.#memory.save({ port: door.port, ports: [...new Set([...had.ports, had.port, door.port].filter((one) => one !== null))] });
      if (had.port !== null && had.port !== door.port) this.#hears.say(`${had.ports.includes(door.port) ? 'Email has an address again that it had before' : door.keep ? `Another program uses the address Email had (${addressOf(had.port)}), so Email has another one` : `The address Email had (${addressOf(had.port)}) cannot be had right now, so Email has another one until the next start`}: ${addressOf(door.port)}\nIn the browser you sign in once more.`);
      return;
    }
  }
  /**
   * Ends all sessions. `all`: in all data there is, and that is written down first. In the data that is about to be used it must have worked before a server starts there.
   * For the data of another Deft it stays written down until it has worked, also while its folder can not be read, and Email starts all the same.
   */
  async #signOut(version: Version, all: boolean): Promise<void> {
    const { data, key } = this.#places, mine = nameOf(this.#memory.now.deft!), still: string[] = [];
    if (all) await this.#memory.save({ signOut: false, signOutOf: [...new Set([...this.#memory.now.signOutOf, ...foldersIn(data)])] });
    if (!this.#memory.now.signOutOf.length) return;
    for (const name of this.#memory.now.signOutOf) {
      const holds = holdsData(join(data, name));
      // Where no data is nobody is signed in. The Deft in use gets its folder now when it has none.
      if (holds === false || (holds === null && name === mine && !existsSync(join(data, name)))) continue;
      if (holds === null) { if (name === mine) throw new NotStarted('held', `${join(data, name)} can not be read`); still.push(name); continue; }
      try { await task(this.#places, version, 'sign-out', key, join(data, name)); }
      catch (error) {
        const { message } = error as Error;
        this.#hears.note(`sign-out: ${message}`);
        if (name !== mine) { still.push(name); continue; }
        if (isHeld(error)) throw new NotStarted('held', message);
        await this.#withKey(version, join(data, name));
        throw new NotStarted('other', inWords(error) ?? message);
      }
    }
    if (still.length < this.#memory.now.signOutOf.length) await this.#memory.save({ signOutOf: still });
  }
  /** Whoever works with the data needs the key that opens it. Otherwise nothing is begun, and the person is asked for their copy. */
  async #withKey(version: Version, data = dataToTry(this.#places.data, this.#memory.now.deft && nameOf(this.#memory.now.deft))): Promise<void> {
    if (data === null) return;
    if (!existsSync(this.#places.key)) throw new NotStarted('no key', 'the key is missing');
    if (!await task(this.#places, version, 'opens', this.#places.key, data)) throw new NotStarted('key', 'the key does not open the data');
  }
  async #mend(version: Version): Promise<void> {
    this.#hears.say('A part of Email is gone or damaged. Most often a virus scanner took it. Email is put together again.');
    if (!await mend(version, this.#root, this.#places, this.#hears.say, this.#signal)) throw new Trouble('A part of Email is gone or damaged, and the folder you started has another version.', 'Type u to fetch the newest version. Your data stays as it is.');
  }
  #explain(error: unknown): unknown {
    if (error instanceof Unknown) return new Trouble(error.message, `Type r to bring back a backup: what is here now is kept. If you have none, look at ${ISSUES} before you do anything else.`);
    if (!(error instanceof NotStarted)) { const words = error instanceof Stop || error instanceof Ending ? null : inWords(error); return words ? new Trouble(words, 'Type o to try again.') : error; }
    const { key, log } = this.#places, COPY = 'Pull your copy of the key (deft-email-key.txt) into this window and press Enter.';
    this.#hears.note(`did not start: ${error.kind} ${error.message}`);
    if (error.kind === 'no key') return new Locked(`The key that opens your mail is missing. It should lie here:\n  ${key}`, `${COPY} If you have a backup, you can also type r to bring it back.`);
    if (error.kind === 'key') return new Locked(`This key does not open your mail:\n  ${key}`, `${COPY} If this is the right one, your data is damaged: then type r to bring back a backup.`);
    if (error.kind === 'newer') return new Trouble('Your mail was last opened by a newer version of Email.', 'Type u to fetch the newest version. Your data stays as it is.');
    if (error.kind === 'held') return new Trouble('Another program holds the files of Email, most often a virus scanner or a backup program.', 'Wait a minute, then type o to try again.');
    return new Trouble(`Email did not start: ${error.message}`, `Type o to try again, or u to fetch the newest version. If that does not help, look at ${ISSUES} and send this file along:\n  ${log}`);
  }

  // ── Ending ────────────────────────────────────────────────────
  #fell(one: Serving): void {
    if (this.#serving !== one) return;
    this.#serving = this.#begun = null;
    this.#falls = [...this.#falls.filter((at) => Date.now() - at < 600_000), Date.now()];
    this.#hears.fell(one.version, this.#falls.length);
  }
  /** Also one that is only just starting. */
  async halt(): Promise<void> { const one = this.#begun; this.#serving = null; await one?.stop(); if (this.#begun === one) this.#begun = null; }
  /**
   * Something that needs the data for itself. A server that ran before runs again afterwards, whatever happened.
   * `its`: the name under which the change of this work puts things aside. When only its last step failed, and that works now, then all of it has worked, and whoever asked for it says so.
   */
  async alone(work: () => Promise<void>, its = ''): Promise<void> {
    const was = this.#serving?.version;
    let wrong: unknown = null;
    await this.halt();
    try { await work(); } catch (error) { wrong = error; }
    if (!this.#signal.aborted) try {
      if (wrong !== null && its && await isOpen(this.#places, its)) { await this.#inPlace(() => {}); if (this.did(its)) wrong = null; }
      if (was) await this.up(was);
    } catch (error) { if (wrong instanceof Stop) this.#hears.say(wrong.message); throw this.#explain(error); }
    if (wrong !== null) throw wrong;
  }
  /** Whether the change that puts things aside under this name has come to its end. */
  did(aside: string): boolean { return this.#did === aside; }

  /** For a letter that asks about the data: it lies where it belongs. */
  async inPlace(): Promise<void> { try { await this.#inPlace(this.#hears.say); } catch (error) { throw this.#explain(error); } }
  /** What was cut off while data changes its place is brought to its end. Whether a version runs is another question. `or`: a version that can stand in for one that is gone. */
  async #inPlace(say: Hears['say'], or?: Version): Promise<void> {
    for (let left = await readChange(this.#places); left; left = await readChange(this.#places)) {
      if (left.is === 'restore') await this.#settleRestore(left, say);
      else if (left.is === 'moved') {
        // The version that began it may be gone meanwhile. Any other one can do it too.
        const { version: inUse } = this.#memory.now, begun = this.version(left.with), version = [begun, ...(inUse ? [this.version(inUse)] : []), ...(or ? [or] : [])].find((one) => isWhole(one)) ?? begun;
        if (!isWhole(version)) await this.#mend(version);
        await this.#withKey(version, this.#movesFrom(left));
        await this.#move(left, version);
        say(`Email was cut off while your Deft moved to its new address. That is finished now: your Deft is ${left.to}.`);
      } else if (this.#isOver(left)) { await changeIsOver(this.#places); say(`${left.back ? 'Email went back to the version before.' : 'The new version is in use.'}${this.#older(left.kept)}`); }
      // It runs already, and only that could not be written down.
      else if (this.#serving && this.#serving.version.stamp === (left.back ? left.from : left.to)) { await this.#over(left); if (left.kept !== undefined) say(this.#older(left.kept).trim()); }
      else {
        if (left.back?.built) try { await bringIn(this.#places, left.back); } catch (error) { if (!(error instanceof Gone)) throw error; await this.#notBuilt(left, left.back); }
        return;
      }
    }
  }
  /** Only the note is still there: what is remembered says that this change came to its end. */
  #isOver({ from, to, back }: NewVersion): boolean { const { version, replaced } = this.#memory.now; return back ? version === from && replaced.includes(to) : version === to; }
  /** What was built for the way back is gone. Everything goes to where it was, and it can be built once more. */
  async #notBuilt(change: NewVersion, back: Swap): Promise<void> { await takeBack(this.#places, back); back.built = false; await noteChange(this.#places, change); }

  /** After a way back whose version did not start, another one goes on with the copy that was meant for it. Whoever says that it runs says this too. */
  #older(kept: string | undefined): string {
    return kept === undefined ? '' : ` An older version was to take its place and did not start. So Email goes on with your data as it was before: mail that waited to go out is on hold, look at it in Email. What was written since then is kept in this folder:\n  ${join(this.#places.before, kept)}`;
  }

  // ── Another version ───────────────────────────────────────────
  /** From one version to another. The data is copied before the new one touches it. */
  async #change(from: string, to: Version): Promise<void> {
    const left = await readChange(this.#places), change: NewVersion = { is: 'version', from, to: to.stamp, copy: `version-${stampOf(Date.now())}`, kept: keptBy(left) };
    // The change from this version was cut off, and now it goes to another one. Another version may have had the data since, but nobody has worked with it. So its copy is still the one from before,
    // until the data that was built from it is in its place.
    if (left?.is === 'version' && left.from === from && !left.back?.built && left.copy && existsSync(join(this.#places.before, left.copy))) { change.copy = left.copy; await noteChange(this.#places, change); }
    else try { await noteChange(this.#places, change); await copyBefore(this.#places, change.copy); }
    catch (error) {
      this.#hears.note(`the data could not be copied: ${(error as Error).message}`);
      await this.#notBegun(change);
      this.#hears.say(`Your data could not be copied, so the new version is not used yet, and Email goes on with the one you had.${inWords(error) ? ` ${inWords(error)}` : ''}${this.#older(change.kept)}`);
      return this.#run(this.version(from));
    }
    await this.#cross(change, 'The new version is in use. The one before and a copy of your data are kept for a while.', 'The new version did not start, so Email went back to the one before.');
  }
  async #notBegun({ copy }: NewVersion): Promise<void> { await remove(this.#places, join(this.#places.before, `${copy}.part`)).catch(() => {}); await changeIsOver(this.#places); }
  /** The copy lies there. From here a change can be cut off anywhere and begun again. */
  async #cross(change: NewVersion, forward: string, back: string): Promise<void> {
    if (!change.back) {
      try {
        await this.#run(this.version(change.to));
        await this.#over(change);
        return this.#hears.say(`${forward}${this.#older(change.kept)}`);
      } catch (error) {
        // Without the right key neither of them starts. One whose files are gone, and cannot be had again, does not start either.
        if (error instanceof NotStarted ? /key/.test(error.kind) : !(error instanceof Stop)) throw error;
        this.#hears.note(`the new version did not start: ${(error as Error).message}`);
      }
    }
    await this.#goBack(change, back);
  }
  /** The change is over. Whichever of the two is not in use is never started again by itself. */
  async #over({ from, to, copy, back }: NewVersion): Promise<void> {
    const [version, other] = back ? [from, to] : [to, from], before = back ? null : { version: from, for: to, copy };
    await this.#memory.save({ version, replaced: [...this.#memory.now.replaced.filter((one) => one !== version && one !== other), other], fell: null, before });
    await changeIsOver(this.#places);
    this.#falls = [];
    await this.#tidy();
  }
  /** This version has run. When that could not be written down, the note of its change is still open. It is settled before anybody is asked about the versions, or they would be asked about older ones. */
  async ran({ stamp }: Version): Promise<void> { const left = await readChange(this.#places); if (left?.is === 'version' && stamp === (left.back ? left.from : left.to)) await this.#over(left); }
  /** After a good start, and only then. */
  async #tidy(): Promise<void> {
    const { version, before } = this.#memory.now;
    await tidy(this.#places, this.#root, [version, before?.version]);
    await tidyCopies(this.#places, before?.copy ?? null);
  }
  /** What the version before cannot read as it is now has to come out of the copy. */
  async #unread(old: Version): Promise<Swap['parts']> {
    const parts: Swap['parts'] = [], { deft } = this.#memory.now;
    await this.#withKey(old);
    for (const name of deftsIn(this.#places.data)) {
      // The data of another Deft that nobody can read keeps no version from starting. It stays where it is.
      const fits = await task(this.#places, old, 'fits', this.#places.key, join(this.#places.data, name)).catch((error: Error) => { if (inWords(error) || (deft && name === nameOf(deft))) throw error; this.#hears.note(`cannot be read: ${error.message}`); return true; });
      if (!fits) parts.push({ path: `data/${name}`, had: true });
    }
    return parts;
  }
  /** What it would mean to go back to the version before, for one that runs badly. Null: there is no such way. */
  async wayBack(): Promise<NewVersion | null> {
    const { version, before, deft } = this.#memory.now;
    if (!before || before.for !== version) return null;
    const old = this.version(before.version), copy = before.copy;
    if (!isWhole(old)) return null;
    const parts = await this.#unread(old).catch((error: unknown) => { throw this.#explain(error); }), isThere = (...at: string[]) => copy !== null && existsSync(join(this.#places.before, copy, ...at));
    // What the person sees has to be in the copy. Another Deft that came later is put aside whole.
    if (parts.length && !isThere() || parts.some(({ path }) => path === `data/${nameOf(deft!)}` && !isThere(nameOf(deft!)))) return null;
    return { is: 'version', from: before.version, to: before.for, copy: copy ?? '', back: { aside: asideNow(), parts, built: false } };
  }
  async goBack(change: NewVersion, words: string): Promise<void> { try { await this.#goBack(change, words); } catch (error) { throw this.#explain(error); } }
  /** Mostly the data stays as it is. What is taken from the copy is put on hold there: what waited in it may have gone out since. */
  async #goBack(change: NewVersion, words: string): Promise<void> {
    const old = this.version(change.from), { key, before } = this.#places;
    await this.halt();
    if (!isWhole(old)) await this.#mend(old);
    const back = change.back ??= { aside: asideNow(), parts: [], built: false };
    for (let round = 0; ; round++) {
      // Until all is built the data lies where it was, so it is looked at as it is now.
      if (!back.built) {
        back.parts = await this.#unread(old);
        if (back.parts.length && !(change.copy && existsSync(join(before, change.copy)))) throw new Trouble('The version before cannot read your data as it is now, and the copy from before is gone.', 'Type u to fetch the newest version. Your data stays as it is.');
      }
      await build(this.#places, change, back, async (next) => {
        for (const { path } of back.parts) {
          const copy = join(before, change.copy, basename(path));
          if (!existsSync(copy)) continue;
          await copyDeft(copy, join(next, path));
          await task(this.#places, old, 'hold', key, join(next, path));
        }
      });
      try { await bringIn(this.#places, back); break; }
      catch (error) { if (!(error instanceof Gone) || round) throw error; await this.#notBuilt(change, back); }
    }
    await this.#run(old);
    await this.#over(change);
    const kept = `is kept in this folder:\n  ${join(before, back.aside)}`;
    this.#hears.say(!back.parts.length ? words : !back.parts.some((one) => one.comes !== false) ? `${words} It cannot read what the other one wrote, and there was nothing before that. What the other one wrote ${kept}`
      : `${words} It cannot read your data as the other one left it, so it goes on with the copy from before. Mail that waited to go out is on hold: look at it in Email. What was written since then ${kept}`);
    if (change.kept) this.#hears.say(this.#older(change.kept).trim());
  }

  // ── Other data ────────────────────────────────────────────────
  /** Puts data in place that was built beside what is here. */
  async replace(change: Restored, make: (next: string) => Promise<void>): Promise<void> {
    try { await this.#inPlace(this.#hears.say); }
    catch (error) {
      // A backup is the way out of a note that nobody can read, and of data that cannot get the new address of its Deft. What only lasts a moment is waited for.
      if (!(error instanceof Unknown) && (error instanceof Ending || inWords(error) || (await readChange(this.#places))?.is !== 'moved')) throw error;
    }
    // Until the backup is in its place, what was open before is not forgotten.
    if (existsSync(this.#places.change)) change.left = readFileSync(this.#places.change, 'utf8');
    // Only now is everything where it belongs, and it can be said what there is to put aside.
    for (const part of change.swap.parts) part.had = existsSync(join(this.#places.home, part.path));
    try { await build(this.#places, change, change.swap, make); }
    catch (error) { if (await isOpen(this.#places, change.swap.aside)) await changeIsOver(this.#places, change.left).catch(() => {}); throw error; }
    await this.#replaced(change);
  }
  async #replaced(change: Restored): Promise<void> {
    await swapOver(this.#places, change);
    if (change.swap.undo) return;
    await this.#memory.save(change.then);
    if (change.left !== undefined) {
      const folder = join(this.#places.before, `note-${change.swap.aside}`);
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      await write(join(folder, 'change.json'), change.left);
    }
    await changeIsOver(this.#places);
    this.#did = change.swap.aside;
  }
  /** The same Deft has another address. This goes only forward: at no moment is there a second copy of mail that waits. So nothing is written down before it is sure that it can work. */
  async moved(change: Moved): Promise<void> {
    try {
      await this.#inPlace(this.#hears.say);
      if (await readChange(this.#places)) throw new Stop('Email was cut off in the middle of a new version, and that has to come to its end first. Type o to go on with it, or u to fetch the newest version.');
      await this.#withKey(this.version(change.with), join(this.#places.data, nameOf(change.from)));
    } catch (error) { throw this.#explain(error); }
    await noteChange(this.#places, change);
    await this.#move(change, this.version(change.with));
  }
  /** Where the data is that moves: under its old name, or under the new one already. */
  #movesFrom({ from, to }: Moved): string | null { return [from, to].map((deft) => join(this.#places.data, nameOf(deft))).find((folder) => existsSync(join(folder, 'workspace.db'))) ?? null; }
  async #move(change: Moved, version: Version): Promise<void> {
    const { data, key, before } = this.#places, was = join(data, nameOf(change.from)), now = join(data, nameOf(change.to)), at = this.#movesFrom(change);
    if (at) await task(this.#places, version, 'moved', key, at, change.from, change.to);
    if (at === was) {
      if (holdsNothing(now)) await remove(this.#places, now); else await move(this.#places, now, join(before, change.aside));
      await move(this.#places, was, now);
    }
    const kept = this.#memory.now.before;
    // The copy from before the version has the old address in it.
    await this.#memory.save({ deft: change.to, api: change.api, before: kept && { ...kept, copy: null } });
    await changeIsOver(this.#places);
    this.#did = change.aside;
  }

  // ── What was cut off ──────────────────────────────────────────
  /** A change that was cut off is finished, or everything is put back. Nothing else is done before that. */
  async settle(): Promise<void> {
    const { say } = this.#hears;
    try {
      await this.#inPlace(say);
      const change = await readChange(this.#places);
      if (!change) return void await clearNext(this.#places);
      // Without the address of the Deft no server can start. It is asked for first.
      if (change.is !== 'version' || !this.#memory.now.deft) return;
      if (!change.back && !existsSync(join(this.#places.before, change.copy))) { await this.#notBegun(change); return say(`Email was cut off before the new version came in. Nothing was changed.${this.#older(change.kept)}`); }
      await this.#cross(change, 'Email was cut off while a new version came in. That is finished now: the new version is in use.', 'Email was cut off in the middle of a new version, and that one does not run. So the version from before is back.');
    } catch (error) { throw this.#explain(error); }
  }
  async #settleRestore(change: Restored, say: Hears['say']): Promise<void> {
    if (!change.swap.built) { await changeIsOver(this.#places, change.left); return say('Email was cut off while a backup was brought back. Nothing was changed. Type r to begin again.'); }
    try { await this.#replaced(change); }
    catch (error) {
      // Everything is where it was, unless its note is still there.
      if (await isOpen(this.#places, change.swap.aside)) throw error;
      if (error instanceof Lost) return say(error.message);
      const words = inWords(error);
      return say(`Email was cut off while a backup was brought back, and that could not be finished.${words ? ` ${words}` : ''} What you had is here as it was. Type r to begin again.`);
    }
    if (change.swap.undo) return say('Email was cut off while a backup was brought back. What you had is here as it was.');
    say(`Email was cut off while a backup was brought back. That is finished now: your mail is as it was on ${new Date(change.at).toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short' })}. Sign in again. Mail that was waiting is on hold, and you decide.`);
  }
}
