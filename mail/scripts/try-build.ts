/** Starts the built server as its owner would, signs in through the small Deft and asks who that is. For CI, on every system. */
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { startFakeDeft } from '../test/fake-deft/index.ts';
import { Page } from '../test/help/server.ts';
import { filesIn, folder } from '../test/help/store.ts';

const place = folder(), deft = await startFakeDeft(), port = 18790, url = `http://localhost:${port}`, { data, keyFile } = filesIn(place.path);
const env = { ...process.env, DEFT_URL: deft.url, DEFT_EMAIL_PORT: String(port), DEFT_EMAIL_DATA: data, DEFT_EMAIL_KEY_FILE: keyFile };
const must = (true_: unknown, words: string) => { if (!true_) throw new Error(words); console.log(`ok  ${words}`); };

/** Runs until the server says that it is ready. */
const start = () => new Promise<() => Promise<void>>((done, fail) => {
  const server = spawn(process.execPath, [join(import.meta.dirname, '..', 'dist', 'server', 'main.js')], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  const ended = new Promise<void>((end) => server.once('exit', () => end()));
  server.once('exit', (code) => fail(new Error(`the server ended with ${code}`)));
  server.stdout.on('data', (text: Buffer) => { process.stdout.write(text); if (text.includes('Email is ready')) done(async () => { server.kill(); await ended; }); });
});

let stop = await start();
try {
  const maya = new Page(`http://127.0.0.1:${port}`);
  must((await (await fetch(`${maya.base}/`)).text()).includes('<div id="root">'), 'the page is there');
  must((await maya.ask('me')).status === 401, 'nobody is let in without a session');
  const begun = await maya.ask('signInStart', { in: { way: 'page', browser: maya.browser } }), back = await deft.agree(begun.body.url, 'u_maya');
  must(back.origin === url, 'Deft sends the browser back to this server');
  maya.session = (await maya.ask('signInFinish', { in: { code: back.searchParams.get('code'), state: back.searchParams.get('state'), browser: maya.browser } })).body.session;
  must((await maya.ask('me')).body.person?.name === 'Maya Lindqvist', '`me` says who signed in');
  await stop();
  stop = await start();
  must((await maya.ask('me')).status === 200, 'after another start the session still works');
} finally { await stop(); await deft.stop(); place.remove(); }
