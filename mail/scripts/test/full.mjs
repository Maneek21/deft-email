/** For tests: a disk that is full, or a file that something holds, as long as a certain file is there. In it stands what goes wrong and where: `ENOSPC next`. */
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const real = { ...fs };
const look = (...paths) => {
  let said;
  try { said = real.readFileSync(process.env.DISK_IS, 'utf8').trim(); } catch { return; }
  const [code, where] = said.split(' ');
  if (paths.some((path) => typeof path === 'string' && path.replaceAll('\\', '/').includes(where))) throw Object.assign(new Error(code), { code });
};
for (const name of ['renameSync', 'copyFileSync']) fs[name] = (from, to, ...more) => { look(from, to); return real[name](from, to, ...more); };
fs.openSync = (path, flags, ...more) => { if (/w/.test(String(flags ?? 'r'))) look(path); return real.openSync(path, flags, ...more); };
syncBuiltinESMExports();
