/** For tests: a window without a person. It does one change of the service with the folder it is given, and ends. Started by cut.ts, which cuts it off. */
import { join } from 'node:path';
import { nameOf, placesIn, waitForLock, write } from '../own/places.ts';
import { dataOf, task } from '../own/server.ts';
import { Service } from '../own/service.ts';
import { Memory, readSettings } from '../own/settings.ts';
import { mkdirSync, readFileSync } from 'node:fs';

export type Wish = { up: string } | { restore: { file: string; deft: string; /** The file with another key. */ key?: string } } | { moved: { from: string; to: string } } | { settle: true };
const { home, wish } = JSON.parse(process.env.CUT_WISH!) as { home: string; wish: Wish };
const places = placesIn(home), memory = new Memory(places, readSettings(places)), says: string[] = [], ending = new AbortController();
const service = new Service(places, 'nowhere', memory, { say: (text) => { says.push(text); }, note: () => {}, mailbox: () => {}, fell: () => {} }, ending.signal);

// As a window does it: whoever was cut off may have left somebody at work.
(await waitForLock(places.busy))();
await service.settle();
if ('up' in wish) { await service.up(service.version(wish.up)); }
else if ('moved' in wish) { const { from, to } = wish.moved; await service.moved({ is: 'moved', from, to, api: null, aside: 'moved-test' }, service.version(memory.now.version!)); }
else if ('restore' in wish) {
  const { file, deft, key: given } = wish.restore, name = nameOf(deft), version = service.version(memory.now.version!);
  const parts = (given ? ['data', 'master.key', 'backups'] : [`data/${name}`]).map((path) => ({ path, had: true }));
  await service.replace({ is: 'restore', at: 0, then: { deft, ...(given ? { id: 'newone', before: null } : {}) }, swap: { aside: 'restore-test', built: false, parts } }, async () => {
    const key = given ? join(places.next, 'master.key') : places.key;
    if (given) await write(key, readFileSync(given));
    mkdirSync(join(places.next, 'data'), { recursive: true });
    await task(places, version, 'restore', key, join(places.next, 'data', name), file, join(dataOf(places, deft), 'files'));
  });
}
await service.halt();
process.stdout.write(JSON.stringify(says));
process.exit(0);
