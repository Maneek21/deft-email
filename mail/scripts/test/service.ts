/** For tests of the service: folders of Email with real data, real versions of it, and a window that only writes down what is said. */
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll } from 'vitest';
import type { Places } from '../own/places.ts';
import { dataOf } from '../own/server.ts';
import { Service } from '../own/service.ts';
import { Memory, readSettings, type Settings } from '../own/settings.ts';
import { putTogether } from './computer.ts';
import { seen, set, writeData } from './cut.ts';

export const DEFT = 'https://team.example', OTHER = 'https://other.example', NEW = 'https://new.example';
type Put = (file: string, from: RegExp | string, to: string) => void;
/** The form of the data of tomorrow. */
export const form = (put: Put) => put('server/store/workspace.ts', /`\];\s*$/, "`, 'CREATE TABLE from_tomorrow (id TEXT) STRICT'];\n");
/** It ends before it is ready. */
export const breaks = (put: Put) => put('server/main.ts', 'backup.start();', "backup.start();\n    if (config.port) throw new Error('this version is broken');");
/** `also`: other versions than this one, `good`, that these tests need. */
export function services(also: Record<string, (put: Put) => void> = {}) {
  const open: Service[] = [], it = { path: '', versions: {} as Record<string, string> };
  beforeAll(async () => {
    it.path = realpathSync(mkdtempSync(join(tmpdir(), 'deft é ू ')));
    for (const [name, made] of await Promise.all(Object.entries({ good: () => {}, ...also }).map(async ([name, change]) => [name, await putTogether(it, { name, change })] as const))) it.versions[name] = made;
  }, 120_000);
  afterAll(async () => { await Promise.all(open.map((one) => one.halt())); rmSync(it.path, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
  /** A window over this folder. */
  const serviceOf = (places: Places) => {
    const said: string[] = [], memory = new Memory(places, readSettings(places)), service = new Service(places, 'nowhere', memory, { say: (text) => { said.push(text); }, note: () => {}, mailbox: () => {}, fell: () => {} }, new AbortController().signal);
    open.push(service);
    return { said, memory, service };
  };
  const make = async (name: string, change: Partial<Settings> = {}) => {
    const places = await set(join(it.path, name), it.versions, { deft: DEFT, version: 'good', ...change });
    await writeData(places, DEFT, 'mine');
    return { places, ...serviceOf(places) };
  };
  return Object.assign(it, { serviceOf, make });
}
export const now = (places: Places) => seen(dataOf(places, DEFT), places.key);
