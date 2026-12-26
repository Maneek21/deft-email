/** What a browser needs to make an app of Email: the manifest, the icons, a window of its own. */
import { expect, stored, test } from './world.ts';

// The small browser of the other tests does not install anything.
test.use({ channel: 'chromium' });
test('the browser finds everything it needs to install Email, with icons as large as they say', async ({ world, context }) => {
  const page = await world.enter(context);
  await stored(page);
  const line = await context.newCDPSession(page), { errors, data } = await line.send('Page.getAppManifest'), { installabilityErrors } = await line.send('Page.getInstallabilityErrors');
  // A browser without anything kept of it never installs. That is the one of every test.
  expect([errors, installabilityErrors.filter((one) => one.errorId !== 'in-incognito')]).toEqual([[], []]);
  const app = JSON.parse(data!) as { name: string; start_url: string; display: string; icons: { src: string; sizes: string; purpose: string }[] };
  expect([app.name, app.start_url, app.display, [...new Set(app.icons.map((one) => one.purpose))].sort()]).toEqual(['Email', '/', 'standalone', ['any', 'maskable']]);
  const size = (src: string) => page.evaluate(async (from) => { const image = new Image(); image.src = from; await image.decode(); const paper = document.createElement('canvas'); paper.width = paper.height = 1; const ink = paper.getContext('2d')!; ink.drawImage(image, 0, 0); return [`${image.naturalWidth}x${image.naturalHeight}`, ink.getImageData(0, 0, 1, 1).data[3]]; }, src);
  // What an icon is cut out of has no empty corner.
  for (const { src, sizes, purpose } of app.icons) expect([src, ...await size(src)]).toEqual([src, sizes, purpose === 'maskable' ? 255 : 0]);
  expect(await size((await page.locator('link[rel="apple-touch-icon"]').getAttribute('href'))!)).toEqual(['180x180', 255]);
  expect(await size('/app/badge-96.png')).toEqual(['96x96', 0]);
});
