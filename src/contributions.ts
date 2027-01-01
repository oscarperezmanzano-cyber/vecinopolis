// What each measure contributes to each figure, and through which channel. The expert mode draws it (web/expert.ts).
//
// Two questions, one inside the other. First, how much is due to each measure: its Shapley value (Shapley 1953), what it adds
// when it is taken, averaged over every order of taking the measures. Then, inside each measure, through which channel it acts
// (step.ts, Ports): what it does if nobody changes what they do (`money`: who pays what) and, on top of that, what landlords
// and households do about it, again averaged over their orders. This is the Owen value (1977) with the money channel always
// first. All the parts add up to the whole difference with doing nothing.
//
// Why not one Shapley value over all the channels at once: it would also average over worlds where landlords react to a cap
// that nobody has to respect. There the rent runs away, and the cap seems to lower a rent that nobody would have paid.
import { DEFAULT_LEVERS, leversToPolicy, longLets, type Levers } from './game';
import { zoneIndicators } from './indicators';
import { basePolicy } from './init';
import { simulate } from './simulate';
import { fiscal, type Channel } from './step';
import type { Pack, Policy } from './types';

export const OUTCOMES = ['rent', 'effort', 'eman', 'stock', 'homeless', 'fiscal'] as const;
export type Outcome = (typeof OUTCOMES)[number];
/** One value per quarter, t0 included, for every outcome. */
export type Paths = Record<Outcome, number[]>;

/** The channels of each lever: where step.ts and indicators.ts read it. */
export const CHANNELS: Record<keyof Levers, readonly Channel[]> = {
  rentCap: ['money', 'landlords', 'households'],
  strQuota: ['landlords'],
  vacancySurcharge: ['money', 'landlords'],
  bono: ['money', 'households'],
  supply: ['works'],
  social: ['works'],
};
/** Levers that act in every zone; the others, only in the governed one. */
export const NATIONAL: readonly (keyof Levers)[] = ['vacancySurcharge', 'bono', 'supply'];

export interface Part { lever: keyof Levers; channel: Channel; by: Paths }
export interface Explanation {
  /** With the measures and doing nothing. `fiscal`: against doing nothing. */
  run: Paths;
  base: Paths;
  parts: Part[];
  /** Each measure without the others, against doing nothing. */
  alone: Partial<Record<keyof Levers, Paths>>;
}

export const activeLevers = (l: Levers): (keyof Levers)[] => (Object.keys(DEFAULT_LEVERS) as (keyof Levers)[]).filter((k) => l[k] !== DEFAULT_LEVERS[k]);

/**
 * True if no household changes zone because of a measure: then each zone can be run on its own. The results are those of the
 * whole country up to the tolerance of the t0 calibration (init.ts, CALIB_TOL), which stops earlier with one zone: under 0.05 %.
 */
export const separable = (pack: Pack): boolean => pack.baseShock.arrivals !== undefined;

/** The pack with only some of its zones. */
export function subPack(pack: Pack, zones: number[]): Pack {
  const at = <T>(xs: T[]) => zones.map((i) => xs[i]!);
  const { str, arrivals, forced } = pack.baseShock;
  return {
    ...pack, zones: at(pack.zones), dist: at(pack.dist).map(at),
    baseShock: { ...pack.baseShock, str: at(str), ...(arrivals && { arrivals: at(arrivals) }), ...(forced && { forced: at(forced) }) },
  };
}

type Player = { lever: keyof Levers; channel: Channel };
const blank = (q: number): Paths => Object.fromEntries(OUTCOMES.map((o) => [o, new Array<number>(q + 1).fill(0)])) as Paths;
const only = (l: Levers, on: (keyof Levers)[]): Levers => ({ ...DEFAULT_LEVERS, ...Object.fromEntries(on.map((k) => [k, l[k]])) });

/**
 * Value of every combination of players, as paths of `zone` (the public account, of all the zones of the pack). The money
 * channel moves no quantity, so its combinations need no run of their own: they are read off the same one.
 * Bit i of the index = player i is on.
 */
function values(pack: Pack, zone: number, l: Levers, quarters: number, players: Player[]): Paths[] {
  const base = basePolicy(pack);
  const policy = (on: (keyof Levers)[]): Policy => ({ ...base, ...leversToPolicy(only(l, on), pack, zone) });
  const bits = (mask: number, keep: (p: Player) => boolean) => players.filter((p, i) => mask & (1 << i) && keep(p)).map((p) => p.lever);
  const money = players.reduce((m, p, i) => (p.channel === 'money' ? m | (1 << i) : m), 0);
  const out: Paths[] = new Array(1 << players.length);
  const masks = Array.from(out.keys());
  const paying = masks.filter((m) => (m & ~money) === 0).map((m) => ({ m, pol: policy(bits(m, () => true)) }));
  for (const acting of masks.filter((m) => (m & money) === 0)) {
    const seen = (c: Channel) => policy(bits(acting, (p) => p.channel === c));
    for (const { m } of paying) out[acting | m] = blank(quarters);
    const spent = paying.map(() => 0); // public account of the money channel, on top of the one that the run keeps
    let q = 0;
    simulate(pack, {
      quarters,
      ports: { households: seen('households'), landlords: seen('landlords'), works: seen('works'), money: base },
      watch: (w, stats) => {
        paying.forEach(({ m, pol }, k) => {
          if (q > 0) {
            const a = { fiscal: 0 }, b = { fiscal: 0 };
            w.zones.forEach((z, zi) => { fiscal(a, z, zi, pack, pol); fiscal(b, z, zi, pack, base); });
            spent[k]! += a.fiscal - b.fiscal;
          }
          const z = zoneIndicators(w.zones[zone]!, zone, pol, stats?.[zone], pack.params.incomeSd);
          const v = out[acting | m]!;
          v.rent[q] = z.rent;
          v.effort[q] = z.youngEffort;
          v.eman[q] = z.youngEmancipation;
          v.stock[q] = longLets(z);
          v.homeless[q] = z.homeless;
          v.fiscal[q] = w.fiscal + spent[k]!;
        });
        q++;
      },
    });
  }
  for (const v of out.slice(1)) v.fiscal = v.fiscal.map((x, i) => x - out[0]!.fiscal[i]!);
  out[0]!.fiscal.fill(0);
  return out;
}

/** What each player adds, for every outcome and quarter: over the orders of the levers and, inside a lever, money first. */
function shares(v: Paths[], players: Player[], quarters: number): Paths[] {
  const bit = (p: Player) => 1 << players.indexOf(p);
  const unions = [...new Set(players.map((p) => p.lever))].map((k) => players.filter((p) => p.lever === k).reduce((m, p) => m | bit(p), 0));
  return players.map((p) => {
    const mates = players.filter((x) => x.lever === p.lever && x.channel !== 'money' && x !== p).map(bit);
    const first = p.channel === 'money' ? 0 : players.filter((x) => x.lever === p.lever && x.channel === 'money').reduce((m, x) => m | bit(x), 0);
    const inside = p.channel === 'money' ? [{ mask: 0, w: 1 }] : orderings(mates).map((s) => ({ mask: s.mask | first, w: s.w }));
    const phi = blank(quarters);
    for (const out of orderings(unions.filter((m) => !(m & bit(p))))) for (const at of inside) {
      const off = v[out.mask | at.mask]!, on = v[out.mask | at.mask | bit(p)]!;
      for (const o of OUTCOMES) for (let q = 0; q <= quarters; q++) phi[o][q]! += out.w * at.w * (on[o][q]! - off[o][q]!);
    }
    return phi;
  });
}

/** For one more player that joins `others`: every set of them that can be there before it, and in what share of the orders. */
function orderings(others: number[]): { mask: number; w: number }[] {
  const n = others.length + 1;
  const fact = (k: number): number => (k < 2 ? 1 : k * fact(k - 1));
  return Array.from({ length: 1 << others.length }, (_, s) => {
    const before = others.filter((_, i) => s & (1 << i));
    return { mask: before.reduce((m, x) => m | x, 0), w: (fact(before.length) * fact(n - before.length - 1)) / fact(n) };
  });
}

function explainIn(pack: Pack, zone: number, l: Levers, quarters: number): Explanation {
  const levers = activeLevers(l);
  const players = levers.flatMap((lever) => CHANNELS[lever].map((channel): Player => ({ lever, channel })));
  const v = values(pack, zone, l, quarters, players);
  const phi = shares(v, players, quarters);
  const mask = (k: keyof Levers) => players.reduce((m, p, i) => (p.lever === k ? m | (1 << i) : m), 0);
  const diff = (a: Paths) => Object.fromEntries(OUTCOMES.map((o) => [o, a[o].map((x, q) => x - v[0]![o][q]!)])) as Paths;
  return {
    run: v[v.length - 1]!, base: v[0]!, parts: players.map((p, i) => ({ ...p, by: phi[i]! })),
    alone: Object.fromEntries(levers.map((k) => [k, diff(v[mask(k)]!)])),
  };
}

/**
 * The figures of `zone` under `l`, taken apart. Where zones are separable it runs only that one, so the public account is
 * that of the zone alone: explainRest gives what is missing and mergeRest puts them together.
 */
export function explain(pack: Pack, zone: number, l: Levers, quarters: number): Explanation {
  return separable(pack) ? explainIn(subPack(pack, [zone]), 0, l, quarters) : explainIn(pack, zone, l, quarters);
}

/** True when the other zones have an account of their own to add: only the national measures reach them. */
export const hasRest = (pack: Pack, l: Levers): boolean => separable(pack) && activeLevers(l).some((k) => NATIONAL.includes(k));

/** The same, for all the other zones together; only its public account means anything. */
export function explainRest(pack: Pack, zone: number, l: Levers, quarters: number): Explanation {
  return explainIn(subPack(pack, pack.zones.map((_, i) => i).filter((i) => i !== zone)), 0, only(l, activeLevers(l).filter((k) => NATIONAL.includes(k))), quarters);
}

/** Contributions are additive, so the public account of the country is that of the zone plus that of the rest. */
export function mergeRest(e: Explanation, rest: Explanation): Explanation {
  const add = (a: Paths, b: Paths | undefined): Paths => (b ? { ...a, fiscal: a.fiscal.map((x, q) => x + b.fiscal[q]!) } : a);
  return {
    run: add(e.run, rest.run), base: e.base,
    parts: e.parts.map((p) => ({ ...p, by: add(p.by, rest.parts.find((r) => r.lever === p.lever && r.channel === p.channel)?.by) })),
    alone: Object.fromEntries(Object.entries(e.alone).map(([k, v]) => [k, add(v, rest.alone[k as keyof Levers])])),
  };
}
