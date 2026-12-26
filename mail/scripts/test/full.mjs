/** For tests: a disk that is full, or a file that something holds, as long as a certain file is there. In it stands what goes wrong and where: `ENOSPC next`. With `ENOSPC next 1` it goes wrong once. */
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const real = { ...fs };
const look = (...paths) => {
  let said;
  try { said = real.readFileSync(process.env.DISK_IS, 'utf8').trim(); } catch { return; }
  const [code, where, times] = said.split(' ');
  if (!paths.some((path) => typeof path === 'string' && path.replaceAll('\\', '/').includes(where))) return;
  if (times === '1') real.rmSync(process.env.DISK_IS); else if (times) real.writeFileSync(process.env.DISK_IS, `${code} ${where} ${times - 1}`);
  throw Object.assign(new Error(code), { code });
};
for (const name of ['renameSync', 'copyFileSync']) fs[name] = (from, to, ...more) => { look(from, to); return real[name](from, to, ...more); };
fs.openSync = (path, flags, ...more) => { if (/w/.test(String(flags ?? 'r'))) look(path); return real.openSync(path, flags, ...more); };
syncBuiltinESMExports();
