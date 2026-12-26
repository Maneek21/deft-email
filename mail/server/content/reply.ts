/** Cleaning a saved reply: words, looks, links and small pictures that stand in it as data. It comes back out of here like the words of a mail we send. */
import { CannotBuild } from './build.ts';
import { Cleaner } from './html.ts';
import { readHtml, type El } from './tree.ts';

/** Empty when nothing is left that anybody would see. */
export function cleanReply(html: string): string {
  const { root, cut } = readHtml(html);
  if (cut) throw new CannotBuild('too-long', 'This reply is too long.', 'Make it shorter.');
  let pictures = 0;
  // A picture from anywhere else can be gone tomorrow, and says who looks at it.
  const only = (el: El) => { el.kids = el.kids.filter((kid) => typeof kid === 'string' || !['img', 'image'].includes(kid.tag) || (/^data:image\//i.test((kid.attrs.src ?? '').trim()) && ++pictures > 0)); for (const kid of el.kids) if (typeof kid !== 'string') only(kid); };
  only(root);
  // The page around it is no part of it.
  const clean = new Cleaner({ sending: true, file: () => null }).clean(root).replace(/^<div>([^]*)<\/div>$/, '$1');
  return pictures || clean.replace(/<[^>]*>|&nbsp;|\s/g, '') ? clean : '';
}
