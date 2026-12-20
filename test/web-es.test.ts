import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { lab } from '../packs/lab';
import { DEFAULT_LEVERS, LEVER_RANGES, clampLevers, leverRanges, leversToPolicy, parseScenario } from '../src/game';
import { parsePack } from '../src/packio';
import { simulate } from '../src/simulate';
import { TILE_GRIDS } from '../web/tilegrid';

const es = parsePack(JSON.parse(readFileSync(new URL('../packs/es.json', import.meta.url), 'utf8')));
const madrid = es.zones.findIndex((z) => z.id === 'madrid');
const t0 = simulate(es, { quarters: 0 }).series[0]!;

describe('levers on a real pack', () => {
  it('apply the local levers to the governed province only, sized to the pack', () => {
    const p = leversToPolicy({ ...DEFAULT_LEVERS, rentCap: 900, strQuota: 5_000, social: 300 }, es, madrid);
    for (const k of ['rentCap', 'strQuota', 'socBuild'] as const) expect(p[k]).toHaveLength(52);
    expect(p.rentCap![madrid]).toBe(900);
    expect(p.rentCap!.filter((x) => x !== null)).toHaveLength(1);
    expect(p.strQuota![madrid]).toBe(5_000);
    expect(p.socBuild![madrid]).toBe(300);
    expect(p.socBuild!.reduce((a, b) => a + b, 0)).toBe(300);
  });

  it('take the licence lag from the pack, not from the lab', () => {
    const slow = { ...es, params: { ...es.params, L: 16 } };
    expect(leversToPolicy({ ...DEFAULT_LEVERS, supply: 3 }, slow, 0).licenceLag).toBe(8);
    expect(leversToPolicy({ ...DEFAULT_LEVERS, supply: 3 }, lab, 0).licenceLag).toBe(5);
  });

  it('keep the lab policy identical for the lab (the challenge is calibrated on it)', () => {
    const p = leversToPolicy({ ...DEFAULT_LEVERS, rentCap: 1_100, social: 200 }, lab, 0);
    expect(p.rentCap).toEqual([1_100, null, null]);
    expect(p.socBuild).toEqual([200, 0, 0]);
  });

  it('size the ranges to the governed province', () => {
    expect(leverRanges(lab, t0.zones[0]!)).toEqual(LEVER_RANGES);
    for (const zi of [madrid, es.zones.findIndex((z) => z.id === 'soria')]) {
      const z = t0.zones[zi]!;
      const r = leverRanges(es, z);
      expect(r.rentCap.min).toBeLessThan(z.rent);
      expect(r.rentCap.max).toBeGreaterThan(z.rent);
      expect(r.rentCap.on).toBeGreaterThanOrEqual(r.rentCap.min);
      expect(r.rentCap.on).toBeLessThan(z.rent);
      expect(r.strQuota.max).toBeGreaterThan(z.stockStr);
      expect(r.social.max).toBeGreaterThan(0);
      for (const k of Object.keys(r) as (keyof typeof r)[]) {
        const { min, max, step } = r[k];
        expect(step, k).toBeGreaterThan(0);
        expect(Number.isInteger(Math.round((max - min) / step * 1e6) / 1e6), k).toBe(true);
      }
    }
  });
});

describe('scenario in the URL hash (untrusted: it arrives in shared links)', () => {
  const enc = (o: unknown) => '#' + encodeURIComponent(JSON.stringify(o));

  it('reads pack, zone and levers', () => {
    expect(parseScenario(enc({ pack: 'es', zone: 'madrid', rentCap: 900, bono: 100 }))).toEqual({ pack: 'es', zone: 'madrid', levers: { rentCap: 900, bono: 100 } });
    expect(parseScenario(enc({ rentCap: null }))).toEqual({ levers: { rentCap: null } });
    expect(parseScenario(enc({ challenge: 'rent' }))).toEqual({ challenge: 'rent', levers: {} });
    for (const x of ['toString', 'constructor', 'win', 3]) expect(parseScenario(enc({ challenge: x }))).toEqual({ levers: {} });
    expect(parseScenario('')).toEqual({ levers: {} });
  });

  it('drops anything that is not a finite number or a well-formed id', () => {
    const evil = '"><img src=x onerror=alert(1)>';
    const s = parseScenario(enc({ pack: evil, zone: evil, rentCap: evil, bono: '100', supply: 1e999, social: [1], vacancySurcharge: { a: 1 }, __proto__: { x: 1 }, extra: 5 }));
    expect(s).toEqual({ levers: {} });
    expect(parseScenario(enc({ bono: null }))).toEqual({ levers: {} }); // only the optional levers can be off
    expect(parseScenario('#%E0%A4%A')).toEqual({ levers: {} });
    expect(parseScenario('#not json')).toEqual({ levers: {} });
    expect(parseScenario(enc([1, 2]))).toEqual({ levers: {} });
  });

  it('clamps levers into the ranges and onto the step grid', () => {
    const l = clampLevers({ ...DEFAULT_LEVERS, rentCap: 1e9, bono: -50, supply: 1.04, social: 37 }, LEVER_RANGES);
    expect(l.rentCap).toBe(LEVER_RANGES.rentCap.max);
    expect(l.bono).toBe(0);
    expect(l.supply).toBeCloseTo(1, 9);
    expect(l.social).toBe(50);
    expect(l.strQuota).toBeNull();
  });
});

describe('province tile map', () => {
  it('places every province of the Spain pack once, on distinct cells', () => {
    const g = TILE_GRIDS.es!;
    expect(Object.keys(g.cells).sort()).toEqual(es.zones.map((z) => z.id).sort());
    const cells = Object.values(g.cells).map((c) => `${c.col},${c.row}`);
    expect(new Set(cells).size).toBe(cells.length);
    for (const c of Object.values(g.cells)) expect(c.abbr).toMatch(/^[A-Z]{1,2}$/);
  });
});

describe('simulation worker', async () => {
  const { handle } = await import('../web/worker');
  it('returns the base run and a policy run for the Spain pack', () => {
    const off = handle({ id: 1, pack: 'es', zone: madrid, levers: DEFAULT_LEVERS, quarters: 8 });
    expect(off.error).toBeUndefined();
    expect(off.zones).toHaveLength(52);
    expect(off.series).toBe(off.base);
    const on = handle({ id: 2, pack: 'es', zone: madrid, levers: { ...DEFAULT_LEVERS, rentCap: 800 }, quarters: 8 });
    expect(on.series[8]!.zones[madrid]!.rent).toBeLessThanOrEqual(800 + 1e-6);
    expect(on.base[8]!.zones[madrid]!.rent).toBeGreaterThan(800);
  });
  it('reports an unknown pack instead of throwing, inherited object keys included', () => {
    for (const id of ['atlantis', 'constructor', 'tostring', 'hasownproperty', '__proto__', 'toString']) {
      expect(handle({ id: 3, pack: id, zone: 0, levers: DEFAULT_LEVERS, quarters: 4 }).error, id).toMatch(/unknown pack/);
    }
  });
  it('resolves only the packs it owns', async () => {
    const { packEntry } = await import('../web/packs');
    expect(packEntry('es')?.label).toMatch(/España/);
    for (const id of ['constructor', 'toString', '__proto__', 'valueOf']) expect(packEntry(id), id).toBeUndefined();
  });
});
