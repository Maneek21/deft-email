/// <reference types="node" />
/**
 * The real server with the same made-up mail as the stand-in, so that one journey can be walked on both: the projects `real-desk` and `real-phone`.
 * The mail comes in through made-up mailboxes, is read, stored and served like any other. The switches of the stand-in do here what they stand for.
 */
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import type { Page, Request } from '@playwright/test';
import { Pictures } from '../../server/content/outside.ts';
import { routes as content } from '../../server/content/index.ts';
import { FakeMailbox, mime } from '../../server/providers/fake/index.ts';
import { sql } from '../../server/sync/file.ts';
import { PEOPLE as DEFT, PROJECTS, WORKSPACES } from '../../test/fake-deft/index.ts';
import { rig, until, type Page as Caller, type Rig } from '../../test/help/server.ts';
import { talk, LABELS } from '../src/data/stand-in/deft.ts';
import { many } from '../src/data/stand-in/many.ts';
import { BOXES, ME, person, TEAM } from '../src/data/stand-in/people.ts';
import { arrivals, seeds, type At, type Seed } from '../src/data/stand-in/seeds.ts';
import { esc, md, plain } from '../src/data/stand-in/text.ts';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC', 'base64'), SHOP = 'pictures.example';
/** The faces of the made-up colleagues lie at their Deft. */
const PLACE = join(import.meta.dirname, '../src/data/stand-in/faces'), FACES = readdirSync(PLACE);
const TYPES = { pdf: 'application/pdf', image: 'image/png', doc: 'application/msword', sheet: 'application/vnd.ms-excel', zip: 'application/zip' };
if (!WORKSPACES.w_saltmarsh) {
  WORKSPACES.w_saltmarsh = 'Saltmarsh Studio';
  for (const { id, name, email } of TEAM) DEFT.push({ id: `s_${id}`, workspace: 'w_saltmarsh', name, email, role: id === ME ? 'owner' : 'member', active: true, ...(FACES.includes(`${id}.webp`) ? { avatar_url: `/avatars/${id}.webp` } : {}) });
  PROJECTS.push({ id: 'kestrel', workspace: 'w_saltmarsh', name: 'Kestrel', prefix: 'KES' });
}

const lines = (bytes: Buffer) => bytes.toString('base64').replace(/.{76}/g, '$&\r\n');
const stamp = (at: number) => new Date(at).toISOString().replace(/[-:]|\.000/g, '');
type Part = { type: string; name?: string; cid?: string; bytes: Buffer };
/** One mail of a seed, as its sender would have sent it. */
function letter(seed: Seed, i: number, box: (typeof BOXES)[number], port: string): Buffer {
  const [from, at, text, more = {}] = seed.m[i]!, outside = [...new Set(seed.m.map(([one]) => one).filter((id) => !person(id).team))], address = (id: string) => ({ name: person(id).name, email: person(id).email });
  const to = more.to ?? (outside.includes(from) ? [box.email] : outside.length ? outside : [ME]);
  const page = (more.page ?? md(text)).replace(/mail-file:/g, 'cid:').replace(/mail-picture:(\d+)/g, `http://${SHOP}:${port}/${seed.id}-$1.png`) + (more.quoted ? `<blockquote type="cite"><p>${esc(more.quoted).replace(/\n/g, '<br>')}</p></blockquote>` : '');
  const answers = seed.m.slice(0, i).map((_, n) => `${seed.id}-${n + 1}@made-up.example`), leave = more.leave;
  const files: Part[] = (more.files ?? []).map((one) => ({ type: one.name.endsWith('.jpg') ? 'image/jpeg' : TYPES[one.kind], name: one.name, bytes: one.kind === 'image' ? PNG : Buffer.from(`%PDF-1.4 ${one.name}`), ...(one.inline ? { cid: one.id } : {}) }));
  if (more.invite) {
    const { title, start, end, place, organiser, repeats } = more.invite, who = address(organiser);
    files.unshift({ type: 'text/calendar; charset=utf-8; method=REQUEST', bytes: Buffer.from(['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Made up//EN', 'METHOD:REQUEST', 'BEGIN:VEVENT', `UID:${seed.id}@made-up.example`, `DTSTAMP:${stamp(at)}`, `DTSTART:${stamp(start)}`, `DTEND:${stamp(end)}`,
      ...(repeats ? ['RRULE:FREQ=WEEKLY;COUNT=3'] : []), `SUMMARY:${title}`, `LOCATION:${place}`, `ORGANIZER;CN=${who.name}:mailto:${who.email}`, ...to.map((id) => `ATTENDEE;CN=${address(id).name};PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${address(id).email}`), 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n')) });
  }
  const mail = Buffer.from(mime({
    from: address(from), to: to.map(address), cc: (more.cc ?? []).map(address), subject: i ? `Re: ${seed.subject}` : seed.subject, at, messageId: `${seed.id}-${i + 1}@made-up.example`, answers, text: plain(md(text)), html: page,
    ...(leave ? { headers: { 'List-Id': `<${seed.id}.example>`, 'List-Unsubscribe': leave.way === 'press' ? `<https://${leave.to}/leave>` : leave.way === 'mail' ? `<mailto:${leave.to}>` : `<${leave.to}>`, ...(leave.way === 'press' ? { 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } : {}) } } : {}),
  })).toString('latin1');
  if (!files.length) return Buffer.from(mail, 'latin1');
  const cut = mail.indexOf('Content-Type:'), kind = files.every((one) => one.cid) ? 'related' : 'mixed';
  return Buffer.from(`${mail.slice(0, cut)}Content-Type: multipart/${kind}; boundary="around"\r\n\r\n--around\r\n${mail.slice(cut)}${files.map((one) => `--around\r\nContent-Type: ${one.type}\r\n${one.cid ? `Content-ID: <${one.cid}>\r\nContent-Disposition: inline; filename="${one.name}"\r\n`
    : one.name ? `Content-Disposition: attachment; filename="${one.name}"\r\n` : ''}Content-Transfer-Encoding: base64\r\n\r\n${lines(one.bytes)}\r\n`).join('')}--around--\r\n`, 'latin1');
}

declare global { interface Window { /** Ends the stream of events in this tab. */ cutStream?: () => void } }
export type Heard = { line: string; server: string | null; body: Record<string, unknown> | null };
export class RealSite {
  readonly rig: Rig; readonly heard: Heard[] = [];
  private readonly shop: Server; private readonly page: Page; private readonly at: At;
  /** Our own names in place of those of the stand-in, and back. */
  private readonly names = new Map<string, string>();
  private readonly boxes = new Map<string, { id: string; box: FakeMailbox }>();
  /** The server does what fits these, and nobody hears of it. */
  lost: RegExp | null = null; lostNow = 0;
  /** And with it the line goes, so that no event tells of it either. */
  cut = false;
  private person!: Caller; /** The colleagues, each at a page of their own. */ private readonly others = new Map<string, Caller>(); private away = false; private begun = false; private came = 0;
  private constructor(one: Rig, shop: Server, page: Page, day: Date) {
    this.rig = one; this.shop = shop; this.page = page;
    this.at = (days, clock) => { const [h = 0, m = 0] = clock.split(':').map(Number); return Date.parse(`${new Date(day.getTime() + days * 86_400_000).toISOString().slice(0, 10)}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00+01:00`); };
  }

  static async start(page: Page, built: string, port: number, day: Date): Promise<RealSite> {
    const shop = createServer((_, say) => { say.setHeader('Content-Type', 'image/png'); say.end(PNG); });
    await new Promise<void>((go) => shop.listen(0, '127.0.0.1', go));
    const pictures = new Pictures({ allowed: () => true, ports: new Set(['', String((shop.address() as AddressInfo).port)]), lookup: (_host, done) => done(null, [{ address: '127.0.0.1', family: 4 }]) });
    const one = await rig({ page: built, config: { port, url: `http://localhost:${port}` }, parts: { content: { routes: (deps) => content(deps, pictures) } } });
    one.clock.ahead = day.getTime() - Date.now();
    one.deft.teams.push({ id: 't_studio', workspace: 'w_saltmarsh', name: 'Studio', members: TEAM.map(({ id }) => `s_${id}`) });
    for (const name of FACES) one.deft.pictures.set(`/avatars/${name}`, new Uint8Array(readFileSync(join(PLACE, name))));
    return new RealSite(one, shop, page, day);
  }
  async stop() { await this.rig.stop(); this.shop.closeAllConnections(); this.shop.close(); }

  /** Everything the stand-in begins with, but the mail on its way: that is made by sending. */
  async fill(rows: number): Promise<void> {
    if (this.begun) return;
    const { rig: one, at } = this, port = String((this.shop.address() as AddressInfo).port);
    this.person = await one.signIn(`s_${ME}`);
    for (const { id } of TEAM) if (id !== ME) this.others.set(id, await one.signIn(`s_${id}`));
    const all = [...seeds(at).filter((seed) => seed.id !== 'sched'), ...many(at, rows)];
    for (const box of BOXES) {
      const made = one.connect(`s_${ME}`, box.email, { style: box.folders ? 'folders' : 'labels', name: 'Ines Marlow', now: one.now, labels: LABELS.filter((label) => label.mailbox === box.id).map(({ id, name, color }) => ({ ref: id, name, color })) });
      this.boxes.set(box.id, made); this.names.set(box.id, made.id);
      one.store.changeMailbox(made.id, { name: box.name, signature: `<p>Ines Marlow<br>Saltmarsh Studio${box.id === 'accounts' ? ', Accounts' : ''}</p>`, sendAs: [{ name: 'Ines Marlow', email: box.email, from: 'provider' }] });
      for (const seed of all) if ((seed.box ?? 'ines') === box.id) this.deliver(seed, box, port);
    }
    for (const { id } of TEAM) if (id !== ME) one.share(this.names.get('hello')!, `s_${id}`, 'reply');
    one.share(this.names.get('accounts')!, 's_tomas', 'manage');
    await Promise.all([...this.boxes.values()].map(({ id }) => one.live(id, rows ? 60_000 : 10_000)));
    for (const seed of all) this.name(seed);
    for (const seed of all) this.sorted(seed);
    const { db } = one.store;
    for (const [i, note] of talk(at).entries()) db.prepare('INSERT INTO notes (id, mailbox, thread, person, key, text, at) SELECT ?, ?, ?, id, ?, ?, ? FROM people WHERE person = ?').run(`n${i}`, this.names.get(seeds(at).find((seed) => seed.id === note.thread)!.box ?? 'ines'), this.names.get(note.thread), `n${i}`, note.text, note.at, `s_${note.who}`);
    for (const { id } of this.boxes.values()) one.store.mail(id).refresh(all.map((seed) => this.names.get(seed.id)!).filter((thread) => thread.startsWith(`${id}.`)));
    const now = one.clock.ahead;
    one.clock.ahead = at(-1, '18:20') - Date.now();
    await this.person.ask('newDraft', { in: { key: randomUUID(), mode: 'new', mailbox: this.names.get('ines'), to: [{ name: person('colette').name, email: person('colette').email }], subject: 'Labels for spring', html: '<p>Hi Colette,</p><p>While the first six labels are at the printer, let us talk about spring. I was thinking of</p>' } });
    one.clock.ahead = now;
  }
  private deliver(seed: Seed, box: (typeof BOXES)[number], port: string): void {
    const { box: world } = this.boxes.get(box.id)!;
    seed.m.forEach(([from, when], i) => {
      const last = i === seed.m.length - 1, ours = from === ME || (box.shared && Boolean(person(from).team)), place = ours ? 'sent' : seed.place === 'snoozed' ? 'archive' : seed.place ?? 'inbox';
      world.deliver({ raw: letter(seed, i, box, port), at: Math.min(when, this.rig.now()), place, unread: Boolean(seed.unread) && last && !ours, starred: Boolean(seed.starred) && last, labels: place === 'sent' && box.folders ? [] : (seed.labels ?? []) });
    });
  }
  private name(seed: Seed): void {
    const file = this.rig.store.mail(this.names.get(seed.box ?? 'ines')!);
    seed.m.forEach((_, i) => { const row = sql(file, 'SELECT name, thread FROM messages WHERE message_id = ?').get(`${seed.id}-${i + 1}@made-up.example`) as { name: string; thread: string }; this.names.set(`${seed.id}-${i + 1}`, row.name); this.names.set(seed.id, row.thread); });
  }
  /** The groups of the stand-in are given and not found out: what decides them has its own tests. */
  private sorted(seed: Seed): void {
    const { db } = this.rig.store, thread = this.names.get(seed.id)!, mailbox = this.names.get(seed.box ?? 'ines')!;
    db.prepare('INSERT INTO groups (thread, mailbox, grp, why, due, person, at) VALUES (?, ?, ?, ?, ?, NULL, ?)').run(thread, mailbox, seed.group ?? 'rest', seed.why ?? null, seed.due ?? null, this.rig.now());
    if (seed.until) for (const [i] of seed.m.entries()) db.prepare('INSERT INTO snoozes (message, mailbox, thread, person, until) VALUES (?, ?, ?, ?, ?)').run(this.names.get(`${seed.id}-${i + 1}`), mailbox, thread, this.rig.person(`s_${ME}`), seed.until);
  }

  // ── What a test asks for ────────────────────────────────────────
  /** Signed in already, as the stand-in is, or not. */
  async open(signedIn = true): Promise<void> {
    const { page } = this, session = { session: this.person.session, until: this.rig.now() + 90 * 86_400_000, who: null, name: '' };
    if (this.begun) { await page.goto(this.rig.config.url); return; }
    this.begun = true;
    // For every tab of this browser.
    await page.context().addInitScript(() => {
      const real = window.fetch;
      let stop = new AbortController();
      window.cutStream = () => { stop.abort(new TypeError('cut')); stop = new AbortController(); };
      window.fetch = (what, how) => real(what, String(what).includes('/api/events') ? { ...how, signal: AbortSignal.any([stop.signal, ...(how?.signal ? [how.signal] : [])]) } : how);
    });
    await page.context().route('**/api/**', async (route) => {
      if (this.away) return route.abort('internetdisconnected');
      const line = this.note(route.request());
      if (!this.lost?.test(line)) return route.continue();
      if (this.cut) { this.away = true; await Promise.all(this.page.context().pages().map((one) => one.evaluate(() => window.cutStream?.()))); }
      await route.fetch(); this.lostNow++;
      return route.abort('connectionreset');
    });
    if (signedIn) await page.addInitScript((one) => { if (window !== top || sessionStorage.getItem('begun')) return; sessionStorage.setItem('begun', 'yes'); localStorage.setItem('deft-email:session', JSON.stringify(one)); }, session);
    await page.goto(this.rig.config.url);
  }
  async tab(shown: boolean): Promise<Page> { const two = await this.page.context().newPage(); if (!shown) return two; await two.goto(this.rig.config.url); await two.locator('.row[data-row]').first().waitFor(); await two.waitForFunction(() => document.querySelector('link[href*="/search-"]')); await two.waitForTimeout(200); return two; }
  private note(request: Request): string {
    const url = new URL(request.url());
    let body: unknown = null;
    try { body = request.postDataJSON(); } catch { /* A file. */ }
    this.heard.push(this.theirs({ line: `${request.method()} ${decodeURIComponent(url.pathname)}${url.search}`, server: request.headers()['x-email-server'] ?? null, body }) as Heard);
    return `${request.method()} ${url.pathname}`;
  }
  /** Says it with the names of the stand-in. */
  theirs<T>(what: T): T {
    let text = JSON.stringify(what);
    for (const [short, long] of [...this.names].sort((a, b) => b[1].length - a[1].length)) text = text.replaceAll(long, short);
    // The people of Deft too.
    return JSON.parse(text.replace(/"s_([a-z]+)"/g, '"$1"')) as T;
  }
  ours(name: string): string { return this.names.get(name) ?? name; }
  async drafts(): Promise<{ id: string; mailbox: string; thread: string | null; html: string }[]> { return this.theirs((await this.person.ask('drafts')).body.drafts); }
  /** Another device of this person sends a draft as the server has it. */
  async send(id: string): Promise<void> {
    const { revision } = (await this.person.ask('drafts')).body.drafts.find((one: { id: string }) => one.id === id), { status, body } = await this.person.ask('send', { params: { id }, in: { revision, key: randomUUID() } });
    if (status !== 200) throw new Error(JSON.stringify(body));
  }
  /** What has truly gone out, by its operation: whoever counts these knows how often a mail left. */
  get went() { return [...this.boxes.values()].flatMap(({ box }) => box.went); }
  /** Time passes for the server too. */
  later(ms: number): void { this.rig.clock.ahead += ms; for (const { id } of this.boxes.values()) { this.rig.deps.inside.emit('outgoing', id); this.rig.deps.inside.emit('check', id); } }

  /** A person asks, and the last time is long enough ago to ask the provider about everything. */
  private async look(id: string): Promise<void> { this.rig.clock.ahead += 61_000; await this.person.ask('checkNow', { params: { id } }); }

  /** Settings of the stand-in that stand for something in the world outside. False: this one does not. */
  async put(what: Record<string, unknown>): Promise<boolean> {
    if (!Object.keys(what).every((name) => name === 'deftAway' || name === 'moreProjects')) return false;
    if (what.deftAway === true) await this.rig.deft.unreachable();
    if (what.deftAway === false) await this.rig.deft.reachable();
    // So many that Deft names only a part of them.
    if (what.moreProjects) { this.rig.deft.projects.push(...Array.from({ length: 300 }, (_, i) => ({ id: `other-${i}`, workspace: 'w_saltmarsh', name: `Other ${i}`, prefix: 'OTH' })), { id: 'harbour', workspace: 'w_saltmarsh', name: 'Harbour office', prefix: 'HAR' }); this.rig.store.db.exec('DELETE FROM deft_projects'); await this.page.reload(); await this.page.locator('.row[data-row]').first().waitFor(); }
    return true;
  }
  /** Somebody else has this mailbox now, and has taken this person out. */
  takeAway(name: string): void {
    const { id } = this.boxes.get(name)!, { store, deps } = this.rig, me = this.rig.person(`s_${ME}`);
    store.changeMailbox(id, { person: this.rig.person('s_tomas') });
    this.giveBack(name);
    store.db.prepare('DELETE FROM access WHERE mailbox = ? AND person IN (?, ?)').run(id, me, this.rig.person('s_tomas'));
    deps.events.say({ is: 'mailbox-gone', id }, { person: me });
  }
  /** And lets them in again. */
  giveBack(name: string): void {
    const { id } = this.boxes.get(name)!, me = this.rig.person(`s_${ME}`);
    this.rig.share(id, `s_${ME}`, 'reply');
    this.rig.deps.events.say({ is: 'mailbox', mailbox: this.rig.store.mailboxFor(me, id)! }, { person: me });
  }
  /** The person takes a mailbox out of Email in another page. */
  async disconnect(name: string): Promise<void> { const { status, body } = await this.person.ask('removeMailbox', { params: { id: this.boxes.get(name)!.id }, in: { sure: 'yes' } }); if (status !== 200) throw new Error(JSON.stringify(body)); }
  /** A mail with an invitation, there before the page asks for it. */
  async invite(name: string, one: { uid: string; title: string; start: number; end: number; allDay: boolean; organiser: { name: string; email: string } | null; method: string }): Promise<void> {
    const { id, box } = this.boxes.get('ines')!, messageId = `${name}-1@made-up.example`, day = (at: number) => new Date(at).toISOString().slice(0, 10).replace(/-/g, ''), me = person(ME), when = one.allDay ? [`DTSTART;VALUE=DATE:${day(one.start)}`, `DTEND;VALUE=DATE:${day(one.end)}`] : [`DTSTART:${stamp(one.start)}`, `DTEND:${stamp(one.end)}`];
    const calendar = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Made up//EN', `METHOD:${one.method.toUpperCase()}`, 'BEGIN:VEVENT', `UID:${one.uid}`, `DTSTAMP:${stamp(this.rig.now())}`, ...when, `SUMMARY:${one.title}`, ...(one.organiser ? [`ORGANIZER;CN=${one.organiser.name}:${one.organiser.email ? `mailto:${one.organiser.email}` : 'urn:uuid:1'}`] : []), `ATTENDEE;CN=${me.name};PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${me.email}`, ...(one.method === 'cancel' ? ['STATUS:CANCELLED'] : []), 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
    box.deliver({ raw: Buffer.from([`Message-ID: <${messageId}>`, 'From: Pat Doe <pat@a.example>', `To: ${me.email}`, `Subject: ${name}`, `Date: ${new Date(this.rig.now()).toUTCString()}`, 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="i"', '', '--i', 'Content-Type: text/html; charset=utf-8', '', '<p>Planted.</p>', '--i', `Content-Type: text/calendar; charset=utf-8; method=${one.method.toUpperCase()}`, '', calendar, '--i--', ''].join('\r\n')), at: this.rig.now() });
    this.names.set(name, (await until(() => sql(this.rig.store.mail(id), 'SELECT thread FROM messages WHERE message_id = ?').get(messageId) as { thread: string } | undefined, 'the mail did not come in')).thread);
  }

  /** The switches of the stand-in. False: this one has nothing that it stands for. */
  async turn(turn: string, args: unknown[]): Promise<boolean> {
    const { rig: one } = this, box = (name: unknown) => this.boxes.get(name as string)!;
    switch (turn) {
      case 'offline':
        this.away = Boolean(args[0]);
        // What is open is cut, and what comes after it does not arrive.
        if (this.away) { await this.page.context().setOffline(true); await this.page.context().setOffline(false); }
        return true;
      case 'signOutAll': {
        if (args[0] !== 'ended') return false;
        const id = one.person(`s_${ME}`);
        one.store.db.prepare('DELETE FROM sessions WHERE person = ?').run(id);
        one.deps.inside.emit('session-ended', id);
        return true;
      }
      case 'arrive': {
        const seed = arrivals(this.at)[this.came++]!, { id } = box(seed.box ?? 'ines');
        this.deliver(seed, BOXES[0]!, '');
        await until(() => sql(one.store.mail(id), 'SELECT 1 FROM messages WHERE message_id = ?').get(`${seed.id}-1@made-up.example`), 'the mail did not come in');
        this.name(seed); this.sorted(seed);
        one.deps.events.say({ is: 'threads', rows: [], gone: [], arrived: [] }, { mailbox: id });
        return true;
      }
      case 'mailboxOut': box(args[0]).box.behaviour.signedOut = true; await this.person.ask('checkNow', { params: { id: box(args[0]).id } }); return true;
      case 'mailboxBack': box(args[0]).box.behaviour.signedOut = false; await this.person.ask('checkNow', { params: { id: box(args[0]).id } }); return true;
      case 'cannotSend': box(args[0]).box.behaviour.sendingOut = true; await this.look(box(args[0]).id); await until(() => one.store.mailbox(box(args[0]).id)!.cannotSend, 'the mailbox was not asked'); return true;
      case 'largest': for (const { id, box: world } of this.boxes.values()) { world.behaviour.largest = args[0] as number; await this.look(id); await until(() => one.store.mailbox(id)!.largest === args[0], 'the mailbox was not asked'); } return true;
      case 'join': {
        // The first mail of one answers a mail that was missing until now, and that one answers the other thread.
        const [stays, goes] = args as [string, string], last = seeds(this.at).find((x) => x.id === stays)!.m.length, of = (seed: string, n: number) => `${seed}-${n}@made-up.example`, { id, box: world } = box('accounts'), file = one.store.mail(id);
        const [first] = file.byMessageId(of(goes, 1)), [before] = file.byMessageId(of(stays, last)), messageId = 'between@made-up.example';
        sql(file, 'INSERT INTO names SELECT id, 0, ? FROM messages WHERE name = ?').run(messageId, first!.id);
        world.deliver({ from: { name: person('gita').name, email: person('gita').email }, to: [first!.from], subject: `Re: ${before!.subject}`, text: 'These two belong together.', messageId, answers: [of(stays, last)], at: this.at(0, '10:24') });
        await until(() => sql(one.store.mail(id), 'SELECT count(DISTINCT thread) AS n FROM messages WHERE message_id IN (?, ?)').get(of(stays, last), of(goes, 1))!['n' as never] === 1, 'they did not become one');
        return true;
      }
      case 'plant': {
        const [name, html] = args as [string, string], { id, box: world } = box('ines'), messageId = `${name}-1@made-up.example`;
        world.deliver({ from: { name: person('dana').name, email: person('dana').email }, subject: name, text: 'Planted.', html, messageId, at: one.now() });
        const thread = await until(() => sql(one.store.mail(id), 'SELECT thread FROM messages WHERE message_id = ?').get(messageId) as { thread: string } | undefined, 'the mail did not come in');
        this.names.set(name, thread.thread);
        return true;
      }
      case 'mailFrom': {
        const [name, from, subject, text = 'Hi Ines, more about this tomorrow.'] = args as string[], known = seeds(this.at).find((x) => x.m[0]![0] === from), { id, box: world } = box(known?.box ?? 'ines'), messageId = `${name}-1@made-up.example`;
        world.deliver({ from: { name: person(from!).name, email: person(from!).email }, to: [{ name: '', email: BOXES.find((x) => x.id === (known?.box ?? 'ines'))!.email }], subject: subject!, text, messageId, at: one.now(), unread: true });
        const mail = await until(() => sql(one.store.mail(id), 'SELECT thread FROM messages WHERE message_id = ?').get(messageId) as { thread: string } | undefined, 'the mail did not come in');
        this.names.set(name!, mail.thread);
        return true;
      }
      // One more mail in a thread, from somebody who wrote there before.
      case 'arriveOn': {
        const seed = seeds(this.at).find((x) => x.id === args[0])!, from = person(seed.m.find(([who]) => who !== 'me')![0]), { id, box: world } = box(seed.box ?? 'ines'), messageId = `${seed.id}-more-${one.now()}@made-up.example`, last = [...one.store.mail(id).byMessageId(`${seed.id}-1@made-up.example`)][0]!;
        world.deliver({ from: { name: from.name, email: from.email }, to: [{ name: '', email: BOXES.find((x) => x.id === (seed.box ?? 'ines'))!.email }], subject: `Re: ${last.subject}`, text: args[1] as string, messageId, answers: [`${seed.id}-1@made-up.example`], at: one.now(), unread: true });
        await until(() => sql(one.store.mail(id), 'SELECT 1 FROM messages WHERE message_id = ?').get(messageId), 'the mail did not come in');
        return true;
      }
      case 'gives': {
        const [by, ids, to] = args as [string, string[], string | null], { status, body } = await this.others.get(by)!.ask('act', { in: { id: randomUUID(), threads: ids.map((id) => ({ id: this.ours(id), seen: one.now() })), do: 'own', person: to && `s_${to}` } });
        if (status !== 200) throw new Error(JSON.stringify(body));
        return true;
      }
      case 'answers': { const { id, box: world } = box(args[0]); world.away = { on: args[1] !== null, from: null, until: null, text: 'I am away and answer when I am back.', outside: null, who: 'everybody', ...args[1] as object }; await this.look(id); return true; }
      case 'may': {
        const { id } = box(args[0]);
        one.store.changeMailbox(id, { person: one.person('s_tomas') });
        one.share(id, `s_${ME}`, args[1] as 'read');
        one.deps.events.say({ is: 'mailbox', mailbox: one.store.mailboxFor(one.person(`s_${ME}`), id)! }, { mailbox: id });
        return true;
      }
      case 'shareWith': {
        const { id } = box(args[0]), who = args[1] as string;
        if (who === ME) return this.turn('may', [args[0], args[2]]);
        if (args[2]) one.share(id, `s_${who}`, args[2] as 'read'); else one.store.db.prepare('DELETE FROM access WHERE mailbox = ? AND person = ?').run(id, one.person(`s_${who}`));
        if (!args[3]) one.deps.events.say({ is: 'mailbox', mailbox: one.store.mailboxFor(one.person(`s_${ME}`), id)! }, { mailbox: id });
        return true;
      }
      case 'keepBack': {
        // It never gave it, so the mailbox is filled once more.
        const seed = seeds(this.at).find((one_) => one_.id === args[0])!, { id, box: world } = box(seed.box ?? 'ines');
        world.behaviour.keepsBack = { words: `Message-ID: <${seed.id}-${seed.m.length}@made-up.example>` };
        one.store.emptyMailbox(id);
        await one.live(id);
        return true;
      }
      case 'nextSend': { const people = (args[0] as { people?: { email: string; is: 'accepted' | 'refused' | 'unsure' }[] }).people; if (!people) return false; for (const { box: world } of this.boxes.values()) { for (const { email, is } of people) world.behaviour.people[email] = is; world.behaviour.noSentCopy = people.some((one) => one.is === 'unsure'); } return true; }
      case 'changeDraft': {
        const { revision } = one.store.db.prepare('SELECT revision FROM drafts WHERE id = ?').get(args[0]) as { revision: number };
        await this.person.ask('saveDraft', { params: { id: args[0] as string }, in: { revision, html: args[1] } });
        return true;
      }
      default: return false;
    }
  }
}
