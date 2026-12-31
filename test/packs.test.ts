import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { lab } from '../packs/lab';
import { initWorld, validatePack } from '../src/init';
import { PackError, parsePack } from '../src/packio';
import { DEFAULT_PARAMS } from '../src/params';
import { simulate } from '../src/simulate';
import { USES } from '../src/types';

const esRaw = JSON.parse(readFileSync(new URL('../packs/es.json', import.meta.url), 'utf8'));
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

describe('pack loader', () => {
  it('round-trips the lab pack', () => {
    const p = parsePack(clone(lab));
    expect(p.zones).toEqual(lab.zones);
    expect(p.params).toEqual(DEFAULT_PARAMS);
  });

  it('rejects malformed packs with a PackError', () => {
    const bad: [string, (p: any) => void][] = [
      ['missing stock use', (p) => delete p.zones[0].D.vacant],
      ['negative stock', (p) => (p.zones[0].D.rent = -1)],
      ['NaN', (p) => (p.zones[0].R = Number.NaN)],
      ['string number', (p) => (p.zones[0].P = '300000')],
      ['short income', (p) => p.zones[0].incomeByQ.pop()],
      ['dist shape', (p) => p.dist.pop()],
      ['dist row', (p) => p.dist[0].pop()],
      ['duplicate id', (p) => (p.zones[1].id = p.zones[0].id)],
      ['unknown param', (p) => (p.params = { warp: 1 })],
      ['param shape', (p) => (p.params = { eps: [1] })],
      ['shock per zone', (p) => p.baseShock.str.pop()],
      ['no zones', (p) => (p.zones = [])],
      ['not an object', (p) => (p.zones[0] = 'x')],
    ];
    for (const [label, mutate] of bad) {
      const p = clone(lab) as any;
      mutate(p);
      expect(() => parsePack(p), label).toThrow(PackError);
    }
  });

  it('merges parameter overrides over the defaults', () => {
    const p = parsePack({ ...clone(lab), params: { thetaL: 30, mu: { rent: 0.5, temp: 1, own: 0.6 } } });
    expect(p.params.thetaL).toBe(30);
    expect(p.params.mu.rent).toBe(0.5);
    expect(p.params.rho).toBe(DEFAULT_PARAMS.rho);
  });
});

describe('Spain pack (packs/es.json)', () => {
  const es = parsePack(esRaw);

  it('has the 52 provinces, provenance and a valid shape', () => {
    expect(es.zones).toHaveLength(52);
    expect(es.synthetic).toBe(false);
    expect(validatePack(es)).toEqual([]);
    expect(Object.keys(es.meta?.assumptions ?? {}).length).toBeGreaterThan(10);
    const stock = es.zones.reduce((s, z) => s + USES.reduce((a, u) => a + z.D[u], 0), 0);
    expect(stock).toBeGreaterThan(26e6);
    expect(stock).toBeLessThan(30e6);
  });

  it('initialises and runs eight years of baseline without breaking an invariant', () => {
    expect(() => initWorld(es)).not.toThrow();
    const res = simulate(es, { quarters: 32 });
    expect(res.violations).toEqual([]);
  }, 30_000); // three seconds on an idle machine, over five on a busy one

  it('baseline stays close to the observed state (calibration holds)', () => {
    const res = simulate(es, { quarters: 32 });
    const first = res.series[0]!, last = res.series.at(-1)!;
    const madrid = es.zones.findIndex((z) => z.id === 'madrid');
    const r0 = first.zones[madrid]!.rent, r1 = last.zones[madrid]!.rent;
    expect(Math.abs(r1 / r0 - 1)).toBeLessThan(0.6); // catches explosions. Madrid: +51 % over prices in eight years if households keep the pace of 2022-2025 and rents hold back few of them (formRent 0.1; +34 % with 0.2)
    const stock = (s: typeof first) => s.zones.reduce((a, z) => a + z.stockRent, 0);
    // Net migration from abroad adds about 61,000 households a quarter (INE EMCR), so the rental stock grows in the
    // baseline (+47 % in eight years when measured on 2026-12-31, +39 % with formRent 0.2). The bound catches explosions, not that growth.
    expect(Math.abs(stock(last) / stock(first) - 1)).toBeLessThan(0.55);
  });
});
