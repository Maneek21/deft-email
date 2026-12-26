/** Changes that are cut off: a folder of Email with made-up data, a change that ends right before one of its steps, and a look at what is there then. */
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { freePort } from '../../server/providers/imap/test/rig.ts';
import { masterKey, vault } from '../../server/store/cipher.ts';
import { copyFile } from '../../server/store/copy.ts';
import { keepFile } from '../../server/store/files.ts';
import { openStore, workspaceKey, workspacePath } from '../../server/store/index.ts';
import { openFile } from '../../server/store/file.ts';
import { dataOf } from '../own/server.ts';
import { placesIn, type Places } from '../own/places.ts';
import { readSettings, saveSettings, type Settings } from '../own/settings.ts';
import type { Wish } from './cut-run.ts';

const here = (file: string) => fileURLToPath(new URL(file, import.meta.url));
/** Whoever looks at this data must find one draft with a file, and one mail that waits. `word` stands in both. */
export async function writeData(places: Places, deft: string, word: string): Promise<void> {
  const config = { data: dataOf(places, deft), key: null, keyFile: places.key }, store = openStore(config);
  try {
    const { db } = store;
    db.prepare("INSERT INTO people (id, deft, workspace, person, name, email, role, workspace_name, standing) VALUES ('p', ?, 'w', 'u', 'Maya', 'maya@home.example', 'owner', 'Studio', 'in')").run(deft);
    db.prepare("INSERT INTO sessions (id, person, made_at, seen_at, until) VALUES ('s', 'p', 1, 1, 9e15)").run();
    const mailbox = store.addMailbox({ person: 'p', kind: 'fake', name: 'Maya', email: 'maya@home.example', signIn: {} });
    for (const id of ['open', 'waits']) db.prepare("INSERT INTO drafts (id, person, mailbox, key, body, revision, saved_at, started_at) VALUES (?, 'p', ?, ?, ?, 1, 1, 1)").run(id, mailbox, id, JSON.stringify({ subject: word }));
    db.prepare("INSERT INTO outgoing (id, person, mailbox, key, draft, revision, kind, state, subject, goes_at, made_at, message_id, sender) VALUES ('o', 'p', ?, 'waits', 'waits', 1, 'mail', 'scheduled', ?, 9e15, 1, 'x', 'x')").run(mailbox, word);
    await keepFile({ store, config }, Buffer.from(word), (file) => db.prepare("INSERT INTO draft_files VALUES ('open', 'f', 'a.txt', 'text/plain', 1, ?, 'm', 1)").run(file));
  } finally { store.close(); }
}
/** A backup as the server makes it. */
export function backUp(places: Places, deft: string, folder: string, at = Date.now()): string {
  mkdirSync(folder, { recursive: true });
  const to = join(folder, `email-${new Date(at).toISOString().replace(/[:.]/g, '-')}.backup`);
  copyFile({ from: workspacePath(dataOf(places, deft)), to, key: workspaceKey(vault(masterKey({ data: join(folder, 'none'), key: null, keyFile: places.key }, () => {}))) });
  return to;
}
export type Seen = { word: string; file: boolean; waits: string; deft: string; sessions: number };
/** What the data in a folder says, with the key it is locked with. Null: it holds no data. */
export function seen(data: string, keyFile: string): Seen | null {
  if (!existsSync(workspacePath(data))) return null;
  const db = openFile(workspacePath(data), workspaceKey(vault(masterKey({ data: join(data, 'none'), key: null, keyFile }, () => {}))));
  try {
    const one = db.prepare("SELECT json_extract(d.body, '$.subject') word, f.file FROM drafts d JOIN draft_files f ON f.draft = d.id WHERE d.id = 'open'").get() as { word: string; file: string }, out = db.prepare('SELECT state, hold, subject FROM outgoing').get() as { state: string; hold: string | null; subject: string };
    if (out.subject !== one.word) throw new Error('two halves of different data');
    return { word: one.word, file: existsSync(join(data, 'files', one.file)), waits: out.hold ? `${out.state} ${out.hold}` : out.state, deft: db.prepare('SELECT deft FROM people').pluck().get() as string, sessions: db.prepare('SELECT count(*) FROM sessions').pluck().get() as number };
  } finally { db.close(); }
}
function copyAll(from: string, to: string): void {
  mkdirSync(to, { recursive: true });
  for (const one of readdirSync(from, { withFileTypes: true })) if (one.isDirectory()) copyAll(join(from, one.name), join(to, one.name)); else if (one.isFile()) copyFileSync(join(from, one.name), join(to, one.name));
}
export const filesUnder = (path: string): string[] => (existsSync(path) ? readdirSync(path, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => join(one.parentPath, one.name)) : []);

/** One wish to the service, in a process of its own, that ends right before its step `at`. Gives back the steps it came to, and what it said when it was not cut off. */
export async function runWish(home: string, wish: Wish, at?: number, open = false): Promise<{ steps: string[]; says: string[] | null }> {
  const count = `${home}.steps`;
  writeFileSync(count, '');
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', here('cut-run.ts')], { env: { ...process.env, CUT_WISH: JSON.stringify({ home, wish, open }), CUT_HOME: home, CUT_COUNT: count, CUT_AT: at === undefined ? '' : String(at), CUT_MAIN: undefined, NODE_OPTIONS: `--import=${pathToFileURL(here('cut.mjs')).href}` }, stdio: ['ignore', 'pipe', 'pipe'] });
  let said = '', wrong = '';
  child.stdout.on('data', (text: Buffer) => { said += text; });
  child.stderr.on('data', (text: Buffer) => { wrong += text; });
  const code = await new Promise<number | null>((done) => child.once('close', done));
  if (code !== 0 && (at === undefined || wrong)) throw new Error(`it ended with ${code}\n${wrong}`);
  return { steps: readFileSync(count, 'utf8').trim().split('\n'), says: code === 0 ? JSON.parse(said) as string[] : null };
}
/** These versions lie there, also the ones that were tidied away. */
function putIn(places: Places, versions: Record<string, string>): void {
  mkdirSync(places.versions, { recursive: true });
  for (const [stamp, made] of Object.entries(versions)) if (!existsSync(join(places.versions, stamp))) symlinkSync(made, join(places.versions, stamp), 'junction');
}
/** A folder of Email with these versions in it, and a door that no other test takes meanwhile. */
export async function set(home: string, versions: Record<string, string>, change: Partial<Settings>): Promise<Places> {
  const places = placesIn(home);
  putIn(places, versions);
  const port = await freePort();
  await saveSettings(places, { ...readSettings(places), id: 'aaaaaa', port, ports: [port], ...change });
  return places;
}
type Look = (places: Places, step: string, says: string[]) => void;
const copyOf = async (first: Places, versions: Record<string, string>, name: string) => { const home = `${first.home} ${name}`; copyAll(first.home, home); return set(home, versions, {}); };
/** Does each of these, four at a time, and says of all of them at once what was wrong. */
async function each<T>(all: T[], work: (one: T) => Promise<void>): Promise<void> {
  const left = [...all], wrong: string[] = [];
  await Promise.all(Array.from({ length: 4 }, async () => { for (let one = left.shift(); one !== undefined; one = left.shift()) try { await work(one); } catch (error) { wrong.push((error as Error).message); } }));
  if (wrong.length) throw new Error(wrong.join('\n'));
}
/** All data in this folder that some key in it opens, live or put aside: where it lies, and what it says. */
export function everything(places: Places): Map<string, Seen> {
  const all = filesUnder(places.home).filter((file) => !file.startsWith(places.versions)), keys = all.filter((file) => /[\\/]master\.key$/.test(file)), found = new Map<string, Seen>();
  for (const file of all.filter((one) => one.endsWith('workspace.db'))) for (const key of keys) try { found.set(relative(places.home, join(file, '..')).replaceAll('\\', '/'), seen(join(file, '..'), key)!); break; } catch { /* It is locked with another one. */ }
  return found;
}
/**
 * Cuts the wish off before its steps. The next window cannot settle that, and the person does something else there: one of `others`, another one for each step. That is cut off too, somewhere, and done once more.
 * Then comes a start as any other. A change with many steps is cut off before every second one. With `all` it is every step, and all of `others` after each.
 */
export async function thenOthers(first: Places, versions: Record<string, string>, wish: Wish, others: Record<string, Wish>, look: Look, all = false): Promise<number> {
  const { steps } = await runWish((await copyOf(first, versions, 'whole')).home, wish), names = Object.keys(others);
  const cuts = steps.map((step, i) => ({ step, at: i + 1 })).filter(({ at }) => all || steps.length < 20 || at % 2 === 0);
  await each(cuts.flatMap((cut, i) => (all ? names : [names[i % names.length]!]).map((name) => ({ ...cut, name, twice: i % 2 === 1 }))), async ({ at, step, name, twice }) => {
    const places = await copyOf(first, versions, `cut ${at} ${name}`), what = `cut off before step ${at}, ${step}, then ${name}`, other = others[name]!;
    let says: string[] = [];
    try {
      await runWish(places.home, wish, at);
      // What the person starts or fetches is there.
      putIn(places, versions);
      if (twice) await runWish(places.home, other, 1 + at % 9, true);
      says = (await runWish(places.home, other, undefined, true)).says!;
      says.push(...(await runWish(places.home, { start: true })).says!);
      look(places, what, says);
    } catch (error) { throw new Error(`${what}: ${(error as Error).message}\n  it said: ${says.join(' | ')}`); }
  });
  return steps.length;
}
/**
 * Cuts the wish off before every one of its steps, each time in a new copy of the same folder, and then does what the next start does. That one is cut off too, somewhere, and done once more.
 * `right` looks at the folder after each cut, `look` at the end. Gives back how many steps there were.
 */
export async function everyStep(first: Places, versions: Record<string, string>, wish: Wish, after: Wish, look: Look, right: (places: Places) => void = () => {}): Promise<number> {
  const { steps } = await runWish((await copyOf(first, versions, 'whole')).home, wish);
  await each(steps.map((step, i) => [i + 1, step] as const), async ([at, step]) => {
    const places = await copyOf(first, versions, `cut ${at}`);
    try {
      await runWish(places.home, wish, at);
      right(places);
      await runWish(places.home, after, 1 + at % 7);
      right(places);
      look(places, step, (await runWish(places.home, after)).says!);
    } catch (error) { throw new Error(`cut off before step ${at}, ${step}: ${(error as Error).message}`); }
  });
  return steps.length;
}
