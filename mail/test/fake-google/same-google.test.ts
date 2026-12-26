/** The same story as with the other providers (server/sync/test/same.ts): changed from both sides, with cut lines, a lost history, a restart and a file that is thrown away. */
import { expect, test } from 'vitest';
import { hurry } from '../../server/providers/gmail/test/world.ts';
import type { Change } from '../../server/providers/provider.ts';
import { PAUSE } from '../../server/sync/keep.ts';
import { story, type World } from '../../server/sync/test/same.ts';
import { rig } from '../help/server.ts';
import { startFakeGoogle, type FakeGoogle, type GoogleMailbox } from './index.ts';

const CHANGES = Number(process.env.CHANGES ?? 1000), MAILS = 300, EMAIL = 'same@google.example';

function outside(google: FakeGoogle, box: GoogleMailbox): World {
  const names = ['Work', 'Plans', 'Home'], ids = names.map((name) => box.makeLabel(name)), base = Date.now();
  let count = 0;
  return {
    labels: names,
    // Gmail never takes the label of Sent off our own mail, so it goes back there when it leaves the inbox. The story can not foresee that for mail of which it is certain how it must end.
    async deliver(id, answers, { place: at = 'inbox', unread = true }) { const place = at === 'sent' && id.startsWith('keep') ? 'archive' : at; count++; box.deliver({ subject: `${answers.length ? 'Re: ' : ''}Mail ${id}`, text: `Hello, this is ${id}.`, messageId: id, answers, place: place as 'inbox', unread, at: base - MAILS * 60_000 + count * 40_000 }); },
    async change({ below, one, chance }) {
      const free = box.mails().filter((mail) => mail.messageId!.startsWith('free')), mail = one(free), what = below(100);
      if (what < 6) return box.removeElsewhere(mail.ref);
      if (what < 9) { box.copy(mail.ref); return; }
      const change: Change = what < 45 ? { place: one(['inbox', 'archive', 'bin', 'spam'] as const) } : what < 65 ? { unread: chance(0.5) } : what < 80 ? { starred: chance(0.5) } : what < 92 ? { addLabels: [one(ids)] } : mail.labels.length ? { removeLabels: [mail.labels[0]!] } : { unread: false };
      box.elsewhere(mail.ref, change);
    },
    async back({ one }) {
      const { ref, place } = one(box.mails().filter((mail) => mail.messageId!.startsWith('free')));
      box.elsewhere(ref, { place: place === 'bin' ? 'archive' : 'bin' });
      box.elsewhere(ref, { place: place as 'inbox' });
    },
    all: async () => box.mails().map((mail) => ({ id: mail.messageId!, place: mail.place, labels: mail.labels, unread: mail.unread, starred: mail.starred })),
    cut: () => { for (let i = 0; i < 4; i++) google.behaviour.cut.push({ how: (['before', 'middle', 'after'] as const)[Math.floor(Math.random() * 3)]! }); if (Math.random() < 0.2) google.old(); },
    lose: async () => box.loseState(), reset: async () => box.loseState(),
  };
}

test(`${CHANGES} changes from both sides, in a mailbox at Google`, { timeout: 300_000 }, async () => {
  PAUSE.ms = 10;
  hurry(EMAIL);
  const google = await startFakeGoogle(), box = google.account(EMAIL, 'Maya'), one = await rig({ checkAnswers: false, config: { google: google.config } });
  google.behaviour.counts = false;
  google.behaviour.turnsTokens = true;
  try {
    const maya = await one.signIn('u_maya'), person = one.person('u_maya');
    const id = one.store.addMailbox({ person, kind: 'gmail', name: 'Maya', email: EMAIL, signIn: { refresh: google.grant(EMAIL) }, can: { labels: true, searchAll: true } });
    const told = await story(one, maya, id, outside(google, box), { mails: MAILS, changes: CHANGES });
    console.log(`the same as the mailbox, made-up Google: ${JSON.stringify(told)}`);
    expect(told.elsewhere + told.ours + told.undone).toBe(CHANGES);
  } finally { await one.stop(); await google.stop(); }
});
