import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { timeOf } from '../../server/store/backup.ts';
import { copyBefore, doneWithCopy, findBackups, hasData, NAME, putAside, putBack, takeBack } from './data.ts';
import { placesIn, type Places } from './places.ts';

let path: string, places: Places;
const put = (words: string, ...at: string[]) => { const file = join(...at as [string]); mkdirSync(join(file, '..'), { recursive: true }); writeFileSync(file, words); }, read = (...at: string[]) => readFileSync(join(...at as [string]), 'utf8');
beforeEach(() => {
  path = mkdtempSync(join(tmpdir(), 'deft é ू ')); places = placesIn(join(path, 'home'));
  for (const deft of ['team.example', 'other.example']) { put(`mail of ${deft}`, places.data, deft, 'workspace.db'); put('a file', places.data, deft, 'files', 'f1'); put('fetched', places.data, deft, 'mailboxes', 'mb.db'); }
  put('the key', places.key);
});
afterEach(() => rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

test('before a new version everything that cannot be fetched again is copied, for each Deft', async () => {
  const copy = (await copyBefore(places))!;
  expect(readdirSync(copy).sort()).toEqual(['other.example', 'team.example']);
  expect([read(copy, 'team.example', 'workspace.db'), read(copy, 'team.example', 'files', 'f1'), existsSync(join(copy, 'team.example', 'mailboxes'))]).toEqual(['mail of team.example', 'a file', false]);
});
test('a change that was cut off keeps its first copy: the next one may hold what the new version wrote', async () => {
  const copy = await copyBefore(places);
  put('written by the new version', places.data, 'team.example', 'workspace.db');
  expect(await copyBefore(places)).toBe(copy);
  expect(read(copy!, 'team.example', 'workspace.db')).toBe('mail of team.example');
});
test('the newest three copies stay', async () => {
  for (let day = 1; day <= 5; day++) { await copyBefore(places); await doneWithCopy(places, Date.UTC(2027, 0, day)); }
  expect(readdirSync(places.before).sort()).toEqual([3, 4, 5].map((day) => `version-2027-01-0${day}T00-00-00-000Z`));
});
test('a copy is put back, and what was there is put aside', async () => {
  const copy = (await copyBefore(places))!;
  put('new', places.data, 'team.example', 'workspace.db'); put('left over', places.data, 'team.example', 'workspace.db-wal'); put('new', places.data, 'team.example', 'files', 'f2');
  await putBack(places, 'team.example', copy, 0);
  expect([read(places.data, 'team.example', 'workspace.db'), existsSync(join(places.data, 'team.example', 'workspace.db-wal')), readdirSync(join(places.data, 'team.example', 'files'))]).toEqual(['mail of team.example', false, ['f1']]);
  expect(read(places.before, 'not-used-1970-01-01T00-00-00-000Z', 'team.example', 'workspace.db')).toBe('new');
  expect(read(places.data, 'other.example', 'workspace.db')).toBe('mail of other.example');
});
test('before mail with another key comes in, all that is here goes aside with its key', async () => {
  const aside = await putAside(places);
  expect([hasData(places), existsSync(places.key), read(aside, 'master.key'), read(aside, 'data', 'team.example', 'workspace.db')]).toEqual([false, false, 'the key', 'mail of team.example']);
});
test('when it does not come in, everything is as it was', async () => {
  const aside = await putAside(places);
  put('half', places.data, 'new.example', 'workspace.db'); put('another key', places.key);
  await takeBack(places, aside);
  expect([readdirSync(places.data).sort(), read(places.key), read(places.data, 'team.example', 'workspace.db'), existsSync(aside)]).toEqual([['other.example', 'team.example'], 'the key', 'mail of team.example', false]);
});
test('the newest backup is found, whatever folder of the disk is named', () => {
  const disk = join(path, 'a disk'), names = ['email-2027-01-02T10-00-00-000Z.backup', 'email-2027-01-03T10-00-00-000Z.backup', 'email-2027-01-04T10-00-00-000Z.backup.part', 'holiday.backup'];
  for (const name of names) put('x', disk, 'Email backup', 'team.example', name);
  expect(names.map((name) => NAME.test(name))).toEqual(names.map((name) => timeOf(name) !== null));
  for (const from of [disk, join(disk, 'Email backup'), join(disk, 'Email backup', 'team.example')]) expect(findBackups(from).map((one) => one.at)).toEqual([Date.UTC(2027, 0, 3, 10), Date.UTC(2027, 0, 2, 10)]);
  expect(findBackups(join(disk, 'Email backup', 'team.example', names[0]!))).toHaveLength(1);
  expect(findBackups(join(path, 'nowhere'))).toEqual([]);
});
