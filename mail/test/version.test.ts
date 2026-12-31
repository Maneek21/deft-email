/** The number of this version stands in package.json, and the program takes it from there. The guide has to name the same one, or people install another version than the one they read about. */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { isNumber, numberOf } from '../scripts/own/versions.ts';
import { rig } from './help/server.ts';

const root = join(import.meta.dirname, '..'), read = (...at: string[]) => readFileSync(join(root, ...at), 'utf8'), NOW = numberOf(root)!, guide = read('README.md');
let server: Awaited<ReturnType<typeof rig>>;
beforeAll(async () => { server = await rig(); });
afterAll(() => server.stop());

test('the lock file and the program say the number of package.json', async () => {
  expect(isNumber(NOW), 'three plain numbers: mail-v0.1.0 is the tag of 0.1.0').toBe(true);
  const lock = JSON.parse(read('package-lock.json')) as { version: string; packages: Record<string, { version: string }> };
  expect([lock.version, lock.packages['']!.version]).toEqual([NOW, NOW]);
  expect(read('compose.release.yml')).toContain(`image: ghcr.io/maneek21/deft-email:\${DEFT_EMAIL_VERSION:-${NOW}}`);
  // What the settings show under "Backup and server".
  expect((await (await server.signIn('u_hanne')).ask('server')).body.version).toBe(NOW);
});
test('the guide names this version at each place where somebody gets one', () => {
  const part = (heading: string) => { const from = guide.split(`\n${heading}\n`)[1]; expect(from, heading).toBeDefined(); return from!.split(/\n##? /)[0]!; }, [own, team] = guide.split('\n# For whoever runs it for a team\n');
  const first = (text: string) => text.split('\n## Start it for the first time\n')[1]!.split('\n## ')[0]!;
  expect(first(own!), 'the download').toContain(`[Download Email, version ${NOW}](https://github.com/Maneek21/deft-email/archive/refs/tags/mail-v${NOW}.zip)`);
  expect(first(team!), 'the team').toMatch(new RegExp(`git clone .*--branch mail-v${NOW.replaceAll('.', '\\.')} https://github.com/Maneek21/deft-email\n`));
  // In the lines themselves: who copies them all does not read on first.
  for (const [, line] of guide.matchAll(/^ *(git clone .*)$/gm)) expect(line).toContain(` --branch mail-v${NOW} `);
  expect(part('## Email inside Deft'), 'inside Deft').toContain(`   git clone -c advice.detachedHead=false --branch mail-v${NOW} https`);
  // Where the version can not be had, nothing else is built in its place.
  // The fetch names it too: a version that was taken back can still lie on a server, and is not to be had from there.
  expect(part('## Update'), 'the update').toContain(`git fetch origin tag mail-v${NOW} &&\n   git checkout mail-v${NOW} &&\n   docker compose up`);
});
test('where another version is built, it is also the one that runs then', () => {
  // Some versions of Docker Compose compare the program that runs with the one from before the build. They say "Healthy", and the old one runs on.
  const lines = [...guide.matchAll(/^ *(docker compose up .*--build.*)$/gm)].map(([, line]) => line);
  expect(lines.length).toBeGreaterThan(1);
  for (const line of lines) expect(line).toContain(' --force-recreate ');
});
test('the lines that keep a backup before an update wait for a new one, and say so when none comes', () => {
  const lines = /exec -e NOW="\$NOW" -e OLD="\$OLD" email sh -c '([^\n]*)'\n/.exec(guide)![1]!, folder = mkdtempSync(join(tmpdir(), 'email-guide-')), name = (at: number) => `email-${new Date(at).toISOString().replace(/[:.]/g, '-')}.backup`;
  // The same lines, in a folder of ours, and not so patient. `OLD` is what lay there before.
  const run = (between = '') => execFileSync('sh', ['-c', lines.replace('cd /backups', `cd '${folder}'`).replace('seq 150', 'seq 3').replace('sleep 2', `${between || ':'}; sleep 0.1`)], { encoding: 'utf8', env: { ...process.env, OLD: readdirSync(folder).join('\n'), NOW: `email-${new Date().toISOString().slice(0, 19).replaceAll(':', '-')}` } }).trim(), old = name(Date.now() - 60_000), fresh = name(Date.now() + 5000);
  try {
    mkdirSync(join(folder, 'files')); writeFileSync(join(folder, 'files', 'a'), 'A file'); writeFileSync(join(folder, old), 'old');
    // Put there by hand under a name of its own. It says nothing about when it was made.
    writeFileSync(join(folder, 'email-saved.backup'), 'by hand'); writeFileSync(join(folder, 'email-20260101T120000Z.backup'), 'by hand'); writeFileSync(join(folder, 'email-keep-01-01T12-00-00-000Z.backup'), 'by hand');
    // The clock of this computer was put back since this one was made.
    writeFileSync(join(folder, name(Date.now() + 600_000)), 'of a clock that went ahead');
    expect([run(), readdirSync(folder).filter((one) => one.startsWith('before-'))]).toEqual(['No new backup was put aside. Do not update yet.', []]);
    const said = run(`echo new > ${fresh}`);
    expect(said.endsWith(`/${fresh}`)).toBe(true);
    expect([readFileSync(said, 'utf8'), readFileSync(join(said, '..', 'files', 'a'), 'utf8')]).toEqual(['new\n', 'A file']);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});
test('no other version is named anywhere, and nobody is sent to what is not finished', () => {
  // mail-v0.0.0 stands for the one the reader had before.
  const named = (text: string) => [...text.matchAll(/mail-v(\d[\w.-]*\d)|version (\d+\.\d+\.\d+)/g)].map((one) => one[1] ?? one[2]!).filter((one) => one !== '0.0.0');
  expect(named(guide).filter((one) => one !== NOW)).toEqual([]);
  // That one speaks of the earlier app too, which has numbers of its own.
  expect([...read('..', 'README.md').matchAll(/mail-v(\d[\w.-]*\d)/g)].map((one) => one[1]).filter((one) => one !== NOW)).toEqual([]);
  for (const block of guide.matchAll(/```sh\n([\s\S]*?)```/g)) expect(block[1]).not.toContain('git pull');
  expect(guide).not.toMatch(/releases\/latest|v1\.9|heads\/main|Download ZIP/);
});
