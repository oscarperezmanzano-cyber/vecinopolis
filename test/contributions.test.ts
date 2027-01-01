import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { lab } from '../packs/lab';
import { CHANNELS, OUTCOMES, explain, explainRest, mergeRest, separable, subPack, type Explanation } from '../src/contributions';
import { DEFAULT_LEVERS, leversToPolicy, longLets, type Levers } from '../src/game';
import { parsePack } from '../src/packio';
import { simulate } from '../src/simulate';
import type { Pack } from '../src/types';

const es = parsePack(JSON.parse(readFileSync(new URL('../packs/es.json', import.meta.url), 'utf8')));
const madrid = es.zones.findIndex((z) => z.id === 'madrid');
const Q = 32;
const lv = (x: Partial<Levers>): Levers => ({ ...DEFAULT_LEVERS, ...x });
const ALL = lv({ rentCap: 1_150, strQuota: 5_000, vacancySurcharge: 1, bono: 200, supply: 2, social: 400 });
const close = (a: number, b: number, scale = Math.abs(b), msg = '') => expect(Math.abs(a - b), `${msg}: ${a} vs ${b}`).toBeLessThanOrEqual(1e-9 * Math.max(1, scale));
const phi = (e: Explanation, lever: keyof Levers, channel: string, outcome: (typeof OUTCOMES)[number], q = Q) =>
  e.parts.find((p) => p.lever === lever && p.channel === channel)!.by[outcome][q]!;

describe('one province on its own', () => {
  it('moves exactly as it does inside the country, which is what makes the expert mode fast', () => {
    expect(separable(es)).toBe(true);
    expect(separable(lab)).toBe(false); // its households move between zones
    const whole = simulate(es, { quarters: 12, policy: leversToPolicy(ALL, es, madrid) }).series;
    const one = subPack(es, [madrid]);
    const alone = simulate(one, { quarters: 12, policy: leversToPolicy(ALL, one, 0) }).series;
    for (const q of [1, 12]) expect(alone[q]!.zones[0]).toEqual(whole[q]!.zones[madrid]);
  });
  it('of a small province too, up to the tolerance of the calibration, which stops earlier with one zone', () => {
    const soria = es.zones.findIndex((z) => z.id === 'soria'), one = subPack(es, [soria]);
    const l = lv({ vacancySurcharge: 1.1, supply: 2 });
    const whole = simulate(es, { quarters: 32, policy: leversToPolicy(l, es, soria) }).series[32]!.zones[soria]!;
    const alone = simulate(one, { quarters: 32, policy: leversToPolicy(l, one, 0) }).series[32]!.zones[0]!;
    for (const k of ['rent', 'youngEffort', 'youngEmancipation', 'stockRent', 'homeless'] as const) expect(Math.abs(alone[k] / whole[k] - 1), k).toBeLessThan(5e-4);
  });
});

describe('a measure acts through separate channels', () => {
  const at = (p: Pack, ports: object) => simulate(p, { quarters: 16, ports }).series[16]!.zones[0]!;
  const off = simulate(lab, { quarters: 16 }).series[16]!.zones[0]!;
  const cap = leversToPolicy(lv({ rentCap: 900 }), lab, 0);
  it('the money channel changes who pays, and nothing else', () => {
    const z = at(lab, { money: cap });
    expect(z.rent).toBe(900);
    expect([z.rentShadow, z.stockRent, z.homeless, z.price]).toEqual([off.rentShadow, off.stockRent, off.homeless, off.price]);
  });
  it('all the channels together are the measure', () => {
    const whole = simulate(lab, { quarters: 16, policy: cap }).series;
    const parts = simulate(lab, { quarters: 16, ports: { households: cap, landlords: cap, works: cap, money: cap } }).series;
    expect(parts).toEqual(whole);
  });
  it('every lever has its channels, and the channels cover what the engine does with it', () => {
    expect(Object.keys(CHANNELS).sort()).toEqual(Object.keys(DEFAULT_LEVERS).sort());
    // A channel left out would make the parts fall short of the total: with one lever at a time, all channels on = the lever.
    for (const [k, v] of Object.entries(ALL)) {
      const pol = leversToPolicy(lv({ [k]: v }), lab, 0);
      const ports = Object.fromEntries(CHANNELS[k as keyof Levers].map((c) => [c, pol]));
      expect(simulate(lab, { quarters: 16, ports }).series, k).toEqual(simulate(lab, { quarters: 16, policy: pol }).series);
    }
  });
});

describe('contributions', () => {
  const e = explain(es, madrid, ALL, Q);
  const full = mergeRest(e, explainRest(es, madrid, ALL, Q));
  const run = simulate(es, { quarters: Q, policy: leversToPolicy(ALL, es, madrid) }).series;
  const base = simulate(es, { quarters: Q }).series;
  it('explain the figures of the game, those on the cards', () => {
    for (const q of [0, 7, Q]) for (const [s, v] of [[run, full.run], [base, full.base]] as const) {
      const z = s[q]!.zones[madrid]!;
      const want = { rent: z.rent, effort: z.youngEffort, eman: z.youngEmancipation, stock: longLets(z), homeless: z.homeless, fiscal: s[q]!.fiscal - base[q]!.fiscal };
      for (const o of OUTCOMES) close(v[o][q]!, want[o], o === 'fiscal' ? Math.abs(s[q]!.fiscal) : want[o], `${o} q${q}`);
    }
  });
  it('add up to the whole difference, for every figure and every quarter', () => {
    expect(full.parts).toHaveLength(10);
    for (const o of OUTCOMES) for (let q = 0; q <= Q; q++) {
      const d = full.run[o][q]! - full.base[o][q]!;
      close(full.parts.reduce((a, p) => a + p.by[o][q]!, 0), d, 1e3 * Math.abs(d), `${o} q${q}`);
    }
  });
  it('have the sign each channel has to have', () => {
    expect(phi(full, 'rentCap', 'money', 'rent')).toBeLessThan(0);
    expect(phi(full, 'rentCap', 'landlords', 'stock')).toBeLessThan(0);
    expect(phi(full, 'bono', 'money', 'effort')).toBeLessThan(0);
    expect(phi(full, 'bono', 'money', 'fiscal')).toBeLessThan(0);
    expect(phi(full, 'vacancySurcharge', 'money', 'fiscal')).toBeGreaterThan(0);
    expect(phi(full, 'social', 'works', 'stock')).toBeGreaterThan(0);
  });
  it('say what each measure does alone too', () => {
    const alone = simulate(es, { quarters: Q, policy: leversToPolicy(lv({ supply: 2 }), es, madrid) }).series;
    close(full.alone.supply!.rent[Q]!, alone[Q]!.zones[madrid]!.rent - base[Q]!.zones[madrid]!.rent, 1e3);
    close(full.alone.supply!.fiscal[Q]!, alone[Q]!.fiscal - base[Q]!.fiscal, Math.abs(alone[Q]!.fiscal));
  });
  it('are nothing for a measure that does not bite, and the whole for the only one there is', () => {
    const idle = explain(es, madrid, lv({ rentCap: 1e6 }), Q);
    for (const p of idle.parts) for (const o of OUTCOMES) expect(p.by[o][Q]).toBe(0);
    const only = explain(es, madrid, lv({ social: 400 }), Q);
    expect(only.parts.map((p) => p.channel)).toEqual(['works']);
    close(only.parts[0]!.by.rent[Q]!, only.run.rent[Q]! - only.base.rent[Q]!);
    expect(explain(es, madrid, DEFAULT_LEVERS, Q).parts).toEqual([]);
  });
  it('share the difference between the measures as the game alone would: over every order of taking them', () => {
    // No channels here: only whole measures, run by the game. How a measure is cut into channels must not change its share.
    const levers = ['rentCap', 'bono', 'supply'] as const;
    const L = lv({ rentCap: 950, bono: 200, supply: 2 });
    const got = explain(lab, 0, L, 12);
    const v = (on: readonly string[]) => simulate(lab, { quarters: 12, policy: leversToPolicy(lv(Object.fromEntries(on.map((k) => [k, L[k as 'bono']]))), lab, 0) }).series[12]!;
    for (const k of levers) {
      const want = { rent: 0, stock: 0, fiscal: 0 };
      for (const o of orders([...levers])) {
        const a = v(o.slice(0, o.indexOf(k) + 1)), b = v(o.slice(0, o.indexOf(k)));
        want.rent += (a.zones[0]!.rent - b.zones[0]!.rent) / 6;
        want.stock += (longLets(a.zones[0]!) - longLets(b.zones[0]!)) / 6;
        want.fiscal += (a.fiscal - b.fiscal) / 6;
      }
      const mine = (o: 'rent' | 'stock' | 'fiscal') => got.parts.filter((p) => p.lever === k).reduce((a, p) => a + p.by[o][12]!, 0);
      close(mine('rent'), want.rent, 1e3, `${k} rent`);
      close(mine('stock'), want.stock, 1e6, `${k} stock`);
      close(mine('fiscal'), want.fiscal, 1e11, `${k} fiscal`);
    }
  });
  it('and inside a measure, first what it does if nobody reacts, then the reactions in every order', () => {
    const L = lv({ rentCap: 950, bono: 200 });
    const got = explain(lab, 0, L, 12);
    const players = got.parts.map((p) => `${p.lever}/${p.channel}`);
    expect(players).toHaveLength(5);
    const run = memo((on: string[]) => {
      const ports: Record<string, object> = {};
      for (const c of ['households', 'landlords', 'works', 'money']) {
        ports[c] = leversToPolicy(lv(Object.fromEntries(on.filter((p) => p.endsWith(`/${c}`)).map((p) => p.split('/')[0] as 'bono').map((k) => [k, L[k]]))), lab, 0);
      }
      return simulate(lab, { quarters: 12, ports }).series[12]!;
    });
    const inside = (k: string) => orders(players.filter((p) => p.startsWith(k))).filter((o) => o[0]!.endsWith('/money'));
    const all = [['rentCap', 'bono'], ['bono', 'rentCap']].flatMap(([a, b]) => inside(a!).flatMap((x) => inside(b!).map((y) => [...x, ...y])));
    expect(all).toHaveLength(4);
    const sums = new Map(players.map((p) => [p, { rent: 0, stock: 0, fiscal: 0 }]));
    for (const o of all) o.forEach((p, i) => {
      const a = run(o.slice(0, i + 1)), b = run(o.slice(0, i)), s = sums.get(p)!;
      s.rent += (a.zones[0]!.rent - b.zones[0]!.rent) / all.length;
      s.stock += (longLets(a.zones[0]!) - longLets(b.zones[0]!)) / all.length;
      s.fiscal += (a.fiscal - b.fiscal) / all.length;
    });
    got.parts.forEach((p, i) => {
      const s = sums.get(players[i]!)!;
      close(p.by.rent[12]!, s.rent, 1e3, 'rent');
      close(p.by.stock[12]!, s.stock, 1e6, 'stock');
      close(p.by.fiscal[12]!, s.fiscal, 1e11, 'fiscal');
    });
  });
});

function orders<T>(xs: T[]): T[][] {
  return xs.length < 2 ? [xs] : xs.flatMap((x, i) => orders([...xs.slice(0, i), ...xs.slice(i + 1)]).map((r) => [x, ...r]));
}
function memo<T>(f: (on: string[]) => T): (on: string[]) => T {
  const seen = new Map<string, T>();
  return (on) => {
    const key = [...on].sort().join();
    if (!seen.has(key)) seen.set(key, f(on));
    return seen.get(key)!;
  };
}
