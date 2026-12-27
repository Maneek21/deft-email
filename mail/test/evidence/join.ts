/** Puts the parts together to what people look at: the pictures with their numbers, the films, their sheets, and one file that says what was checked. `node test/evidence/join.ts` ends with 1 when one check failed. */
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join as path } from 'node:path';
import type { PartFile } from './film.ts';

/** The order of the story. A part that is missing is a fault. */
export const PARTS = ['1-first-run', '2-a-morning', '3-writing', '4-with-the-team', '5-when-things-go-wrong', '6-on-a-phone', '7-screens-on-a-desk', '8-screens-on-a-phone', '9-who-sees-what', '10-other-states', '11-taking-back', '12-new-mail-while-closed', '13-without-a-line', '14-at-hand', '15-this-device', '16-if-nobody-answers', '17-saved-replies', '18-reminders-and-replies', '18-an-agent-helps', '19-what-agents-did', '20-a-mailbox-at-microsoft', '21-a-server-for-a-team', '22-agents-in-every-state', '23-microsoft-and-each-no', '24-the-door-of-a-team', '26-mail-that-files-itself', '27-a-rule-by-hand', '28-out-of-office', '29-rules-in-every-state', '30-coming-from-another-program', '31-on-a-train', '32-a-day-in-pictures', '33-nothing-typed-gets-lost', '34-what-was-typed-in-pictures'];

type Speed = { what: string; within: number; limit: number; half: number; slowest: number; tries: number };
export type Summary = {
  /** What was filmed, and the newest change of the client in it. */ commit: string; client: string; node: string; browser: string; passed: number; failed: number;
  films: { file: string; sheet: string; title: string; seconds: number; megabytes: number; steps: { name: string; at: number }[] }[];
  /** In milliseconds: `within` is that of 95 of 100 tries. */ speed: Speed[];
  /** Those that failed stand first. */ checks: { part: string; step: string; check: string; ok: boolean; error?: string }[];
  pictures: { file: string; part: string; step: string; shows: string[] }[];
};
/** The table that the speed job prints. */
export const speedOf = (text: string): Speed[] => [...text.matchAll(/^\| (.+?) \| (\d+) ms \| (\d+) ms \| (\d+) ms \| (\d+) ms \| (\d+) \|$/gm)].map(([, what, within, limit, half, slowest, tries]) => ({ what: what!, within: Number(within), limit: Number(limit), half: Number(half), slowest: Number(slowest), tries: Number(tries) }));

export function join({ from, to, parts, speed, commit, client }: { from: string; to: string; parts: string[]; speed: string; commit: string; client: string }): Summary {
  rmSync(to, { recursive: true, force: true });
  for (const one of ['videos', 'sheets']) mkdirSync(path(to, one), { recursive: true });
  const all: Summary = { commit, client, node: '', browser: '', passed: 0, failed: 0, films: [], speed: speedOf(speed), checks: [], pictures: [] };
  const made = new Map(parts.flatMap((part) => { const file = path(from, part, 'part.json'); return existsSync(file) ? [[part, JSON.parse(readFileSync(file, 'utf8')) as PartFile] as const] : []; }));
  /** 01, 02 and on, and 001 when there are a hundred. */
  const digits = Math.max(2, String([...made.values()].reduce((sum, one) => sum + one.pictures.length, 0)).length);
  for (const part of parts) {
    const one = made.get(part);
    if (!one) { all.checks.push({ part, step: 'The whole part', check: 'it was made', ok: false, error: 'It left nothing. Look at the log of its job.' }); continue; }
    Object.assign(all, { node: one.node, browser: one.browser });
    for (const { step, says, ok, error } of one.checks) all.checks.push({ part, step, check: says, ok, ...(error === undefined ? {} : { error }) });
    for (const { file: name, step, shows } of one.pictures) {
      const next = `${String(all.pictures.length + 1).padStart(digits, '0')}-${name.replace(/^\d+-/, '')}`;
      copyFileSync(path(from, part, 'pictures', name), path(to, next));
      all.pictures.push({ file: next, part, step, shows });
    }
    if (one.film) {
      for (const [folder, name] of [['videos', one.film.file], ['sheets', one.film.sheet]] as const) copyFileSync(path(from, part, folder, name), path(to, folder, name));
      all.films.push({ file: `videos/${one.film.file}`, sheet: `sheets/${one.film.sheet}`, title: one.title, seconds: one.film.seconds, megabytes: Math.round(one.film.bytes / 1e5) / 10, steps: one.film.steps });
    }
  }
  if (!all.speed.length) all.checks.push({ part: 'speed', step: 'The speed job', check: 'it has its numbers', ok: false, error: 'There is no table. Look at the log of its job.' });
  for (const { what, within, limit } of all.speed) all.checks.push({ part: 'speed', step: 'The speed job', check: `${what} within ${limit} ms, 95 times of 100`, ok: within < limit, ...(within < limit ? {} : { error: `it took ${within} ms` }) });
  all.checks.sort((a, b) => Number(a.ok) - Number(b.ok));
  all.failed = all.checks.filter((one) => !one.ok).length;
  all.passed = all.checks.length - all.failed;
  writeFileSync(path(to, 'summary.json'), `${JSON.stringify(all, null, 2)}\n`);
  return all;
}

if (import.meta.main) {
  const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim(), here = path(import.meta.dirname, '../../test-results'), table = path(here, 'evidence/speed/speed.txt');
  const all = join({ from: path(here, 'evidence'), to: path(here, 'email-client-evidence'), parts: PARTS, speed: existsSync(table) ? readFileSync(table, 'utf8') : '', commit: git('rev-parse', 'HEAD'), client: git('log', '-1', '--no-merges', '--format=%H', '--', ':/mail', ':!/mail/test/evidence') });
  console.log(`${all.passed} checks passed, ${all.failed} failed. ${all.pictures.length} pictures and ${all.films.length} films of ${all.commit.slice(0, 7)}, with Node ${all.node} and ${all.browser}.`);
  for (const one of all.films) console.log(`  ${one.file}: ${one.seconds} seconds, ${one.megabytes} MB`);
  for (const one of all.speed) console.log(`  ${one.what}: ${one.within} ms (limit ${one.limit} ms)`);
  for (const one of all.checks.filter((it) => !it.ok)) console.log(`FAILED  ${one.part} | ${one.step} | ${one.check} | ${one.error}`);
  process.exitCode = all.failed ? 1 : 0;
}
