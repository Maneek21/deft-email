/** The made-up mailbox as the story of same.ts sees it. */
import { expect, test } from 'vitest';
import { rig } from '../../../test/help/server.ts';
import type { FakeMailbox, FakeOptions } from '../../providers/fake/index.ts';
import type { Change } from '../../providers/provider.ts';
import { PAUSE } from '../keep.ts';
import { story, type World } from './same.ts';

export const CHANGES = Number(process.env.CHANGES ?? 10_000), MAILS = 1500;

const world = (box: FakeMailbox): World => {
  const labels = ['Work', 'Plans', 'Home'], base = Date.now();
  let count = 0, known: { ref: string; labels: string[] }[] = [];
  return {
    labels,
    async deliver(id, answers, { place = 'inbox', unread = true }) { count++; box.deliver({ subject: `${answers.length ? 'Re: ' : ''}Mail ${id}`, text: `Hello, this is ${id}.`, messageId: id, answers, place: place as 'inbox', unread, at: base - 1500 * 60_000 + count * 40_000 }); },
    async change({ below, one, chance }) {
      // Listing all of them takes longer than a change, so one list serves for some changes. What has moved since then is passed over.
      if (known.length < 60) known = box.mails().filter((mail) => mail.messageId!.startsWith('free')).sort(() => chance(0.5) ? 1 : -1).slice(0, 200);
      const mail = known.pop()!, what = below(100);
      try { box.elsewhere(mail.ref, {}); } catch { return this.change({ below, one, chance } as Parameters<World['change']>[0]); }
      if (what < 8) return box.removeElsewhere(mail.ref);
      if (what < 11) { box.copy(mail.ref, one(['inbox', 'archive'])); return; }
      const change: Change = what < 45 ? { place: one(['inbox', 'archive', 'bin', 'spam'] as const) } : what < 65 ? { unread: chance(0.5) } : what < 80 ? { starred: chance(0.5) } : what < 92 ? { addLabels: [one(labels)] } : mail.labels.length ? { removeLabels: [mail.labels[0]!] } : { unread: false };
      box.elsewhere(mail.ref, change);
    },
    async back({ one }) {
      const { ref, place, labels } = one(box.mails().filter((mail) => mail.messageId!.startsWith('free'))), away = box.elsewhere(ref, { place: place === 'bin' ? 'archive' : 'bin' });
      box.elsewhere(away, labels.length && box.options.style === 'folders' ? { addLabels: labels } : { place: place as 'inbox' });
    },
    all: async () => box.mails().map((mail) => ({ id: mail.messageId!, place: mail.place, labels: mail.labels, unread: mail.unread, starred: mail.starred })),
    cut: () => { box.behaviour.cut.push(Math.random() < 0.5 ? 'before' : 'after'); if (Math.random() < 0.1) box.behaviour.slowDown.push(20); },
    lose: async () => box.loseState(), reset: async () => box.resetFolder('inbox'),
  };
};

/** Ten thousand changes from both sides: afterwards nothing is missing, nothing is extra, and nothing is in the wrong place. */
export const sameAsTheMailbox = (style: NonNullable<FakeOptions['style']>) => test(`${CHANGES} changes from both sides, in a mailbox with ${style}`, { timeout: 300_000 }, async () => {
  PAUSE.ms = 10;
  const one = await rig({ checkAnswers: false });
  try {
    const maya = await one.signIn('u_maya'), { box, id } = one.connect('u_maya', `same@${style}.example`, { style, labels: ['Work', 'Plans', 'Home'].map((name) => ({ ref: name, name, color: null })) });
    const told = await story(one, maya, id, world(box), { mails: MAILS, changes: CHANGES });
    console.log(`the same as the mailbox, made-up provider with ${style}: ${JSON.stringify(told)}`);
    expect(told.elsewhere + told.ours + told.undone).toBe(CHANGES);
  } finally { await one.stop(); }
});
