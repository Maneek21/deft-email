import type { ImapFlow } from 'imapflow';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FrozenMail, RemoteMessage } from '../../provider.ts';
import type { ImapProvider } from '../provider.ts';
import { messageId, mime, Mirror, nextId, otherClient, provide, sorted, truth } from './other.ts';
import { mailServers, realServers, until, wire, type Mail } from './rig.ts';

const never = new AbortController().signal;
/** One long story with a real server. `less`: abilities it does not name, so that it looks like a simpler one. */
export const dovecot = (name: string, less: string[]) => describe.skipIf(!realServers)(`Dovecot with ${name}`, () => {
  let mail: Mail, other: ImapFlow, provider: ImapProvider, mirror: Mirror;
  beforeAll(async () => {
    mail = await mailServers({ less });
    other = await otherClient(mail);
    provider = provide(mail, { times: { recheck: 0 } });
    mirror = new Mirror(provider);
  });
  afterAll(async () => { await provider?.close(); await other?.logout().catch(() => {}); await mail?.stop(); });

  const put = async (path: string, flags: string[] = [], days = 1) => { const id = nextId(); await other.append(path, mime(id), flags, new Date(Date.now() - days * 86_400_000)); return `<${id}@far.example>`; };
  const refOf = async (id: string) => { await mirror.follow(); const [ref] = [...mirror.refs].find(([, row]) => row.id === id) ?? []; if (!ref) throw new Error(`${id} is not here`); return ref; };
  const same = async () => { await mirror.follow(); expect(sorted(mirror.view())).toEqual(sorted(await truth(other))); };
  const on = async <T>(path: string, work: () => Promise<T>) => { const lock = await other.getMailboxLock(path); try { await other.noop(); return await work(); } finally { lock.release(); } };
  const uid = async (id: string) => ((await other.search({ header: { 'message-id': id } }, { uid: true })) || [])[0]!;

  it('says who it is and which folders there are', async () => {
    await other.mailboxCreate('Clients/North');
    await other.mailboxCreate('Räder & Öl');
    // The sending side has its own tests; there is no server for it here.
    await expect(provider.check(never)).rejects.toMatchObject({ code: 'not-reached' });
    expect(provider.can).toEqual({ labels: false, searchAll: true });
    expect(provider.filesSent).toBe(false);
  });

  it('fills from the newest backwards, each message once, and leaves drafts out', async () => {
    const ids = [];
    for (let i = 0; i < 25; i++) ids.push(await put(['INBOX', 'Sent', 'Archive', 'Clients/North', 'Junk', 'Trash', 'Räder & Öl'][i % 7]!, i % 3 ? ['\\Seen'] : ['\\Flagged'], i + 1));
    await other.append('Drafts', mime('draft'), ['\\Draft']);
    await mirror.begin();
    const messages: RemoteMessage[] = [];
    let cursor: string | null = null, total: number | null = null;
    do {
      const page = await provider.page(cursor, 7, never);
      expect(page.messages.length).toBeLessThanOrEqual(7);
      messages.push(...page.messages);
      ({ cursor, total } = page);
    } while (cursor);
    expect(messages.map(messageId)).toEqual(ids);
    expect(total).toBe(25);
    expect(messages[0]!.raw).toBeInstanceOf(Uint8Array);
    expect(messages[0]).toMatchObject({ place: 'inbox', labels: [], unread: true, starred: true, threadRef: null });
    expect(messages[3]).toMatchObject({ place: 'archive', labels: ['Clients/North'] });
    expect(messages[4]!.place).toBe('spam');
    expect(messages[5]!.place).toBe('bin');
    while (await mirror.fill(10));
    await same();
  });

  it('follows what another program does', async () => {
    const [a, b, c, d] = [await put('INBOX'), await put('INBOX'), await put('INBOX'), await put('Sent', ['\\Seen'])];
    await same();
    await on('INBOX', async () => {
      await other.messageFlagsAdd(String(await uid(a)), ['\\Seen', '\\Flagged'], { uid: true });
      await other.messageMove(String(await uid(b)), 'Clients/North', { uid: true });
      await other.messageDelete(String(await uid(c)), { uid: true });
    });
    await same();
    expect(mirror.view().get(a)).toMatchObject({ unread: false, starred: true });
    expect(mirror.view().get(b)).toMatchObject({ place: 'archive', labels: 'Clients/North' });
    expect(mirror.view().has(c)).toBe(false);
    // Marked as deleted but not taken away: gone for us, and back when the mark goes.
    await on('Sent', async () => other.messageFlagsAdd(String(await uid(d)), ['\\Deleted'], { uid: true }));
    await same();
    expect(mirror.view().has(d)).toBe(false);
    await on('Sent', async () => other.messageFlagsRemove(String(await uid(d)), ['\\Deleted'], { uid: true }));
    await same();
    expect(mirror.view().get(d)).toMatchObject({ place: 'sent' });
    expect(mirror.lost).toBe(0);
  });

  it('forgets no mail that was marked as deleted only while it was read, and no mark that went back and forth', async () => {
    const a = await put('INBOX'), b = await put('INBOX', ['\\Seen']);
    await same();
    const [refA, refB] = [await refOf(a), await refOf(b)], mark = (id: string, flag: string, there: boolean) => on('INBOX', async () => { const one = String(await uid(id)); if (there) await other.messageFlagsAdd(one, [flag], { uid: true }); else await other.messageFlagsRemove(one, [flag], { uid: true }); });
    for (const how of ['page', 'all', 'get'] as const) {
      await mark(a, '\\Deleted', true);
      await mark(b, '\\Seen', false);
      // The mirror believes what it is told by any of the three, and then everything goes back to what it was.
      if (how === 'all') await mirror.compare(); else {
        const some = how === 'page' ? (await provider.page(null, 100, never)).messages : await provider.get([refA, refB], never), brought = new Set(some.map((message) => message.ref));
        if (!brought.has(refA)) mirror.refs.delete(refA);
        Object.assign(mirror.refs.get(refB)!, { unread: some.find((message) => message.ref === refB)!.unread });
      }
      expect(mirror.refs.has(refA)).toBe(false);
      expect(mirror.refs.get(refB)!.unread).toBe(true);
      await mark(a, '\\Deleted', false);
      await mark(b, '\\Seen', true);
      await same();
    }
  });

  it('says that a mail is gone that came and went between two looks, when a page showed it', async () => {
    await same();
    const id = await put('INBOX'), shown = (await provider.page(null, 100, never)).messages.find((message) => messageId(message) === id)!;
    mirror.refs.set(shown.ref, { id, place: 'inbox', labels: '', unread: true, starred: false });
    await on('INBOX', async () => other.messageMove(String(await uid(id)), 'Archive', { uid: true }));
    await same();
  });

  it('tells about folders that come and go', async () => {
    await other.mailboxCreate('Short');
    const id = await put('Short');
    await same();
    expect(mirror.view().get(id)).toMatchObject({ labels: 'Short' });
    await other.mailboxRename('Short', 'Long');
    await same();
    expect(mirror.view().get(id)).toMatchObject({ labels: 'Long' });
    await other.mailboxDelete('Long');
    await same();
    expect(mirror.view().has(id)).toBe(false);
    expect(mirror.lost).toBe(2);
  });

  it('changes marks and places, says where each message is now, and does it twice without harm', async () => {
    const ids = [await put('INBOX'), await put('INBOX'), await put('Clients/North')], refs = [];
    for (const id of ids) refs.push(await refOf(id));
    const first = await provider.apply([...refs, 'nonsense', refs[0]!.replace(/:\d+:/, ':999999:')], { place: 'archive', unread: false, starred: true }, never);
    expect(first.map((one) => one.ok)).toEqual([true, true, true, false, false]);
    expect(first[0]!.newRef).toMatch(/:Archive$/);
    expect(first[2]!.newRef).toBeNull(); // it lies in a folder, which is out of the inbox already
    const second = await provider.apply(refs, { place: 'archive', unread: false, starred: true }, never);
    expect(second.map((one) => [one.ok, one.newRef])).toEqual(first.slice(0, 3).map((one) => [true, one.newRef]));
    await same();
    for (const id of ids) expect(mirror.view().get(id)).toMatchObject({ place: 'archive', unread: false, starred: true });
    expect((await provider.get([first[0]!.newRef!], never)).map(messageId)).toEqual([ids[0]]);

    const [into] = await provider.apply([first[1]!.newRef!], { addLabels: ['Räder & Öl'], starred: false }, never);
    await same();
    expect(mirror.view().get(ids[1]!)).toMatchObject({ place: 'archive', labels: 'Räder & Öl', starred: false });
    await provider.apply([into!.newRef!], { removeLabels: ['Räder & Öl'] }, never);
    for (const place of ['bin', 'spam', 'inbox'] as const) {
      // The very first ref still leads to the same message.
      expect((await provider.apply([refs[1]!], { place }, never))[0]!.ok).toBe(true);
      await same();
      expect(mirror.view().get(ids[1]!)!.place).toBe(place);
    }
    expect((await provider.apply([refs[1]!], { addLabels: ['Nowhere'] }, never))[0]).toMatchObject({ ok: false, text: 'This folder is not there any more.' });
  });

  it('notices when another program undoes our change before the next look', async () => {
    const a = await put('INBOX'), b = await put('INBOX'), refs = [await refOf(a), await refOf(b)];
    const [marked, moved] = [(await provider.apply([refs[0]!], { unread: false }, never))[0]!, (await provider.apply([refs[1]!], { place: 'archive' }, never))[0]!];
    // The first of the two came while the folder stood open on this line: it must not look gone.
    expect([marked.ok, moved.ok]).toEqual([true, true]);
    // The caller believes our answers.
    mirror.refs.get(marked.ref)!.unread = false;
    mirror.refs.set(moved.newRef!, { ...mirror.refs.get(moved.ref)!, place: 'archive' });
    mirror.refs.delete(moved.ref);
    await on('INBOX', async () => other.messageFlagsRemove(String(await uid(a)), ['\\Seen'], { uid: true }));
    await on('Archive', async () => other.messageDelete(String(await uid(b)), { uid: true }));
    await same();
  });

  it('does not touch what others have marked as deleted', async () => {
    const theirs = await put('INBOX', ['\\Deleted']), ours = await put('INBOX');
    await provider.apply([await refOf(ours)], { place: 'bin' }, never);
    await on('INBOX', async () => expect(await uid(theirs)).toBeGreaterThan(0));
    await on('INBOX', async () => other.messageDelete(String(await uid(theirs)), { uid: true }));
    await same();
  });

  it('never reaches another message after a folder was made new', async () => {
    await other.mailboxCreate('Reset');
    const old = await refOf(await put('Reset'));
    await other.mailboxDelete('Reset');
    // The new folder has a new UIDVALIDITY, in seconds.
    await new Promise((done) => setTimeout(done, 1100));
    await other.mailboxCreate('Reset');
    const now = await put('Reset');
    expect((await provider.apply([old], { place: 'bin' }, never))[0]).toMatchObject({ ok: false, text: 'This message is no longer there.' });
    expect(await provider.get([old], never)).toEqual([]);
    await expect(provider.raw(old, never)).rejects.toMatchObject({ code: 'gone' });
    const lost = mirror.lost;
    await same();
    expect(mirror.lost).toBe(lost + 1);
    expect(mirror.view().get(now)).toMatchObject({ labels: 'Reset' });
  });

  it('makes, renames and deletes folders', async () => {
    const made = await provider.makeLabel('Plans/2027', never);
    expect(made).toEqual({ ref: 'Plans/2027', name: 'Plans/2027' });
    expect(await provider.makeLabel('Plans/2027', never)).toEqual(made);
    expect(await provider.renameLabel('Plans/2027', 'Plans/2028 “ok”', never)).toEqual({ ref: 'Plans/2028 “ok”', name: 'Plans/2028 “ok”' });
    expect(await provider.renameLabel('Plans/2027', 'Plans/2028 “ok”', never)).toMatchObject({ ref: 'Plans/2028 “ok”' });
    await put('Plans/2028 “ok”');
    expect(await provider.dropLabel('Plans/2028 “ok”', never)).toEqual({ ok: false, text: 'There is 1 message in this folder. Move it first.' });
    expect(await provider.dropLabel('Archive', never)).toMatchObject({ ok: false });
    await same();
    const [ref] = [...mirror.refs].find(([, row]) => row.labels.startsWith('Plans'))!;
    await provider.apply([ref], { place: 'bin' }, never);
    expect(await provider.dropLabel('Plans/2028 “ok”', never)).toEqual({ ok: true });
    expect(await provider.dropLabel('Plans/2028 “ok”', never)).toEqual({ ok: true });
    await same();
  });

  it('does not delete a folder into which mail has just come', async () => {
    const { ref: folder } = await provider.makeLabel('Fresh', never), first = await refOf(await put('Fresh'));
    // The folder is open on our line now, and what the server says about it can be old.
    await provider.get([first], never);
    await on('Fresh', async () => other.messageDelete('1:*', { uid: true }));
    await provider.get([first], never);
    await put('Fresh');
    expect(await provider.dropLabel(folder, never)).toEqual({ ok: false, text: 'There is 1 message in this folder. Move it first.' });
    await same();
  });

  it('searches on the server', async () => {
    const id = nextId();
    await other.append('Archive', mime(id, { subject: 'Die Rechnung für März', body: 'Zwei blaue Fahrräder' }), ['\\Seen'], new Date('2026-03-05T12:00:00Z'));
    const found = async (query: string) => (await provider.get(await provider.search(query, 10, never), never)).map(messageId);
    const it = [`<${id}@far.example>`];
    expect(await found('fahrräder')).toEqual(it);
    expect(await found('"blaue fahrräder" from:ben')).toEqual(it);
    expect(await found('subject:rechnung after:2026-03-01 before:2026-04-01')).toEqual(it);
    expect(await found('subject:rechnung from:nobody')).toEqual([]);
    for (const query of ['fahrräder is:read', 'fahrräder -is:unread', 'fahrräder -nobody', 'fahrräder -from:nobody', 'fahrräder has:attachment in:inbox']) expect(await found(query), query).toEqual(it);
    for (const query of ['fahrräder is:unread', 'fahrräder is:starred', 'fahrräder -rechnung', 'fahrräder -subject:märz', '-from:ben fahrräder', 'has:attachment']) expect(await found(query), query).toEqual([]);
    expect(await found('letter')).toHaveLength(10);
    expect(await found('   ')).toEqual([]);
  });

  const frozen = (operation: string, draft: string): FrozenMail => {
    const head = `From: Ana <ana@home.example>\r\nTo: ben@far.example\r\nSubject: Mine\r\nMessage-ID: <${operation}@home.example>\r\nDate: ${new Date().toUTCString()}\r\nX-Deft-Mail-Operation: ${operation}\r\nX-Deft-Mail-Draft: ${draft}\r\n`;
    return { operation, draft, messageId: `<${operation}@home.example>`, from: { name: 'Ana', email: 'ana@home.example' }, to: ['ben@far.example', 'eve@far.example'], wire: Buffer.from(`${head}\r\nhi\r\n`), copy: Buffer.from(`${head}Bcc: eve@far.example\r\n\r\nhi\r\n`), utf8: false, thread: { threadRef: null, answers: null } };
  };
  it('puts one copy into Sent, however often it is asked', async () => {
    const mine = frozen('op-1', 'draft-1'), now = Date.now();
    expect(await provider.findSent(mine, now, never)).toEqual({ is: 'absent' });
    const ref = await provider.fileCopy!(mine, never);
    expect(await provider.fileCopy!(mine, never)).toBe(ref);
    expect(await Promise.all([provider.fileCopy!(mine, never), provider.fileCopy!(mine, never)])).toEqual([ref, ref]);
    expect(await provider.findSent({ operation: 'op-1', messageId: '<something-else@x.example>' }, now, never)).toEqual({ is: 'found', ref });
    expect(await provider.findSent({ operation: 'other', messageId: mine.messageId }, now, never)).toEqual({ is: 'found', ref });
    expect(await provider.findSent({ draft: 'draft-1' }, now, never)).toEqual({ is: 'found', ref });
    expect(await provider.findSent({ draft: 'draft-2' }, now, never)).toEqual({ is: 'absent' });
    expect(Buffer.from(await provider.raw(ref, never)).toString()).toBe(Buffer.from(mine.copy).toString());
    await same();
    expect(mirror.view().get(mine.messageId)).toMatchObject({ place: 'sent', unread: false });
  });
  it('keeps one copy of a draft', async () => {
    const drafts = async () => on('Drafts', async () => { const all = []; if ((other.mailbox as { exists: number }).exists) for await (const row of other.fetch('1:*', { uid: true, flags: true, envelope: true })) if (!row.flags!.has('\\Deleted')) all.push(row.envelope!.subject); return all; });
    const write = (subject: string) => mime('d1', { subject, headers: 'X-Deft-Mail-Draft: d1' });
    const start = await drafts();
    const one = await provider.saveDraft(null, write('one'), never), two = await provider.saveDraft(one, write('two'), never);
    expect(await drafts()).toEqual([...start, 'two']);
    // The answer to the second save was lost, so the first ref comes again. Nobody writes over what is not there: it is looked for first.
    await expect(provider.saveDraft(one, write('three'), never)).rejects.toMatchObject({ code: 'gone' });
    expect([await drafts(), await provider.findDraft('d1', never)]).toEqual([[...start, 'two'], two]);
    const three = await provider.saveDraft(two, write('three'), never);
    expect([await drafts(), await provider.dropDraft(two, never)]).toEqual([[...start, 'three'], 'gone']);
    expect(await provider.findDraft('d1', never)).toBe(three);
    // Another program edited it: there it has a new number and a new Message-ID, and only that one stays.
    const edited = await on('Drafts', async () => { await other.messageDelete(three.split(':')[1]!, { uid: true }); return other.append('Drafts', mime('edited', { subject: 'edited', headers: 'X-Deft-Mail-Draft: d1' }), ['\\Draft']); });
    expect(edited).toBeTruthy();
    await expect(provider.saveDraft(three, write('five'), never)).rejects.toMatchObject({ code: 'gone' });
    expect([await drafts(), await provider.readDraft(three, never)]).toEqual([[...start, 'edited'], null]);
    const four = await provider.findDraft('d1', never), five = await provider.saveDraft(null, write('five'), never);
    expect([await drafts(), await provider.findDraft('d1', never)]).toEqual([[...start, 'edited', 'five'], five]);
    // One that another program has only marked as deleted is not there any more. It is not ours to clear away.
    await on('Drafts', () => other.messageFlagsAdd(four!.split(':')[1]!, ['\\Deleted'], { uid: true }));
    expect([await provider.readDraft(four!, never), await provider.dropDraft(four!, never)]).toEqual([null, 'gone']);
    await expect(provider.saveDraft(four, write('six'), never)).rejects.toMatchObject({ code: 'gone' });
    expect(await drafts()).toEqual([...start, 'five']);
    await on('Drafts', () => other.messageDelete(four!.split(':')[1]!, { uid: true }));
    await provider.dropDraft(five, never);
    await provider.dropDraft(five, never);
    expect(await drafts()).toEqual(start);
  });

  it('wakes when mail comes, also after the line was cut', async () => {
    const cable = await wire(mail.imaps), stop = new AbortController();
    const listener = provide(mail, { imap: { host: 'mail.example', port: cable.port, tls: 'tls' }, times: { back: 50 } });
    let woken = 0;
    const watching = listener.watch(() => { woken++; }, stop.signal);
    await until(() => cable.live() === 1);
    await new Promise((done) => setTimeout(done, 300));
    woken = 0;
    await put('INBOX');
    await until(() => woken > 0, 5000, 'nobody was woken by new mail');
    cable.cutAll();
    woken = 0;
    await until(() => woken > 0, 5000, 'nobody was woken after the cut');
    woken = 0;
    await put('INBOX');
    await until(() => woken > 0, 5000, 'nobody was woken by mail after the cut');
    stop.abort();
    await watching;
    await until(() => cable.live() === 0);
    await listener.close();
    await cable.close();
  });
  it('goes on after the line was cut or the server started again', async () => {
    await mail.restart();
    other = await otherClient(mail);
    await put('INBOX');
    await same();
  });
});
