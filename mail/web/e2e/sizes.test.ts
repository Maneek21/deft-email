/// <reference types="node" />
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { test } from 'vitest';
import { build } from 'vite';
test('sizes', async () => {
  process.env.NODE_ENV = 'production';
  const made = await build({ configFile: join(import.meta.dirname, '../../vite.config.ts'), root: join(import.meta.dirname, '..'), logLevel: 'error', build: { write: false } }) as any;
  const out = (Array.isArray(made) ? made : [made]).flatMap((one: any) => one.output), html = String(out.find((one: any) => one.fileName === 'index.html').source);
  const say: string[] = [];
  for (const one of out) if (/\.(js|css)$/.test(one.fileName)) {
    const first = html.includes(one.fileName.split('/').pop()), code = one.code ?? String(one.source);
    say.push(`SIZE ${first ? 'FIRST' : 'later'} ${one.fileName} ${gzipSync(code).length}`);
    if (first && one.modules) for (const [name, it] of Object.entries(one.modules as Record<string, any>).sort((a, b) => b[1].renderedLength - a[1].renderedLength)) if (it.renderedLength > 150) say.push(`SIZE    ${name.replace(/.*\/(web|node_modules|shared)\//, '$1/')} ${it.renderedLength} ${it.code ? gzipSync(it.code).length : 0}`);
  }
  console.log(say.join('\n'));
}, 60000);
