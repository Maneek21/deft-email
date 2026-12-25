import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, test } from 'vitest';

test('documents alone start no Mac and no Windows. Everything else does, and so does not knowing', () => {
  const path = mkdtempSync(join(tmpdir(), 'deft-email-')), git = (...args: string[]) => execFileSync('git', ['-C', path, '-c', 'user.name=Test', '-c', 'user.email=test@home.example', ...args], { encoding: 'utf8' }).trim();
  const commit = (...files: string[]) => { for (const file of files) { mkdirSync(dirname(join(path, file)), { recursive: true }); writeFileSync(join(path, file), String(Math.random())); } git('add', '-A'); git('commit', '-qm', 'x', '--allow-empty'); return git('rev-parse', 'HEAD'); };
  const says = (since: string, ref = 'refs/heads/claude/email-client') => execFileSync(process.execPath, [join(import.meta.dirname, '..', 'try-changes.mjs'), since, ref], { cwd: path, encoding: 'utf8' }).trim().replace(/code=|own=/g, '').split('\n').map((one) => one === 'true');
  try {
    git('init', '-q');
    let last = commit('mail/server/main.ts');
    const look = (...files: string[]) => { const before = last; last = commit(...files); return says(before); };
    expect(look('mail/docs/design.md', 'mail/README.md', 'mail/web/docs/inbox.webp', 'docs/setup.md')).toEqual([false, false]);
    expect(look('mail/docs/design.md', 'mail/web/src/main.tsx')).toEqual([true, true]);
    expect(look('.github/workflows/mail.yml')).toEqual([true, true]);
    expect([says('0'.repeat(40)), says(''), says('f'.repeat(40))]).toEqual([[true, true], [true, true], [true, true]]);
    // Where one part is built, only what the start is made of tries it on every kind of computer.
    const part = 'refs/heads/claude/email-page', before = last;
    last = commit('mail/web/src/main.tsx', 'mail/server/sync/keep.ts');
    expect([says(before, part), says(before), says(before, 'refs/pull/7/merge')]).toEqual([[true, false], [true, true], [true, true]]);
    for (const file of ['mail/scripts/own/start.ts', 'mail/package-lock.json', 'mail/server/main.ts', 'mail/server/store/index.ts', '.github/workflows/mail.yml']) { const since = last; last = commit(file); expect([file, says(since, part)]).toEqual([file, [true, true]]); }
  } finally { rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});
