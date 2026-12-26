/**
 * Starts Email on one's own computer. `Start Email.cmd` and `start.sh` call this, and so does `npm run email`.
 * This one file is plain old JavaScript, so that a Node that is too old can still read it and say what to do.
 */
import { readFileSync } from 'node:fs';

const wanted = /\d+(\.\d+)*/.exec(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).engines.node)[0];
const parts = (version) => version.split('.').map(Number);
const old = parts(process.versions.node).map((part, i) => part - (parts(wanted)[i] || 0)).find((difference) => difference !== 0) < 0;

if (old) {
  console.error(`\n  Email needs Node.js ${wanted} or newer, and this computer has ${process.versions.node}.\n  Get the newest one marked LTS from https://nodejs.org/en/download, install it, then start Email again.\n`);
  process.exitCode = 1;
} else {
  // The name of the window. Windows would write the whole path of Node into it.
  if (process.platform === 'win32') process.title = 'Email';
  // Node says of some of its own parts that they are new. That is nothing for the person at the window.
  process.removeAllListeners('warning');
  const { run } = await import('./own/main.ts');
  process.exitCode = await run(process.argv.slice(2));
  // Whatever still holds on, the window is done.
  process.exit();
}
