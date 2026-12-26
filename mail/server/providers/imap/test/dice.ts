/** Chance that is the same every time, so that a failure can be seen again. DEFT_SEED gives another run. */
export function dice(seed = Number(process.env.DEFT_SEED ?? 1)) {
  let state = seed >>> 0;
  const next = () => { state = (state + 0x6d2b79f5) >>> 0; let t = state; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { next, below: (n: number) => Math.floor(next() * n), one: <T>(all: readonly T[]): T => all[Math.floor(next() * all.length)]!, chance: (p: number) => next() < p };
}
