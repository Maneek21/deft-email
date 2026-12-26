/** Email inside of a frame in Deft: the start (data/framed.ts) with what this page has around it. */
import { startInFrame } from '../data/framed.ts';
import { kept } from '../hand/early.ts';
import { lock } from '../hand/index.ts';
import { lookLike, mail } from './store.ts';

export function begin(): void {
  const deft = document.querySelector<HTMLMetaElement>('meta[name="deft-address"]');
  startInFrame(mail, { deft: deft?.content ?? '', apart: deft?.hasAttribute('data-apart') ?? false, windows: { self: window, top: window.top! }, lookLike, visible: () => document.visibilityState === 'visible', silent: () => { kept.over(true); return lock(); } });
}
