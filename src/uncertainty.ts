// The game again, with the same measures and other assumptions: how far its figures hold. The expert mode runs it for the
// province that is governed (web/expert-panel.ts); scripts/sensitivity.ts uses the same draws of assumptions for the country.
import { factors as raw } from '../data/fit/es/sensitivity/report.json';
import { OUTCOMES, activeLevers, NATIONAL, separable, subPack, type Outcome, type Paths } from './contributions';
import { leversToPolicy, longLets, type Levers } from './game';
import type { Indicators } from './indicators';
import { parseParamOverrides } from './packio';
import { simulate } from './simulate';
import type { Pack } from './types';

/** A value for each uncertain assumption: a parameter, or `rate` (mortgages) and `pace` (household growth) of the path. */
export type Draw = Record<string, number>;
export const FACTORS: Record<string, { lo: number; hi: number; why: string }> = raw;

/** The pack under other assumptions. */
export function packWith(pack: Pack, draw: Draw): Pack {
  const { rate, pace = 1, ...params } = draw;
  const b = pack.baseShock;
  return {
    ...pack, params: parseParamOverrides(params, pack.params),
    baseShock: { ...b, i: rate ?? b.i, ...(b.natural !== undefined && { natural: pace * b.natural }), ...(b.arrivals && { arrivals: b.arrivals.map((a) => pace * a) }) },
  };
}

/** mulberry32: the same draws for everybody, so that a figure can be checked on another computer. */
function random(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** n draws, independent and uniform in their ranges, with one in each n-th of the range of every assumption (Latin hypercube). */
export function design(n: number, seed = 2027): Draw[] {
  const rnd = random(seed);
  const cols = Object.entries(FACTORS).map(([k, { lo, hi }]) => {
    const slots = Array.from({ length: n }, (_, i) => i);
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [slots[i], slots[j]] = [slots[j]!, slots[i]!];
    }
    return [k, slots.map((s) => lo + ((s + rnd()) / n) * (hi - lo))] as const;
  });
  return Array.from({ length: n }, (_, i) => Object.fromEntries(cols.map(([k, v]) => [k, v[i]!])));
}

export interface Trial { x: Draw; run: Paths; base: Paths }

/** The public account of a trial is that of the country only if no measure reaches the provinces that are not run. */
export const accountKnown = (pack: Pack, l: Levers): boolean => !separable(pack) || !activeLevers(l).some((k) => NATIONAL.includes(k));

/** A zone under several sets of measures and under none, all in the same world. */
export interface Compared { base: Paths; runs: Paths[] }

/**
 * Runs each set of measures, and doing nothing, for a governed zone. Where the provinces are independent it is run on its own, so
 * the public account is only what is spent and raised in it. Null if the model cannot run with the assumptions of `x`.
 */
export function compare(pack: Pack, zone: number, sets: Levers[], quarters: number, x: Draw = {}): Compared | null {
  try {
    const alone = separable(pack);
    const p = packWith(alone ? subPack(pack, [zone]) : pack, x);
    const zi = alone ? 0 : zone;
    const base = simulate(p, { quarters }).series;
    const paths = (s: Indicators[]): Paths => ({
      rent: s.map((q) => q.zones[zi]!.rent), effort: s.map((q) => q.zones[zi]!.youngEffort), eman: s.map((q) => q.zones[zi]!.youngEmancipation),
      stock: s.map((q) => longLets(q.zones[zi]!)), homeless: s.map((q) => q.zones[zi]!.homeless), fiscal: s.map((q, i) => q.fiscal - base[i]!.fiscal),
    });
    const c = { base: paths(base), runs: sets.map((l) => paths(simulate(p, { quarters, policy: leversToPolicy(l, p, zi) }).series)) };
    return OUTCOMES.every((o) => [c.base, ...c.runs].every((r) => r[o].every(Number.isFinite))) ? c : null;
  } catch {
    return null;
  }
}

/** One game under `x`, with the measures and without them. Null if the model cannot run with those assumptions. */
export function trial(pack: Pack, zone: number, l: Levers, quarters: number, x: Draw): Trial | null {
  const c = compare(pack, zone, [l], quarters, x);
  return c && { x, run: c.runs[0]!, base: c.base };
}

export function quantile(xs: number[], q: number): number {
  const s = [...xs].sort((a, b) => a - b);
  const at = q * (s.length - 1), i = Math.floor(at);
  return s[i]! + (at - i) * ((s[i + 1] ?? s[i]!) - s[i]!);
}

const effects = (ts: Trial[], o: Outcome, q: number) => ts.map((t) => t.run[o][q]! - t.base[o][q]!);

export interface Band { lo: number; mid: number; hi: number }
/** Effect of the measures in quarter q: the middle of the tests and the limits that leave out one in twenty on each side. */
export function band(ts: Trial[], o: Outcome, q: number): Band {
  const e = effects(ts, o, q);
  return { lo: quantile(e, 0.05), mid: quantile(e, 0.5), hi: quantile(e, 0.95) };
}

/** In how many tests the measures push the figure up (`sign` 1) or down (-1). */
export const sameWay = (ts: Trial[], o: Outcome, q: number, sign: number): number => effects(ts, o, q).filter((e) => e * sign > 1e-9).length;

const ranks = (xs: number[]): number[] => {
  const r = new Array<number>(xs.length);
  xs.map((x, i) => [x, i] as const).sort((a, b) => a[0] - b[0]).forEach(([, i], k) => { r[i] = k; });
  return r;
};

export interface Driver { factor: string; /** Share of the spread of the tests that goes with this assumption, 0..1. */ share: number }
/**
 * The assumptions that the effect of the measures depends on most: squared rank correlation with each one, which with
 * independent draws is the share of the spread it explains on its own. Under `least` it cannot be told from chance (with 200
 * tests chance alone gives 0.02 one time in twenty).
 */
export function drivers(ts: Trial[], o: Outcome, q: number, top = 3, least = 0.05): Driver[] {
  const e = effects(ts, o, q);
  const n = ts.length, size = Math.max(...e.map(Math.abs));
  if (n < 20 || !(Math.max(...e) - Math.min(...e) > 1e-9 * Math.max(1, size))) return [];
  const y = ranks(e), mean = (n - 1) / 2, spread = (n * (n * n - 1)) / 12;
  return Object.keys(ts[0]!.x).map((factor) => {
    const x = ranks(ts.map((t) => t.x[factor]!));
    const rho = x.reduce((s, r, i) => s + (r - mean) * (y[i]! - mean), 0) / spread;
    return { factor, share: rho * rho };
  }).filter((d) => d.share >= least).sort((a, b) => b.share - a.share).slice(0, top);
}
