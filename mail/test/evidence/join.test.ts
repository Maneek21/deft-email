import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join as path } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { PartFile } from './film.ts';
import { join, speedOf } from './join.ts';

let from: string, to: string;
beforeEach(() => { from = mkdtempSync(path(tmpdir(), 'evidence-from-')); to = path(mkdtempSync(path(tmpdir(), 'evidence-to-')), 'all'); });
afterEach(() => { for (const one of [from, path(to, '..')]) rmSync(one, { recursive: true, force: true }); });

const part = (name: string, more: Partial<PartFile> = {}) => {
  const one: PartFile = { part: name, title: name, node: 'v22', browser: 'Chromium 1', checks: [{ step: 'A step', says: 'it is so', ok: true }], pictures: [{ file: '01-one.png', step: 'A step', shows: ['it is so'] }, { file: '02-two.png', step: 'A step', shows: ['it is so'] }], film: null, ...more };
  for (const [folder, files] of [['pictures', one.pictures.map((it) => it.file)], ['videos', one.film ? [one.film.file] : []], ['sheets', one.film ? [one.film.sheet] : []]] as const) { mkdirSync(path(from, name, folder), { recursive: true }); for (const file of files) writeFileSync(path(from, name, folder, file), `${name} ${file}`); }
  writeFileSync(path(from, name, 'part.json'), JSON.stringify(one));
};
const film = { file: '1-first.webm', sheet: '1-first.png', seconds: 61.5, bytes: 2_000_000, steps: [{ name: '1. A step', at: 0 }] };
const TABLE = '| What | 95 of 100 within | Limit | Half within | Slowest | Tries |\n| --- | --- | --- | --- | --- | --- |\n| archive reacts | 21 ms | 50 ms | 14 ms | 33 ms | 100 |\n| a stored thread opens | 120 ms | 100 ms | 60 ms | 140 ms | 100 |\n';
const run = (parts: string[], speed = TABLE.replace('120 ms', '80 ms')) => join({ from, to, parts, speed, commit: 'c0ffee', client: 'beef' });

test('the pictures of all parts are numbered in the order of the story, and each says what it shows', () => {
  part('2-second'); part('1-first', { film });
  const all = run(['1-first', '2-second']);
  expect(readdirSync(to).sort()).toEqual(['01-one.png', '02-two.png', '03-one.png', '04-two.png', 'sheets', 'summary.json', 'videos']);
  expect(readFileSync(path(to, '03-one.png'), 'utf8')).toBe('2-second 01-one.png');
  expect(all.pictures[2]).toEqual({ file: '03-one.png', part: '2-second', step: 'A step', shows: ['it is so'] });
  expect(existsSync(path(to, 'videos', '1-first.webm')) && existsSync(path(to, 'sheets', '1-first.png'))).toBe(true);
  expect(all).toMatchObject({ commit: 'c0ffee', client: 'beef', node: 'v22', browser: 'Chromium 1', failed: 0, films: [{ file: 'videos/1-first.webm', sheet: 'sheets/1-first.png', seconds: 61.5, megabytes: 2 }] });
  expect(JSON.parse(readFileSync(path(to, 'summary.json'), 'utf8'))).toEqual(all);
});
test('a hundred pictures still lie in their order', () => {
  part('1-first', { pictures: Array.from({ length: 100 }, (_, i) => ({ file: `${String(i + 1).padStart(2, '0')}-p.png`, step: 'A step', shows: ['it is so'] })) });
  const all = run(['1-first']).pictures.map((one) => one.file);
  expect([all[0], all[99]]).toEqual(['001-p.png', '100-p.png']);
  expect(all).toEqual([...all].sort());
});
test('one check that fails counts, and stands in front', () => {
  part('1-first', { checks: [{ step: 'A step', says: 'it is so', ok: true }, { step: 'Another', says: 'it is dark', ok: false, error: 'it is light' }] });
  const all = run(['1-first']);
  expect([all.passed, all.failed]).toEqual([3, 1]);
  expect(all.checks[0]).toEqual({ part: '1-first', step: 'Another', check: 'it is dark', ok: false, error: 'it is light' });
});
test('a part that is not there is a check that fails, and so are missing numbers of the speed job', () => {
  part('1-first');
  const all = run(['1-first', '2-second'], '');
  expect(all.checks.filter((one) => !one.ok).map((one) => one.part)).toEqual(['2-second', 'speed']);
});
test('a number of the speed job that is over its limit is a check that fails', () => {
  expect(speedOf(TABLE)).toEqual([{ what: 'archive reacts', within: 21, limit: 50, half: 14, slowest: 33, tries: 100 }, { what: 'a stored thread opens', within: 120, limit: 100, half: 60, slowest: 140, tries: 100 }]);
  part('1-first');
  expect(run(['1-first'], TABLE).checks.filter((one) => !one.ok).map((one) => one.check)).toEqual(['a stored thread opens within 100 ms, 95 times of 100']);
});
