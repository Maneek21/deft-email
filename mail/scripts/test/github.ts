/** A small stand-in for GitHub: the tags of the repository, and a packed folder for each. */
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { filesOf } from '../own/versions.ts';

const REPO = '/repos/Maneek21/deft-email/git/matching-refs/tags/', FOLDER = '/Maneek21/deft-email/tar.gz/';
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
  const server = createServer((from, to) => {
    const [, host, ...rest] = from.url!.split('/'), path = `/${rest.join('/')}`;
    it.asked.push(`${host}${path}`);
    if (it.instead?.(path, to)) return;
    if (host === 'api.github.com' && path.startsWith(REPO)) return void to.setHeader('Content-Type', 'application/json').end(JSON.stringify(Object.keys(it.tags).filter((tag) => tag.startsWith(path.slice(REPO.length))).sort().map((tag) => ({ ref: `refs/tags/${tag}`, node_id: 'x', url: 'x', object: { sha: 'x', type: 'commit', url: 'x' } }))));
    const bytes = host === 'codeload.github.com' && path.startsWith(`${FOLDER}refs/tags/`) ? it.tags[path.slice(`${FOLDER}refs/tags/`.length)] : null;
    if (bytes) to.setHeader('Content-Type', 'application/x-gzip').end(bytes); else to.writeHead(404).end('404: Not Found');
  });
  await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done); });
  it.env = { GITHUB_IS: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, NODE_OPTIONS: ` --import=${pathToFileURL(join(import.meta.dirname, 'github.mjs')).href}` };
  return it;
}
