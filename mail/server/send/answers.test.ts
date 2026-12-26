/** Answers to invitations and ways out of a list: they go the same way as every other mail, once, and can be taken back. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { until } from '../../test/help/server.ts';
import { readMail } from '../content/read.ts';
import { doors } from './answers.ts';
import { quiet, start, type It } from './test/start.ts';

let it: It;
const press = doors.pressOut;
afterEach(async () => { doors.pressOut = press; await it.one.stop(); });
const mail = (name: string) => readFileSync(join(import.meta.dirname, '../content/test/mails', `${name}.eml`));
const own = [{ name: 'Maya', email: 'maya@studio.example' }, { name: 'Sam', email: 'sam@b.example' }];

test('a mail that came over a list says so to the page: "Reply" is for its writer alone', async () => {
  it = await start('folders', { mail: { headers: { 'List-Id': '<club.example>' } } });
  const shown = async () => (await it.maya.ask('message', { params: { id: it.message } })).body.list;
  expect(await shown()).toBe(true);
  await it.one.stop();
  it = await start();
  expect(await shown()).toBeUndefined();
});

describe('an invitation', () => {
  const invited = async () => { it = await start('folders', { mail: { raw: mail('invite-request') }, sendAs: own }); return (await it.maya.ask('message', { params: { id: it.message } })).body.invite; };
  const answer = (say: string, key: string = crypto.randomUUID()) => it.maya.ask('answerInvite', { params: { id: it.message }, in: { key, answer: say } });
  const shown = async () => (await it.maya.ask('message', { params: { id: it.message } })).body.invite.answer;

  test('is answered to its organiser by a mail their calendar can read, after the time to undo', async () => {
    const invite = await invited(), key = crypto.randomUUID(), { body: out } = await answer('yes', key);
    expect(out).toMatchObject({ kind: 'invite-answer', state: 'held', to: [{ email: invite.organiser.email }], thread: null, people: [{ is: 'waiting' }] });
    // The same press again, and the same answer again, are one mail.
    expect([(await answer('yes', key)).body.id, (await answer('yes')).body.id]).toEqual([out.id, out.id]);
    expect(await shown()).toBe('yes');
    expect([await it.drafts(), it.box.went]).toEqual([[], []]);
    it.go();
    await it.state(out.id, 'accepted');
    const read = readMail(it.box.went[0]!.wire);
    expect(read.invite).toMatchObject({ method: 'reply', answer: 'yes', uid: invite.uid });
    expect(it.box.went.length).toBe(1);
    expect((await it.takeBack(out.id)).body.error.code).toBe('too-late');
    await until(() => it.box.mails('sent').length === 1);
  });
  test('changed within the time to undo: only the last answer goes. Later: a second mail says the new one', async () => {
    await invited();
    const first = (await answer('yes')).body, second = (await answer('no')).body;
    expect([await it.out(first.id), await shown()]).toEqual([undefined, 'no']);
    it.go();
    await it.state(second.id, 'accepted');
    expect(it.box.went.map((one) => readMail(one.wire).invite?.answer)).toEqual(['no']);
    const third = (await answer('maybe')).body;
    it.go();
    await it.state(third.id, 'accepted');
    expect([it.box.went.map((one) => readMail(one.wire).invite?.answer), await shown()]).toEqual([['no', 'maybe'], 'maybe']);
  });
  test('taken back, or refused: the invitation stands as before, nothing lies in Drafts, and it can be answered again', async () => {
    await invited();
    const before = await shown(), first = (await answer('yes')).body, back = (await it.takeBack(first.id)).body;
    expect([back, await shown(), await it.drafts()]).toEqual([{ draft: null }, before, []]);
    expect((await it.takeBack(first.id)).status).toBe(200);
    const second = (await answer('yes')).body;
    it.box.behaviour.people[second.people[0].email] = 'refused';
    it.go();
    await it.state(second.id, 'refused');
    expect([await shown(), await it.drafts(), it.box.went.length]).toEqual([before, [], 0]);
    it.box.behaviour.people = {};
    expect((await answer('yes')).body.id).not.toBe(second.id);
  });
  test('nobody is sure whether the answer went: the same press shows that, and after a word of the person it can go again', async () => {
    await invited();
    const { id } = (await answer('yes')).body;
    it.box.behaviour.loseSendAnswer = true;
    it.go();
    await it.state(id, 'unsure');
    expect((await answer('yes')).body).toMatchObject({ id, state: 'unsure' });
    expect((await it.settle(id, 'back-to-draft')).body).toEqual({ draft: null });
    expect([(await answer('yes')).body.id === id, await it.drafts()]).toEqual([false, []]);
  });
  test('without one there is nothing to answer, and who may only read a mailbox can not answer for it', async () => {
    it = await start();
    expect((await answer('yes')).body.error.code).toBe('no-answer');
    it.one.share(it.mailbox, 'u_jonas', 'read');
    const jonas = await it.one.signIn('u_jonas');
    expect((await jonas.ask('answerInvite', { params: { id: it.message }, in: { key: crypto.randomUUID(), answer: 'yes' } })).status).toBe(404);
  });
});

describe('leaving a list', () => {
  const leave = (to: string, key: string = crypto.randomUUID()) => it.maya.ask('unsubscribe', { params: { id: it.message }, in: { key, to } });
  test('by a mail: only to the address the page showed, from the address the list knows, once', async () => {
    it = await start('labels', { mail: { raw: mail('list-mail') }, sendAs: own });
    expect((await leave('other@club.example')).body.error.code).toBe('another-address');
    const key = crypto.randomUUID(), { outgoing: out } = (await leave('out@club.example', key)).body;
    expect(out).toMatchObject({ kind: 'unsubscribe', state: 'held', to: [{ email: 'out@club.example' }], subject: 'leave me' });
    expect([(await leave('out@club.example', key)).body.outgoing.id, (await leave('out@club.example')).body.outgoing.id]).toEqual([out.id, out.id]);
    expect(it.box.went).toEqual([]);
    // Taken back it may be pressed again.
    await it.takeBack(out.id);
    const again = (await leave('out@club.example')).body.outgoing;
    expect(again.id).not.toBe(out.id);
    it.go();
    await it.state(again.id, 'accepted');
    expect((await leave('out@club.example')).body.outgoing.id).toBe(again.id);
    expect(it.box.went.map((one) => [one.to, readMail(one.wire).from.email, readMail(one.wire).text])).toEqual([[['out@club.example'], 'sam@b.example', 'please']]);
    expect(await it.drafts()).toEqual([]);
  });
  test('by one press: done once for each message, also when it is pressed twice at the same moment', async () => {
    it = await start('labels', { mail: { raw: mail('list-press') } });
    const asked: string[] = [];
    doors.pressOut = async (address) => { asked.push(address); await quiet(30); return { done: true }; };
    expect((await Promise.all([leave('club.example'), leave('club.example')])).map((one) => one.body)).toEqual([{ done: true }, { done: true }]);
    expect((await leave('club.example')).body).toEqual({ done: true });
    expect(asked).toEqual(['https://club.example/out?x=1&y=2']);
    expect(await it.all()).toEqual([]);
  });
  test('the list does not confirm it: the person gets its page, or the reason, and may press again', async () => {
    it = await start('labels', { mail: { raw: mail('list-press') } });
    doors.pressOut = async (address) => ({ done: false, text: 'The list did not confirm that you are off it.', fix: 'Open its page and leave there.', page: address });
    expect((await leave('club.example')).body).toEqual({ goTo: 'https://club.example/out?x=1&y=2' });
    doors.pressOut = async () => ({ done: false, text: 'This list names an address that cannot be used.', fix: 'Block the sender instead.', page: null });
    expect((await leave('club.example')).body.error).toEqual({ code: 'list-said-no', text: 'This list names an address that cannot be used.', fix: 'Block the sender instead.' });
    doors.pressOut = async () => ({ done: true });
    expect((await leave('club.example')).body).toEqual({ done: true });
  });
  test('by a page, and a mail that names no way', async () => {
    it = await start('labels', { mail: { raw: mail('list-page') } });
    const { to } = (await it.maya.ask('message', { params: { id: it.message } })).body.unsubscribe;
    expect((await leave(to)).body.goTo).toMatch(/^https?:\/\//);
    await it.one.stop();
    it = await start();
    expect((await leave('x')).body.error.code).toBe('no-way-out');
  });
});
