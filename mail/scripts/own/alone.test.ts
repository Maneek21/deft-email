/** Processes of ours that work with the data, and a window that is gone. */
import { fork, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { until } from '../../test/help/server.ts';
import { takeLock } from './places.ts';

let path: string, lock: string, open: ChildProcess[];
beforeEach(() => { path = mkdtempSync(join(tmpdir(), 'deft é ू ')); lock = join(path, '.busy'); open = []; });
afterEach(async () => { await Promise.all(open.map((one) => new Promise<void>((done) => { if (one.exitCode !== null || one.signalCode) return done(); one.once('exit', () => done()); one.kill('SIGKILL'); }))); rmSync(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });

/** A piece of work that writes a file when it may begin, and another one when it is done. */
const work = () => {
  const file = join(path, 'work.mjs');
  writeFileSync(file, `import { writeFileSync } from 'node:fs';
    const { mayBegin } = await import(${JSON.stringify(pathToFileURL(join(import.meta.dirname, 'alone.ts')).href)});
    await mayBegin(); writeFileSync(${JSON.stringify(join(path, 'began'))}, ''); await new Promise((done) => setTimeout(done, 1500)); writeFileSync(${JSON.stringify(join(path, 'done'))}, '');`);
  return file;
};
const at = (name: string) => existsSync(join(path, name));
const isFree = () => { const free = takeLock(lock); free?.(); return free !== null; };

test('it holds the lock before it asks, does nothing without a yes, and lets go when it is over', async () => {
  const child = fork(work(), { env: { ...process.env, DEFT_EMAIL_LOCK: lock }, stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  open.push(child);
  const ended = new Promise((done) => child.once('exit', done));
  await new Promise((done) => child.once('message', (said) => { expect(said).toEqual({ is: 'may-i' }); done(null); }));
  await new Promise((done) => setTimeout(done, 300));
  expect([at('began'), isFree()]).toEqual([false, false]);
  child.send('go');
  await until(() => at('began'));
  expect(isFree()).toBe(false);
  child.disconnect();
  await ended;
  expect([at('done'), isFree()]).toEqual([true, true]);
});
test('a window that is killed: what was only just begun does nothing, what is at work finishes, and holds the lock until then', async () => {
  // The window is a process of its own here, and says yes or not.
  const window = (says: string) => { const one = spawn(process.execPath, ['--input-type=module', '-e', `import { fork } from 'node:child_process'; const child = fork(${JSON.stringify(work())}, { env: { ...process.env, DEFT_EMAIL_LOCK: ${JSON.stringify(lock)} }, execArgv: [], stdio: ['ignore', 'ignore', 'inherit', 'ipc'], detached: true }); child.on('message', () => { ${says}; console.log('asked'); });`], { stdio: ['ignore', 'pipe', 'inherit'] }); open.push(one); return new Promise<ChildProcess>((done) => one.stdout.once('data', () => done(one))); };
  (await window('')).kill('SIGKILL');
  await until(isFree);
  expect(at('began')).toBe(false);
  const two = await window("child.send('go')");
  await until(() => at('began'));
  two.kill('SIGKILL');
  expect([isFree(), at('done')]).toEqual([false, false]);
  await until(isFree);
  expect(at('done')).toBe(true);
});
test('two never work at the same time', async () => {
  const free = takeLock(lock)!, child = fork(work(), { env: { ...process.env, DEFT_EMAIL_LOCK: lock }, stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  open.push(child);
  let asked = false;
  child.on('message', () => { asked = true; child.send('stop'); });
  await new Promise((done) => setTimeout(done, 800));
  expect(asked).toBe(false);
  free();
  await new Promise((done) => child.once('exit', done));
  expect([asked, at('began')]).toEqual([true, false]);
});
