/** The same story as with the other providers (server/sync/test/same.ts): changed from both sides, with cut lines, a lost history, a restart and a file that is thrown away. Here folders come and go too, with mail in them. */
import { expect, test } from 'vitest';
import { hurry } from '../../server/providers/graph/test/world.ts';
import type { Change } from '../../server/providers/provider.ts';
import { PATIENCE } from '../../server/providers/graph/reading.ts';
import { PAUSE } from '../../server/sync/keep.ts';
import { story, type World } from '../../server/sync/test/same.ts';
import { rig } from '../help/server.ts';
import { startFakeMicrosoft, type FakeMicrosoft, type MicrosoftMailbox } from './index.ts';

const CHANGES = Number(process.env.CHANGES ?? 1000), MAILS = 300;

function outside(microsoft: FakeMicrosoft, box: MicrosoftMailbox): World {
  const names = ['Work', 'Plans', 'Home'], ids = names.map((name) => box.makeFolder(name)), base = Date.now(), passing: string[] = [], deleted: string[] = [];
  let count = 0, made = 0;
  const free = () => box.mails().filter((mail) => mail.messageId.startsWith('free'));
  return {
    labels: names,
    async deliver(id, answers, { place = 'inbox', unread = true }) { count++; box.deliver({ subject: `${answers.length ? 'Re: ' : ''}Mail ${id}`, text: `Hello, this is ${id}.`, messageId: id, answers, place: place as 'inbox', unread, at: base - MAILS * 60_000 + count * 40_000 }); },
    async change({ below, one, chance }) {
      const mail = one(free()), what = below(100);
      // Some of what was deleted for good comes back one day.
      if (what < 5) { if (chance(0.3)) return box.destroy(mail.ref); box.removeElsewhere(mail.ref); deleted.push(mail.ref); return; }
      if (what < 7 && deleted.length > 3) return box.restore(deleted.splice(below(deleted.length), 1)[0]!, one(['inbox', 'archive'] as const));
      if (what < 8) { box.copy(mail.ref); return; }
      // Folders: a new one with mail in it, one that lies in another, gets another name, goes into the bin, comes back, or goes for good.
      if (what < 11) { const id = box.makeFolder(`Passing ${++made}`, chance(0.5) ? one(ids) : undefined); passing.push(id); for (let i = 0; i < 3; i++) box.elsewhere(one(free()).ref, { addLabels: [id] }); return; }
      if (what < 15 && passing.length) {
        const id = one(passing), how = below(5);
        if (how === 0) box.renameFolder(id, `Renamed ${++made}`); else if (how === 1) box.moveFolder(id, box.known('deleteditems')); else if (how === 2) box.moveFolder(id, box.root); else if (how === 3) box.moveFolder(id, one(ids));
        else { for (const it of box.mails()) if (it.labels[0] === id && !it.messageId.startsWith('free')) box.elsewhere(it.ref, { place: 'archive' }); box.dropFolder(id); passing.splice(passing.indexOf(id), 1); }
        return;
      }
      const change: Change = what < 45 ? { place: one(['inbox', 'archive', 'bin', 'spam'] as const) } : what < 65 ? { unread: chance(0.5) } : what < 80 ? { starred: chance(0.5) } : what < 92 ? { addLabels: [one([...ids, ...passing.filter((id) => box.folders.has(id))])] } : mail.labels.length ? { removeLabels: [mail.labels[0]!] } : { unread: false };
      box.elsewhere(mail.ref, change);
    },
    async back({ one }) {
      const { ref, place, labels } = one(free());
      box.elsewhere(ref, { place: place === 'bin' ? 'archive' : 'bin' });
      box.elsewhere(ref, labels.length ? { addLabels: labels } : { place: place as 'inbox' });
    },
    all: async () => box.mails().map((mail) => ({ id: mail.messageId, place: mail.place, labels: mail.labels, unread: mail.unread, starred: mail.starred })),
    cut: () => { for (let i = 0; i < 4; i++) microsoft.behaviour.cut.push({ how: (['before', 'middle', 'after'] as const)[Math.floor(Math.random() * 3)]! }); if (Math.random() < 0.2) microsoft.old(); },
    lose: async () => box.loseState(), reset: async () => box.loseState(),
  };
}

for (const [how, patience, little] of [['the list of everything there at once', 1500, true], ['the list of everything made while mail comes in', 0, false]] as const) {
  test(`${CHANGES} changes from both sides, in a mailbox at Microsoft, ${how}`, { timeout: 300_000 }, async () => {
    const email = `same${patience}@microsoft.example`;
    PAUSE.ms = 10; PATIENCE.ms = patience;
    hurry(email);
    const microsoft = await startFakeMicrosoft(), box = microsoft.account(email, 'Maya'), one = await rig({ checkAnswers: false, config: { microsoft: microsoft.config } });
    microsoft.behaviour.counts = false; microsoft.behaviour.tellsLittle = little; microsoft.behaviour.page = 40;
    try {
      const maya = await one.signIn('u_maya'), person = one.person('u_maya');
      const id = one.store.addMailbox({ person, kind: 'graph', name: 'Maya', email, signIn: { refresh: microsoft.grant(email) }, can: { labels: false, searchAll: true } });
      const told = await story(one, maya, id, outside(microsoft, box), { mails: MAILS, changes: CHANGES });
      console.log(`the same as the mailbox, made-up Microsoft: ${JSON.stringify(told)}`);
      expect(told.elsewhere + told.ours + told.undone).toBe(CHANGES);
    } finally { PATIENCE.ms = 1500; await one.stop(); await microsoft.stop(); }
  });
}
