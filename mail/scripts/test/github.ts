/** A small stand-in for GitHub: the tags of the repository, and a packed folder for each. */
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { filesOf } from '../own/versions.ts';

const FOLDER = '/Maneek21/deft-email/tar.gz/';
/** Where git asks for the tags. */
export const LIST = '/Maneek21/deft-email.git/git-upload-pack';
/** An answer of git: each line with its length before it, and 0000 at the end. */
export const line = (text: string) => `${(Buffer.byteLength(text) + 4).toString(16).padStart(4, '0')}${text}`;
export const refs = (...names: string[]) => `${names.map((name) => line(`${'a'.repeat(40)} ${name}\n`)).join('')}0000`;
/** `program`: the folder of a version. It comes out as GitHub packs a tag, in one folder with a name of its own, beside what else lies in the repository. */
export function packed(path: string, program: string, tag: string): Buffer {
  const folder = join(path, `packed ${tag}`), git = (...args: string[]) => execFileSync('git', ['-C', folder, '-c', 'core.autocrlf=false', '-c', 'core.longpaths=true', '-c', 'user.name=Test', '-c', 'user.email=test@home.example', ...args], { maxBuffer: 50_000_000 });
  for (const file of filesOf(program)) { mkdirSync(join(folder, 'mail', file, '..'), { recursive: true }); copyFileSync(join(program, file), join(folder, 'mail', file)); }
  mkdirSync(join(folder, 'app')); writeFileSync(join(folder, 'app', 'package.json'), '{"version":"1.9.1"}');
  git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'x');
  const bytes = git('archive', '--format=tar.gz', `--prefix=deft-email-${tag}/`, 'HEAD');
  rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  return bytes;
}
export async function standIn() {
  const it = {
    /** By tag. What has no folder answers 404. */
    tags: {} as Record<string, Buffer | null>, asked: [] as string[],
    /** Answers in the place of GitHub. True: it has. */
    instead: null as ((path: string, to: ServerResponse) => boolean) | null,
    env: {} as NodeJS.ProcessEnv, close: () => { server.close(); server.closeAllConnections(); },
  };
  const server = createServer(async (from, to) => {
    const [, host, ...rest] = from.url!.split('/'), path = `/${rest.join('/')}`;
    it.asked.push(`${host}${path}`);
    if (it.instead?.(path, to)) return;
    if (host === 'github.com' && path === LIST) {
      // As GitHub does it: only what begins with one of the names that were asked for, and only for whoever speaks the newer way of git.
      const asks = (await from.toArray()).join(''), begins = [...asks.matchAll(/ref-prefix (\S+)\n/g)].map((one) => one[1]!);
      if (from.method !== 'POST' || from.headers['git-protocol'] !== 'version=2' || !asks.startsWith('0014command=ls-refs\n0001') || !asks.endsWith('0000')) return void to.writeHead(400).end();
      return void to.setHeader('Content-Type', 'application/x-git-upload-pack-result').end(refs(...Object.keys(it.tags).map((tag) => `refs/tags/${tag}`).filter((ref) => begins.some((begin) => ref.startsWith(begin))).sort()));
    }
    const bytes = host === 'codeload.github.com' && path.startsWith(`${FOLDER}refs/tags/`) ? it.tags[path.slice(`${FOLDER}refs/tags/`.length)] : null;
    if (bytes) to.setHeader('Content-Type', 'application/x-gzip').end(bytes); else to.writeHead(404).end('404: Not Found');
  });
  await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done); });
  it.env = { GITHUB_IS: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, NODE_OPTIONS: ` --import=${pathToFileURL(join(import.meta.dirname, 'github.mjs')).href}` };
  return it;
}
