import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { timeOf } from '../../server/store/backup.ts';
import { backupFolder, byFolder, copyBefore, findBackups, hasData, holdsNothing, NAME, tidyCopies } from './data.ts';
import { nameOf, placesIn, type Places } from './places.ts';

let path: string, places: Places;
const put = (words: string, ...at: string[]) => { const file = join(...at as [string]); mkdirSync(join(file, '..'), { recursive: true }); writeFileSync(file, words); }, read = (...at: string[]) => readFileSync(join(...at as [string]), 'utf8');
beforeEach(() => {
  path = mkdtempSync(join(tmpdir(), 'deft é ū ')); places = placesIn(join(path, 'home'));
  for (const deft of ['team.example', 'other.example']) { put(`mail of ${deft}`, places.data, deft, 'workspace.db'); put('a file', places.data, deft, 'files', 'f1'); put('fetched', places.data, deft, 'mailboxes', 'mb.db'); }
  put('the key', places.key);
});
afterEach(() => rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

test('before a new version everything that cannot be fetched again is copied, for each Deft, also what stands beside the file yet', async () => {
  put('written last', places.data, 'team.example', 'workspace.db-wal');
  await copyBefore(places, 'version-1');
  const copy = join(places.before, 'version-1');
  expect(readdirSync(copy).sort()).toEqual(['other.example', 'team.example']);
  expect([read(copy, 'team.example', 'workspace.db'), read(copy, 'team.example', 'workspace.db-wal'), read(copy, 'team.example', 'files', 'f1'), existsSync(join(copy, 'team.example', 'mailboxes'))]).toEqual(['mail of team.example', 'written last', 'a file', false]);
});
test('each change has a copy of its own, and one that was cut off is begun anew', async () => {
  put('half', places.before, 'version-2.part', 'team.example', 'workspace.db'); put('half', places.before, 'version-2.part', 'left over');
  await copyBefore(places, 'version-1');
  put('written since', places.data, 'team.example', 'workspace.db');
  await copyBefore(places, 'version-2');
  expect([read(places.before, 'version-1', 'team.example', 'workspace.db'), read(places.before, 'version-2', 'team.example', 'workspace.db'), readdirSync(places.before).sort(), existsSync(join(places.before, 'version-2', 'left over'))]).toEqual(['mail of team.example', 'written since', ['version-1', 'version-2'], false]);
});
test('the newest three copies stay, and always the one that is still needed. What was put aside stays too', async () => {
  for (const name of ['version-1', 'version-2', 'version-3', 'version-4', 'version-5', 'restore-1', 'not-used-1']) put('x', places.before, name, 'a');
  await tidyCopies(places, 'version-1');
  expect(readdirSync(places.before).sort()).toEqual(['not-used-1', 'restore-1', 'version-1', 'version-4', 'version-5']);
  for (const name of ['version-6', 'version-7']) put('x', places.before, name, 'a');
  await tidyCopies(places, null);
  expect(readdirSync(places.before).sort()).toEqual(['not-used-1', 'restore-1', 'version-5', 'version-6', 'version-7']);
});
test('a folder with nothing but the lock of a server holds nothing', () => {
  expect([holdsNothing(places.data), holdsNothing(join(path, 'nowhere')), hasData(places)]).toEqual([false, true, true]);
  put('', path, 'empty', '.lock'); mkdirSync(join(path, 'empty', 'mailboxes'));
  expect(holdsNothing(join(path, 'empty'))).toBe(true);
  put('', path, 'empty', 'mailboxes', 'x');
  expect(holdsNothing(join(path, 'empty'))).toBe(false);
});
test('the newest backup is found, whatever folder of the disk is named', () => {
  const disk = join(path, 'a disk'), names = ['email-2027-01-02T10-00-00-000Z.backup', 'email-2027-01-03T10-00-00-000Z.backup', 'email-2027-01-04T10-00-00-000Z.backup.part', 'holiday.backup'];
  for (const name of names) put('x', disk, 'Email backup', 'team.example', name);
  expect(names.map((name) => NAME.test(name))).toEqual(names.map((name) => timeOf(name) !== null));
  for (const from of [disk, join(disk, 'Email backup'), join(disk, 'Email backup', 'team.example')]) expect(findBackups(from).map((one) => one.at)).toEqual([Date.UTC(2027, 0, 3, 10), Date.UTC(2027, 0, 2, 10)]);
  expect(findBackups(join(disk, 'Email backup', 'team.example', names[0]!))).toHaveLength(1);
  expect(findBackups(join(path, 'nowhere'))).toEqual([]);
});
test('backups of several installations are told apart by their folders, the one with the newest first', () => {
  const disk = join(path, 'a disk'), backup = (day: number) => `email-2027-01-0${day}T10-00-00-000Z.backup`;
  const folders = [backupFolder(nameOf('https://team.example'), 'abc123'), backupFolder(nameOf('https://team.example'), 'zzz999'), backupFolder(nameOf('http://localhost:3000'), 'abc123'), 'Things of mine'];
  for (const [i, folder] of folders.entries()) { put('x', disk, 'Email backup', folder, backup(i + 1)); put('x', disk, 'Email backup', folder, backup(9 - i)); }
  expect(byFolder(findBackups(disk)).map(({ of, all }) => [of, all.length, new Date(all[0]!.at).getUTCDate()])).toEqual([['team.example', 2, 9], ['team.example', 2, 8], ['localhost_3000', 2, 7], [null, 2, 6]]);
});
