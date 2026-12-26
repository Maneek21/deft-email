/** Starting with the computer: one small file in the place each system has for it. Taking the file away ends it. */
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import type { Places } from './places.ts';

export function entryOf(starter: string, { platform = process.platform as string, env = process.env as Record<string, string | undefined>, user = homedir(), node = process.execPath } = {}): { path: string; text: string } {
  const xml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  if (platform === 'win32') return {
    path: join(env.APPDATA || join(user, 'AppData', 'Roaming'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'Deft Email.cmd'),
    // 65001: the paths may have any letters. A percent sign is written twice in such a file.
    text: `@chcp 65001 >nul\r\n@start "Email" /min "${node.replace(/%/g, '%%')}" "${starter.replace(/%/g, '%%')}" --login\r\n`,
  };
  if (platform === 'darwin') return {
    path: join(user, 'Library', 'LaunchAgents', 'deft-email.plist'),
    text: `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>Label</key><string>deft-email</string><key>ProgramArguments</key><array>${[node, starter, '--login'].map((one) => `<string>${xml(one)}</string>`).join('')}</array><key>RunAtLoad</key><true/></dict></plist>\n`,
  };
  // The rules for a word in Exec: https://specifications.freedesktop.org/desktop-entry-spec/latest/exec-variables.html
  const word = (text: string) => `"${text.replace(/["`$\\]/g, '\\$&').replace(/\\/g, '\\\\').replace(/%/g, '%%')}"`;
  return {
    path: join(env.XDG_CONFIG_HOME && isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : join(user, '.config'), 'autostart', 'deft-email.desktop'),
    text: `[Desktop Entry]\nType=Application\nName=Email\nExec=${word(node)} ${word(starter)} --login\nTerminal=false\n`,
  };
}
/** Starts whatever version is in use, so it stays the same when the version changes. */
const STARTER = `// Starts the version of Email that is in use. Made by Email itself.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
const at = (path) => new URL(path, import.meta.url), ready = (one) => existsSync(at(\`versions/\${one}/ready\`));
let version;
try { ({ version } = JSON.parse(readFileSync(at('settings.json'), 'utf8'))); } catch { /* Whatever version is there says it. */ }
if (!version || !ready(version)) version = readdirSync(at('versions')).find(ready);
await import(at(\`versions/\${version}/scripts/email.mjs\`));
`;
export const startsAtLogin = (places: Places) => existsSync(entryOf(places.starter).path);
export function startAtLogin(places: Places, on: boolean): void {
  const { path, text } = entryOf(places.starter);
  if (!on) { rmSync(path, { force: true }); rmSync(places.starter, { force: true }); return; }
  writeFileSync(places.starter, STARTER);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}
