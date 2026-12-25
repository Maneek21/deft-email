import type { ImapFlow } from 'imapflow';
import { afterEach, describe, expect, it } from 'vitest';
import type { ImapProvider } from './provider.ts';
import { Trouble } from './words.ts';
import { dice } from './test/dice.ts';
import { messageId, mime, Mirror, otherClient, provide, sorted, truth } from './test/other.ts';
import { HOST, mailServers, realServers, wire, type Mail } from './test/rig.ts';

const never = new AbortController().signal;
describe.skipIf(!realServers)('servers set up in other ways', () => {
  let mail: Mail | undefined, other: ImapFlow | undefined, provider: ImapProvider | undefined;
  afterEach(async () => { await provider?.close(); await other?.logout().catch(() => {}); await mail?.stop(); mail = other = provider = undefined; });

  it('shows names without the prefix and the dots of the server', async () => {
    mail = await mailServers({ dots: true });
    other = await otherClient(mail);
    provider = provide(mail);
    expect(await provider.makeLabel('Clients/North', never)).toEqual({ ref: 'INBOX.Clients.North', name: 'Clients/North' });
    // A dot in a name would make a folder in a folder there.
    expect(await provider.makeLabel('v1.2', never)).toEqual({ ref: 'INBOX.v1-2', name: 'v1-2' });
    expect(await provider.renameLabel('INBOX.v1-2', 'Clients/South', never)).toEqual({ ref: 'INBOX.Clients.South', name: 'Clients/South' });
    await other.append('INBOX', mime('a'), []);
    const [message] = (await provider.page(null, 10, never)).messages, [moved] = await provider.apply([message!.ref], { addLabels: ['INBOX.Clients.North'] }, never);
    expect((await provider.get([moved!.newRef!], never))[0]).toMatchObject({ place: 'archive', labels: ['INBOX.Clients.North'] });
    expect((await provider.apply([moved!.newRef!], { place: 'bin' }, never))[0]!.newRef).toMatch(/INBOX\.Trash$/);
    const { labels } = await provider.check(never).catch((error: Trouble) => { expect(error.code).toBe('not-reached'); return { labels: null }; });
    expect(labels).toBeNull(); // there is no server for sending here
  });

  it('makes the folders that are missing, once', async () => {
    mail = await mailServers({ bare: true });
    other = await otherClient(mail);
    provider = provide(mail);
    for (const id of ['a', 'b', 'c']) await other.append('INBOX', mime(id), []);
    const refs = (await provider.page(null, 10, never)).messages.map((message) => message.ref);
    expect((await provider.apply(refs.slice(0, 2), { place: 'archive' }, never)).map((one) => one.newRef)).toEqual([expect.stringMatching(/:Archive$/), expect.stringMatching(/:Archive$/)]);
    expect((await provider.apply(refs.slice(2), { place: 'spam' }, never))[0]!.newRef).toMatch(/:Junk$/);
    await provider.saveDraft(null, mime('d'), never);
    expect((await other.list()).map((box) => box.path).sort()).toEqual(['Archive', 'Drafts', 'INBOX', 'Junk']);
    expect(await provider.findSent({ draft: 'x' }, 0, never)).toEqual({ is: 'cannot-tell' });
  });

  it('knows the special folders by their usual names in other languages', async () => {
    mail = await mailServers({ bare: true, less: ['SPECIAL-USE', 'LIST-EXTENDED'] });
    other = await otherClient(mail);
    provider = provide(mail);
    for (const box of ['Gesendet', 'Papierkorb', 'Entwürfe', 'Archiv', 'Privat']) { await other.mailboxCreate(box); await other.append(box, mime(box), []); }
    const messages = (await provider.page(null, 10, never)).messages.map((message) => `${messageId(message).slice(1).split('@')[0]} ${message.place} ${message.labels.join()}`.trim()).sort();
    expect(messages).toEqual(['Archiv archive', 'Gesendet sent', 'Papierkorb bin', 'Privat archive Privat']);
  });

  it.each([['with moving', []], ['with copying and deleting', ['MOVE']], ['with copying and deleting, and no numbers for the copies', ['MOVE', 'UIDPLUS']]] as const)('loses and doubles nothing when our own changes meet cut lines, %s', async (_, less) => {
    mail = await mailServers({ less: [...less] });
    other = await otherClient(mail);
    const cable = await wire(mail.imaps), { one, below } = dice(), signal = AbortSignal.timeout(50_000);
    provider = provide(mail, { imap: { host: HOST, port: cable.port, tls: 'tls' }, times: { recheck: 0 } });
    for (const box of ['Work', 'Home']) await other.mailboxCreate(box);
    for (let i = 0; i < 300; i++) await other.append(['INBOX', 'Work', 'Sent'][i % 3]!, mime(`own-${i}`), []);
    const mirror = new Mirror(provider), expected = new Map([...await truth(other)]);
    const persist = async <T>(work: () => Promise<T>): Promise<T> => { for (;;) try { return await work(); } catch (error) { if (!(error instanceof Trouble) || error.code !== 'line') throw error; await new Promise((done) => setTimeout(done, 10)); } };
    await mirror.begin();
    while (await mirror.fill(100));
    // The refs from the very beginning, as they stand in the work a page did while it was offline.
    const first = [...mirror.refs].map(([ref, row]) => ({ ref, id: row.id }));
    let over = false, cuts = 0;
    const cutting = (async () => { while (!over) { await new Promise((done) => setTimeout(done, 10 + below(120))); cuts += cable.cutAll(); } })();
    for (let i = 0; i < 150; i++) {
      const some = Array.from({ length: 1 + below(12) }, () => one(first)), place = one(['inbox', 'archive', 'spam', 'bin'] as const), folder = below(4) === 0 ? one(['Work', 'Home']) : null, unread = below(2) === 0;
      const answers = await persist(() => provider!.apply(some.map((it) => it.ref), folder ? { addLabels: [folder], unread } : { place, unread }, signal));
      answers.forEach((answer, n) => {
        expect(answer.ok, JSON.stringify(answer)).toBe(true);
        const row = expected.get(some[n]!.id)!, stays = !folder && place === 'archive' && row.labels;
        expected.set(some[n]!.id, { ...row, unread, ...(stays ? {} : { place: folder ? 'archive' : place, labels: folder ?? '' }) });
      });
    }
    over = true;
    await cutting;
    await persist(() => mirror.follow());
    expect(cuts).toBeGreaterThan(10);
    expect(sorted(await truth(other))).toEqual(sorted(expected));
    expect(sorted(mirror.view())).toEqual(sorted(expected));
    await cable.close();
  }, 60_000);
});
