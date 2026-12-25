/**
 * For tests: the power goes in the middle of something. Every change of a file in our folder, and the beginning of every short piece of work, is a step, counted over all processes that take part. Right before step number CUT_AT all of them end at once.
 * What stands in the log, the locks, and the backups a server makes meanwhile are no steps.
 */
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { relative, isAbsolute } from 'node:path';

const { CUT_HOME: home, CUT_COUNT: count, CUT_AT: at, CUT_MAIN: main } = process.env, real = { ...fs };
process.env.CUT_MAIN ??= String(process.pid);
const counts = (path) => { if (typeof path !== 'string' || !isAbsolute(path)) return false; const way = relative(home, path); return !way.startsWith('..') && !isAbsolute(way) && !/(^|[\\/])(log\.txt|\.lock|\.busy)|-journal$|^backups[\\/]/.test(way); };
const step = (what, ...paths) => { if (paths.some(counts)) cut(`${what} ${paths.filter(counts).map((path) => relative(home, path)).join(' -> ')}`); };
const cut = (label) => {
  real.appendFileSync(count, `${label}\n`);
  if (!at || real.readFileSync(count, 'utf8').split('\n').length - 1 < Number(at)) return;
  if (main && Number(main) !== process.pid) try { process.kill(Number(main), 'SIGKILL'); } catch { /* It is gone. */ }
  process.kill(process.pid, 'SIGKILL');
};
for (const name of ['renameSync', 'copyFileSync', 'linkSync']) fs[name] = (from, to, ...more) => { step(name, from, to); return real[name](from, to, ...more); };
fs.rmSync = (path, ...more) => { if (real.existsSync(path)) step('rmSync', path); return real.rmSync(path, ...more); };
fs.mkdirSync = (path, ...more) => { if (!real.existsSync(path)) step('mkdirSync', path); return real.mkdirSync(path, ...more); };
fs.openSync = (path, flags, ...more) => { if (/[wa+]/.test(String(flags ?? 'r')) && flags !== 'r+') step('openSync', path); return real.openSync(path, flags, ...more); };
syncBuiltinESMExports();
// What a short piece of work does to the data goes past these functions. So its beginning is a step, too.
if (/task\.ts$/.test(process.argv[1] ?? '')) cut(`task ${process.argv[2]}`);
