/**
 * The phone's own way back (a swipe, a button) takes away one thing at a time: a menu, the editor, the thread. Each of them is one step in the history of the browser.
 * The browser goes back a while after it was asked to. So every entry carries the number of its step, and the history follows the page until both say the same.
 */
import { useEffect, useRef } from 'react';

const steps: (() => void)[] = [];
const here = () => (history.state as { step?: number } | null)?.step;
/** The step the browser stands at. `going`: it is on its way to another one. */
let at = here() ?? 0, going = false, asked = false;

const soon = () => { if (!asked) { asked = true; queueMicrotask(follow); } };
function follow() {
  asked = false;
  // What is added now would land beside the place it is going to, and a later step back would leave the page.
  if (going) return;
  if (here() === undefined) history.replaceState({ step: at }, '');
  at = here()!;
  if (at > steps.length) { going = true; history.go(steps.length - at); }
  while (at < steps.length) history.pushState({ step: ++at }, '');
}
addEventListener('popstate', () => {
  const ours = going, to = here();
  going = false;
  // Without a number it is a new address in the same place, and no way back.
  if (to !== undefined) { at = to; if (!ours) for (const run of steps.slice(at).reverse()) run(); }
  // By then the page has drawn itself. What stayed open has its step again.
  setTimeout(follow);
});
export function useBackStep(on: boolean, run: () => void): void {
  const now = useRef(run);
  now.current = run;
  useEffect(() => {
    if (!on) return;
    const step = () => now.current();
    steps.push(step);
    soon();
    return () => { steps.splice(steps.indexOf(step), 1); soon(); };
  }, [on]);
}
