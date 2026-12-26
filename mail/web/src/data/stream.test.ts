import { expect, test } from 'vitest';
import type { Numbered } from '../../../shared/events.ts';
import { listen, reader } from './stream.ts';

const gone = (n: number, id: string) => `id: ${n}\ndata: {"is":"draft-gone","id":"${id}"}\n\n`;

test('reads events, whatever pieces they come in', () => {
  const text = `: hello\n\n${gone(4, 'a')}event: x\r\ndata: {"n":5,"event":{"is":"start-again"}}\r\n\r\nid: 6\ndata: {"is":"draft-gone",\ndata: "id":"b"}\n\n`;
  for (const size of [1, 2, 7, 1000]) {
    const got: Numbered[] = [], take = reader((one) => got.push(one));
    for (let i = 0; i < text.length; i += size) take(text.slice(i, i + size));
    expect(got).toEqual([{ n: 4, event: { is: 'draft-gone', id: 'a' } }, { n: 5, event: { is: 'start-again' } }, { n: 6, event: { is: 'draft-gone', id: 'b' } }]);
  }
});

test('a cut line goes on from the last number that was seen', async () => {
  let last = 3;
  const asked: number[] = [], opened: boolean[] = [];
  const parts = [[gone(4, 'a'), gone(5, 'b')], [gone(6, 'c')]];
  await new Promise<void>((done) => {
    const line = listen({
      after: () => last, tell: (one) => { last = one.n; if (one.n === 6) { line.stop(); done(); } }, opened: (again) => opened.push(again), cut: () => true, wait: () => 1,
      open: async (after) => {
        asked.push(after);
        if (asked.length === 2) throw new Error('no line');
        const mine = parts.shift() ?? [];
        return new Response(new ReadableStream({ pull(c) { const next = mine.shift(); if (next) c.enqueue(new TextEncoder().encode(next)); else if (parts.length) c.error(new Error('cut')); else c.close(); } }));
      },
    });
  });
  expect(asked).toEqual([3, 5, 5]);
  expect(opened).toEqual([false, true]);
});

test('a silent line counts as cut', async () => {
  let opens = 0;
  await new Promise<void>((done) => {
    const line = listen({ after: () => 0, tell: () => {}, opened: () => {}, cut: () => true, wait: () => 1, silence: 20,
      open: async (_, signal) => { if (++opens === 2) { line.stop(); done(); } return new Response(new ReadableStream({ start(c) { signal.addEventListener('abort', () => c.error(signal.reason)); } })); } });
  });
  expect(opens).toBe(2);
});
