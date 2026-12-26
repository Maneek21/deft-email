/** The name of a device, and the words that say how Email is installed on it, for the browsers people have. */
import { expect, test } from 'vitest';
import { deviceName, howTo } from './device.ts';

const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', kit = 'AppleWebKit/537.36 (KHTML, like Gecko)';
const all: [string, string, number, RegExp][] = [
  ['Chrome on Windows', `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${kit} Chrome/143.0.0.0 Safari/537.36`, 0, /menu of Chrome/],
  ['Edge on Windows', `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${kit} Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0`, 0, /menu of Edge/],
  ['Firefox on Windows', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0', 0, /Chrome, Edge and Safari do/],
  ['Safari on Mac', `${mac} AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15`, 0, /Add to Dock/],
  ['Chrome on Mac', `${mac} ${kit} Chrome/143.0.0.0 Safari/537.36`, 0, /menu of Chrome/],
  ['Safari on iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1', 5, /Share.*Add to Home Screen/],
  ['Chrome on iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/143.0.0.0 Mobile/15E148 Safari/604.1', 5, /Share.*Add to Home Screen/],
  // An iPad says that it is a Mac.
  ['Safari on iPad', `${mac} AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15`, 5, /Share.*Add to Home Screen/],
  ['Chrome on Android', `Mozilla/5.0 (Linux; Android 10; K) ${kit} Chrome/143.0.0.0 Mobile Safari/537.36`, 5, /Add to Home screen/],
  ['Samsung Internet on Android', `Mozilla/5.0 (Linux; Android 10; K) ${kit} SamsungBrowser/29.0 Chrome/136.0.0.0 Mobile Safari/537.36`, 5, /Add to Home screen/],
  ['Firefox on Android', 'Mozilla/5.0 (Android 16; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0', 5, /Add to Home screen/],
  ['Chrome on ChromeOS', `Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) ${kit} Chrome/143.0.0.0 Safari/537.36`, 0, /menu of Chrome/],
  ['A browser', 'Something else', 0, /Install/],
];
test.each(all)('%s', (name, agent, fingers, words) => { expect([deviceName({ agent, fingers }), howTo({ agent, fingers })]).toEqual([name, expect.stringMatching(words)]); });
