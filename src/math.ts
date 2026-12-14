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

/** Standard normal upper tail P(X > x), consistent with shareBelow. */
const normUpper = (x: number): number => 1 - 0.5 * (1 + erf(x / Math.SQRT2));

// Gauss-Legendre half-nodes and weights on [-1, 1] (6, 12 and 20 points), as in Genz (2004).
const GL: { x: number[]; w: number[] }[] = [
  { x: [0.9324695142031522, 0.6612093864662647, 0.238619186083197], w: [0.1713244923791705, 0.3607615730481384, 0.4679139345726904] },
  {
    x: [0.9815606342467191, 0.904117256370475, 0.769902674194305, 0.5873179542866171, 0.3678314989981802, 0.1252334085114692],
    w: [0.04717533638651177, 0.1069393259953183, 0.1600783285433464, 0.2031674267230659, 0.2334925365383547, 0.2491470458134029],
  },
  {
    x: [0.9931285991850949, 0.9639719272779138, 0.9122344282513259, 0.8391169718222188, 0.7463319064601508,
      0.636053680726515, 0.5108670019508271, 0.3737060887154196, 0.2277858511416451, 0.07652652113349733],
    w: [0.01761400713915212, 0.04060142980038694, 0.06267204833410906, 0.08327674157670475, 0.1019301198172404,
      0.1181945319615184, 0.1316886384491766, 0.1420961093183821, 0.1491729864726037, 0.1527533871307259],
  },
];

/**
 * P(X > h, Y > k) for a standard bivariate normal with correlation r in [0, 1): Drezner and Wesolowsky (1990)
 * as refined by Genz (2004). With r = 0 it is the product of the two tails, computed exactly as such.
 */
export function bvnUpper(h: number, k: number, r: number): number {
  if (r === 0) return normUpper(h) * normUpper(k);
  if (!(r > 0 && r < 1)) throw new Error(`bvnUpper: correlation ${r} outside [0, 1)`);
  const g = r < 0.3 ? GL[0]! : r < 0.75 ? GL[1]! : GL[2]!;
  const hk = h * k;
  let bvn = 0;
  if (r < 0.925) {
    const hs = (h * h + k * k) / 2;
    const asr = Math.asin(r);
    for (let i = 0; i < g.x.length; i++) {
      for (const sgn of [1, -1]) {
        const sn = Math.sin((asr * (sgn * g.x[i]! + 1)) / 2);
        bvn += g.w[i]! * Math.exp((sn * hk - hs) / (1 - sn * sn));
      }
    }
    return Math.max(0, (bvn * asr) / (4 * Math.PI) + normUpper(h) * normUpper(k));
  }
  const as = (1 - r) * (1 + r);
  let a = Math.sqrt(as);
  const bs = (h - k) ** 2;
  const c = (4 - hk) / 8;
  const d = (12 - hk) / 16;
  bvn = a * Math.exp(-(bs / as + hk) / 2) * (1 - (c * (bs - as) * (1 - (d * bs) / 5)) / 3 + (c * d * as * as) / 5);
  if (hk > -160) {
    const b = Math.sqrt(bs);
    bvn -= Math.exp(-hk / 2) * Math.sqrt(2 * Math.PI) * normUpper(b / a) * b * (1 - (c * bs * (1 - (d * bs) / 5)) / 3);
  }
  a /= 2;
  for (let i = 0; i < g.x.length; i++) {
    for (const sgn of [1, -1]) {
      const xs = (a * (sgn * g.x[i]! + 1)) ** 2;
      const rs = Math.sqrt(1 - xs);
      bvn += a * g.w[i]! * (Math.exp(-bs / (2 * xs) - hk / (1 + rs)) / rs - Math.exp(-(bs / xs + hk) / 2) * (1 + c * xs * (1 + d * xs)));
    }
  }
  return Math.max(0, -bvn / (2 * Math.PI) + normUpper(Math.max(h, k)));
}
