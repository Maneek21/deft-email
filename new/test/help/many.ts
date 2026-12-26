/** A large mailbox, to measure with. */
import type { NewMail } from '../../server/store/mailbox.ts';

const START = Date.UTC(2026, 0, 1);
export const WORDS = 'sample order price shipment meeting contract invoice paper colour weight delivery question thanks tomorrow studio print proof finish matte quote'.split(' ');
/** Always the same numbers, so that a slow run can be made again. */
function numbers(seed: number) { return () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }; }

/** So many mails for a mailbox, read already, one a minute from the beginning of the year, or `every` so many milliseconds from `start` on: threads of all lengths, a quarter of it our own, three of ten of the rest in the inbox. */
export function* mailbox(count: number, seed: number, start = START, every = 60_000): Generator<NewMail> {
  const next = numbers(seed), some = (most: number) => Math.floor(next() * most);
  const threads: string[][] = [];
  for (let i = 0; i < count; i++) {
    const answers = threads.length && next() < 0.6 ? threads[threads.length - 1 - some(Math.min(200, threads.length))]! : (threads.push([]), threads.at(-1)!);
    const id = `${seed}.${i}@made-up.example`, person = some(3000), sent = next() < 0.25, subject = `${WORDS[some(20)]} ${WORDS[some(20)]} ${some(1000)}`;
    const from = sent ? { name: 'Maya Lindqvist', email: 'maya@studio.example' } : { name: `Person ${person}`, email: `person${person}@northwind.example` };
    const headers = `Message-ID: <${id}>\r\nDate: ${start + i * every}\r\nFrom: ${from.email}\r\nSubject: ${subject}\r\n${answers.length ? `References: ${answers.map((one) => `<${one}>`).join(' ')}\r\n` : ''}`;
    answers.push(id);
    const text = Array.from({ length: 40 + some(100) }, () => WORDS[some(20)]).join(' ');
    const place = sent ? 'sent' as const : next() < 0.3 ? 'inbox' as const : 'archive' as const;
    yield {
      remote: { ref: `r${i}`, threadRef: null, place, labels: next() < 0.1 ? ['work'] : [], unread: next() < 0.1, starred: next() < 0.02, at: start + i * every, raw: null, headers: Buffer.from(headers), size: 5000 },
      read: { from, to: [sent ? { name: '', email: `person${person}@northwind.example` } : { name: '', email: 'maya@studio.example' }], cc: [], bcc: [], replyTo: [], subject, snippet: text.slice(0, 120), files: [], text, parts: { read: { html: `<p>${text}</p>`, text } } },
    };
  }
}
