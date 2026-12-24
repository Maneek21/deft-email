// Puts the built page into one file that opens from a disk, with nothing beside it.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..'), assets = join(root, 'dist/assets');
const read = (end) => readdirSync(assets).filter((one) => one.endsWith(end)).map((one) => readFileSync(join(assets, one), 'utf8')).join('\n');
const css = read('.css'), js = read('.js').replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
const html = readFileSync(join(root, 'index.html'), 'utf8')
  .replace('</head>', () => `<style>${css}</style></head>`)
  .replace(/<script type="module"[^>]*><\/script>/, () => `<script type="module">${js}</script>`);
mkdirSync(join(root, 'dist-single'), { recursive: true });
writeFileSync(join(root, 'dist-single/index.html'), html);
const kb = Buffer.byteLength(html) / 1024;
console.log(`dist-single/index.html ${kb.toFixed(0)} KB`);
if (kb > 1536) { console.error('Over 1.5 MB'); process.exit(1); }
