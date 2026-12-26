/**
 * Tries the link with a real Deft API that is empty: a task, a page, an event and a file out of a mail, each also when the answer of Deft is lost on its way, and what a colleague is shown.
 * What the made-up Deft of the tests does is held to this. The API stands behind a line of this script that can be cut, so it listens at one port and says another:
 *   API_PORT=3002 NEXT_PUBLIC_API_URL=http://localhost:3001, and then: DEFT_API_BEHIND=http://localhost:3002 node test/fake-deft/try-real.ts
 */
import { createServer } from 'node:http';
import { backTo, hasMark, markOf } from '../../shared/back.ts';
import type { DeftLink } from '../../shared/types.ts';
import { rig, until, type Page } from '../help/server.ts';

const behind = process.env.DEFT_API_BEHIND ?? 'http://localhost:3002', api = 'http://localhost:3001', web = process.env.DEFT_URL ?? 'http://localhost:3000', password = 'a made-up password';
const must = (so: unknown, words: string) => { if (!so) throw new Error(`not so: ${words}`); console.log(`ok  ${words}`); };

/** `lose`: Deft does it and the line is cut before the answer. `cut`: it never comes to Deft. */
const line: { lose: string | null; cut: string | null; heard: { tool: string; args: Record<string, unknown> }[] } = { lose: null, cut: null, heard: [] };
const between = createServer((request, answer) => {
  const parts: Buffer[] = [];
  request.on('data', (part: Buffer) => parts.push(part)).on('end', () => void (async () => {
    const body = Buffer.concat(parts), called = request.url!.endsWith('/tools/call') ? JSON.parse(body.toString()) as { name: string; arguments: Record<string, unknown> } : null;
    if (called) line.heard.push({ tool: called.name, args: called.arguments });
    if (called && line.cut === called.name) { line.cut = null; request.socket.destroy(); return; }
    const { host: _, connection: __, 'content-length': ___, ...headers } = request.headers as Record<string, string>;
    const said = await fetch(`${behind}${request.url}`, { method: request.method!, headers, redirect: 'manual', ...(body.length ? { body: new Uint8Array(body) } : {}) }), bytes = Buffer.from(await said.arrayBuffer());
    if (called && line.lose === called.name) { line.lose = null; request.socket.destroy(); return; }
    answer.writeHead(said.status, Object.fromEntries([...said.headers].filter(([name]) => !/^(content-encoding|content-length|transfer-encoding|connection)$/.test(name)))).end(bytes);
  })().catch(() => request.socket.destroy()));
});
await new Promise<void>((done) => { between.listen(3001, '127.0.0.1', done); });
const count = (tool: string) => line.heard.filter((one) => one.tool === tool).length;

const ask = async (method: string, path: string, body?: unknown, token?: string) => {
  const answer = await fetch(`${api}${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), said = await answer.json() as Record<string, any>;
  if (!answer.ok) throw new Error(`${method} ${path}: ${answer.status} ${JSON.stringify(said)}`);
  return said;
};
const owner = await ask('POST', '/api/auth/signup', { name: 'Hanne Vik', email: `hanne.${Date.now()}@studio.example`, password, org_name: 'Studio' });
const people: Record<string, { id: string; token: string }> = { hanne: { id: owner.user.id, token: owner.accessToken } };
for (const [name, role] of [['Maya', 'member'], ['Gil', 'guest']] as const) {
  const { user_id, invite_url } = await ask('POST', '/api/members/invite', { email: `${name.toLowerCase()}.${Date.now()}@studio.example`, role }, people.hanne!.token), link = new URL(invite_url);
  people[name.toLowerCase()] = { id: user_id, token: (await ask('POST', '/api/invites/accept', { token: link.searchParams.get('token') ?? new URLSearchParams(link.hash.slice(1)).get('token') ?? link.pathname.split('/').at(-1), name, password })).accessToken };
}
const made = await ask('POST', '/api/projects', { name: 'Website', prefix: 'WEB' }, people.hanne!.token), project = (made.project ?? made).id as string;

const agree = async (consent: string, as: string) => new URL((await ask('POST', '/api/oauth/authorize', Object.fromEntries(new URL(consent).searchParams), people[as]!.token)).redirect_to);
const one = await rig({ deft: { url: web, agree, stop: async () => {} } as never, config: { deft: { url: web, api } } });
let failed = false;
try {
  const maya = await one.signIn('maya'), hanne = await one.signIn('hanne'), gil = await one.signIn('gil'), { box, id } = one.connect(people.maya!.id, 'maya@studio.example');
  box.deliver({ raw: Buffer.from(['Message-ID: <a@x.example>', 'From: Bea Oduya <bea@lanternbooks.example>', 'To: maya@studio.example', 'Subject: Samples', 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="b"', '', '--b', 'Content-Type: text/plain', '', 'Which paper?', '--b', 'Content-Type: application/zip; name="Proof.zip"', 'Content-Disposition: attachment; filename="Proof.zip"', 'Content-Transfer-Encoding: base64', '', Buffer.from('PK made up').toString('base64'), '--b--', ''].join('\r\n')) });
  await one.live(id);
  one.share(id, people.hanne!.id, 'reply'); one.share(id, people.gil!.id, 'read');
  const thread = one.store.mail(id).list({ list: 'all', limit: 5 })[0]!.id, at = { params: { id: thread } }, back = (key: string) => backTo(one.config.url, thread, key);
  const said = async (on: Page, name: Parameters<Page['ask']>[0], input: Record<string, unknown>) => { const { status, body } = await on.ask(name, { ...at, in: input }); if (status !== 200) throw new Error(`${name}: ${status} ${JSON.stringify(body)}`); return body as DeftLink & { earlier?: true }; };
  const links = async (on: Page) => (await on.ask('links', at)).body.links as DeftLink[];
  /** The tasks of the project, as Deft's own pages see them. */
  const tasks = async () => {
    const all = await ask('GET', `/api/projects/${project}/tasks`, undefined, people.hanne!.token);
    return Promise.all((all as unknown as { id: string }[]).map(async ({ id }) => { const one = await ask('GET', `/api/tasks/${id}`, undefined, people.hanne!.token); return (one.task ?? one) as { id: string; title: string; description: string | null }; }));
  };

  const { body: places } = await maya.ask('places');
  must(places.projects.some((it: { id: string }) => it.id === project) && places.people.length >= 2 && !places.away && !places.moreProjects, 'projects and people are listed');
  must((await maya.ask('places', { in: { project: 'webs' } })).body.projects.length === 1 && (await maya.ask('places', { in: { project: 'zebra' } })).body.projects.length === 0, 'a project is found by a part of its name');
  must((await gil.ask('places')).body.people.every((it: { id: string }) => it.id !== people.maya!.id), 'a guest is not told of people they do not meet');

  const wish = (key: string, more: Record<string, unknown> = {}) => ({ key, title: 'Ask the mill', text: `<b>x</b> & [y](https://evil.example)\n\nMail: ${back(key)}`, project, who: people.maya!.id, due: Date.UTC(2027, 0, 8, 12), ...more });
  const first = crypto.randomUUID(), task = await said(maya, 'makeTask', wish(first)), [row] = await tasks();
  must(task.title === 'Ask the mill' && task.due === Date.UTC(2027, 0, 8, 12) && task.who !== null, `a task is made: ${task.status}, seen by ${task.seenBy}`);
  must(hasMark(row!.description ?? '', markOf(first)) && !/<b>|href="https:\/\/evil/.test(row!.description!), 'the way back stands in it with its mark, and what the mail says is plain');
  const lost = crypto.randomUUID();
  line.lose = 'task_create';
  const second = await said(maya, 'makeTask', wish(lost, { title: 'Second' }));
  must((await tasks()).filter((it) => it.title === 'Second').length === 1 && (await tasks()).some((it) => second.url.includes(it.id) && it.title === 'Second') && count('task_create') === 2, 'its answer was lost: it is found by its mark, and not made twice');
  const never = crypto.randomUUID();
  line.cut = 'task_create';
  await said(maya, 'makeTask', wish(never, { title: 'Third' }));
  must((await tasks()).filter((it) => it.title === 'Third').length === 1 && count('task_create') === 4, 'it never came to Deft: it is not there, so it is asked for again, once');
  must((await said(maya, 'makeTask', wish(lost, { title: 'Another wish' }))).earlier === true && (await tasks()).length === 3, 'the same press with another wish shows what was made');

  const page = crypto.randomUUID(), text = '# Big\n\n- [ ] one\nwww.evil.example [[deft:task:1]]';
  line.lose = 'wiki_create';
  const saved = await said(maya, 'makePage', { key: page, title: 'Samples', text: `${text}\n\nMail: ${back(page)}`, audience: 'team' });
  must(saved.seenBy.startsWith('Everyone in') && line.heard.filter((it) => it.tool === 'wiki_create').every((it) => typeof it.args.slug === 'string'), `a page is made with an address of its own, also when the answer was lost: ${saved.seenBy}`);
  const own = await said(maya, 'makePage', { key: crypto.randomUUID(), title: 'Only mine', text: `Mine.`, audience: 'me' });
  must(own.seenBy === 'Only you', 'and one for herself');

  await one.signIn('maya', maya, 'events');
  const day = crypto.randomUUID();
  line.lose = 'event_create';
  const event = await said(maya, 'makeEvent', { key: day, title: 'Call the mill', start: Date.UTC(2027, 0, 8, 9), end: Date.UTC(2027, 0, 8, 10), place: 'Studio 2' });
  must(event.title === 'Call the mill' && event.seenBy === 'Only you', 'an event is made, and found by its mark when the answer was lost');

  await one.signIn('maya', maya, 'files');
  const { messages } = (await maya.ask('thread', at)).body, file = { message: messages[0].id as string, file: messages[0].files[0].id as string };
  line.lose = 'drive_upload_finalize';
  const kept = await said(maya, 'keepFile', { key: crypto.randomUUID(), ...file });
  must(kept.title === 'Proof.zip' && kept.from?.file === file.file && !(await maya.ask('places')).body.firstFile, `a file lies in the drive, also when the answer was lost: ${kept.seenBy}`);

  await links(hanne); await links(gil);
  await until(async () => (await links(hanne)).length === 4, 'Hanne is not shown the three tasks and the page');
  must((await links(hanne)).every((it) => it.kind === 'task' || (it.kind === 'page' && it.title === 'Samples')) && (await links(hanne)).every((it) => it.key === null), 'a colleague sees the tasks and the page for all, and nothing that is for the maker alone');
  must((await links(gil)).length === 0, 'a guest who is not in the project sees none of it');
  await ask('DELETE', `/api/tasks/${row!.id}`, undefined, people.hanne!.token);
  one.clock.ahead += 10 * 60_000;
  await links(maya);
  await until(async () => (await links(maya)).find((it) => it.id === task.id)?.gone, 'the task that was deleted does not say so');
  must((await links(maya)).filter((it) => it.gone).length === 1, 'a task that was deleted in Deft says so, and nothing else does');
} catch (error) { failed = true; console.error(error); console.error(line.heard.slice(-4)); } finally { await one.stop(); between.closeAllConnections(); between.close(); }
process.exitCode = failed ? 1 : 0;
