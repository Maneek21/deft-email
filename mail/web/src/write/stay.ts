/** Said once, before the page goes, for everything that is only in it: it would be lost with it. Whichever comes first, the messages at the foot or the editor, brings this along. */
import { get, mail, toast } from '../lib/store.ts';
import { many } from '../lib/text.ts';
import { begins } from './index.tsx';

addEventListener('beforeunload', (event) => {
  const typed = Object.keys(get().typed).length + (begins.soon?.typed ? 1 : 0), n = mail.atRisk() + typed;
  if (!n) return;
  event.preventDefault();
  toast(`${many(n, 'thing')} you wrote or pressed ${n === 1 ? 'is' : 'are'} only in this page.`, { fix: typed ? 'What you typed is in no reply yet.' : 'This browser did not keep it. Stay until it is saved.' });
});
