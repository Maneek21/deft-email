import { describe, expect, test } from 'vitest';
import { frozen, providerSuite, type World } from '../../../test/provider-suite.ts';
import { SlowDown } from '../provider.ts';
import { FakeMailbox, type FakeOptions } from './index.ts';

const world = (style: FakeOptions['style']) => async (): Promise<World> => {
  const box = new FakeMailbox({ email: 'maya@studio.example', name: 'Maya Lindqvist', style });
  box.behaviour.people['nobody@northwind.example'] = 'refused';
  const refOf = (subject: string) => box.mails().find((one) => Buffer.from(one.raw).toString('latin1').includes(`Subject: ${subject}\r\n`))!.ref;
  return {
    provider: box.open(), email: 'maya@studio.example', people: { good: 'ines@northwind.example', bad: 'nobody@northwind.example' },
    deliver: async ({ from, ...mail }) => { box.deliver({ ...mail, ...(from ? { from: { name: '', email: from } } : {}) }); },
    deliverTwice: async ({ from: _, ...mail }) => { box.copy(box.deliver(mail)); },
    elsewhere: async (subject, change) => { if (change === 'delete') box.removeElsewhere(refOf(subject)); else box.elsewhere(refOf(subject), change); },
    went: async () => box.went.map((one) => ({ to: one.to, wire: Buffer.from(one.wire).toString('utf8') })),
    signOut: async () => { box.behaviour.signedOut = true; }, loseState: async () => box.loseState(), loseSendAnswer: async () => { box.behaviour.loseSendAnswer = true; },
    close: async () => {},
  };
};
providerSuite('the fake one, like Gmail', world('labels'));
providerSuite('the fake one, like IMAP', world('folders'));

describe('the fake mailbox misbehaves as it is told', () => {
  const signal = AbortSignal.timeout(10_000);
  const box = (style: FakeOptions['style'] = 'folders') => new FakeMailbox({ email: 'maya@studio.example', style });

  test('a cut line before the mail left: nothing went. After it: unsure, and it did go', async () => {
    const one = box(), provider = one.open();
    one.behaviour.cut.push('before');
    expect(await provider.send(frozen(one.options, ['ines@northwind.example']), signal)).toMatchObject({ is: 'nothing-went', later: true });
    expect(one.went.length).toBe(0);
    one.behaviour.cut.push('after');
    expect(await provider.send(frozen(one.options, ['ines@northwind.example']), signal)).toMatchObject({ is: 'answered', people: [{ is: 'unsure' }] });
    expect(one.went.length).toBe(1);
  });
  test('a lost answer keeps the clear refusals that came before it', async () => {
    const one = box(), provider = one.open(), to = ['ines@northwind.example', 'nobody@northwind.example'];
    one.behaviour.people['nobody@northwind.example'] = 'refused';
    const people = [{ email: to[0], is: 'unsure' }, { email: to[1], is: 'refused', text: 'There is no such mailbox.' }];
    one.behaviour.cut.push('after');
    expect(await provider.send(frozen(one.options, to), signal)).toMatchObject({ is: 'answered', people });
    one.behaviour.loseSendAnswer = true;
    expect(await provider.send(frozen(one.options, to), signal)).toMatchObject({ is: 'answered', people });
    expect(one.went.map((mail) => mail.to)).toEqual([[to[0]], [to[0]]]);
  });
  test('a send gives the ref of its own copy, also when a mail with a later date lies there', async () => {
    const one = box('labels'), provider = one.open();
    one.deliver({ subject: 'From tomorrow', at: Date.now() + 86_400_000 });
    const mail = frozen(one.options, ['ines@northwind.example']), result = await provider.send(mail, signal);
    expect(result).toMatchObject({ is: 'answered', ref: one.mails('sent')[0]!.ref });
    expect(await provider.findSent({ draft: mail.draft }, 0, signal)).toEqual({ is: 'found', ref: one.mails('sent')[0]!.ref });
  });
  test('dropping a label that is not there drops nothing', async () => {
    const one = new FakeMailbox({ email: 'maya@studio.example', labels: [{ ref: 'work', name: 'Work', color: null }, { ref: 'home', name: 'Home', color: null }] }), provider = one.open();
    expect(await provider.dropLabel!('none', signal)).toEqual({ ok: true });
    expect((await provider.check(signal)).labels.map((label) => label.ref)).toEqual(['work', 'home']);
    await provider.dropLabel!('work', signal);
    expect((await provider.check(signal)).labels.map((label) => label.ref)).toEqual(['home']);
  });
  test('it is slow, asks to wait, and gives no copy in Sent', async () => {
    const one = box('labels'), provider = one.open();
    one.behaviour.slowMs = 30;
    const at = performance.now();
    await provider.check(signal);
    expect(performance.now() - at).toBeGreaterThan(25);
    one.behaviour.slowMs = 0;
    one.behaviour.slowDown.push(1500);
    await expect(provider.check(signal)).rejects.toEqual(new SlowDown(1500));
    one.behaviour.noSentCopy = true;
    const mail = frozen(one.options, ['ines@northwind.example']);
    await provider.send(mail, signal);
    expect(one.went.length).toBe(1);
    expect(await provider.findSent({ operation: mail.operation, messageId: mail.messageId }, 0, signal)).toEqual({ is: 'absent' });
    one.behaviour.cannotSearchSent = true;
    expect(await provider.findSent({ draft: mail.draft }, 0, signal)).toEqual({ is: 'cannot-tell' });
  });
  test('a folder that is reset gives every mail in it a new ref and forgets what has changed', async () => {
    const one = box(), provider = one.open();
    const ref = one.deliver({ subject: 'Here' });
    const { state } = await provider.changes(null, signal);
    one.resetFolder('inbox');
    expect((await provider.changes(state, signal)).lost).toBe(true);
    expect(await provider.get([ref], signal)).toEqual([]);
    expect(one.mails()[0]!.ref).not.toBe(ref);
  });
  test('the copy of a draft can be read back, and one that is not there is gone', async () => {
    const provider = box().open(), words = new TextEncoder().encode('Subject: Not done yet\r\n\r\nHello'), ref = await provider.saveDraft!(null, words, signal);
    expect(await provider.readDraft!(ref, signal)).toEqual({ ref, raw: words });
    expect(await provider.dropDraft!(ref, signal)).toBe('dropped');
    expect(await provider.readDraft!(ref, signal)).toBeNull();
  });
  test('a draft that was changed where it lies has another ref, and only the version that is named goes or is written over', async () => {
    const one = box(), provider = one.open(), draft = (text: string) => new TextEncoder().encode(`X-Deft-Mail-Draft: d\r\nSubject: ${text}\r\n\r\n`), ref = await provider.saveDraft!(null, draft('one'), signal);
    one.drafts.set(ref, draft('edited'));
    const now = (await provider.readDraft!(ref, signal))!;
    expect([now.ref === ref, now.raw, await provider.findDraft!('d', signal), await provider.dropDraft!(ref, signal)]).toEqual([false, draft('edited'), now.ref, 'changed']);
    await expect(provider.saveDraft!(ref, draft('over what nobody read'), signal)).rejects.toMatchObject({ code: 'gone' });
    await provider.saveDraft!(now.ref, draft('over it'), signal);
    expect([...one.drafts.values()]).toEqual([draft('over it')]);
    expect(await provider.dropDraft!(now.ref, signal)).toBe('gone');
  });
  test('it finds the newest copy of a draft, also one that another program edited', async () => {
    const one = box(), provider = one.open(), draft = (id: string, text: string) => new TextEncoder().encode(`X-Deft-Mail-Draft: ${id}\r\nSubject: ${text}\r\n\r\n`);
    expect(await provider.findDraft!('d', signal)).toBeNull();
    const ref = await provider.saveDraft!(null, draft('d', 'one'), signal);
    await provider.saveDraft!(null, draft('e', 'another'), signal);
    expect(await provider.findDraft!('d', signal)).toBe(ref);
    one.drafts.delete(ref);
    one.drafts.set('draft/elsewhere', draft('d', 'edited'));
    expect(await provider.findDraft!('d', signal)).toBe('draft/elsewhere');
    expect(await provider.findDraft!('d', signal, [], ['draft/elsewhere'])).toBeNull();
  });
  test('it wakes whoever watches', async () => {
    const one = box(), provider = one.open(), stop = new AbortController();
    let woken = 0;
    const watching = provider.watch!(() => { woken++; }, stop.signal);
    one.deliver();
    expect(woken).toBe(1);
    stop.abort();
    await watching;
    one.deliver();
    expect(woken).toBe(1);
  });
});
