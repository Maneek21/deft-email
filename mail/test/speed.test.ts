/**
 * A list page and a thread out of 100,000 mails in under 5 ms, 95 times of 100. That is promised of a machine that does nothing else: `MAILS=100000 npx vitest run test/speed.test.ts`, as the job `speed` does it.
 * Beside all the other tests half of them must keep to it, and only something truly slow is a fault.
 */
import { expect, test } from 'vitest';
import { listPage } from '../server/store/lists.ts';
import type { NewMail } from '../server/store/mailbox.ts';
import { addMailbox, addPerson, folder, storeIn } from './help/store.ts';

const MAILS = 100_000, START = Date.UTC(2026, 0, 1);
const WORDS = 'sample order price shipment meeting contract invoice paper colour weight delivery question thanks tomorrow studio print proof finish matte quote'.split(' ');
/** Always the same numbers, so that a slow run can be made again. */
function numbers(seed: number) { return () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }; }

function* mailbox(count: number, seed: number): Generator<NewMail> {
  const next = numbers(seed), some = (most: number) => Math.floor(next() * most);
  const threads: string[][] = [];
  for (let i = 0; i < count; i++) {
    const answers = threads.length && next() < 0.6 ? threads[threads.length - 1 - some(Math.min(200, threads.length))]! : (threads.push([]), threads.at(-1)!);
    const id = `${seed}.${i}@made-up.example`, person = some(3000), sent = next() < 0.25, subject = `${WORDS[some(20)]} ${WORDS[some(20)]} ${some(1000)}`;
    const from = sent ? { name: 'Maya Lindqvist', email: 'maya@studio.example' } : { name: `Person ${person}`, email: `person${person}@northwind.example` };
    const headers = `Message-ID: <${id}>\r\nDate: ${START + i * 60_000}\r\nFrom: ${from.email}\r\nSubject: ${subject}\r\n${answers.length ? `References: ${answers.map((one) => `<${one}>`).join(' ')}\r\n` : ''}`;
    answers.push(id);
    const text = Array.from({ length: 40 + some(100) }, () => WORDS[some(20)]).join(' ');
    const place = sent ? 'sent' as const : next() < 0.3 ? 'inbox' as const : 'archive' as const;
    yield {
      remote: { ref: `r${i}`, threadRef: null, place, labels: next() < 0.1 ? ['work'] : [], unread: next() < 0.1, starred: next() < 0.02, at: START + i * 60_000, raw: null, headers: Buffer.from(headers), size: 5000 },
      read: { from, to: [sent ? { name: '', email: `person${person}@northwind.example` } : { name: '', email: 'maya@studio.example' }], cc: [], bcc: [], replyTo: [], subject, snippet: text.slice(0, 120), files: [], text, parts: { read: { html: `<p>${text}</p>`, text } } },
    };
  }
}

test(`lists and threads out of ${MAILS} mails in two mailboxes are quick`, { timeout: 600_000 }, () => {
  const place = folder(), store = storeIn(place.path);
  try {
    const person = addPerson(store), boxes = [addMailbox(store, person), addMailbox(store, person, 'Shared', 'hello@studio.example')];
    const filling = performance.now();
    for (const [index, box] of boxes.entries()) {
      let some: NewMail[] = [];
      for (const mail of mailbox(MAILS / 2, index + 1)) { some.push(mail); if (some.length === 1000) { store.mail(box).put(some, { filling: true }); some = []; } }
      store.mail(box).put(some, { filling: true });
    }
    const filled = performance.now() - filling;
    const times = (work: (i: number) => void, rounds = 400) => {
      const took = Array.from({ length: rounds }, (_, i) => { const at = performance.now(); work(i); return performance.now() - at; }).sort((a, b) => a - b);
      return { half: took[rounds / 2]!, p95: took[Math.floor(rounds * 0.95)]!, worst: took.at(-1)! };
    };
    const lists = ['inbox', 'archive', 'sent', 'all', 'starred'], threads: string[] = [], cursors = new Map<string, string | null>();
    const page = times((i) => {
      const list = lists[i % lists.length]!;
      const one = listPage(store, { mailboxes: boxes, list, limit: 50, cursor: cursors.get(list) ?? undefined });
      cursors.set(list, one.cursor);
      for (const row of one.rows) threads.push(row.id);
    });
    const group = times(() => { listPage(store, { mailboxes: boxes, list: 'inbox', group: 'rest', limit: 50 }); });
    const thread = times((i) => {
      const id = threads[(i * 37) % threads.length]!, file = store.mail(id.slice(0, id.indexOf('.')));
      file.row(id);
      for (const message of file.messages(id)) file.part(message.id, 'read');
    });
    const show = (name: string, one: ReturnType<typeof times>) => `${name}: half under ${one.half.toFixed(2)} ms, 95 of 100 under ${one.p95.toFixed(2)} ms, worst ${one.worst.toFixed(2)} ms`;
    console.log([`filled ${MAILS} mails in ${(filled / 1000).toFixed(1)} s (${(filled / MAILS).toFixed(2)} ms each)`, show('list page', page), show('list page of a group', group), show('thread', thread)].join('\n'));
    for (const one of [page, group, thread]) { expect(one.half).toBeLessThan(5); expect(one.p95).toBeLessThan(process.env.MAILS ? 5 : 50); }
  } finally { store.close(); place.remove(); }
});
