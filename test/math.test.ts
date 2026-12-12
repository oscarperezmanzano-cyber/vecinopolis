import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { annuity, match, shareBelow, softmax } from '../src/math';

describe('math', () => {
  it('softmax sums to 1 and gives 0 to infeasible options', () => {
    fc.assert(
      fc.property(fc.array(fc.oneof(fc.double({ min: -50, max: 50, noNaN: true }), fc.constant(-Infinity)), { minLength: 1, maxLength: 8 }), (u) => {
        const s = softmax(u);
        if (u.every((x) => !Number.isFinite(x))) return s.every((x) => x === 0);
        u.forEach((x, i) => !Number.isFinite(x) && expect(s[i]).toBe(0));
        return Math.abs(s.reduce((a, b) => a + b, 0) - 1) < 1e-9;
      }),
    );
  });

  it('matching never exceeds either side of the market', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 1e6, noNaN: true }), fc.double({ min: 0, max: 1e6, noNaN: true }), (u, v) => {
        const m = match(u, v, 0.9, 0.5);
        return m >= 0 && m <= u + 1e-9 && m <= v + 1e-9;
      }),
    );
  });

  it('annuity matches a known mortgage', () => {
    // 200,000 EUR, 3 % annual, 25 years -> about 948.42 EUR/month.
    expect(annuity(200_000, 0.03, 25)).toBeCloseTo(948.42, 1);
    expect(annuity(120_000, 0, 10)).toBeCloseTo(1000, 6);
  });

  it('lognormal share below the median is one half and increases with x', () => {
    expect(shareBelow(2000, 2000, 0.4)).toBeCloseTo(0.5, 6);
    expect(shareBelow(3000, 2000, 0.4)).toBeGreaterThan(shareBelow(2500, 2000, 0.4));
    expect(shareBelow(0, 2000, 0.4)).toBe(0);
  });
});
