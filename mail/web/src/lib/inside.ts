/** Email inside of a frame in Deft: the start (data/framed.ts) with what this page has around it. */
import { fetched } from '../data/client.ts';
import { startInFrame } from '../data/framed.ts';
import { kept } from '../hand/early.ts';
import { lock } from '../hand/index.ts';
import { lookLike, mail } from './store.ts';

export function begin(): void {
  const deft = document.querySelector<HTMLMetaElement>('meta[name="deft-address"]');
  startInFrame(mail, { deft: deft?.content ?? '', apart: deft?.hasAttribute('data-apart') ?? false, windows: { self: window, top: window.top! }, lookLike, visible: () => document.visibilityState === 'visible', silent: () => { kept.over(true); return lock(); },
    // An owner turns Defty on in the settings of Deft, and comes back.
    here: () => { if (mail.is('in') && !mail.deft?.defty) void fetched(() => import('../deft/allow.ts')).then(({ lookForDefty }) => lookForDefty(true), () => {}); } });
}
