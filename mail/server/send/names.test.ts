/** The name that people outside see on mail out of a shared mailbox, and what the team sees about who sent it. */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { Mailbox, Message } from '../../shared/types.ts';
import { rig, until, type Page, type Rig } from '../../test/help/server.ts';
import { timeOf } from '../store/backup.ts';
import { restore } from '../store/restore.ts';

const INES = { name: 'Ines Duarte', email: 'ines@northwind.example' }, HELLO = 'hello@studio.example';
let one: Rig, maya: Page, hanne: Page, box: ReturnType<Rig['connect']>, backups: string;
beforeEach(async () => {
  backups = mkdtempSync(join(tmpdir(), 'email-backups-'));
  one = await rig({ config: { backups } });
  maya = await one.signIn('u_maya'); hanne = await one.signIn('u_hanne');
  box = one.connect('u_maya', HELLO, { now: one.now });
  one.store.changeMailbox(box.id, { name: HELLO });
  await one.live(box.id);
});
afterEach(async () => { await one.stop(); rmSync(backups, { recursive: true, force: true }); });

const mailbox = async (page = maya): Promise<Mailbox> => (await page.ask('me')).body.mailboxes.find((it: Mailbox) => it.id === box.id);
/** Shares it as a person does. */
const share = async (...people: [string, string][]) => { const { list } = (await maya.ask('access', { params: { id: box.id } })).body; expect((await maya.ask('setAccess', { params: { id: box.id }, in: { people: people.map(([id, may]) => ({ id, may })), from: list } })).status).toBe(200); };
const change = (what: object, page = maya) => page.ask('changeMailbox', { params: { id: box.id }, in: what });
async function send(page: Page, more: object = {}, html = '<p>Hello.</p>') {
  const draft = (await page.ask('newDraft', { in: { key: randomUUID(), mode: 'new', mailbox: box.id, to: [INES], subject: 'Places', html } })).body, out = await page.ask('send', { params: { id: draft.id }, in: { revision: draft.revision, key: randomUUID(), ...more } });
  expect(out.status).toBe(200);
  return out.body.id as string;
}
const from = (wire: Uint8Array) => /^From: (.*)\r$/m.exec(Buffer.from(wire).toString())?.[1];
/** Strips generated opaque operation/draft IDs so a random base64url token containing "Vik" does not false-positive. */
const withoutIds = (raw: string) => {
  const ids = [...raw.matchAll(/^X-Deft-Mail-(?:Operation|Draft): ([a-z]+_[A-Za-z0-9_-]{12})\r?$/gm)].map(([, id]) => id!);
  return ids.reduce((text, id) => text.replaceAll(id, ''), raw);
};
/** What the last mail that left says about who it is from. */
async function gone(n: number, ms = 31_000) { one.clock.ahead += ms; one.deps.inside.emit('outgoing', box.id); await until(() => box.box.went.length === n, 'the mail did not go'); return from(box.box.went.at(-1)!.wire); }
const messages = async (page: Page, where = 'sent'): Promise<Message[]> => Promise.all((await page.ask('threads', { in: { where } })).body.threads.map(async ({ id }: { id: string }) => (await page.ask('thread', { params: { id } })).body.messages.at(-1)));

test('a mailbox of one person is as it was, whatever it is called', async () => {
  await change({ name: 'Studio Lindqvist' });
  expect((await mailbox()).names).toBe('address');
  await send(maya);
  expect(await gone(1)).toBe(`Maya Lindqvist <${HELLO}>`);
});

describe('shared from now on', () => {
  test('without a name of its own it goes out under the name of the writer', async () => {
    await share(['u_hanne', 'reply']);
    expect((await mailbox(hanne)).names).toBe('writer');
    await send(hanne);
    expect(await gone(1)).toBe(`Hanne Vik <${HELLO}>`);
    await send(maya);
    expect(await gone(2)).toBe(`Maya Lindqvist <${HELLO}>`);
  });
  test('with one it goes out under that, and the team knows who it was', async () => {
    await change({ name: 'Studio Lindqvist' });
    await share(['u_hanne', 'reply']);
    expect((await mailbox()).names).toBe('mailbox');
    await send(hanne);
    expect(await gone(1)).toBe(`Studio Lindqvist <${HELLO}>`);
    // Nothing in the mail says who it was, not in its head and not in its words.
    expect(withoutIds(Buffer.from(box.box.went[0]!.wire).toString())).not.toMatch(/hanne|vik/i);
    expect(withoutIds(Buffer.from(box.box.mails('sent')[0]!.raw).toString())).not.toMatch(/hanne|vik/i);
    for (const page of [maya, hanne]) { const [last] = await until(async () => { const all = await messages(page); return all.length && all; }); expect(last!.sentBy).toEqual({ id: 'u_hanne', name: 'Hanne Vik' }); }
  });
  test('a name with a sign of an address in it is a name all the same, and as long as others see it nobody can take it away', async () => {
    await change({ name: 'Studio Lindqvist' });
    await share(['u_hanne', 'reply']);
    await change({ name: 'Sales @ Studio' });
    await send(hanne);
    expect(await gone(1)).toMatch(/^"?Sales @ Studio"? </);
    const no = await maya.ask('changeMailbox', { params: { id: box.id }, in: { name: HELLO } });
    expect([no.status, no.body.error.code, (await mailbox()).name]).toEqual([409, 'no-name', 'Sales @ Studio']);
    // Whoever chooses the name of the writer can call the mailbox what they like.
    await change({ names: 'writer', name: HELLO });
    expect((await mailbox()).name).toBe(HELLO);
  });
  test('what somebody chose stays when it is shared with others too', async () => {
    await share(['u_hanne', 'reply']);
    await change({ name: 'Studio Lindqvist' });
    expect((await mailbox()).names).toBe('writer');
    await change({ names: 'mailbox' });
    await share(['u_hanne', 'reply'], ['u_jonas', 'read']);
    expect((await mailbox()).names).toBe('mailbox');
  });
});

test('for one that is shared already nothing changes until somebody chooses, and only who manages it can', async () => {
  one.share(box.id, 'u_hanne', 'reply');
  expect((await mailbox()).names).toBe('address');
  await send(hanne);
  expect(await gone(1)).toBe(`Maya Lindqvist <${HELLO}>`);
  expect((await change({ names: 'writer' }, hanne)).status).toBe(404);
  expect((await change({ names: 'mailbox' })).body.error).toMatchObject({ code: 'no-name', fix: 'Give it a name first.' });
  expect((await change({ names: 'writer' })).body.names).toBe('writer');
  await send(hanne);
  expect(await gone(2)).toBe(`Hanne Vik <${HELLO}>`);
  expect((await change({ name: 'Studio Lindqvist', names: 'mailbox' })).body).toMatchObject({ name: 'Studio Lindqvist', names: 'mailbox' });
  await send(hanne);
  expect(await gone(3)).toBe(`Studio Lindqvist <${HELLO}>`);
});

test('a mail that waits for its hour goes with the name it was pressed with', async () => {
  await share(['u_hanne', 'reply']);
  await send(hanne, { at: one.now() + 3_600_000 });
  await change({ name: 'Studio Lindqvist', names: 'mailbox' });
  expect(await gone(1, 3_700_000)).toBe(`Hanne Vik <${HELLO}>`);
});

test('an answer to an invitation keeps the name of the one who was invited', async () => {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Made up//EN', 'METHOD:REQUEST', 'BEGIN:VEVENT', 'UID:walk@made-up.example', 'DTSTAMP:20270101T100000Z', 'DTSTART:20270601T100000Z', 'DTEND:20270601T110000Z', 'SUMMARY:A walk', `ORGANIZER;CN=Ines Duarte:mailto:${INES.email}`, `ATTENDEE;CN=Maya Lindqvist;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${HELLO}`, 'END:VEVENT', 'END:VCALENDAR'];
  box.box.deliver({ raw: Buffer.from(['Message-ID: <walk@made-up.example>', `From: Ines Duarte <${INES.email}>`, `To: Maya Lindqvist <${HELLO}>`, 'Subject: A walk', `Date: ${new Date(one.now()).toUTCString()}`, 'MIME-Version: 1.0', 'Content-Type: text/calendar; charset=utf-8; method=REQUEST', '', ...lines, ''].join('\r\n')) });
  await share(['u_hanne', 'reply']);
  const [asked] = await until(async () => { const all = await messages(hanne, 'inbox'); return all.length && all[0]!.invite && all; }, 'the invitation did not come');
  expect((await hanne.ask('answerInvite', { params: { id: asked!.id }, in: { key: randomUUID(), answer: 'yes' } })).status).toBe(200);
  expect(await gone(1)).toBe(`Maya Lindqvist <${HELLO}>`);
  const wire = withoutIds(Buffer.from(box.box.went[0]!.wire).toString());
  const calendar = wire.replace(/\r\n\r\n([A-Za-z0-9+/=\r\n]{20,}?)(?=\r\n--)/g, (_, some: string) => `\r\n\r\n${Buffer.from(some, 'base64').toString()}`);
  expect(calendar).toContain('CN="Maya Lindqvist"');
  expect(calendar).not.toMatch(/hanne|vik/i);
});

test('who sent it is known of mail that went before the mailbox was shared, and after a restore; of mail from another program nobody says it', async () => {
  await send(maya); await gone(1);
  box.box.deliver({ place: 'sent', subject: 'From my phone', messageId: 'phone@made-up.example' });
  await share(['u_hanne', 'reply'], ['u_jonas', 'read']);
  const jonas = await one.signIn('u_jonas'), said = async (page: Page) => Object.fromEntries((await messages(page)).map((it, i) => [it.outgoing ? 'ours' : `other ${i}`, it.sentBy?.name ?? null]));
  await until(async () => (await messages(jonas)).length === 2);
  expect(Object.values(await said(jonas)).sort()).toEqual(['Maya Lindqvist', null]);

  await one.deps.backup.run();
  const newest = readdirSync(backups).filter((name) => timeOf(name) !== null).sort().at(-1)!, { data, key, keyFile } = one.config;
  await one.restart(() => restore({ data, key, keyFile }, join(backups, newest), () => {}, one.now()));
  await one.signIn('u_maya', one.page());
  const again = await one.signIn('u_jonas', one.page());
  await one.live(box.id);
  await until(async () => (await messages(again)).length === 2);
  expect(Object.values(await said(again)).sort()).toEqual(['Maya Lindqvist', null]);
});

test('a guest is told only of colleagues that Deft shows them', async () => {
  await share(['u_hanne', 'reply']);
  const hers = one.store.db.prepare("SELECT id FROM people WHERE person = 'u_hanne'").pluck().get() as string;
  await send(maya); await gone(1);
  one.store.db.prepare("UPDATE people SET role = 'guest' WHERE id = ?").run(hers);
  const [last] = await until(async () => { const all = await messages(hanne); return all.length && all; });
  expect(last!.sentBy).toBeNull();
});
