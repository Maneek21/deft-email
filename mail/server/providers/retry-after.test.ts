import { describe, expect, it } from 'vitest';
import { retryAfter } from './retry-after.ts';

const NOW = Date.UTC(2026, 11, 30, 12, 0, 0);

describe('retryAfter', () => {
  it('parses delta-seconds and fractional seconds', () => {
    expect(retryAfter('120', NOW)).toBe(120_000);
    expect(retryAfter('  2.5 ', NOW)).toBe(2500);
    expect(retryAfter('0', NOW)).toBe(0);
    expect(retryAfter('0', NOW, { min: 1000 })).toBe(1000);
  });

  it('parses HTTP-date relative to now or response Date header', () => {
    const later = new Date(NOW + 90_000).toUTCString();
    expect(retryAfter(later, NOW)).toBe(90_000);

    const serverDate = new Date(NOW - 30_000).toUTCString();
    expect(retryAfter(later, NOW, { date: serverDate })).toBe(120_000);

    const past = new Date(NOW - 10_000).toUTCString();
    expect(retryAfter(past, NOW)).toBe(0);
    expect(retryAfter(past, NOW, { min: 60_000 })).toBe(60_000);
  });

  it('clamps to min and max bounds', () => {
    expect(retryAfter('5', NOW, { min: 60_000, max: 300_000 })).toBe(60_000);
    expect(retryAfter('999', NOW, { min: 60_000, max: 300_000 })).toBe(300_000);
  });

  it('returns null for missing, negative, or invalid values', () => {
    expect(retryAfter(undefined, NOW)).toBeNull();
    expect(retryAfter('', NOW)).toBeNull();
    expect(retryAfter('   ', NOW)).toBeNull();
    expect(retryAfter('-5', NOW)).toBeNull();
    expect(retryAfter('-0', NOW)).toBeNull();
    expect(retryAfter('+5', NOW)).toBeNull();
    expect(retryAfter('5.', NOW)).toBeNull();
    expect(retryAfter('.5', NOW)).toBeNull();
    expect(retryAfter('not-a-date', NOW)).toBeNull();
    expect(retryAfter('Infinity', NOW)).toBeNull();
  });
});
