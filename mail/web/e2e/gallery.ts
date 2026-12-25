/// <reference types="node" />
/** One page with all pictures: a line for each state, with the desk and the phone, light and dark, side by side. */
import { readdir, writeFile } from 'node:fs/promises';

const KINDS = [['light', 'Desk, light'], ['dark', 'Desk, dark'], ['phone-light', 'Phone, light'], ['phone-dark', 'Phone, dark']] as const;
export async function gallery(folder: string): Promise<void> {
  const files = new Set((await readdir(folder)).filter((one) => one.endsWith('.png'))), names = [...new Set([...files].map((one) => one.replace(/(-phone)?-(light|dark)\.png$/, '')))].sort((a, b) => parseInt(a, 10) - parseInt(b, 10) || a.localeCompare(b));
  const line = (name: string) => `<section id="${name}"><h2><a href="#${name}">${name.replace(/^\d+\w?-/, '').replaceAll('-', ' ')}</a> <small>${name}</small></h2><div>${KINDS.flatMap(([kind, says]) => { const file = `${name}-${kind}.png`; return files.has(file) ? [`<a href="${file}" data-kind="${kind}"><img loading="lazy" src="${file}" alt="${says}"></a>`] : []; }).join('')}</div></section>`;
  await writeFile(`${folder}/index.html`, `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Every state of Email</title><style>
body{margin:0;padding:0 24px 60px;background:#8a857c;color:#fff;font:14px/1.5 system-ui,sans-serif}header{position:sticky;top:0;display:flex;gap:18px;align-items:center;margin:0 -24px;padding:10px 24px;background:#3b362f;z-index:1}h1{font-size:16px;margin:0}h2{font-size:15px;margin:28px 0 8px}h2 a{color:inherit;text-decoration:none}small{opacity:.75;font-weight:400}section>div{display:flex;gap:12px;overflow-x:auto;align-items:flex-start}img{display:block;height:520px;width:auto;background:#fff;border-radius:6px}
${KINDS.map(([kind]) => `body:has(#show-${kind}:not(:checked)) [data-kind="${kind}"]{display:none}`).join('')}</style>
<header><h1>Every state of Email, ${names.length}</h1>${KINDS.map(([kind, says]) => `<label><input type="checkbox" id="show-${kind}" checked> ${says}</label>`).join('')}</header>${names.map(line).join('\n')}</html>`);
}
