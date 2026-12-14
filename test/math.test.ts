import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { annuity, bvnUpper, erf, match, shareBelow, softmax } from '../src/math';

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

describe('bivariate normal upper tail', () => {
  // Reference by brute force: integral over x > h of phi(x) * P(Y > k | x), Simpson on a fine grid.
  const phi = (x: number) => Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI);
  const upper = (x: number) => 1 - 0.5 * (1 + erf(x / Math.SQRT2));
  const brute = (h: number, k: number, r: number) => {
    const n = 20000, hi = 9, step = (hi - h) / n;
    let s = 0;
    for (let i = 0; i <= n; i++) {
      const x = h + i * step;
      const f = phi(x) * upper((k - r * x) / Math.sqrt(1 - r * r));
      s += f * (i === 0 || i === n ? 1 : i % 2 ? 4 : 2);
    }
    return (s * step) / 3;
  };
  it('matches brute-force integration across correlations and thresholds', () => {
    for (const r of [0.1, 0.3, 0.5, 0.7, 0.9, 0.95])
      for (const [h, k] of [[0, 0], [-1, 0.5], [1.2, -0.7], [2, 2], [-2.5, -1], [0.3, 1.8]] as const)
        expect(Math.abs(bvnUpper(h, k, r) - brute(h, k, r))).toBeLessThan(2e-6);
  });
  it('is the product of the tails when uncorrelated, exactly', () => {
    expect(bvnUpper(0.7, -0.4, 0)).toBe(upper(0.7) * upper(-0.4));
  });
  it('tends to the smaller tail as the correlation tends to 1', () => {
    expect(bvnUpper(0.5, 1, 0.999)).toBeCloseTo(upper(1), 2);
  });
});
