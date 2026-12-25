import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, test } from 'vitest';

test('documents alone start no Mac and no Windows. Everything else does, and so does not knowing', () => {
  const path = mkdtempSync(join(tmpdir(), 'deft-email-')), git = (...args: string[]) => execFileSync('git', ['-C', path, '-c', 'user.name=Test', '-c', 'user.email=test@home.example', ...args], { encoding: 'utf8' }).trim();
  const commit = (...files: string[]) => { for (const file of files) { mkdirSync(dirname(join(path, file)), { recursive: true }); writeFileSync(join(path, file), String(Math.random())); } git('add', '-A'); git('commit', '-qm', 'x', '--allow-empty'); return git('rev-parse', 'HEAD'); };
  const says = (since: string) => execFileSync(process.execPath, [join(import.meta.dirname, '..', 'try-changes.mjs'), since], { cwd: path, encoding: 'utf8' }).trim();
  try {
    git('init', '-q');
    let last = commit('mail/server/main.ts');
    const look = (...files: string[]) => { const before = last; last = commit(...files); return says(before); };
    expect(look('mail/docs/design.md', 'mail/README.md', 'mail/web/docs/inbox.webp', 'docs/setup.md')).toBe('code=false');
    expect(look('mail/docs/design.md', 'mail/server/main.ts')).toBe('code=true');
    expect(look('.github/workflows/mail.yml')).toBe('code=true');
    expect([says('0'.repeat(40)), says(''), says('f'.repeat(40))]).toEqual(['code=true', 'code=true', 'code=true']);
  } finally { rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});
