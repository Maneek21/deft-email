/**
 * What the server takes beside a true Deft: DEFT_FOLDER=<the compose files of Deft> node test/beside/measure.ts [mails in each mailbox] [people]
 * It prints how large the image is, the memory when nobody uses it, while one mailbox fills and while the others do, with all of them there, and the room of the data. As walk.ts it needs root, Docker, Dovecot and Postfix.
 */
import { Page } from '../help/server.ts';
import { size, sleep, Town, until } from './town.ts';

const mails = Number(process.argv[2] ?? 50_000), count = Number(process.argv[3] ?? 5), API = 'http://127.0.0.1:3001', password = 'a made-up password 7', users = Array.from({ length: count }, (_, i) => `person${i + 1}@home.example`), began = Date.now();
const town = new Town(), say = (what: string, is: string) => console.log(`${String(Math.round((Date.now() - began) / 1000)).padStart(5)} s  ${what.padEnd(58)} ${is}`);
const ask = async (path: string, body: unknown, token?: string) => {
  const answer = await fetch(`${API}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) }), said = await answer.json() as Record<string, any>;
  if (!answer.ok) throw new Error(`${path}: ${answer.status} ${JSON.stringify(said)}`);
  return said;
};
const inside = (...command: string[]) => town.email('exec', '-T', 'email', ...command);
/** What the processes in the container hold, without what the system keeps of files, in MB. The second number is the most there ever was, with that. */
const memory = () => { const text = inside('sh', '-c', 'grep "^anon " /sys/fs/cgroup/memory.stat; cat /sys/fs/cgroup/memory.peak'), [, now, peak] = /anon (\d+)\s+(\d+)/.exec(text) ?? []; return { now: Math.round(Number(now) / 1e6), peak: Math.round(Number(peak) / 1e6) }; };
const data = () => Number(/^(\d+)/m.exec(inside('du', '-sm', '/data'))![1]);
const calm = async (what: string) => { const all: number[] = []; for (let i = 0; i < 20; i++) { all.push(memory().now); await sleep(1000); } all.sort((a, b) => a - b); say(what, `${all[10]} MB (${all[0]} to ${all.at(-1)})`); };

/** Six of ten are short, most of the others have some layout, and three of a hundred carry a file. */
const words = 'sample order price shipment meeting contract invoice paper colour weight delivery question thanks tomorrow studio print proof finish matte quote'.split(' ');
const text = (seed: number, long: number) => Array.from({ length: long }, (_, i) => words[(seed * 7 + i * 13 + ((seed * i) >> 3)) % words.length]).join(' ');
const mail = (i: number, to: string, at: number): Buffer => {
  const answers = i % 5 && i > 5 ? `In-Reply-To: <m${i - (i % 5)}.${to}>\r\nReferences: <m${i - (i % 5)}.${to}>\r\n` : '', head = `Message-ID: <m${i}.${to}>\r\nFrom: Person ${i % 900} <person${i % 900}@northwind.example>\r\nTo: ${to}\r\nSubject: ${i % 5 ? 'Re: ' : ''}${text(i - (i % 5), 5)}\r\nDate: ${new Date(at).toUTCString()}\r\n${answers}MIME-Version: 1.0\r\n`;
  const plain = `Content-Type: text/plain; charset=utf-8\r\n\r\n${text(i, 200)}\r\n`, html = () => `Content-Type: text/html; charset=utf-8\r\n\r\n<html><body><table>${Array.from({ length: 60 }, (_, k) => `<tr><td style="padding:4px 12px;font-family:Arial,sans-serif;color:#333333">${text(i + k, 30)}</td></tr>`).join('')}</table></body></html>\r\n`;
  if (i % 100 < 3) return Buffer.from(`${head}Content-Type: multipart/mixed; boundary="b"\r\n\r\n--b\r\n${plain}--b\r\nContent-Type: application/pdf; name="file.pdf"\r\nContent-Disposition: attachment; filename="file.pdf"\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.alloc(110_000, i).toString('base64').replace(/.{76}/g, '$&\r\n')}\r\n--b--\r\n`);
  return Buffer.from(head + (i % 10 < 6 ? plain : html()));
};

try {
  await town.begin(users);
  let raw = 0;
  for (const user of users) { const box = town.house.box(user, { folders: ['Sent'] }), now = Date.now(); for (let i = 0; i < mails; i++) { const at = now - (mails - i) * 600_000, one = mail(i, user, at); raw += one.length; box.deliver({ raw: one, at, unread: i % 50 === 0 }); } }
  say(`${count} mailboxes with ${mails} mails each lie at the provider`, `${Math.round(raw / 1e6 / count)} MB each`);
  await town.startDeft();
  town.email('up', '-d', ...(process.env.MORE_COMPOSE ? ['--no-build'] : ['--build']), '--wait');
  say('The image, unpacked', `${Math.round(size('deft-email') / 1e6)} MB`);
  await calm('Memory, when nobody has come yet');

  const owner = await ask('/api/auth/signup', { name: 'Person 1', email: 'person1@studio.example', password, org_name: 'Studio' }), tokens: string[] = [owner.accessToken];
  for (let i = 2; i <= count; i++) {
    const { invite_url } = await ask('/api/members/invite', { email: `person${i}@studio.example`, role: 'member' }, tokens[0]);
    tokens.push((await ask('/api/invites/accept', { token: new URLSearchParams(new URL(invite_url).hash.slice(1)).get('token'), name: `Person ${i}`, password })).accessToken);
  }
  const door = /#\/door\/(\S+)/.exec(town.email('logs', 'email'))![1]!, pages: Page[] = [];
  for (const token of tokens) {
    const page = new Page('http://127.0.0.1:8790'), begun = await page.ask('signInStart', { in: { way: 'page', browser: page.browser }, headers: { 'X-Email-Door': door } }), back = new URL((await ask('/api/oauth/authorize', Object.fromEntries(new URL(begun.body.url).searchParams), token)).redirect_to);
    page.session = (await page.ask('signInFinish', { in: { code: back.searchParams.get('code'), state: back.searchParams.get('state'), browser: page.browser } })).body.session;
    page.server = (await page.ask('me')).body.server;
    pages.push(page);
  }
  await calm(`Memory, when ${count} people are signed in and have no mailbox`);
  const connect = async (i: number) => { const { status, body } = await pages[i]!.ask('connect', { in: { kind: 'password', email: users[i], password: town.house.password, servers: { imap: { host: 'mail.example', port: 993, tls: 'tls' }, smtp: { host: 'mail.example', port: 465, tls: 'tls' } } } }); if (status !== 200) throw new Error(JSON.stringify(body)); };
  const stands = async (i: number) => (await pages[i]!.ask('me')).body.mailboxes[0]?.health as { state: string; done?: number };
  const fill = async (some: number[], what: string) => {
    const at = Date.now(), seen: number[] = [];
    for (const i of some) await connect(i);
    await until(async () => { seen.push(memory().now); return (await Promise.all(some.map(stands))).every((one) => one.state === 'live'); }, `${what} did not come to its end`, 60 * 60_000);
    seen.sort((a, b) => a - b);
    say(`Memory, while ${what}`, `${seen[Math.floor(seen.length / 2)]} MB in the middle, ${seen.at(-1)} MB at most, for ${Math.round((Date.now() - at) / 1000)} seconds`);
  };
  await fill([0], 'one mailbox fills');
  say('Room of the data with one mailbox', `${data()} MB`);
  if (count > 1) await fill(pages.slice(1).map((_, i) => i + 1), `${count - 1} mailboxes fill at once`);
  await sleep(60_000);
  await calm(`Memory, with all ${count} mailboxes and nobody at the page`);
  for (let round = 0; round < 10; round++) await Promise.all(pages.map(async (page) => { const { body } = await page.ask('threads', { in: { where: 'inbox' } }); for (const { id } of (body.threads as { id: string }[]).slice(0, 5)) await page.ask('thread', { params: { id } }); await page.ask('search', { in: { q: words[round]! } }); }));
  await calm(`Memory, after all ${count} have read and searched`);
  say('The most the container ever had, with the files the system keeps', `${memory().peak} MB`);
  say(`Room of the data with ${count} mailboxes`, `${data()} MB`);
  town.email('restart', 'email');
  await sleep(60_000);
  await calm('Memory, a minute after a new start');
} finally { await town.end(); }
process.exit(0);
