/** The phone's own way back (a swipe, a button) takes away one thing at a time: a menu, the editor, the thread. Each of them is one step in the history of the browser. */
import { useEffect, useRef } from 'react';

const steps: (() => void)[] = [];
/** Steps that were closed on the page. The history follows in one go. */
let closed = 0, following = false;
addEventListener('popstate', () => {
  if (following) { following = false; return; }
  steps.pop()?.();
});
export function useBackStep(on: boolean, run: () => void): void {
  const now = useRef(run);
  now.current = run;
  useEffect(() => {
    if (!on) return;
    const step = () => now.current();
    steps.push(step);
    // One went and another came in the same moment: it takes its place.
    if (closed) closed--; else history.pushState({ step: true }, '');
    return () => {
      const i = steps.indexOf(step);
      if (i < 0) return;
      steps.splice(i, 1);
      if (!closed++) queueMicrotask(() => { const n = closed; closed = 0; if (n) { following = true; history.go(-n); } });
    };
  }, [on]);
}
