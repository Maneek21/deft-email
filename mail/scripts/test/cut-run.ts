/** For tests: a window without a person. It does one thing with the folder it is given, and ends. Started by cut.ts, which cuts it off. */
import { join } from 'node:path';
import { putKey, tried } from '../own/key.ts';
import { nameOf, placesIn, waitForLock, write } from '../own/places.ts';
import { dataOf, task } from '../own/server.ts';
import { Service } from '../own/service.ts';
import { Memory, readSettings } from '../own/settings.ts';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';

export type Wish = { up: string } | { restore: { file: string; deft: string; /** The file with another key. */ key?: string } } | { moved: { from: string; to: string } } | { settle: true }
  /** The file with the key is tried on the data of this Deft, and put in its place. */
  | { key: { file: string; deft: string } } | { deft: string } | { start: true }
  /** The settings are gone. The person types their Deft again, the first of these that has data here, and this version is started. */
  | { lost: string[]; up: string };
/** `open`: what was cut off before could not be settled, and the window is still there. What does not work then is said, and the window stays. */
const { home, wish, open } = JSON.parse(process.env.CUT_WISH!) as { home: string; wish: Wish; open?: boolean };
const places = placesIn(home), memory = new Memory(places, readSettings(places)), says: string[] = [], ending = new AbortController();
const service = new Service(places, 'nowhere', memory, { say: (text) => { says.push(text); }, note: () => {}, mailbox: () => {}, fell: () => {} }, ending.signal);

// As a window does it: whoever was cut off may have left somebody at work.
(await waitForLock(places.busy))();
if (!open) await service.settle();
const act = async () => {
  if ('lost' in wish) {
    await memory.save({ deft: null, api: null, version: null, replaced: [], before: null });
    await service.settle();
    if (!memory.now.deft) { await memory.save({ deft: wish.lost.find((one) => existsSync(join(dataOf(places, one), 'workspace.db'))) ?? wish.lost[0]! }); await service.settle(); }
    await service.up(service.version(wish.up));
  }
  else if ('up' in wish) await service.up(service.version(wish.up));
  else if ('start' in wish) await service.up(service.version(memory.now.version!));
  else if ('deft' in wish) { await service.inPlace(); await memory.save({ deft: wish.deft }); }
  else if ('key' in wish) { const words = readFileSync(wish.key.file); if (await tried(places, words, (file) => task(places, service.version(memory.now.version!), 'opens', file, dataOf(places, wish.key.deft)))) await putKey(places, words); else says.push('another key'); }
  else if ('moved' in wish) { if (open) await service.inPlace(); const from = open ? memory.now.deft! : wish.moved.from, { to } = wish.moved; if (from !== to) await service.moved({ is: 'moved', from, to, api: null, with: memory.now.version!, aside: open ? 'moved-then' : 'moved-test' }); }
  else if ('restore' in wish) {
    const { file, deft, key: given } = wish.restore, name = nameOf(deft), version = service.version(memory.now.version!);
    const parts = (given ? ['data', 'master.key', 'backups'] : [`data/${name}`]).map((path) => ({ path, had: true }));
    await service.replace({ is: 'restore', at: 0, then: { deft, ...(given ? { id: 'newone', before: null } : {}) }, swap: { aside: open ? 'restore-then' : 'restore-test', built: false, parts } }, async () => {
      const key = given ? join(places.next, 'master.key') : places.key;
      if (given) await write(key, readFileSync(given));
      mkdirSync(join(places.next, 'data'), { recursive: true });
      await task(places, version, 'restore', key, join(places.next, 'data', name), file, join(dataOf(places, deft), 'files'));
    });
  }
};
await act().catch((error: Error) => { if (!open) throw error; says.push(`no: ${error.message}`); });
await service.halt();
process.stdout.write(JSON.stringify(says));
process.exit(0);
