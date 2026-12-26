/** Walks every route of the contract as everybody who might knock. A new route without a line in `cases` fails here. */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { api, type Api } from '../../shared/api.ts';
import { newMail } from '../../test/help/store.ts';
import { rig, type Asking, type Page, type Rig } from '../../test/help/server.ts';
import type { Refusal } from '../http.ts';
import { listOf } from '../team/index.ts';
import { guards, type AgentRight, type Person, type Right } from './access.ts';

type Kind = { asking: Asking; needs: Right | 'anyone' | 'open' | 'admin' };
let one: Rig;
let pages: Record<'maya' | 'jonas' | 'reader' | 'sorter' | 'replier' | 'manager' | 'hanne' | 'priya', Page>;
let personal: string, shared: string, elsewhere: string;
const uuid = () => crypto.randomUUID();
const ids = { reply: '', thread: '', message: '', label: '', draft: '', outgoing: '', action: '', agent: '', device: '', rule: '' };

/** Things of the mailbox `personal`, which is Maya's alone. */
beforeAll(async () => {
  one = await rig();
  // Somebody of another workspace, from a time when this server was theirs.
  const priya = await one.signIn('u_priya');
  one.store.setMeta('workspace', 'w_studio');
  const names = { maya: 'u_maya', jonas: 'u_jonas', hanne: 'u_hanne' } as const;
  const signed = Object.fromEntries(await Promise.all(Object.entries(names).map(async ([name, id]) => [name, await one.signIn(id)] as const))) as Record<keyof typeof names, Page>;
  // More colleagues, for each kind of access to the shared mailbox.
  for (const name of ['reader', 'sorter', 'replier', 'manager']) one.deft.people.push({ id: `u_${name}`, workspace: 'w_studio', name, email: `${name}@studio.example`, role: 'member', active: true });
  pages = { ...signed, priya, reader: await one.signIn('u_reader'), sorter: await one.signIn('u_sorter'), replier: await one.signIn('u_replier'), manager: await one.signIn('u_manager') };
  personal = one.connect('u_maya', 'maya@studio.example').id;
  shared = one.connect('u_jonas', 'hello@studio.example').id;
  elsewhere = one.connect('u_priya', 'priya@harbour.example').id;
  for (const may of ['read', 'sort', 'reply', 'manage'] as const) one.share(shared, { read: 'u_reader', sort: 'u_sorter', reply: 'u_replier', manage: 'u_manager' }[may], may);
});
afterAll(async () => { await one.stop(); });

/** Fills a mailbox with one of each thing, all of them of `person`. */
function furnish(mailbox: string, deftPerson: string): typeof ids {
  const { store } = one, { db } = store, file = store.mail(mailbox), person = one.person(deftPerson);
  file.setLabels([{ ref: 'work', name: 'Work', color: null }], 'label');
  const ref = `ref/${mailbox}/${uuid()}`;
  file.put([newMail({ ref })]);
  const { id: message, thread } = file.byRef(ref)!, draft = `d_${uuid()}`, outgoing = `o_${uuid()}`, action = uuid();
  db.prepare("INSERT INTO drafts (id, person, mailbox, key, thread, body, revision, saved_at, started_at) VALUES (?, ?, ?, ?, ?, '{}', 1, 1, 1)").run(draft, person, mailbox, uuid(), thread);
  db.prepare("INSERT INTO outgoing (id, person, mailbox, key, draft, revision, kind, state, subject, goes_at, made_at, message_id, sender) VALUES (?, ?, ?, ?, ?, 1, 'mail', 'held', 'Hi', 1, 1, 'x', 'x')").run(outgoing, person, mailbox, uuid(), draft);
  db.prepare("INSERT INTO actions (id, person, what, answer, at) VALUES (?, ?, '{}', '{}', 1)").run(action, person);
  db.prepare("INSERT INTO action_messages (action, message, mailbox, thread, before) VALUES (?, ?, ?, ?, '{}')").run(action, message, mailbox, thread);
  const reply = `w_${uuid()}`;
  db.prepare("INSERT INTO replies (id, person, mailbox, key, name, html, place, at) VALUES (?, ?, ?, ?, 'Hours', '<p>Nine to five.</p>', 0, 1)").run(reply, person, mailbox, uuid());
  const rule = `${mailbox}.r_${uuid()}`;
  db.prepare('UPDATE mailboxes SET rules = ? WHERE id = ?').run(JSON.stringify([{ id: rule, key: uuid(), on: true, when: { list: true }, then: { star: true }, labelName: null, since: 1, version: 1 }]), mailbox);
  const device = `dv_${uuid()}`, root = db.prepare('SELECT id FROM sessions WHERE person = ? ORDER BY made_at LIMIT 1').pluck().get(person) ?? '';
  db.prepare("INSERT INTO push_devices (id, person, root, mark, sealed, name, says, which, clears, made_at) VALUES (?, ?, ?, ?, x'00', 'x', 'that', 'needs', 0, 1)").run(device, person, root, device);
  return { reply, thread, message, label: file.labels()[0]!.id, draft, outgoing, action, agent: one.agent(deftPerson, ['read'], [mailbox]).id, device, rule };
}

/** One request for each route, about the things in `it`. `needs` is what a person must have in the mailbox. */
const cases: { [K in keyof Api]: (it: typeof ids & { mailbox: string }) => Kind } = {
  signInStart: () => ({ needs: 'open', asking: { in: { way: 'page', browser: 'b'.repeat(30) } } }),
  signInFinish: () => ({ needs: 'open', asking: { in: { code: 'x', state: 'x', browser: 'b'.repeat(30) } } }),
  signed: () => ({ needs: 'open', asking: { params: { what: 'nonsense' } } }),
  signOut: () => ({ needs: 'anyone', asking: {} }),
  me: () => ({ needs: 'anyone', asking: {} }),
  settings: () => ({ needs: 'anyone', asking: { in: {} } }),
  server: () => ({ needs: 'admin', asking: {} }),
  devices: () => ({ needs: 'anyone', asking: {} }),
  deviceKey: () => ({ needs: 'anyone', asking: {} }),
  addDevice: () => ({ needs: 'anyone', asking: { in: { name: 'x', says: 'that', which: 'needs', quiet: null, clears: false, endpoint: 'https://localhost/', keys: { p256dh: '', auth: '' } } } }),
  changeDevice: ({ device }) => ({ needs: 'manage', asking: { params: { id: device }, in: { says: 'who' } } }),
  dropDevice: ({ device }) => ({ needs: 'manage', asking: { params: { id: device } } }),
  guess: () => ({ needs: 'anyone', asking: { in: { email: 'a@b.example' } } }),
  connect: () => ({ needs: 'anyone', asking: { in: { kind: 'password', email: 'a@b.example', password: 'x' } } }),
  connectFinish: () => ({ needs: 'anyone', asking: { in: { code: 'x', state: 'x', browser: 'b'.repeat(30) } } }),
  reconnect: ({ mailbox }) => ({ needs: 'manage', asking: { params: { id: mailbox }, in: { kind: 'password', email: 'a@b.example', password: 'x' } } }),
  changeMailbox: ({ mailbox }) => ({ needs: 'manage', asking: { params: { id: mailbox }, in: { name: 'x' } } }),
  removeMailbox: ({ mailbox }) => ({ needs: 'manage', asking: { params: { id: mailbox } } }),
  addSendAs: ({ mailbox }) => ({ needs: 'manage', asking: { params: { id: mailbox }, in: { address: { name: '', email: 'a@b.example' } } } }),
  dropSendAs: ({ mailbox }) => ({ needs: 'manage', asking: { params: { id: mailbox, email: 'a@b.example' } } }),
  makeLabel: ({ mailbox }) => ({ needs: 'sort', asking: { params: { id: mailbox }, in: { name: 'x', color: null } } }),
  changeLabel: ({ label }) => ({ needs: 'manage', asking: { params: { id: label }, in: { name: 'x' } } }),
  dropLabel: ({ label }) => ({ needs: 'manage', asking: { params: { id: label } } }),
  checkNow: ({ mailbox }) => ({ needs: 'read', asking: { params: { id: mailbox } } }),
  threads: ({ mailbox }) => ({ needs: 'read', asking: { in: { where: 'inbox', mailbox } } }),
  thread: ({ thread }) => ({ needs: 'read', asking: { params: { id: thread } } }),
  threadsById: ({ thread }) => ({ needs: 'read', asking: { in: { ids: [thread] } } }),
  act: ({ thread }) => ({ needs: 'sort', asking: { in: { id: uuid(), threads: [{ id: thread, seen: 1 }], do: 'move', to: 'archive' } } }),
  undo: ({ action }) => ({ needs: 'sort', asking: { params: { id: action } } }),
  blocked: ({ mailbox }) => ({ needs: 'manage', asking: { params: { id: mailbox } } }),
  block: ({ mailbox }) => ({ needs: 'manage', asking: { params: { id: mailbox }, in: { email: 'a@b.example', on: true } } }),
  search: ({ mailbox }) => ({ needs: 'read', asking: { in: { q: 'x', mailbox } } }),
  people: () => ({ needs: 'anyone', asking: { in: { q: 'x' } } }),
  drafts: () => ({ needs: 'anyone', asking: {} }),
  newDraft: ({ mailbox, thread, message }) => ({ needs: 'reply', asking: { in: { mode: 'reply', mailbox, thread, answers: message, key: uuid() } } }),
  saveDraft: ({ draft }) => ({ needs: 'reply', asking: { params: { id: draft }, in: { revision: 1 } } }),
  rules: ({ mailbox }) => ({ needs: 'read', asking: { params: { id: mailbox }, in: { since: 0 } } }),
  tryRule: ({ mailbox }) => ({ needs: 'manage', asking: { params: { id: mailbox }, in: { when: { list: true }, then: { star: true } } } }),
  newRule: ({ mailbox }) => ({ needs: 'manage', asking: { params: { id: mailbox }, in: { key: uuid(), when: { list: true }, then: { star: true } } } }),
  changeRule: ({ rule }) => ({ needs: 'manage', asking: { params: { id: rule }, in: { on: true } } }),
  dropRule: ({ rule }) => ({ needs: 'manage', asking: { params: { id: rule }, in: { seen: 1 } } }),
  away: ({ mailbox }) => ({ needs: 'manage', asking: { params: { id: mailbox } } }),
  setAway: ({ mailbox }) => ({ needs: 'manage', asking: { params: { id: mailbox }, in: { on: false, from: null, until: null, text: '', outside: null, who: 'everybody' } } }),
  putBack: ({ thread }) => ({ needs: 'sort', asking: { params: { id: thread }, in: { id: uuid() } } }),
  notNow: ({ draft }) => ({ needs: 'reply', asking: { params: { id: draft } } }),
  dropDraft: ({ draft }) => ({ needs: 'reply', asking: { params: { id: draft } } }),
  send: ({ draft }) => ({ needs: 'reply', asking: { params: { id: draft }, in: { revision: 1, key: uuid() } } }),
  outgoing: () => ({ needs: 'anyone', asking: {} }),
  takeBack: ({ outgoing }) => ({ needs: 'reply', asking: { params: { id: outgoing } } }),
  hour: ({ outgoing }) => ({ needs: 'reply', asking: { params: { id: outgoing }, in: {} } }),
  settle: ({ outgoing }) => ({ needs: 'reply', asking: { params: { id: outgoing }, in: { key: uuid(), say: 'it-went' } } }),
  replies: () => ({ needs: 'anyone', asking: {} }),
  newReply: ({ mailbox }) => ({ needs: 'manage', asking: { in: { key: uuid(), name: 'x', html: '<p>x</p>', mailbox } } }),
  changeReply: ({ reply }) => ({ needs: 'manage', asking: { params: { id: reply }, in: { name: 'x', seen: 1 } } }),
  dropReply: ({ reply }) => ({ needs: 'manage', asking: { params: { id: reply }, in: { seen: 1 } } }),
  addFile: ({ draft }) => ({ needs: 'reply', asking: { params: { id: draft }, body: 'bytes' } }),
  draftFile: ({ draft }) => ({ needs: 'read', asking: { params: { id: draft, file: '1' } } }),
  file: ({ message }) => ({ needs: 'read', asking: { params: { id: message, file: '1' } } }),
  message: ({ message }) => ({ needs: 'read', asking: { params: { id: message } } }),
  addresses: ({ message }) => ({ needs: 'read', asking: { params: { id: message }, in: { outside: false } } }),
  source: ({ message }) => ({ needs: 'read', asking: { params: { id: message } } }),
  unsubscribe: ({ message }) => ({ needs: 'reply', asking: { params: { id: message }, in: { key: uuid(), to: 'x' } } }),
  answerInvite: ({ message }) => ({ needs: 'reply', asking: { params: { id: message }, in: { key: uuid(), answer: 'yes' } } }),
  places: () => ({ needs: 'anyone', asking: {} }),
  makeTask: ({ thread }) => ({ needs: 'read', asking: { params: { id: thread }, in: { key: uuid(), title: 'x', text: '', project: 'pr_site', who: null, due: null } } }),
  makePage: ({ thread }) => ({ needs: 'read', asking: { params: { id: thread }, in: { key: uuid(), title: 'x', text: '', audience: 'me' } } }),
  keepFile: ({ thread, message }) => ({ needs: 'read', asking: { params: { id: thread }, in: { key: uuid(), message, file: '1' } } }),
  makeEvent: ({ thread }) => ({ needs: 'read', asking: { params: { id: thread }, in: { key: uuid(), title: 'x', start: 1, end: 2, place: '' } } }),
  links: ({ thread }) => ({ needs: 'read', asking: { params: { id: thread } } }),
  panel: ({ thread }) => ({ needs: 'read', asking: { params: { id: thread } } }),
  askDefty: ({ thread, message }) => ({ needs: 'reply', asking: { params: { id: thread }, in: { key: uuid(), messages: [message], want: 'reply', answers: message, text: '', to: 'place-1', begun: false } } }),
  notes: ({ thread }) => ({ needs: 'read', asking: { params: { id: thread } } }),
  addNote: ({ thread }) => ({ needs: 'read', asking: { params: { id: thread }, in: { key: uuid(), text: 'x', mentions: [] } } }),
  access: ({ mailbox }) => ({ needs: 'read', asking: { params: { id: mailbox } } }),
  setAccess: ({ mailbox }) => ({ needs: 'manage', asking: { params: { id: mailbox }, in: { people: [], from: listOf(one.deps, mailbox) } } }),
  writing: ({ thread }) => ({ needs: 'reply', asking: { params: { id: thread }, in: { on: true } } }),
  agents: () => ({ needs: 'anyone', asking: {} }),
  newAgent: ({ mailbox }) => ({ needs: 'manage', asking: { in: { name: 'x', mailboxes: [mailbox], may: ['read'] } } }),
  dropAgent: ({ agent }) => ({ needs: 'manage', asking: { params: { id: agent } } }),
  agentLog: () => ({ needs: 'anyone', asking: { in: {} } }),
  events: () => ({ needs: 'anyone', asking: { in: { after: 0 } } }),
};
/** What belongs to one person, whoever else may use the mailbox. */
const OWN = new Set<keyof Api>(['undo', 'saveDraft', 'dropDraft', 'notNow', 'send', 'addFile', 'draftFile', 'dropAgent', 'changeDevice', 'dropDevice']);
/** Not walked with success, because it would end the session of the others. */
const ENDS = new Set<keyof Api>(['signOut']);
/** What these take away is truly gone after them. (`dropAgent` belongs here too once somebody builds it.) */
const REMOVES = new Set<keyof Api>(['removeMailbox', 'dropSendAs', 'dropLabel', 'dropDraft', 'dropReply', 'setAccess', 'dropDevice']);
/** These change the mailbox itself, so each request gets one that nobody else needs. */
const WHOLE = new Set<keyof Api>(['removeMailbox', 'setAccess']);
let mailboxes = 0;
const names = Object.keys(api) as (keyof Api)[];

/** "In": the person came through all checks. What the part then says does not matter here. */
const said = async (page: Page, name: keyof Api, asking: Asking) => {
  const stop = new AbortController(), answer = await page.request(name, asking);
  if (answer.headers.get('content-type')?.startsWith('text/event-stream')) { await answer.body!.cancel(); stop.abort(); return 'in'; }
  const { error } = await answer.json() as { error?: { code: string; text: string } };
  if (answer.status === 401 && error?.code === 'sign-in') return 'sign in';
  if (answer.status === 404 && error?.code === 'not-found') return `not here: ${error.text}`;
  if (answer.status === 403 && error?.code === 'not-allowed') return 'not allowed';
  if (answer.status === 400 && error?.code === 'not-understood') throw new Error(`the test sends a wrong request to ${name}: ${error.text}`);
  return 'in';
};
const HIDDEN = 'not here: This is not here.';
/** What access.ts says to somebody of another workspace, if ever one came so far. */
const stranger = (name: keyof Api, asking: Asking) => {
  const person = one.store.db.prepare("SELECT id, workspace, deft, name, email, role FROM people WHERE person = 'u_priya'").get() as Person;
  try { one.deps.access.guard(name, { who: { is: 'person', person, session: 's' }, in: structuredClone(asking.in), params: asking.params ?? {}, missing: [] }); return 'in'; }
  catch (error) { return `not here: ${(error as Refusal).text}`; }
};
/** An id that has never been, in the form of a real one. */
const nowhere = () => ({ reply: `w_${uuid()}`, mailbox: 'mb_nowhere', thread: `${personal}.tnowhere`, message: `${personal}.mnowhere`, label: `${personal}.lnowhere`, draft: 'd_nowhere', outgoing: 'o_nowhere', action: uuid(), agent: 'a_nowhere', device: 'dv_nowhere', rule: `${personal}.rnowhere` });

test('every route of the contract has its guard and its case', () => {
  expect(Object.keys(guards).sort()).toEqual([...names].sort());
  expect(Object.keys(cases).sort()).toEqual([...names].sort());
});

describe.each(names)('%s', (name) => {
  const route = api[name] as { open?: true; agent?: AgentRight };
  /** One request with things of its own: what one of them has removed, or sent, or taken back is not missing for the next. */
  const about = (mailbox: string, person: string) => {
    if (!WHOLE.has(name)) return cases[name]({ mailbox, ...furnish(mailbox, person) });
    const { id } = one.connect(person, `own${++mailboxes}@studio.example`);
    if (mailbox === shared) for (const may of ['read', 'sort', 'reply', 'manage'] as const) one.share(id, { read: 'u_reader', sort: 'u_sorter', reply: 'u_replier', manage: 'u_manager' }[may], may);
    return cases[name]({ mailbox: id, ...ids });
  };
  /** Said by the route itself, and not only by the checks before it. */
  const removed = async (page: Page, { asking }: Kind) => { const { status } = await page.ask(name, asking); return status; };

  test('without a session, and with a made-up one', async () => {
    const { needs, asking } = about(personal, 'u_maya');
    expect(needs === 'open').toBe(route.open === true);
    for (const session of [null, `es_${'x'.repeat(43)}`, `ea_${'x'.repeat(43)}`]) {
      const got = await said(one.page(session), name, asking);
      if (needs === 'open') expect(got).toBe(name === 'signed' ? 'not here: This address has run out.' : 'in'); else expect(got).toBe('sign in');
    }
  });

  test('people without access get the same answer as for something that does not exist', async () => {
    const { needs, asking } = about(personal, 'u_maya');
    if (needs === 'open' || needs === 'anyone' || needs === 'admin') return;
    // Somebody of another workspace has no session here, and no access either.
    expect([await said(pages.priya, name, asking), stranger(name, asking)]).toEqual(['sign in', HIDDEN]);
    // A colleague, and an owner of the workspace (an admin has no more right).
    for (const page of [pages.jonas, pages.hanne]) {
      expect(await said(page, name, asking)).toBe(HIDDEN);
      const [real, none] = await Promise.all([page.ask(name, asking), page.ask(name, cases[name](nowhere()).asking)]);
      expect([none.status, none.body]).toEqual([real.status, real.body]);
    }
  });

  test('people with access may do what their right allows and no more', async () => {
    const mine = about(personal, 'u_maya');
    if (mine.needs === 'open' || ENDS.has(name)) return;
    if (mine.needs === 'admin') {
      expect([await said(pages.maya, name, mine.asking), await said(pages.hanne, name, mine.asking)]).toEqual(['not allowed', 'in']);
      return;
    }
    expect(await said(pages.maya, name, mine.asking)).toBe('in');
    if (REMOVES.has(name)) expect(await removed(pages.maya, about(personal, 'u_maya'))).toBe(200);
    if (mine.needs === 'anyone') return;
    // The things of Jonas in the mailbox he shares, new ones for each request.
    const rank = { read: 1, sort: 2, reply: 3, manage: 4 }, theirs = () => about(shared, 'u_jonas'), { needs } = theirs();
    expect(await said(pages.jonas, name, theirs().asking)).toBe('in');
    for (const [page, has] of [[pages.reader, 'read'], [pages.sorter, 'sort'], [pages.replier, 'reply'], [pages.manager, 'manage']] as const) {
      const ownOnly = OWN.has(name) || (['takeBack', 'hour', 'settle'].includes(name) && has !== 'manage'), may = !ownOnly && rank[has] >= rank[needs as Right];
      expect(await said(page, name, theirs().asking), `${has} for ${name}`).toBe(may ? 'in' : HIDDEN);
      if (may && REMOVES.has(name)) expect(await removed(page, theirs()), `${has} for ${name}`).toBe(200);
    }
    expect(await said(pages.hanne, name, theirs().asking)).toBe(HIDDEN);
    expect(stranger(name, theirs().asking)).toBe(HIDDEN);
  });

  test('an agent’s key: without the right, with it, and for another mailbox', async () => {
    const { needs, asking } = about(personal, 'u_maya');
    if (needs === 'open') return;
    const all: AgentRight[] = ['read', 'file', 'draft'], server = pages.maya.server;
    const say = (may: AgentRight[], mailbox: string, more: Asking = asking) => said(one.inside(one.agent('u_maya', may, [mailbox]).key), name, { ...more, server });
    if (!route.agent) { expect(await say(all, personal)).toBe('not allowed'); return; }
    expect(await say(all.filter((right) => right !== route.agent), personal)).toBe('not allowed');
    if (name === 'saveDraft' || name === 'undo') {
      // It reaches only what it made itself, and a draft only until the person has touched it.
      const things = furnish(personal, 'u_maya'), { id, key } = one.agent('u_maya', [route.agent], [personal]), page = one.inside(key), own = { ...cases[name]({ mailbox: personal, ...things }).asking, server };
      expect(await said(page, name, own)).toBe(HIDDEN);
      one.store.db.prepare(`UPDATE ${name === 'undo' ? 'actions' : 'drafts'} SET agent = ? WHERE id = ?`).run(id, name === 'undo' ? things.action : things.draft);
      expect(await said(page, name, own)).toBe('in');
      if (name === 'saveDraft') {
        one.store.db.prepare('UPDATE drafts SET edited = 1 WHERE id = ?').run(things.draft);
        expect((await page.ask(name, own)).body.error.code).toBe('person-has-it');
      }
      return;
    }
    // A draft that answers a mail also takes the right to read it.
    const may: AgentRight[] = name === 'newDraft' ? ['read', route.agent] : [route.agent];
    if (name === 'newDraft') expect(await say([route.agent], personal)).toBe('not allowed');
    expect(await say(may, personal)).toBe('in');
    if (needs !== 'anyone') {
      expect(await say(may, shared)).toBe(HIDDEN);
      expect(await say(may, elsewhere, about(elsewhere, 'u_priya').asking)).toBe(HIDDEN);
    }
  });
});

describe('what the walk does not show', () => {
  const page = () => pages.maya;
  test('an agent can not use the bin, spam or `own`', async () => {
    const { thread } = furnish(personal, 'u_maya'), key = one.inside(one.agent('u_maya', ['file'], [personal]).key);
    const act = (what: object) => said(key, 'act', { server: page().server, in: { id: uuid(), threads: [{ id: thread, seen: 1 }], ...what } });
    expect([await act({ do: 'move', to: 'bin' }), await act({ do: 'move', to: 'spam' }), await act({ do: 'own', person: null }), await act({ do: 'move', to: 'archive' }), await act({ do: 'star', star: true })]).toEqual(['not allowed', 'not allowed', 'not allowed', 'in', 'in']);
  });
  test('an agent never may more than its person, also when the person loses access later', async () => {
    const { thread } = furnish(shared, 'u_jonas'), { key } = one.agent('u_replier', ['read', 'file'], [shared]), agent = one.inside(key), { server } = page();
    const act = () => said(agent, 'act', { server, in: { id: uuid(), threads: [{ id: thread, seen: 1 }], do: 'star', star: true } });
    expect(await act()).toBe('in');
    one.share(shared, 'u_replier', 'read');
    expect([await act(), await said(agent, 'thread', { params: { id: thread } })]).toEqual([HIDDEN, 'in']);
    one.store.db.prepare('DELETE FROM access WHERE mailbox = ? AND person = ?').run(shared, one.person('u_replier'));
    expect(await said(agent, 'thread', { params: { id: thread } })).toBe(HIDDEN);
    one.share(shared, 'u_replier', 'reply');
  });
  test('an agent reads only with the right to read, and one that only drafts sees its own drafts', async () => {
    const things = furnish(personal, 'u_maya'), { access } = one.deps, person = one.deps.auth.person(one.person('u_maya'))!;
    const agent = (may: AgentRight[]) => ({ is: 'agent' as const, person, agent: one.agent('u_maya', may, [personal]).id, name: 'Helper', may });
    const sees = (who: ReturnType<typeof agent>) => [{ mailbox: personal }, { thread: things.thread }, { message: things.message }, { label: things.label }].map((thing) => access.may(who, 'read', thing));
    for (const may of [['file'], ['draft'], ['file', 'draft']] as AgentRight[][]) {
      expect(sees(agent(may)), may.join()).toEqual([false, false, false, false]);
      expect(access.mailboxes(agent(may)), may.join()).toEqual([]);
      // What it is there for goes on: sorting with the right to file, answering with the right to draft, and neither with the other one.
      expect((['sort', 'reply', 'manage'] as const).map((right) => access.may(agent(may), right, { thread: things.thread })), may.join()).toEqual([may.includes('file'), may.includes('draft'), false]);
    }
    const reader = agent(['read']), writer = agent(['draft']), filer = agent(['file']);
    expect([sees(reader), access.mailboxes(reader), access.may(reader, 'reply', { mailbox: personal })]).toEqual([[true, true, true, true], [personal], false]);
    const drafts = [reader, writer, filer].map((who) => { one.store.db.prepare('UPDATE drafts SET agent = ? WHERE id = ?').run(who.agent, things.draft); return [access.may(who, 'read', { draft: things.draft }), access.may(who, 'reply', { draft: things.draft })]; });
    expect(drafts).toEqual([[true, false], [true, true], [false, false]]);
    expect(access.may(writer, 'read', { draft: things.draft })).toBe(false);
    expect([access.may({ is: 'person', person, session: '' }, 'manage', { device: things.device }), access.may(reader, 'manage', { device: things.device })]).toEqual([true, false]);
  });
  test('a mailbox that is no longer shared is closed to all but its owner', async () => {
    const { thread } = furnish(shared, 'u_jonas');
    one.store.changeMailbox(shared, { shared: false });
    expect([await said(pages.manager, 'thread', { params: { id: thread } }), await said(pages.jonas, 'thread', { params: { id: thread } })]).toEqual([HIDDEN, 'in']);
    one.store.changeMailbox(shared, { shared: true });
  });
  test('of several threads only the open ones reach the part, and it is told which are missing', async () => {
    const mine = furnish(personal, 'u_maya').thread, theirs = furnish(shared, 'u_jonas').thread;
    const asked = { who: (await one.deps.auth.who(new Request('http://x/', { headers: { Authorization: `Bearer ${page().session}` } }), 'me', {}))!, in: { ids: [mine, theirs] }, params: {}, missing: [] as string[] };
    one.deps.access.guard('threadsById', asked);
    expect(asked).toMatchObject({ in: { ids: [mine] }, missing: [theirs] });
  });
  test('an answer can not mix two mailboxes', async () => {
    const both = one.connect('u_maya', 'second@studio.example').id, first = furnish(personal, 'u_maya');
    const answer = await page().ask('newDraft', { in: { mode: 'reply', mailbox: both, thread: first.thread, key: uuid() } });
    expect([answer.status, answer.body.error.code]).toEqual([400, 'not-understood']);
  });
  test('changing a draft: what belongs together is looked at as it will be, what is there and allowed only for what changes', async () => {
    const both = one.connect('u_maya', 'third@studio.example').id, first = furnish(personal, 'u_maya'), other = furnish(both, 'u_maya'), theirs = furnish(shared, 'u_jonas'), { db } = one.store;
    const save = async (change: object) => { const { status, body } = await page().ask('saveDraft', { params: { id: first.draft }, in: { revision: db.prepare('SELECT revision FROM drafts WHERE id = ?').pluck().get(first.draft), ...change } }); return status === 200 ? 'saved' : body.error.code as string; };
    const is = (thread: string | null, answers: string | null) => { db.prepare('UPDATE drafts SET mailbox = ?, thread = ?, answers = ? WHERE id = ?').run(personal, thread, answers, first.draft); };
    db.prepare('UPDATE drafts SET body = ? WHERE id = ?').run(JSON.stringify({ mode: 'reply', from: 'maya@studio.example', to: [], cc: [], bcc: [], subject: '', html: '', signature: true }), first.draft);
    // The mail it answers is gone. The page sends everything it knows with each save.
    is(`${personal}.tgone`, `${personal}.mgone`);
    expect(await save({ mailbox: personal, thread: `${personal}.tgone`, answers: `${personal}.mgone`, html: '<p>x</p>' })).toBe('saved');
    // Something that is not there, or is somebody else's, can not be put in.
    expect([await save({ thread: `${personal}.tother` }), await save({ answers: `${personal}.mother` }), await save({ mailbox: shared, thread: theirs.thread, answers: theirs.message })]).toEqual(['not-found', 'not-found', 'not-found']);
    // The mailbox alone: the draft would then answer a mail in another one.
    is(first.thread, first.message);
    expect([await save({ mailbox: both }), await save({ thread: other.thread }), await save({ answers: other.message })]).toEqual(['not-understood', 'not-understood', 'not-understood']);
    // A new mail names nothing but its mailbox.
    is(null, null);
    expect([await save({ mailbox: both, thread: null, answers: null }), db.prepare('SELECT mailbox FROM drafts WHERE id = ?').pluck().get(first.draft)]).toEqual(['saved', both]);
    expect(await save({ mailbox: elsewhere })).toBe('not-found');
  });
  test('a press that comes again gets its mail only for the same person, key and draft', async () => {
    const { draft } = furnish(personal, 'u_maya'), another = furnish(personal, 'u_maya').draft, { db } = one.store, key = uuid();
    db.prepare('UPDATE outgoing SET key = ? WHERE draft = ?').run(key, draft);
    db.prepare('UPDATE drafts SET sent_at = 1 WHERE id = ?').run(draft);
    const press = async (id: string, who = page()) => { const { status, body } = await who.ask('send', { params: { id }, in: { revision: 1, key } }); return status === 200 ? body.draft as string : body.error.code as string; };
    expect([await press(draft), await press(another), await press('d_nowhere'), await press(draft, pages.jonas)]).toEqual([draft, 'not-understood', 'not-understood', 'not-found']);
  });
  test('a signed address opens one thing for one session, for minutes', async () => {
    const { message, thread: _ } = furnish(shared, 'u_jonas'), { auth } = one.deps;
    const who = (await auth.who(new Request('http://x/', { headers: { Authorization: `Bearer ${pages.replier.session}` } }), 'me', {}))!;
    const { address, until } = auth.sign(who, { message, part: 'file:1' });
    const open = async (path: string) => (await fetch(one.running.url + path)).status;
    expect(until - one.now()).toBeLessThanOrEqual(10 * 60_000);
    expect(await open(address)).toBe(501);
    expect(auth.signed(address.split('/').at(-1)!)).toEqual({ message, part: 'file:1' });
    const [payload, mark] = address.split('/').at(-1)!.split('.') as [string, string];
    const other = Buffer.from(Buffer.from(payload, 'base64url').toString().replace('file:1', 'file:2')).toString('base64url');
    expect([await open(`/api/signed/${other}.${mark}`), await open(`/api/signed/${payload}`), await open(`/api/signed/${payload}.x`)]).toEqual([404, 404, 404]);
    // Access is asked for when it is used, not only when it was made.
    one.store.db.prepare('DELETE FROM access WHERE mailbox = ? AND person = ?').run(shared, one.person('u_replier'));
    expect(await open(address)).toBe(404);
    one.share(shared, 'u_replier', 'reply');
    expect(await open(address)).toBe(501);
    one.clock.ahead += 11 * 60_000;
    expect(await open(address)).toBe(404);
    const fresh = auth.sign(who, { message, part: 'file:1' }).address;
    expect(await open(fresh)).toBe(501);
    await pages.replier.ask('signOut');
    expect(await open(fresh)).toBe(401);
    await one.signIn('u_replier', pages.replier);
  });
});

test('a person’s own mailboxes come first, then the shared ones', async () => {
  const { mailboxes } = (await pages.maya.ask('me')).body as { mailboxes: { id: string; mine: boolean }[] };
  one.share(shared, 'u_maya', 'read');
  const after = (await pages.maya.ask('me')).body.mailboxes as { id: string; mine: boolean }[];
  expect(after.map((box) => box.id)).toEqual([...mailboxes.map((box) => box.id), shared]);
  expect(after.at(-1)!.mine).toBe(false);
  expect(after[0]!.id).toBe(personal);
  one.store.db.prepare('DELETE FROM access WHERE mailbox = ? AND person = ?').run(shared, one.person('u_maya'));
});
