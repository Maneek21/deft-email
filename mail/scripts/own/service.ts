/** The server behind the window: which version runs, with which data and at which address, and every change of these. One thing after the other: the window sees to that. */
import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import { bringIn, build, changeIsOver, noteChange, readChange, swapOver, Unknown, type Change, type Swap } from './change.ts';
import { copyBefore, copyDeft, deftsIn, hasData, holdsNothing, tidyCopies } from './data.ts';
import { Ending, inWords, isHeld, move, nameOf, remove, stampOf, Stop, type Places } from './places.ts';
import { addressOf, chooseDoor, NotStarted, serve, task, type Serving } from './server.ts';
import type { Memory, Settings } from './settings.ts';
import { isWhole, mend, tidy, type Version } from './versions.ts';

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

export class Service {
  readonly #places: Places; readonly #root: string; readonly #memory: Memory; readonly #hears: Hears; readonly #signal: AbortSignal;
  /** The one that was begun, and the same when it can be used. */
  #begun: Serving | null = null; #serving: Serving | null = null; #falls: number[] = [];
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
      await this.#inPlace();
      const { version: now, replaced } = this.#memory.now;
      if (now && now !== version.stamp) return await this.#change(now, version);
      await this.#run(version);
      if (!now || replaced.includes(version.stamp)) await this.#memory.save({ version: version.stamp, replaced: replaced.filter((one) => one !== version.stamp) });
      await this.#tidy();
    } catch (error) { throw this.#explain(error); }
  }
  async #run(version: Version): Promise<void> {
    if (hasData(this.#places) && !existsSync(this.#places.key)) throw new NotStarted('no key', 'the key is missing');
    if (!isWhole(version)) await this.#mend(version);
    for (let tries = 0, looked = false; ; tries++) {
      const had = this.#memory.now, door = await chooseDoor(had);
      try {
        // Written down first: whoever has the old address could have asked the browser for what it keeps there.
        if (door.signOut && !had.signOut) await this.#memory.save({ signOut: true });
        if (this.#memory.now.signOut) for (const name of deftsIn(this.#places.data)) await task(this.#places, version, 'sign-out', this.#places.key, join(this.#places.data, name)).catch((error: Error) => { if (isHeld(error)) throw new NotStarted('held', error.message); this.#hears.note(`sign-out: ${error.message}`); });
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
      if (door.keep || this.#memory.now.signOut) await this.#memory.save({ signOut: false, ...(door.keep ? { port: door.port, ports: [...new Set([...had.ports, had.port, door.port].filter((one) => one !== null))] } : {}) });
      if (had.port !== null && had.port !== door.port) this.#hears.say(`${had.ports.includes(door.port) ? 'Email has an address again that it had before' : door.keep ? `Another program uses the address Email had (${addressOf(had.port)}), so Email has another one` : `The address Email had (${addressOf(had.port)}) cannot be had right now, so Email has another one until the next start`}: ${addressOf(door.port)}\nIn the browser you sign in once more.`);
      return;
    }
  }
  async #mend(version: Version): Promise<void> {
    this.#hears.say('A part of Email is gone or damaged. Most often a virus scanner took it. Email is put together again.');
    if (!await mend(version, this.#root, this.#places, this.#hears.say, this.#signal)) throw new Trouble('A part of Email is gone or damaged, and the folder you started has another version.', 'Type u to fetch the newest version. Your data stays as it is.');
  }
  #explain(error: unknown): unknown {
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
  /** Something that needs the data for itself. A server that ran before runs again afterwards, whatever happened. */
  async alone<T>(work: () => Promise<T>): Promise<T> {
    const was = this.#serving?.version;
    await this.halt();
    const did = await work().then((value) => ({ value }), (error: unknown) => ({ error }));
    if (was && !this.#signal.aborted) {
      try { await this.settle(); await this.up(was); }
      catch (error) { if ('error' in did && did.error instanceof Stop) this.#hears.say(did.error.message); throw error; }
    }
    if ('error' in did) throw did.error;
    return did.value;
  }

  /** What was cut off while files change places is brought to its end, so that the data is where it belongs. Whether a version runs is another question. */
  async #inPlace(): Promise<void> {
    const left = await readChange(this.#places);
    if (left?.is === 'restore') await this.#settleRestore(left);
    else if (left?.is === 'moved') await this.settle();
    else if (left?.back?.built) await bringIn(this.#places, left.back);
  }

  // ── Another version ───────────────────────────────────────────
  /** From one version to another. The data is copied before the new one touches it. */
  async #change(from: string, to: Version): Promise<void> {
    const left = await readChange(this.#places), change: NewVersion = { is: 'version', from, to: to.stamp, copy: `version-${stampOf(Date.now())}` };
    // The change from this version was cut off, and now it goes to another one. Nobody has used the data since, so its copy is still the one from before.
    const same = left?.is === 'version' && left.from === from && !left.back && existsSync(join(this.#places.before, left.copy));
    if (same) change.copy = left.copy;
    try { await noteChange(this.#places, change); if (!same) await copyBefore(this.#places, change.copy); }
    catch (error) {
      this.#hears.note(`the data could not be copied: ${(error as Error).message}`);
      await this.#notBegun(change);
      this.#hears.say(`Your data could not be copied, so the new version is not used yet, and Email goes on with the one you had.${inWords(error) ? ` ${inWords(error)}` : ''}`);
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
        await this.#nowIs(change.to, change.from, { before: { version: change.from, for: change.to, copy: change.copy } });
        return this.#hears.say(forward);
      } catch (error) {
        // Without the right key neither of them starts. One whose files are gone, and cannot be had again, does not start either.
        if (error instanceof NotStarted ? /key/.test(error.kind) : !(error instanceof Stop)) throw error;
        this.#hears.note(`the new version did not start: ${(error as Error).message}`);
      }
    }
    await this.goBack(change, back);
  }
  /** The change is over. Whichever of the two is not in use is never started again by itself. */
  async #nowIs(version: string, other: string, more: Partial<Settings>): Promise<void> {
    await this.#memory.save({ version, replaced: [...this.#memory.now.replaced.filter((one) => one !== version && one !== other), other], fell: null, ...more });
    await changeIsOver(this.#places);
    this.#falls = [];
    await this.#tidy();
  }
  /** After a good start, and only then. */
  async #tidy(): Promise<void> {
    const { version, before } = this.#memory.now;
    await tidy(this.#places, this.#root, [version, before?.version]);
    await tidyCopies(this.#places, before?.copy ?? null);
  }
  /** What the version before cannot read as it is now has to come out of the copy. */
  async #unread(old: Version): Promise<Swap> {
    const parts: Swap['parts'] = [];
    for (const name of deftsIn(this.#places.data)) if (!await task(this.#places, old, 'fits', this.#places.key, join(this.#places.data, name))) parts.push({ path: `data/${name}`, had: true });
    return { aside: `not-used-${stampOf(Date.now())}`, parts, built: false };
  }
  /** What it would mean to go back to the version before, for one that runs badly. Null: there is no such way. */
  async wayBack(): Promise<NewVersion | null> {
    const { version, before } = this.#memory.now;
    if (!before || before.for !== version) return null;
    const old = this.version(before.version), copy = before.copy;
    if (!isWhole(old)) return null;
    const back = await this.#unread(old);
    if (back.parts.length && !(copy && existsSync(join(this.#places.before, copy)))) return null;
    return { is: 'version', from: before.version, to: before.for, copy: copy ?? '', back };
  }
  /** Mostly the data stays as it is. What is taken from the copy is put on hold there: what waited in it may have gone out since. */
  async goBack(change: NewVersion, words: string): Promise<void> {
    const old = this.version(change.from), { key, next, before } = this.#places;
    await this.halt();
    if (!isWhole(old)) await this.#mend(old);
    const back = change.back ??= await this.#unread(old);
    await build(this.#places, change, back, async () => {
      for (const { path } of back.parts) {
        const copy = join(before, change.copy, basename(path));
        if (!existsSync(copy)) continue;
        await copyDeft(copy, join(next, path));
        await task(this.#places, old, 'hold', key, join(next, path));
      }
    });
    await bringIn(this.#places, back);
    await this.#run(old);
    await this.#nowIs(change.from, change.to, { before: null });
    this.#hears.say(back.parts.length ? `${words} It cannot read your data as the other one left it, so it goes on with the copy from before. Mail that waited to go out is on hold: look at it in Email. What was written since then is kept in this folder:\n  ${join(before, back.aside)}` : words);
  }

  // ── Other data ────────────────────────────────────────────────
  /** Puts data in place that was built beside what is here. */
  async replace(change: Change & { is: 'restore' }, make: () => Promise<void>): Promise<void> {
    // A note that nobody can read is kept beside the data that goes aside.
    try { await this.#inPlace(); } catch (error) { if (!(error instanceof Unknown)) throw error; await move(this.#places, this.#places.change, join(this.#places.before, `note-${stampOf(Date.now())}`, 'change.json')); }
    // Only now is everything where it belongs, and it can be said what there is to put aside.
    for (const part of change.swap.parts) part.had = existsSync(join(this.#places.home, part.path));
    try { await build(this.#places, change, change.swap, make); }
    catch (error) { await changeIsOver(this.#places); throw error; }
    await this.#replaced(change);
  }
  async #replaced(change: Change & { is: 'restore' }): Promise<void> {
    await swapOver(this.#places, change);
    if (change.swap.undo) return;
    await this.#memory.save(change.then);
    await changeIsOver(this.#places);
  }
  /** The same Deft has another address. This goes only forward: at no moment is there a second copy of mail that waits. */
  async moved(change: Change & { is: 'moved' }): Promise<void> {
    const { data, key, before } = this.#places, was = join(data, nameOf(change.from)), now = join(data, nameOf(change.to));
    await noteChange(this.#places, change);
    const still = existsSync(join(was, 'workspace.db'));
    await task(this.#places, this.version(change.with), 'moved', key, still ? was : now, change.from, change.to);
    if (still) {
      if (holdsNothing(now)) await remove(this.#places, now); else await move(this.#places, now, join(before, change.aside));
      await move(this.#places, was, now);
    }
    const kept = this.#memory.now.before;
    // The copy from before the version has the old address in it.
    await this.#memory.save({ deft: change.to, api: change.api, before: kept && { ...kept, copy: null } });
    await changeIsOver(this.#places);
  }

  // ── What was cut off ──────────────────────────────────────────
  /** A change that was cut off is finished, or everything is put back. Nothing else is done before that. */
  async settle(): Promise<void> {
    const change = await readChange(this.#places).catch((error: unknown) => { throw error instanceof Unknown ? new Trouble(error.message, `Type r to bring back a backup: what is here now is kept. If you have none, look at ${ISSUES} before you do anything else.`) : error; }), { say } = this.#hears;
    // Without the address of the Deft no server can start. It is asked for first.
    if (change && change.is !== 'restore' && !this.#memory.now.deft) return;
    if (!change) { if (existsSync(this.#places.next)) await remove(this.#places, this.#places.next); return; }
    try {
      if (change.is === 'restore') return await this.#settleRestore(change);
      if (change.is === 'moved') {
        const version = this.version(change.with);
        if (!isWhole(version)) await this.#mend(version);
        await this.moved(change);
        return say(`Email was cut off while your Deft moved to its new address. That is finished now: your Deft is ${change.to}.`);
      }
      if (!existsSync(join(this.#places.before, change.copy))) { await this.#notBegun(change); return say('Email was cut off before the new version came in. Nothing was changed.'); }
      await this.#cross(change, 'Email was cut off while a new version came in. That is finished now: the new version is in use.', 'Email was cut off in the middle of a new version, and that one does not run. So the version from before is back.');
    } catch (error) { throw this.#explain(error); }
  }
  async #settleRestore(change: Change & { is: 'restore' }): Promise<void> {
    const { say } = this.#hears;
    if (!change.swap.built) { await changeIsOver(this.#places); return say('Email was cut off while a backup was brought back. Nothing was changed. Type r to begin again.'); }
    try { await this.#replaced(change); }
    catch (error) {
      // Everything is where it was, unless there is still a note.
      if (await readChange(this.#places)) throw error;
      return say(`Email was cut off while a backup was brought back, and that could not be finished. ${inWords(error) ?? ''} What you had is here as it was.`);
    }
    if (change.swap.undo) return say('Email was cut off while a backup was brought back. What you had is here as it was.');
    say(`Email was cut off while a backup was brought back. That is finished now: your mail is as it was on ${new Date(change.at).toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short' })}. Sign in again. Mail that was waiting is on hold, and you decide.`);
  }
}
