/** Makes dist/server, dist/shared (plain JavaScript) and dist/web (the page). */
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { brotliCompressSync } from 'node:zlib';
import { build } from 'vite';

process.chdir(join(import.meta.dirname, '..'));
rmSync('dist', { recursive: true, force: true });
const typescript = dirname(createRequire(import.meta.url).resolve('typescript/package.json'));
execFileSync(process.execPath, [join(typescript, 'bin', 'tsc'), '-p', 'tsconfig.build.json'], { stdio: 'inherit' });
await build();
// A packed copy beside each file of text: the server gives it to browsers that can read it.
for (const file of readdirSync('dist/web', { recursive: true, encoding: 'utf8' })) {
  if (/\.(html|js|css|svg|json|webmanifest)$/.test(file)) writeFileSync(join('dist/web', `${file}.br`), brotliCompressSync(readFileSync(join('dist/web', file))));
}
