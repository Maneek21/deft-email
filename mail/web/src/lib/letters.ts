/** How large the letters are that a person has set in the browser or on the phone: 1 as they come, 2 twice as large. Measured, because some browsers only draw them larger and say nothing. */
let probe: HTMLElement | null = null;
function measured(): HTMLElement {
  if (!probe) { probe = document.createElement('span'); probe.textContent = 'Email'; probe.setAttribute('aria-hidden', 'true'); probe.style.cssText = 'position:absolute;top:-99px;font-size:1rem;line-height:1;visibility:hidden'; document.body.append(probe); }
  return probe;
}
export const letters = (): number => Math.max(0.75, Math.round((measured().getBoundingClientRect().height / 16) * 100) / 100);
/** Tells when they change. */
export function onLetters(run: () => void): () => void { const watch = new ResizeObserver(run); watch.observe(measured()); return () => watch.disconnect(); }
