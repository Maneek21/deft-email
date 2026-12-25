import { createServer, type Server } from 'node:net';
import { afterEach, expect, test } from 'vitest';
import { choosePort, FIRST_PORT } from './server.ts';

const open: Server[] = [];
const taken = (port: number, host = '127.0.0.1') => new Promise<number>((done, fail) => { const one = createServer().once('error', fail).listen(port, host, () => { open.push(one); done((one.address() as { port: number }).port); }); });
afterEach(async () => { for (const one of open.splice(0)) await new Promise((done) => one.close(done)); });

test('a door that is taken is passed by, and the next one is taken', async () => {
  const first = await choosePort(null);
  expect(first).toBeGreaterThanOrEqual(FIRST_PORT);
  await taken(first);
  expect(await choosePort(null)).toBeGreaterThan(first);
});
test('the door of the last time is taken again, also when it comes free a moment later', async () => {
  const port = await taken(0);
  setTimeout(() => open.pop()?.close(), 700);
  expect(await choosePort(port)).toBe(port);
});
test('when somebody else keeps it, another one is taken', async () => { const port = await taken(0); expect(await choosePort(port, 300)).not.toBe(port); });
test('a program that answers under the other name of this computer counts too', async (it) => {
  let port: number;
  try { port = await taken(0, '::1'); } catch { return it.skip(); }
  expect(await choosePort(port, 300)).not.toBe(port);
});
