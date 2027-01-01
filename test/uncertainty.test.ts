import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { lab } from '../packs/lab';
import { explain } from '../src/contributions';
import { DEFAULT_LEVERS, type Levers } from '../src/game';
import { parsePack } from '../src/packio';
import { FACTORS, accountKnown, band, design, drivers, packWith, quantile, sameWay, trial, type Trial } from '../src/uncertainty';

const es = parsePack(JSON.parse(readFileSync(new URL('../packs/es.json', import.meta.url), 'utf8')));
const madrid = es.zones.findIndex((z) => z.id === 'madrid');
const report = JSON.parse(readFileSync(new URL('../data/fit/es/sensitivity/report.json', import.meta.url), 'utf8'));
const lv = (x: Partial<Levers>): Levers => ({ ...DEFAULT_LEVERS, ...x });
/** The values the game plays with, written as one more draw. */
const central = { ...Object.fromEntries(Object.keys(FACTORS).filter((k) => k in es.params).map((k) => [k, (es.params as unknown as Record<string, number>)[k]!])), rate: es.baseShock.i, pace: 1 };

describe('draws of the assumptions', () => {
  it('are the same assumptions and ranges that the technical sheet lists', () => {
    expect(FACTORS).toEqual(report.factors);
  });
  it('cover the whole range of each one evenly, always the same ones', () => {
    const d = design(200);
    expect(d).toHaveLength(200);
    expect(design(200)).toEqual(d);
    for (const [k, { lo, hi }] of Object.entries(FACTORS)) {
      const cells = d.map((x) => Math.floor((200 * (x[k]! - lo)) / (hi - lo))).sort((a, b) => a - b);
      expect(cells, k).toEqual(Array.from({ length: 200 }, (_, i) => i)); // one in each of 200 slices: a Latin hypercube
    }
  });
  it('do not move two assumptions together by chance', () => {
    const d = design(200);
    const ks = Object.keys(FACTORS);
    const corr = (a: string, b: string) => {
      const u = (k: string) => d.map((x) => (x[k]! - FACTORS[k]!.lo) / (FACTORS[k]!.hi - FACTORS[k]!.lo) - 0.5);
      const [x, y] = [u(a), u(b)];
      return (12 * x.reduce((s, v, i) => s + v * y[i]!, 0)) / 200;
    };
    for (let i = 0; i < ks.length; i++) for (let j = 0; j < i; j++) expect(Math.abs(corr(ks[i]!, ks[j]!)), `${ks[i]} ${ks[j]}`).toBeLessThan(0.25);
  });
  it('change the parameters and the path they stand for, and no other', () => {
    const p = packWith(es, { ...central, thetaL: 50, rate: 0.045, pace: 0.5 });
    expect(p.params).toEqual({ ...es.params, thetaL: 50 });
    expect([p.baseShock.i, p.baseShock.natural, p.baseShock.arrivals![3]]).toEqual([0.045, 0.5 * es.baseShock.natural!, 0.5 * es.baseShock.arrivals![3]!]);
    expect(packWith(es, central)).toEqual(es);
  });
});

describe('a test of the game under other assumptions', () => {
  const L = lv({ rentCap: 1_150, supply: 2 });
  it('with those of the game gives the figures of the game', () => {
    const t = trial(es, madrid, L, 32, central)!;
    const e = explain(es, madrid, L, 32);
    for (const o of ['rent', 'effort', 'eman', 'stock', 'homeless'] as const) {
      expect(t.run[o][32], o).toBeCloseTo(e.run[o][32]!, 6);
      expect(t.base[o][32], o).toBeCloseTo(e.base[o][32]!, 6);
    }
  });
  it('knows the public account only where no measure of the whole country is on', () => {
    expect(accountKnown(es, lv({ rentCap: 1_000, social: 100 }))).toBe(true);
    expect(accountKnown(es, L)).toBe(false); // the other 51 provinces would have to be run too
    expect(accountKnown(lab, L)).toBe(true);
  });
  it('gives nothing, instead of failing, when the model cannot run with those assumptions', () => {
    expect(trial(es, madrid, L, 8, { ...central, rhoYS: 7 })).toBeNull();
  });
});

describe('what the tests say', () => {
  const flat = (v: number) => ({ rent: [0, v], effort: [0, 0], eman: [0, 0], stock: [0, 0], homeless: [0, 0], fiscal: [0, 0] });
  const made: Trial[] = design(200).map((x) => ({ x, base: flat(1_000), run: flat(1_000 - 400 * x.pace! - 2 * x.hR!) }));
  it('the band that holds nine of every ten', () => {
    expect([0, 0.05, 0.5, 1].map((q) => quantile([3, 1, 2, 5, 4], q))).toEqual([1, 1.2, 3, 5]);
    const b = band(made, 'rent', 1);
    expect(b.mid).toBeCloseTo(-400, 0);
    expect(b.lo).toBeCloseTo(-400 * 1.45, -1);
    expect(b.hi).toBeCloseTo(-400 * 0.55, -1);
  });
  it('in how many the measures push the same way', () => {
    expect(sameWay(made, 'rent', 1, -1)).toBe(200);
    expect(sameWay(made, 'rent', 1, 1)).toBe(0);
    expect(sameWay(made, 'stock', 1, 1)).toBe(0); // no change is not a change that way
  });
  it('which assumption moves the result, and none when nothing moves', () => {
    const d = drivers(made, 'rent', 1);
    expect(d[0]!.factor).toBe('pace');
    expect(d[0]!.share).toBeGreaterThan(0.95);
    expect(d.slice(1)).toEqual([]);
    expect(drivers(made, 'stock', 1)).toEqual([]);
  });
});
