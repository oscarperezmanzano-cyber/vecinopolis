export const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));

// Plain loops on the hot paths (softmax and sum run thousands of times a quarter): no closures, no spread.
export function sum(xs: readonly number[]): number {
  let s = 0;
  for (let i = 0; i < xs.length; i++) s += xs[i]!;
  return s;
}

/** Logit shares; options with utility -Infinity get share 0. Returns zeros if none is feasible. */
export function softmax(u: readonly number[]): number[] {
  const n = u.length;
  let m = -Infinity;
  for (let i = 0; i < n; i++) if (Number.isFinite(u[i]!) && u[i]! > m) m = u[i]!;
  const e = new Array<number>(n).fill(0);
  if (m === -Infinity) return e;
  let s = 0;
  for (let i = 0; i < n; i++) if (Number.isFinite(u[i]!)) s += e[i] = Math.exp(u[i]! - m);
  for (let i = 0; i < n; i++) e[i]! /= s;
  return e;
}

/** Monthly payment of a fixed-rate loan. */
export function annuity(principal: number, annualRate: number, years: number): number {
  const n = years * 12;
  const r = annualRate / 12;
  if (r === 0) return principal / n;
  return (principal * r) / (1 - (1 + r) ** -n);
}

/** Frictional matching: M = min(U, V, mu * U^alpha * V^(1-alpha)). */
export function match(u: number, v: number, mu: number, alpha: number): number {
  if (u <= 0 || v <= 0) return 0;
  return Math.min(u, v, mu * u ** alpha * v ** (1 - alpha));
}

export function erf(x: number): number {
  // Abramowitz-Stegun 7.1.26, max error 1.5e-7.
  const t = 1 / (1 + 0.3275911 * Math.abs(x));
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t) * Math.exp(-x * x);
  return x >= 0 ? y : -y;
}

/** Share of a lognormal population (median m, log-sd s) lying below x. */
export function shareBelow(x: number, m: number, s: number): number {
  if (x <= 0) return 0;
  if (m <= 0) return 1;
  return 0.5 * (1 + erf(Math.log(x / m) / (s * Math.SQRT2)));
}

/** Tightness U/V with a floor on V so a market with no vacancies reads as very tight, not infinite. */
export const tightness = (u: number, v: number): number => (u + 1) / (Math.max(v, 0) + 1);
