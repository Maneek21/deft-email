import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { entryOf, startAtLogin, startsAtLogin } from './login.ts';
import { placesIn } from './places.ts';

test('on Windows it is a small file in the folder Startup', () => {
  const { path, text } = entryOf('C:\\Users\\José 100%\\AppData\\Local\\Deft Email\\start.mjs', { platform: 'win32', env: { APPDATA: '/r' }, node: 'C:\\Program Files\\nodejs\\node.exe' });
  expect(path.replace(/\\/g, '/')).toBe('/r/Microsoft/Windows/Start Menu/Programs/Startup/Deft Email.cmd');
  expect(text).toBe('@chcp 65001 >nul\r\n@start "Email" /min "C:\\Program Files\\nodejs\\node.exe" "C:\\Users\\José 100%%\\AppData\\Local\\Deft Email\\start.mjs" --login\r\n');
});
test('on a Mac it is a launch agent', () => {
  const { path, text } = entryOf('/Users/a & b/start.mjs', { platform: 'darwin', user: '/Users/a & b', node: '/usr/local/bin/node' });
  expect(path.replace(/\\/g, '/')).toBe('/Users/a & b/Library/LaunchAgents/deft-email.plist');
  expect(text).toContain('<array><string>/usr/local/bin/node</string><string>/Users/a &amp; b/start.mjs</string><string>--login</string></array><key>RunAtLoad</key><true/>');
});
test('on Linux it is an entry for the desktop', () => {
  const { path, text } = entryOf('/home/a $b "c" 5%/start.mjs', { platform: 'linux', env: {}, user: '/home/ana', node: '/usr/bin/node' });
  expect(path.replace(/\\/g, '/')).toBe('/home/ana/.config/autostart/deft-email.desktop');
  expect(text).toContain('Exec="/usr/bin/node" "/home/a \\\\$b \\\\"c\\\\" 5%%/start.mjs" --login\n');
});
test('yes puts it there, and no takes it away', () => {
  const user = mkdtempSync(join(tmpdir(), 'deft é ू ')), before = { ...process.env };
  try {
    Object.assign(process.env, { HOME: user, USERPROFILE: user, APPDATA: join(user, 'roaming') });
    delete process.env.XDG_CONFIG_HOME;
    const places = placesIn(join(user, 'home'));
    mkdirSync(places.home);
    expect(startsAtLogin(places)).toBe(false);
    startAtLogin(places, true);
    expect(startsAtLogin(places)).toBe(true);
    expect(readFileSync(places.starter, 'utf8')).toContain('scripts/email.mjs');
    startAtLogin(places, false);
    expect([startsAtLogin(places), existsSync(places.starter)]).toEqual([false, false]);
  } finally { process.env = before; rmSync(user, { recursive: true, force: true }); }
});
