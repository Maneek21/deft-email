/**
 * A version of Email, put together so that it can run. The folder the person unpacked is only read: from it a copy is made in our own folder, with its packages and its page.
 * So the program may lie anywhere, two versions can lie side by side, and the one before is still there when the new one does not start.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, delimiter, dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { trustThisComputer } from './deft.ts';
import { isInside, patiently, remove, Stop, write, type Places } from './places.ts';

export type Version = { stamp: string; folder: string };
/** What a version is made of. Tests, documents and pictures of the screens are not needed to run it. */
const PARTS = ['server', 'shared', 'web', 'scripts', 'package.json', 'package-lock.json', '.npmrc', 'vite.config.ts', 'tsconfig.json', 'tsconfig.build.json', 'tsconfig.web.json'];
const LEFT_OUT = /^(node_modules|dist|docs|test|e2e|try-.*|.*\.test\.tsx?|.*\.md|\..+)$/;
export function filesOf(root: string): string[] {
  const all: string[] = [];
  const walk = (path: string) => { for (const one of readdirSync(join(root, path), { withFileTypes: true })) { if (LEFT_OUT.test(one.name)) continue; const next = `${path}/${one.name}`; if (one.isDirectory()) walk(next); else if (one.isFile()) all.push(next); } };
  for (const part of PARTS) if (/^\.|\./.test(part)) { if (existsSync(join(root, part))) all.push(part); } else walk(part);
  return all.sort();
}
/** The name of a version is made of what is in it: the same files always have the same name. */
export function versionOf(root: string, places: Pick<Places, 'versions'>): Version {
  const mark = createHash('sha256');
  for (const file of filesOf(root)) { const bytes = readFileSync(join(root, file)); mark.update(`${file}\n${bytes.length}\n`).update(bytes); }
  const stamp = mark.digest('hex').slice(0, 16);
  return { stamp, folder: join(places.versions, stamp) };
}
const NUMBER = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
export const isNumber = (text: unknown): text is string => typeof text === 'string' && NUMBER.test(text);
/** The number people know a version by, as `0.1.0`. It stands in its package.json and nowhere else in the program. Null: it has none. */
export function numberOf(root: string): string | null {
  try { const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version?: unknown }; return isNumber(version) ? version : null; } catch { return null; }
}
/** Below zero: the first is the lower one. Part by part, so 0.10.0 is higher than 0.9.0. */
export function compare(one: string, other: string): number {
  const [a, b] = [one, other].map((number) => number.split('.').map(Number)) as [number[], number[]];
  return a.map((part, i) => part - b[i]!).find((difference) => difference !== 0) ?? 0;
}
/** Three empty files say how far a version has come. The last one holds the list of all that lies there. */
type Mark = 'packages' | 'built' | 'ready';
const at = ({ folder }: Version, mark: Mark) => join(folder, mark);
export const isReady = (version: Version) => existsSync(at(version, 'ready'));

const markOf = (path: string) => createHash('sha256').update(readFileSync(path)).digest('base64url').slice(0, 16);
/** Says that a version is ready, and what is in it: each file, how long it is, and a mark of its content. */
export async function setReady(version: Version): Promise<void> {
  const files: Record<string, [number, string]> = {};
  const walk = (path: string) => { for (const one of readdirSync(join(version.folder, path), { withFileTypes: true })) { const next = path ? `${path}/${one.name}` : one.name; if (one.isDirectory()) walk(next); else if (one.isFile() && !['packages', 'built', 'ready'].includes(next)) { const file = join(version.folder, next); files[next] = [statSync(file).size, markOf(file)]; } } };
  walk('');
  await write(at(version, 'ready'), JSON.stringify({ at: new Date().toISOString(), number: numberOf(version.folder), files }));
}
/** The number of a version that was put together here, also when a virus scanner took its package.json away. */
export function numberIn(version: Version): string | null {
  let kept: unknown;
  try { kept = (JSON.parse(readFileSync(at(version, 'ready'), 'utf8')) as { number?: unknown }).number; } catch { /* It is not known then. */ }
  return numberOf(version.folder) ?? (isNumber(kept) ? kept : null);
}
/** A virus scanner may take a file out of it, or something damages one. `closely`: the content is looked at too, which takes longer. */
export function isWhole(version: Version, closely = false): boolean {
  if (!isReady(version)) return false;
  let files: [string, [number, string]][];
  try { files = Object.entries((JSON.parse(readFileSync(at(version, 'ready'), 'utf8')) as { files: Record<string, [number, string]> }).files); } catch { return false; }
  return files.every(([name, [size, mark]]) => { const path = join(version.folder, name); return statSync(path, { throwIfNoEntry: false })?.size === size && (!closely || markOf(path) === mark); });
}

/** Every package comes from the one public place and has a hash, so npm takes nothing that is not in the lock file. */
export function onlyHashed(lock: { packages: Record<string, { resolved?: string; integrity?: string; link?: boolean }> }): string[] {
  return Object.entries(lock.packages).filter(([name, one]) => name !== '' && (one.link || !one.resolved?.startsWith('https://registry.npmjs.org/') || !one.integrity?.startsWith('sha512-'))).map(([name]) => name);
}

/** npm lies beside Node. It is started without a shell, so no letter in a path means anything else. */
function findNpm(): string {
  const beside = dirname(realpathSync(process.execPath)), inPath = (process.env.PATH ?? process.env.Path ?? '').split(delimiter).filter(Boolean);
  const all = [join(beside, 'node_modules', 'npm', 'bin', 'npm-cli.js'), join(beside, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    ...inPath.flatMap((folder) => { const npm = join(folder, 'npm'); const real = process.platform !== 'win32' && existsSync(npm) ? realpathSync(npm) : ''; return [...(basename(real) === 'npm-cli.js' ? [real] : []), join(folder, 'node_modules', 'npm', 'bin', 'npm-cli.js')]; })];
  const found = all.find((one) => existsSync(one));
  if (!found) throw new Stop('npm is missing. It belongs to Node.js: install Node.js again from https://nodejs.org/en/download, then start Email again.');
  return found;
}
/** What npm tells the programs it starts is not meant for another npm in another folder. */
const without = (env: NodeJS.ProcessEnv) => Object.fromEntries(Object.entries(env).filter(([name]) => !/^npm_(config_(local_prefix|prefix|global_prefix)|lifecycle_|package_|command|execpath)/i.test(name)));

/** Runs one step quietly. What it said goes to the log, and comes back when it failed. */
function step(places: Places, folder: string, args: string[], signal: AbortSignal): Promise<{ ok: boolean; said: string }> {
  return new Promise((done, fail) => {
    const work = spawn(process.execPath, ['--use-system-ca', '--disable-warning=ExperimentalWarning', join(import.meta.dirname, 'step.ts'), places.building, ...args], { cwd: folder, env: without(process.env), stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true, signal });
    let said = '';
    for (const pipe of [work.stdout!, work.stderr!]) pipe.on('data', (text: Buffer) => { said += text; });
    let wrong: unknown = null;
    // One that is stopped has to be over before anybody else touches the folder.
    work.once('error', (error) => { wrong = error; if (work.pid === undefined) fail(error); }).once('close', (code) => { if (wrong) return fail(wrong); appendFileSync(places.log, `${new Date().toISOString()} ${args.slice(0, 2).map((one) => basename(one)).join(' ')} ended with ${code}\n${code ? said : ''}`); done({ ok: code === 0, said }); });
  });
}
const NO_NET = /\b(ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ERR_SOCKET_TIMEOUT|EHOSTUNREACH|ENETUNREACH|network)\b/, NOT_TRUSTED = /\b(SELF_SIGNED_CERT_IN_CHAIN|DEPTH_ZERO_SELF_SIGNED_CERT|UNABLE_TO_(GET_ISSUER_CERT|VERIFY_LEAF_SIGNATURE)\w*|CERT_\w+)\b/;
/** npm does not always say what was wrong with the line. Then we knock ourselves. */
const knock = async () => {
  trustThisComputer();
  try { await fetch('https://registry.npmjs.org/', { signal: AbortSignal.timeout(10_000) }); return ''; } catch (error) { return ` ${(error as { cause?: { code?: string } }).cause?.code ?? 'ETIMEDOUT'}`; }
};
/** The same trouble may be gone a moment later, when a virus scanner has looked at the file. */
const HELD = /\b(EPERM|EBUSY|EACCES|ENOTEMPTY|EMFILE)\b/;
function why(said: string, log: string): string {
  if (NOT_TRUSTED.test(said)) return 'Something between this computer and the internet, a company network or a virus scanner, changes the connection, so what comes in cannot be trusted. Ask whoever looks after your computer to let registry.npmjs.org through.';
  if (NO_NET.test(said)) return 'Email could not fetch its parts from the internet (registry.npmjs.org). Is this computer connected? Later starts work without the internet.';
  if (/\bE(INTEGRITY)\b/.test(said)) return 'A part that came from the internet is not the one that belongs here, so it was thrown away. Another network may help.';
  if (/\bENOSPC\b/.test(said)) return 'The disk is full. Email needs about 600 MB for its first start. Make room on it.';
  if (HELD.test(said)) return 'Another program holds a file that Email needs, most often a virus scanner. Wait a minute.';
  return `Email could not be put together. What happened is written here:\n  ${log}`;
}

/** The version in a folder. Null: there is none. */
export const stampIn = (root: string): string | null => { try { return versionOf(root, { versions: '' }).stamp; } catch { return null; } };
/** Makes a version ready to run. Each step that was finished before is left out, so it goes on where it was stopped. */
export async function prepare(version: Version, root: string, places: Places, say: (line: string) => void, signal: AbortSignal, npm = findNpm): Promise<void> {
  if (isReady(version)) return;
  const { folder } = version, quiet = ['--ignore-scripts', '--no-audit', '--no-fund', '--no-update-notifier', '--loglevel=error', '--cache', places.cache];
  const bad = onlyHashed(JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8')) as Parameters<typeof onlyHashed>[0]);
  if (bad.length) throw new Stop(`Not every part of this version has a hash to check it with (${bad[0]}), so Email does not take it.`);
  const run = async (args: string[]) => {
    for (let round = 0; ; round++) {
      const { ok, said } = await step(places, folder, args, signal);
      if (ok) return;
      const known = NO_NET.test(said) || NOT_TRUSTED.test(said), all = known || HELD.test(said) || args[1] !== 'ci' ? said : said + await knock();
      if (round === 2 || known || !HELD.test(all)) throw new Stop(why(all, places.log));
      await sleep(5000, undefined, { signal });
    }
  };
  try {
    if (!existsSync(at(version, 'built'))) {
      if (!existsSync(at(version, 'packages'))) {
        if (stampIn(folder) !== version.stamp) {
          await remove(places, folder);
          for (const file of filesOf(root)) { const to = join(folder, ...file.split('/')); mkdirSync(dirname(to), { recursive: true }); await patiently(() => copyFileSync(join(root, file), to)); }
        }
        say('Fetching its parts from the internet, about 90 MB. This happens once and can take a few minutes.');
        await run([npm(), 'ci', '--include=dev', ...quiet, '--prefer-offline', '--fetch-retries=2', '--fetch-retry-mintimeout=1000', '--fetch-retry-maxtimeout=5000']);
        await write(at(version, 'packages'), '');
      }
      say('Putting it together.');
      await run([join(folder, 'scripts', 'build.ts')]);
      // Written down before anything is taken out: without the packages for building it could not be built once more.
      await write(at(version, 'built'), '');
    }
    // What was only needed to build it goes again. This needs no internet.
    try { await run([npm(), 'prune', '--omit=dev', '--no-save', '--offline', ...quiet]); }
    catch (error) { if (error instanceof Stop) await unready(places, version); throw error; }
    await setReady(version);
  } catch (error) {
    if (signal.aborted) throw error;
    if ((error as { code?: string }).code === 'ENOSPC') throw new Stop(why('ENOSPC', places.log));
    if (HELD.test((error as { code?: string }).code ?? '')) throw new Stop(why('EBUSY', places.log));
    throw error;
  }
}
/** The next `prepare` begins with its packages. `ready` goes last: as long as it is there, a version that is not whole is noticed. */
const unready = async (places: Places, version: Version) => { for (const mark of ['packages', 'built', 'ready'] as const) await remove(places, at(version, mark)); };
/** Puts a version together again of which something is damaged or gone: from its own files when they are whole, otherwise from the folder of the program. False: neither has them. */
export async function mend(version: Version, root: string, places: Places, say: (line: string) => void, signal: AbortSignal, npm = findNpm): Promise<boolean> {
  const from = [version.folder, root].find((one) => stampIn(one) === version.stamp);
  if (!from) return false;
  await unready(places, version);
  await prepare(version, from, places, say, signal, npm);
  return true;
}
/** Only the versions that are needed stay. One of them is the one whose window this is, when it was started from there. */
export async function tidy(places: Places, root: string, keep: (string | null | undefined)[]): Promise<void> {
  const needed = [...keep, isInside(places.versions, root) ? basename(root) : null];
  for (const one of existsSync(places.versions) ? readdirSync(places.versions) : []) if (!needed.includes(one)) await remove(places, join(places.versions, one)).catch(() => {});
}
