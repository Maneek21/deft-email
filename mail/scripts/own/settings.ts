/** The few things that Email remembers beside the mail. A file that cannot be read is not an empty one. */
import { randomInt } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { isHeld, move, patiently, stampOf, Stop, write, type Places } from './places.ts';

export type Settings = {
  /** The address of the Deft, and of its API when that is another one. */
  deft: string | null; api: string | null;
  /** The door (port) that counts, and all that Email ever had, the first one first. What was written in the browser belongs to the address, so an old one is taken again when it can be had. */
  port: number | null; ports: number[];
  /**
   * Somebody else had the address of Email, so all sessions end. `signOutOf` names the folders in `data` where that has not worked yet: no server starts in one of them before.
   * `signOut` is what an earlier version wrote down for all of them at once.
   */
  signOut: boolean; signOutOf: string[];
  /** The folder the person chose for backups. Null: ours, beside the data. `id` is of this installation, and stands in the name of its folder there. */
  backups: string | null; id: string | null;
  /** The version that is in use, and those that are never started again by themselves. */
  version: string | null; replaced: string[];
  /** What `version` took the place of, and the copy of the data from before that. The copy is of no use for any other change. */
  before: { version: string; for: string; copy: string | null } | null;
  /** This version ended again and again. The person is asked before it runs once more. */
  fell: string | null;
  /** The person has a copy of the key, or has said that they go on without one. */
  keyShown: boolean;
  /** The id of the person's app at Microsoft, from the last time it was given (server.ts). It is no secret. */
  microsoft: string | null;
};
/** The name of an installation: short, because people read it on their disk. */
export const newId = () => Array.from({ length: 6 }, () => randomInt(36).toString(36)).join('');
const NOTHING: Settings = { deft: null, api: null, port: null, ports: [], signOut: false, signOutOf: [], backups: null, id: null, version: null, replaced: [], before: null, fell: null, keyShown: false, microsoft: null };
const KINDS: Record<keyof Settings, string> = { deft: 'string', api: 'string', port: 'number', ports: 'list', signOut: 'boolean', signOutOf: 'list', backups: 'string', id: 'string', version: 'string', replaced: 'list', before: 'object', fell: 'string', keyShown: 'boolean', microsoft: 'string' };
const kindOf = (value: unknown) => (Array.isArray(value) ? 'list' : typeof value);

/** The file is there, and what stands in it are no settings. */
export class Broken extends Error {}
/** A file that is missing means a first start. */
export function readSettings(places: Pick<Places, 'settings'>): Settings {
  let text: string;
  try { text = readFileSync(places.settings, 'utf8'); } catch (error) { if ((error as { code?: string }).code === 'ENOENT') return { ...NOTHING }; throw error; }
  let given: Partial<Settings>;
  try { given = JSON.parse(text) as Partial<Settings>; } catch { throw new Broken(); }
  if (kindOf(given) !== 'object' || given === null) throw new Broken();
  for (const name of Object.keys(NOTHING) as (keyof Settings)[]) if (given[name] !== undefined && given[name] !== null && kindOf(given[name]) !== KINDS[name]) throw new Broken();
  if (given.deft && !URL.canParse(given.deft)) throw new Broken();
  return { ...NOTHING, ...given };
}
/** For whoever holds the lock: one that is broken is put aside, and `broken` says where. */
export async function openSettings(places: Places): Promise<{ settings: Settings; broken: string | null }> {
  try { return { settings: await patiently(() => readSettings(places)), broken: null }; }
  catch (error) {
    if (isHeld(error)) throw new Stop('Another program holds the file with the settings of Email, most often a virus scanner or a backup program. Wait a minute, then try again.');
    if (!(error instanceof Broken)) throw error;
    const aside = places.settings.replace(/\.json$/, `-broken-${stampOf(Date.now())}.json`);
    if (existsSync(places.settings)) await move(places, places.settings, aside);
    return { settings: { ...NOTHING }, broken: aside };
  }
}
export const saveSettings = (places: Pick<Places, 'settings'>, settings: Settings) => write(places.settings, `${JSON.stringify(settings, null, 2)}\n`);

/** What is remembered while Email runs. It counts only when it was really written. */
export class Memory {
  readonly #places: Places; #now: Settings; #last: Promise<unknown> = Promise.resolve(); #known: () => void = () => {};
  /** Comes as soon as a Deft is known, wherever that comes from. */
  readonly hasDeft = new Promise<void>((done) => { this.#known = done; });
  constructor(places: Places, settings: Settings) { this.#places = places; this.#now = settings; if (settings.deft) this.#known(); }
  get now(): Readonly<Settings> { return this.#now; }
  /** One after the other, each with all that is known by then. */
  save(change: Partial<Settings>): Promise<void> {
    const one = this.#last.then(async () => { const next = { ...this.#now, ...change }; await saveSettings(this.#places, next); this.#now = next; if (next.deft) this.#known(); });
    this.#last = one.catch(() => {});
    return one;
  }
  /** Comes when nothing is being written any more. */
  async quiet(): Promise<void> { await this.#last; }
}
