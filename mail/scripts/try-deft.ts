/**
 * Tries this server with a real Deft API that is empty: makes a workspace with three people, signs them in to Email, takes one out, lets another only disconnect, and shows how each of them stands.
 *   DEFT_API_URL=http://localhost:3001 DEFT_URL=http://localhost:3000 node scripts/try-deft.ts [--wait]
 * With `--wait` nothing is hurried: it takes up to five minutes until the open page of the first one hears of it. Otherwise the clock of this server is set ahead.
 */
import { until, rig, type Page } from '../test/help/server.ts';

const api = process.env.DEFT_API_URL ?? 'http://localhost:3001', web = process.env.DEFT_URL ?? 'http://localhost:3000', wait = process.argv.includes('--wait'), password = 'a made-up password';
const must = (true_: unknown, words: string) => { if (!true_) throw new Error(`not so: ${words}`); console.log(`ok  ${words}`); };
const ask = async (method: string, path: string, body?: unknown, token?: string) => {
  const answer = await fetch(`${api}${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const said = await answer.json() as Record<string, any>;
  if (!answer.ok) throw new Error(`${method} ${path}: ${answer.status} ${JSON.stringify(said)}`);
  return said;
};

// The people, as Deft's own pages make them.
const owner = await ask('POST', '/api/auth/signup', { name: 'Hanne Vik', email: 'hanne@studio.example', password, org_name: 'Studio' });
const people: Record<string, { id: string; token: string }> = { hanne: { id: owner.user.id, token: owner.accessToken } };
const invite = async (name: string) => {
  const email = `${name.toLowerCase()}@studio.example`, { user_id, invite_url } = await ask('POST', '/api/members/invite', { email, role: 'member' }, people.hanne!.token);
  const link = new URL(invite_url), token = link.searchParams.get('token') ?? new URLSearchParams(link.hash.slice(1)).get('token') ?? link.pathname.split('/').at(-1);
  people[name.toLowerCase()] = { id: user_id, token: (await ask('POST', '/api/invites/accept', { token, name, password })).accessToken };
};
for (const name of ['Maya', 'Jonas']) await invite(name);

/** The page of Deft where a person agrees sends exactly this. */
const agree = async (consent: string, as: string) => new URL((await ask('POST', '/api/oauth/authorize', Object.fromEntries(new URL(consent).searchParams), people[as]!.token)).redirect_to);
const one = await rig({ deft: { url: web, agree, stop: async () => {} } as never, config: { deft: { url: web, api } } });
try {
  const pages: Record<string, Page> = {};
  for (const name of ['maya', 'jonas', 'hanne']) pages[name] = await one.signIn(name);
  const me = async (name: string) => { const { status, body } = await pages[name]!.ask('me'); return status === 200 ? body.role as string : body.error.code as string; };
  const stands = (name: string) => one.deps.auth.standing(one.person(people[name]!.id));
  must(await me('maya') === 'member' && await me('hanne') === 'owner', 'two people and the owner are signed in, each with the role Deft gives them');
  const { id: mailbox } = one.connect(people.maya!.id, 'maya@studio.example'), open = await pages.maya!.listen((await pages.maya!.ask('me')).body.event);

  await ask('DELETE', `/api/members/${people.maya!.id}`, {}, people.hanne!.token);
  const at = Date.now();
  if (!wait) { one.clock.ahead += 5 * 60_000; one.deps.events.say({ is: 'draft-gone', id: 'd' }, { person: one.person(people.maya!.id) }); }
  const heard = await open.next(), took = Math.round((Date.now() - at) / 1000);
  must(heard?.event.is === 'signed-out' && heard.event.why === 'refused', `taken out in Deft: her open page hears "refused"${wait ? ` after ${took} seconds` : ''}`);
  must(took <= 300 && stands('maya') === 'refused' && await me('maya') === 'refused', 'and so does every request of hers. She is refused, not only signed out');
  must(one.store.mailbox(mailbox) !== null, 'nothing of hers is deleted');

  const { grants } = await ask('GET', '/api/oauth/grants', undefined, people.jonas!.token);
  for (const grant of grants) await ask('DELETE', `/api/oauth/grants/${grant.id}`, undefined, people.jonas!.token);
  one.clock.ahead += 6 * 60_000;
  must(await me('jonas') === 'sign-in-again' && stands('jonas') === 'signed-out', 'somebody who only disconnects Email in Deft is signed out, not refused');
  must(await me('hanne') === 'owner', 'the third one notices nothing');
  await one.signIn('jonas', pages.jonas);
  must(await me('jonas') === 'member', 'and after a new sign-in all goes on');

  // As a member of the workspace again, with her old password.
  const back = await ask('POST', '/api/members/invite', { email: 'maya@studio.example', role: 'member' }, people.hanne!.token);
  must(back.user_id === people.maya!.id, 'she is invited again');
  one.store.db.prepare('UPDATE people SET profile_at = NULL').run();
  one.clock.ahead += 6 * 60_000;
  await me('hanne');
  await until(() => stands('maya') === 'signed-out', 'Deft lists her again, but that was not seen');
  must(true, 'Deft lists her again: she must only sign in');
} finally { await one.stop(); }
