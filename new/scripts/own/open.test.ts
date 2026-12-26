/** A change that is still open, and the service with real data and real versions: a Deft with a new address, a step that fails for a moment, and the way back to the version before. */
import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { failing, withDisk } from '../../test/help/disk.ts';
import { backUp, seen, set, writeData } from '../test/cut.ts';
import { breaks, DEFT, form, NEW, now, OTHER, services } from '../test/service.ts';
import { noteChange, readChange, type Change } from './change.ts';
import { copyBefore } from './data.ts';
import { PATIENCE, type Places } from './places.ts';
import { dataOf, task } from './server.ts';
import { Locked, type Service } from './service.ts';

/** Two of tomorrow with another form of the data: one that brings the data to it and then breaks, and one that runs. */
const at = services({ bad: (put) => { form(put); breaks(put); }, tomorrow: form, newest: form, broken: breaks });
describe('a Deft with a new address', () => {
  const to = (more: Partial<Change & { is: 'moved' }> = {}): Change & { is: 'moved' } => ({ is: 'moved', from: DEFT, to: NEW, api: null, with: 'good', aside: 'moved-x', ...more });
  test('without the key that opens the data nothing is written down', async () => {
    const { places, service, memory } = await at.make('moves without key'), key = readFileSync(places.key);
    for (const text of [null, `${Buffer.alloc(32, 9).toString('base64')}\n`]) {
      if (text === null) rmSync(places.key); else writeFileSync(places.key, text);
      await expect(service.moved(to())).rejects.toBeInstanceOf(Locked);
      expect([existsSync(places.change), memory.now.deft, existsSync(places.key)]).toEqual([false, DEFT, text !== null]);
    }
    writeFileSync(places.key, key);
    expect(now(places)).toMatchObject({ word: 'mine', deft: DEFT, sessions: 1 });
  }, 120_000);
  test('a note that was left like that: the person is asked for the key, and with it the Deft moves', async () => {
    const { places, service, memory, said } = await at.make('left without key'), key = readFileSync(places.key);
    await noteChange(places, to());
    // An earlier version made this one.
    writeFileSync(places.key, `${Buffer.alloc(32, 9).toString('base64')}\n`);
    await expect(service.settle()).rejects.toBeInstanceOf(Locked);
    await expect(service.up(service.version('good'))).rejects.toBeInstanceOf(Locked);
    writeFileSync(places.key, key);
    await service.settle();
    expect([memory.now.deft, said, seen(dataOf(places, NEW), places.key)]).toMatchObject([NEW, [`Email was cut off while your Deft moved to its new address. That is finished now: your Deft is ${NEW}.`], { word: 'mine', deft: NEW, waits: 'scheduled' }]);
  }, 120_000);
  test('nobody has the key any more: a backup with its own key is the way out, and what is here is kept', async () => {
    const from = await at.make('has a backup'), file = backUp(from.places, DEFT, join(at.path, 'disk of left')), { places, service, memory } = await at.make('left for good');
    await noteChange(places, to());
    rmSync(places.key);
    await service.replace({ is: 'restore', at: 0, then: { deft: DEFT }, swap: { aside: 'x', built: false, parts: ['data', 'master.key', 'backups'].map((path) => ({ path, had: true })) } }, async () => {
      mkdirSync(join(places.next, 'data'), { recursive: true });
      copyFileSync(from.places.key, join(places.next, 'master.key'));
      await task(places, service.version('good'), 'restore', join(places.next, 'master.key'), join(places.next, 'data', 'team.example'), file);
    });
    expect([await readChange(places), memory.now.deft, now(places)?.waits, existsSync(join(places.before, 'x', 'data', 'team.example', 'workspace.db'))]).toEqual([null, DEFT, 'on-hold restored', true]);
  }, 120_000);
  test('the version that began it is gone: the one in use finishes it, and one that was fetched can do it too', async () => {
    for (const version of ['good', 'gone']) {
      const { places, service, memory } = await at.make(`with a version that is ${version}`, { version });
      await noteChange(places, to({ with: 'gone' }));
      if (version === 'gone') { await expect(service.settle()).rejects.toMatchObject({ helps: expect.stringContaining('Type u to fetch the newest version.') }); await service.up(service.version('good')); await service.halt(); } else await service.settle();
      expect([memory.now.deft, seen(dataOf(places, NEW), places.key)]).toMatchObject([NEW, { word: 'mine', waits: 'scheduled' }]);
    }
  }, 120_000);
  test('the settings are gone in the middle of it: it is finished, and the Deft is known by that', async () => {
    const { places, service, memory } = await at.make('moves without settings', { deft: null, version: null });
    await noteChange(places, to());
    await service.settle();
    await memory.hasDeft;
    expect([memory.now.deft, seen(dataOf(places, NEW), places.key)]).toMatchObject([NEW, { word: 'mine', deft: NEW }]);
  }, 120_000);
  test('another version is still on its way: that is not forgotten for the new address', async () => {
    const { places, service } = await at.make('version first', { version: 'old' }), note = { is: 'version', from: 'old', to: 'gone', copy: 'version-1' } as const;
    await copyBefore(places, 'version-1');
    await noteChange(places, note);
    await expect(service.moved(to())).rejects.toThrow('that has to come to its end first');
    expect([await readChange(places), now(places)]).toMatchObject([note, { deft: DEFT, sessions: 1 }]);
  }, 120_000);
});

describe('what fails for a moment is finished right after', () => {
  /** The settings cannot be written this often. */
  const full = <T>(times: number, work: () => Promise<T>) => withDisk({ openSync: (real) => (path: string, flags: string, mode?: number) => { if (/settings\.json\.part$/.test(path) && times-- > 0) throw failing('ENOSPC'); return real(path, flags, mode); } }, work);
  const wish = (places: Places, service: Service, file: string) => { const change: Change & { is: 'restore' } = { is: 'restore', at: 0, then: { deft: DEFT }, swap: { aside: 'x', built: false, parts: [{ path: 'data/team.example', had: true }] } }; return service.alone(() => service.replace(change, async () => { mkdirSync(join(places.next, 'data'), { recursive: true }); await task(places, service.version('good'), 'restore', places.key, join(places.next, 'data', 'team.example'), file); }), 'x'); };
  test('a backup whose settings could not be written once has come in. Nobody hears that it was cut off or did not work', async () => {
    const { places, service, said } = await at.make('once'), file = backUp(places, DEFT, join(at.path, 'disk of once'));
    await service.up(service.version('good'));
    said.length = 0;
    await full(1, () => wish(places, service, file));
    expect([service.did('x'), service.url === null, said, existsSync(places.change)]).toEqual([true, false, [], false]);
    await service.halt();
    expect(now(places)?.waits).toBe('on-hold restored');
  }, 120_000);
  test('also when nothing ran before, as on a new computer', async () => {
    const { places, service, said } = await at.make('once at a new one'), file = backUp(places, DEFT, join(at.path, 'disk of once new'));
    await full(1, () => wish(places, service, file));
    expect([service.did('x'), said, now(places)?.waits]).toEqual([true, [], 'on-hold restored']);
  }, 120_000);
  test('when they cannot be written at all it has not come to its end, and the next start finishes it', async () => {
    const { places, service } = await at.make('never'), file = backUp(places, DEFT, join(at.path, 'disk of never'));
    await expect(full(99, () => wish(places, service, file))).rejects.toMatchObject({ message: 'The disk is full. Make room on it, then try again.', helps: 'Type o to try again.' });
    expect([service.did('x'), (await readChange(places))?.is]).toEqual([false, 'restore']);
    await service.settle();
    expect([service.did('x'), now(places)?.waits]).toEqual([true, 'on-hold restored']);
  }, 120_000);
  test('a new version that runs, and that could not be written down: it is the one in use, and what is written with it stays', async () => {
    const { places, service, memory } = await at.make('runs all the same');
    await expect(full(1, () => service.up(service.version('tomorrow')))).rejects.toThrow('The disk is full.');
    expect([service.serving?.version.stamp, memory.now.version, (await readChange(places))?.is]).toEqual(['tomorrow', 'good', 'version']);
    await service.inPlace();
    expect([service.serving?.version.stamp, memory.now.version, await readChange(places)]).toEqual(['tomorrow', 'tomorrow', null]);
    await service.halt();
  }, 120_000);
  test('it runs, falls, and only then it can be written down: the way back that is offered is the one to the version it took the place of', async () => {
    const { places, service, memory } = await at.make('falls unwritten', { before: { version: 'long ago', for: 'good', copy: 'version-0' } }), version = service.version('tomorrow');
    await expect(full(1, () => service.up(version))).rejects.toThrow('The disk is full.');
    await service.halt();
    await service.ran(version);
    expect([memory.now, await readChange(places)]).toMatchObject([{ version: 'tomorrow', replaced: ['good'], before: { version: 'good', for: 'tomorrow' } }, null]);
    expect(await service.wayBack()).toMatchObject({ from: 'good', to: 'tomorrow' });
    // Whoever has nothing open is asked as before.
    await service.ran(version);
    expect(memory.now.version).toBe('tomorrow');
  }, 120_000);
  test('a backup has come in, and the folder it was built in can not be cleared, because another program holds it: it has worked, and is not called anything else', async () => {
    const { places, service, memory, said } = await at.make('held at the end'), file = backUp(places, DEFT, join(at.path, 'disk of held')), usual = PATIENCE.ms;
    PATIENCE.ms = 200;
    try { await withDisk({ rmSync: (real) => (path: string, how: object) => { if (path === places.next && existsSync(path) && !existsSync(places.change)) throw failing('EBUSY'); real(path, how); } }, () => wish(places, service, file)); } finally { PATIENCE.ms = usual; }
    expect([service.did('x'), memory.now.deft, said, now(places)?.waits, existsSync(places.next)]).toEqual([true, DEFT, [], 'on-hold restored', true]);
    await service.settle();
    expect([existsSync(places.next), said]).toEqual([false, []]);
  }, 120_000);
  test('somebody throws the folder with the old things away while a backup comes in: it has come in, with its settings, and that is what is said', async () => {
    const { places, service, memory, said } = await at.make('nothing aside'), file = backUp(places, DEFT, join(at.path, 'disk of nothing aside')), change: Change & { is: 'restore' } = { is: 'restore', at: 0, then: { deft: DEFT, id: 'newone' }, swap: { aside: 'x', built: false, parts: [{ path: 'data/team.example', had: true }] } };
    await expect(full(99, () => service.replace(change, async (next) => { mkdirSync(join(next, 'data'), { recursive: true }); await task(places, service.version('good'), 'restore', places.key, join(next, 'data', 'team.example'), file); }))).rejects.toThrow('ENOSPC');
    rmSync(places.before, { recursive: true });
    await service.settle();
    expect([memory.now.id, now(places)?.waits, await readChange(places), said]).toEqual(['newone', 'on-hold restored', null, [expect.stringContaining('That is finished now: your mail is as it was on')]]);
  }, 120_000);
  test('a new address of the Deft', async () => {
    const { places, service, memory, said } = await at.make('moves once');
    await full(1, () => service.alone(() => service.moved({ is: 'moved', from: DEFT, to: NEW, api: null, with: 'good', aside: 'y' }), 'y'));
    expect([service.did('y'), memory.now.deft, said, seen(dataOf(places, NEW), places.key)?.waits]).toEqual([true, NEW, [], 'scheduled']);
  }, 120_000);
});

describe('the way back to the version before', () => {
  /** The new version changed the data and broke, and the way back could not be built. */
  const halfway = async (name: string) => {
    const it = await at.make(name);
    await expect(withDisk({ copyFileSync: (real) => (from: string, to: string) => { if (to.includes('next')) throw failing('ENOSPC'); real(from, to); } }, () => it.service.up(it.service.version('bad')))).rejects.toThrow('The disk is full.');
    const left = await readChange(it.places) as Change & { is: 'version' };
    expect([left.back?.built, it.memory.now.version]).toEqual([false, 'good']);
    // The version from before cannot read what is here now.
    expect(await task(it.places, it.service.version('good'), 'fits', it.places.key, dataOf(it.places, DEFT))).toBe(false);
    return { ...it, left };
  };
  const word = async (places: Places, service: Service) => { await service.halt(); return [now(places)?.word, now(places)?.waits, await task(places, service.version('good'), 'fits', places.key, dataOf(places, DEFT))]; };
  test('it could not be built, and another version is fetched: the copy from before stays the way back', async () => {
    const { places, service, memory, left } = await halfway('copy stays');
    // One that breaks too.
    await set(places.home, { bad2: at.versions.bad! }, {});
    await service.up(service.version('bad2'));
    expect([memory.now.version, await word(places, service)]).toEqual(['good', ['mine', 'on-hold restored', true]]);
    expect(existsSync(join(places.before, left.copy))).toBe(true);
    const good = await halfway('copy stays for a good one');
    await good.service.up(good.service.version('tomorrow'));
    await good.service.halt();
    expect(good.memory.now).toMatchObject({ version: 'tomorrow', before: { version: 'good', for: 'tomorrow', copy: good.left.copy } });
    expect(now(good.places)).toMatchObject({ word: 'mine', waits: 'scheduled' });
    expect((await good.service.wayBack())?.back?.parts).toHaveLength(1);
  }, 120_000);
  test('another version is fetched while the disk is still full: the way back is not forgotten', async () => {
    const { places, service, memory, left } = await halfway('full disk');
    await expect(withDisk({ openSync: (real) => (path: string, flags: string, mode?: number) => { if (/\.part$/.test(path)) throw failing('ENOSPC'); return real(path, flags, mode); } }, () => service.up(service.version('tomorrow')))).rejects.toThrow('The disk is full.');
    expect(await readChange(places)).toMatchObject({ is: 'version', copy: left.copy });
    await service.settle();
    expect([memory.now.version, await word(places, service)]).toEqual(['good', ['mine', 'on-hold restored', true]]);
  }, 120_000);
  test('a backup that does not come in does not take it away', async () => {
    const { places, service, memory, left } = await halfway('backup fails');
    await expect(service.replace({ is: 'restore', at: 0, then: {}, swap: { aside: 'x', built: false, parts: [{ path: 'data/team.example', had: true }] } }, async () => { throw failing('ENOSPC'); })).rejects.toThrow('ENOSPC');
    expect(await readChange(places)).toMatchObject({ is: 'version', copy: left.copy, back: { built: false } });
    await service.settle();
    expect([memory.now.version, await word(places, service)]).toEqual(['good', ['mine', 'on-hold restored', true]]);
  }, 120_000);
  test('the version from before is fetched itself: it gets the data that it can read', async () => {
    const { places, service, memory } = await halfway('same again');
    await service.up(service.version('good'));
    expect([memory.now.version, await readChange(places), await word(places, service)]).toEqual(['good', null, ['mine', 'on-hold restored', true]]);
  }, 120_000);
  test('the old one does not start either, and another version goes on with the copy that was meant for it: it says so, and names the folder where the newer writing lies, also after a cut', async () => {
    const words = (places: Places) => { const [aside] = readdirSync(places.before).filter((name) => name.startsWith('not-used-')); return ` An older version was to take its place and did not start. So Email goes on with your data as it was before: mail that waited to go out is on hold, look at it in Email. What was written since then is kept in this folder:\n  ${join(places.before, aside!)}`; };
    const goes = async (name: string) => {
      const it = await at.make(name, { version: 'broken' });
      await it.service.up(it.service.version('tomorrow'));
      await expect(it.service.goBack((await it.service.wayBack())!, 'Back.')).rejects.toThrow('this version is broken');
      expect([it.memory.now.version, now(it.places)?.waits, now(it.places)?.word]).toEqual(['tomorrow', 'on-hold restored', 'mine']);
      // What the person fetches then is there.
      await set(it.places.home, at.versions, {});
      it.said.length = 0;
      return it;
    };
    const one = await goes('newest');
    await one.service.up(one.service.version('newest'));
    expect(one.said).toEqual([`The new version is in use. The one before and a copy of your data are kept for a while.${words(one.places)}`]);
    await one.service.halt();
    expect([one.memory.now.version, seen(join(one.places.before, words(one.places).split(/[\\/]/).at(-1)!, 'data', 'team.example'), one.places.key)?.waits]).toEqual(['newest', 'scheduled']);
    // The same version once more, mended.
    const same = await goes('same once more');
    await same.service.up(same.service.version('tomorrow'));
    expect([same.said, await readChange(same.places)]).toEqual([[words(same.places).trim()], null]);
    await same.service.halt();
    // The newest does not start, and the one before it goes on.
    const bad = await goes('newest is bad');
    await bad.service.up(bad.service.version('bad'));
    expect(bad.said).toEqual(['The new version did not start, so Email went back to the one before.', words(bad.places).trim()]);
    await bad.service.halt();
    // Cut off right after the copy for the newest was made.
    const cut = await goes('newest after a cut'), kept = words(cut.places).split(/[\\/]/).at(-1)!;
    await copyBefore(cut.places, 'version-9');
    await noteChange(cut.places, { is: 'version', from: 'tomorrow', to: 'newest', copy: 'version-9', kept });
    await cut.service.settle();
    expect(cut.said).toEqual([`Email was cut off while a new version came in. That is finished now: the new version is in use.${words(cut.places)}`]);
    await cut.service.halt();
  }, 240_000);
  test('it was built, and what was built is gone: it is built once more, and Email never starts empty', async () => {
    for (const cut of ['before anything moved', 'when the data was aside']) for (const next of ['settle', 'up'] as const) {
      const { places, service, memory, left } = await halfway(`gone ${cut} ${next}`);
      left.back!.built = true;
      await noteChange(places, left);
      rmSync(places.next, { recursive: true });
      if (cut === 'when the data was aside') { const { aside, parts } = left.back!; mkdirSync(join(places.before, aside, 'data'), { recursive: true }); renameSync(join(places.home, parts[0]!.path), join(places.before, aside, parts[0]!.path)); }
      if (next === 'settle') await service.settle(); else await service.up(service.version('tomorrow'));
      expect(memory.now.version).toBe(next === 'settle' ? 'good' : 'tomorrow');
      await service.halt();
      expect([cut, next, now(places)?.word, now(places)?.file]).toEqual([cut, next, 'mine', true]);
    }
  }, 120_000);
  test('it had come in, and somebody made room on the disk by throwing away what was put aside: what is here is what counts', async () => {
    const { places, service, memory, left } = await halfway('made room');
    // Cut off after everything had come in, and before that was written down.
    await service.settle();
    await service.halt();
    await noteChange(places, { ...left, back: { ...left.back!, built: true, parts: left.back!.parts.map((one) => ({ ...one, comes: true })) } });
    await memory.save({ replaced: [] });
    rmSync(places.before, { recursive: true });
    await service.settle();
    expect([memory.now.version, await word(places, service), await readChange(places)]).toEqual(['good', ['mine', 'on-hold restored', true], null]);
  }, 120_000);
  test('the data of another Deft that nobody can read keeps nothing from going back, and stays where it is', async () => {
    const { places, service, memory } = await at.make('another is damaged');
    await writeData(places, OTHER, 'theirs');
    const file = join(dataOf(places, OTHER), 'workspace.db'), bytes = Buffer.alloc(8192, 5);
    writeFileSync(file, bytes);
    await service.up(service.version('bad'));
    expect([memory.now.version, await word(places, service), readFileSync(file).equals(bytes)]).toEqual(['good', ['mine', 'on-hold restored', true], true]);
  }, 120_000);
  test('the data was new with that version: it goes aside whole, and the window does not speak of a copy', async () => {
    const { places, service, said, memory } = await at.make('new with it');
    rmSync(places.data, { recursive: true });
    await service.up(service.version('bad'));
    await service.halt();
    expect(memory.now.version).toBe('good');
    expect(said.at(-1)).toMatch(/^The new version did not start, so Email went back to the one before\. It cannot read what the other one wrote, and there was nothing before that\. What the other one wrote is kept in this folder:/);
  }, 120_000);
  test('only the note of a change is left: it is taken away, and what was written since stays', async () => {
    const { places, service, memory } = await at.make('only the note');
    await service.up(service.version('tomorrow'));
    await service.halt();
    const { copy } = memory.now.before!;
    await noteChange(places, { is: 'version', from: 'good', to: 'tomorrow', copy: copy! });
    // This version does not run any more, and the note is old: nothing goes back by itself.
    rmSync(join(places.versions, 'tomorrow'), { recursive: true });
    await service.settle();
    expect([await readChange(places), memory.now.version, now(places)?.waits]).toEqual([null, 'tomorrow', 'scheduled']);
  }, 120_000);
});
