/** Starts `npm run dev` as a person would, signs in, sees the made-up mail and lets a new one arrive. For CI, on every system. */
import { spawn, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { agree } from '../test/fake-deft/index.ts';
import { Page, until } from '../test/help/server.ts';

const windows = process.platform === 'win32', url = 'http://localhost:5190';
const must = (true_: unknown, words: string) => { if (!true_) throw new Error(words); console.log(`ok  ${words}`); };

// Through the shell, because npm is a script on Windows. A group of its own, so that all of it can be ended.
const dev = spawn('npm run dev', { cwd: join(import.meta.dirname, '..'), shell: true, detached: !windows, stdio: ['pipe', 'pipe', 'inherit'] });
let said = '', ended = false;
dev.stdout.on('data', (text: Buffer) => { process.stdout.write(text); said += text; });
dev.once('exit', () => { ended = true; });

try {
  await until(() => { if (ended) throw new Error('`npm run dev` ended by itself'); return said.includes('Ctrl+C ends it'); }, '`npm run dev` did not say that it is ready', 60_000);
  const maya = new Page(url), inbox = async () => (await maya.ask('threads', { in: { where: 'inbox' } })).body;
  must((await (await fetch(url)).text()).includes('<div id="root">'), 'the page is there');
  const begun = await maya.ask('signInStart', { in: { way: 'page', browser: maya.browser } }), back = await agree(begun.body.url, 'u_maya');
  must(back.origin === url, 'the made-up Deft sends the browser back to the page');
  maya.session = (await maya.ask('signInFinish', { in: { code: back.searchParams.get('code'), state: back.searchParams.get('state'), browser: maya.browser } })).body.session;
  const { total } = await inbox();
  must(total > 0, `${total} conversations of made-up mail are in the inbox`);
  dev.stdin.write('\n');
  await until(async () => (await inbox()).total === total + 1, 'no new mail after Enter', 20_000);
  must(true, 'Enter lets a new mail arrive');
} finally {
  if (ended) { /* nothing to end */ } else if (windows) spawnSync('taskkill', ['/pid', String(dev.pid), '/t', '/f']); else process.kill(-dev.pid!, 'SIGTERM');
}
