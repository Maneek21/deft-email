/** Parses an HTTP Retry-After header (delta-seconds or HTTP-date) into milliseconds, clamped to optional bounds. */
export type RetryBounds = {
  /** Value of the response Date header, used as the baseline for HTTP-date values. */
  date?: string;
  /** Minimum delay in milliseconds (defaults to 0). */
  min?: number;
  /** Maximum delay in milliseconds (defaults to Infinity). */
  max?: number;
};

export function retryAfter(raw: string | undefined, now: number, bounds?: RetryBounds): number | null {
  const value = raw?.trim();
  if (!value) return null;
  let ms: number;
  if (/^\d+(?:\.\d+)?$/.test(value)) {
    ms = Number(value) * 1000;
    if (!Number.isFinite(ms)) return null;
  } else {
    if (/^[+-]?[\d.]+$/.test(value)) return null;
    const target = Date.parse(value);
    if (!Number.isFinite(target)) return null;
    const base = bounds?.date ? Date.parse(bounds.date) : NaN;
    ms = target - (Number.isFinite(base) ? base : now);
  }
  const min = bounds?.min ?? 0;
  const max = bounds?.max ?? Number.POSITIVE_INFINITY;
  return Math.round(Math.min(max, Math.max(min, ms)));
}
