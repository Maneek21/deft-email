import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { placesIn, Stop, takeLock, type Places } from './places.ts';
import { removeAll } from './remove.ts';
import { readSettings, saveSettings } from './settings.ts';
import { Window } from './window.ts';

let path: string, places: Places, said: string;
beforeEach(async () => {
  path = mkdtempSync(join(tmpdir(), 'deft é ू ')); places = placesIn(join(path, 'home')); said = '';
  vi.stubEnv('APPDATA', join(path, 'roaming')); vi.stubEnv('XDG_CONFIG_HOME', join(path, 'config'));
  for (const one of ['versions/x', 'cache', 'new', 'next/data', 'trying', 'data/team.example', 'backups', 'before/version-1']) mkdirSync(join(places.home, one), { recursive: true });
  // What a power cut can leave: halves of files, what lies beside a lock, settings that could not be read.
  for (const one of ['data/team.example/workspace.db', 'master.key', 'log.txt', 'log.txt.old', 'running.json', 'settings.json.part', 'master.key.part', 'change.json', 'change.json.part', 'running.json.part', '.busy-journal', '.building', '.building-journal', '.lock-journal', 'settings-broken-2026-01-01.json']) writeFileSync(join(places.home, one), '');
  await saveSettings(places, { ...readSettings(places), deft: 'https://team.example', version: 'x', replaced: ['y'] });
});
afterEach(() => { vi.unstubAllEnvs(); rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
const take = async (keep: boolean, answer: string, before = () => {}) => { const input = new PassThrough(), out = new PassThrough(); out.on('data', (text) => { said += text; }); const done = removeAll(places, '/the program', new Window(input, out), keep); before(); input.write(`${answer}\n`); await done; };

test('everything of ours goes, and nothing that is not ours', async () => {
  await take(false, 'yes');
  expect(existsSync(places.home)).toBe(false);
  mkdirSync(places.home); writeFileSync(join(places.home, 'holiday.jpg'), 'mine');
  await take(false, 'yes');
  expect(readdirSync(places.home)).toEqual(['holiday.jpg']);
});
test('without a yes nothing goes', async () => {
  const all = readdirSync(places.home);
  for (const answer of ['', 'no', 'y', 'sure']) { await take(false, answer); expect(readdirSync(places.home)).toEqual(all); }
  expect(said).toContain('Nothing was removed.');
});
test('the program alone goes: what was changed until it had ended counts, and the next start puts it together anew', async () => {
  rmSync(places.change);
  // Somebody still runs, and changes something before it ends.
  const free = takeLock(places.lock)!;
  // The clock was put back between two updates: the last one's copy is not the last by its name.
  for (const copy of ['version-2', 'version-9']) { mkdirSync(join(places.before, copy, 'team.example'), { recursive: true }); writeFileSync(join(places.before, copy, 'team.example', 'workspace.db'), ''); }
  await take(true, 'yes', () => { void saveSettings(places, { ...readSettings(places), backups: '/a disk', before: { version: 'w', for: 'x', copy: 'version-2' } }).then(free); });
  expect(said).toContain(`Your data as it was right before the last update:\n    ${join(places.before, 'version-2', 'team.example', 'workspace.db')}\n`);
  expect(said).not.toContain('version-9');
  expect(readSettings(places)).toMatchObject({ deft: 'https://team.example', backups: '/a disk', version: null, replaced: [] });
  expect(['data', 'backups', 'before', 'master.key', 'versions', 'cache', 'new', 'trying', 'log.txt', 'running.json'].map((name) => existsSync(join(places.home, name)))).toEqual([true, true, true, true, false, false, false, false, false, false]);
}, 20_000);
test('whoever of ours is still at work is waited for: one that works with the data, and one that puts a version together', async () => {
  for (const lock of [places.busy, places.building]) {
    const free = takeLock(lock)!, done = take(false, 'yes');
    await vi.waitFor(() => { expect(said).toContain('Email is still finishing its work. After that it is taken away.'); }, { timeout: 15_000 });
    expect([existsSync(places.versions), existsSync(places.key)]).toEqual([true, true]);
    free();
    await done;
    expect(existsSync(places.home)).toBe(false);
    said = '';
    for (const one of [places.versions, places.data]) mkdirSync(one, { recursive: true });
    writeFileSync(places.key, '');
  }
}, 45_000);
test('in the middle of a change the program does not go: only it can finish that', async () => {
  await expect(take(true, 'yes')).rejects.toThrow(Stop);
  expect([existsSync(places.versions), readFileSync(places.change, 'utf8')]).toEqual([true, '']);
});
