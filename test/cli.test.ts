// The CLI the F3 fit calls: a pack from JSON, a quarterly shock path and parameter overrides, JSON out.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { lab } from '../packs/lab';
import { run } from '../src/cli';
import { basePolicy, calibrate } from '../src/init';
import { PackError, parsePack, parseParamOverrides, parseShocks } from '../src/packio';
import { simulate } from '../src/simulate';

const n = lab.zones.length;

describe('parseShocks', () => {
  it('fills the fields a quarter leaves out from the base shock', () => {
    const sh = parseShocks({ start: '2008Q1', quarters: [{ i: 0.05 }, { gY: -0.01, cc: 1.1 }] }, lab);
    expect(sh.start).toBe('2008Q1');
    expect(sh.path).toHaveLength(2);
    expect(sh.path[0]).toEqual({ ...lab.baseShock, i: 0.05 });
    expect(sh.path[1]).toEqual({ ...lab.baseShock, gY: -0.01, cc: 1.1 });
  });

  it('ignores a meta block (provenance) and reads the Spain 2008-2025 path', () => {
    expect(parseShocks({ meta: { sources: 'x' }, quarters: [{}] }, lab).path).toHaveLength(1);
    const es = parsePack(JSON.parse(readFileSync(new URL('../packs/es.json', import.meta.url), 'utf8')));
    const path = parseShocks(JSON.parse(readFileSync(new URL('../packs/es-shocks-2008.json', import.meta.url), 'utf8')), es);
    expect(path.start).toBe('2008Q1');
    expect(path.path).toHaveLength(72);
    expect(path.path[0]!.cc).toBe(1);
  });

  it('takes a per-zone tourist revenue vector', () => {
    const str = lab.zones.map((_, k) => 1000 * k);
    expect(parseShocks({ quarters: [{ str }] }, lab).path[0]!.str).toEqual(str);
  });

  it('reads an initial pipeline and refuses a malformed one', () => {
    const raw = JSON.parse(readFileSync(new URL('../packs/es-2008.json', import.meta.url), 'utf8'));
    const es08 = parsePack(raw);
    expect(es08.zones.every((z) => z.pipe0?.length === es08.params.L)).toBe(true);
    for (const bad of [[-1], new Array(41).fill(1), ['1']]) {
      const r = structuredClone(raw);
      r.zones[0].pipe0 = bad;
      expect(() => parsePack(r)).toThrow('pipe0');
    }
  });

  it('reads credit conditions per quarter and leaves them out when not given', () => {
    const sh = parseShocks({ quarters: [{ dsti: 0.45, ltv: 0.9, years: 27, loans: 0.7, natural: -0.002, forced: lab.zones.map(() => 5) }, {}] }, lab);
    expect(sh.path[0]).toMatchObject({ dsti: 0.45, ltv: 0.9, years: 27, loans: 0.7, natural: -0.002, forced: lab.zones.map(() => 5) });
    expect('dsti' in sh.path[1]!).toBe(false);
    expect(parseShocks({ quarters: [{ arrivals: [5, -5, 0] }] }, lab).path[0]!.arrivals).toEqual([5, -5, 0]);
  });

  it.each([
    [{ quarters: [{ dsti: 0 }] }, 'quarters[0].dsti'],
    [{ quarters: [{ dsti: 1.5 }] }, 'quarters[0].dsti'],
    [{ quarters: [{ ltv: 1.2 }] }, 'quarters[0].ltv'],
    [{ quarters: [{ forced: [1] }] }, 'quarters[0].forced: expected'],
    [{ quarters: [{ arrivals: [1] }] }, 'quarters[0].arrivals: expected'],
    [{ quarters: [{ arrivals: ['1', 2, 3] }] }, 'quarters[0].arrivals'],
    [{ quarters: [{ natural: 0.06 }] }, 'quarters[0].natural'],
    [{ quarters: [{ natural: -0.06 }] }, 'quarters[0].natural'],
    [{ quarters: [{ loans: -0.1 }] }, 'quarters[0].loans'],
    [{ quarters: [{ loans: 1.1 }] }, 'quarters[0].loans'],
    [{ quarters: [{ years: 0 }] }, 'quarters[0].years'],
    [{ quarters: [{ years: 60 }] }, 'quarters[0].years'],
    [{ quarters: [] }, 'quarters'],
    [{ quarters: [{ i: -0.01 }] }, 'quarters[0].i'],
    [{ quarters: [{ i: Number.NaN }] }, 'quarters[0].i'],
    [{ quarters: [{ gY: '0.01' }] }, 'quarters[0].gY'],
    [{ quarters: [{ cc: 0 }] }, 'quarters[0].cc'],
    [{ quarters: [{ str: [1] }] }, 'quarters[0].str'],
    [{ quarters: [{ ii: 0.05 }] }, 'quarters[0].ii'],
    [{ start: '2008-1', quarters: [{}] }, 'start'],
    [{ quarters: [{ i: 2 }] }, 'quarters[0].i'],
    [{ quarters: [{ gY: -0.9 }] }, 'quarters[0].gY'],
  ])('rejects %j', (raw, where) => {
    expect(() => parseShocks(raw, lab)).toThrow(PackError);
    expect(() => parseShocks(raw, lab)).toThrow(where);
  });
});

describe('parseParamOverrides', () => {
  it('overrides only what it names, on top of the pack', () => {
    const p = parseParamOverrides({ kappaP: 0.08, gamma: { own: 0.7 } }, lab.params);
    expect(p.kappaP).toBe(0.08);
    expect(p.gamma).toEqual({ ...lab.params.gamma, own: 0.7 });
    expect(p.lambda).toBe(lab.params.lambda);
  });

  it('rejects unknown parameters and bad values', () => {
    expect(() => parseParamOverrides({ kapaP: 1 }, lab.params)).toThrow('params.kapaP');
    expect(() => parseParamOverrides({ kappaP: 'x' }, lab.params)).toThrow('params.kappaP');
    expect(() => parseParamOverrides({ gamma: { owner: 1 } }, lab.params)).toThrow('params.gamma.owner');
    expect(() => parseParamOverrides({ ageRate: [1] }, lab.params)).toThrow('params.ageRate');
    expect(() => parseParamOverrides({ constructor: {} }, lab.params)).toThrow('params.constructor');
    expect(() => parseParamOverrides({ gamma: { toString: 1 } }, lab.params)).toThrow('params.gamma.toString');
  });
});

describe('run (CLI)', () => {
  it('runs as many quarters as the shock path has, applying quarter t at step t', () => {
    const shocks = { quarters: [{ i: 0.02 }, { i: 0.09 }, { i: 0.09 }] };
    const out = JSON.parse(run(['--pack', 'lab', '--shocks', JSON.stringify(shocks), '--json']));
    expect(out.series).toHaveLength(4);
    const path = parseShocks(shocks, lab).path;
    const ref = simulate({ ...lab, baseShock: path[0]! }, { quarters: 3, shocks: (t) => path[t]! });
    expect(out.series[3].zones[0].price).toBeCloseTo(ref.series[3]!.zones[0]!.price, 9);
    const flat = simulate(lab, { quarters: 3 });
    expect(out.series[3].zones[0].price).not.toBeCloseTo(flat.series[3]!.zones[0]!.price, 3);
  });

  it('keeps only the fields asked for, and the zone id', () => {
    const out = JSON.parse(run(['--pack', 'lab', '--quarters', '2', '--fields', 'price,completions,households', '--json']));
    expect(Object.keys(out.series[2].zones[0]).sort()).toEqual(['completions', 'households', 'id', 'price']);
  });

  it('reports completions and formed households per zone', () => {
    const out = JSON.parse(run(['--pack', 'lab', '--quarters', '12', '--json']));
    const z = out.series[12].zones[0];
    expect(z.completions).toBeGreaterThan(0);
    expect(z.households).toBeGreaterThan(0);
    expect(out.series[0].zones[0].completions).toBe(0);
  });

  it('applies parameter overrides', () => {
    const a = JSON.parse(run(['--pack', 'lab', '--quarters', '8', '--json']));
    const b = JSON.parse(run(['--pack', 'lab', '--quarters', '8', '--params', '{"kappaP":0.2}', '--json']));
    expect(b.series[8].zones[0].price).not.toBeCloseTo(a.series[8].zones[0].price, 3);
  });

  it('rejects an unknown field, an unknown pack and a malformed quarter count', () => {
    expect(() => run(['--pack', 'lab', '--fields', 'prize', '--json'])).toThrow('prize');
    expect(() => run(['--pack', 'nope.json', '--json'])).toThrow();
    for (const p of ['toString', 'constructor', '__proto__']) expect(() => run(['--pack', p, '--json'])).toThrow(/ENOENT|no such file/);
    for (const q of ['', '0x4', '1e1', '-1', '2.5']) expect(() => run(['--pack', 'lab', '--quarters', q, '--json'])).toThrow('--quarters');
  });

  it('the 2008 pack calibrates once credit is as loose as it was then (spec F3, B3)', () => {
    // With the 2008 term (27 years) and today's payment cap (35 %), 7 provinces cannot reach their buyers; a cap of
    // 55 % closes all 52. The cap is a free parameter of the fit, not data.
    const es08 = parsePack(JSON.parse(readFileSync(new URL('../packs/es-2008.json', import.meta.url), 'utf8')));
    expect(es08.baseShock.years).toBe(27);
    const capped = (dsti?: number) => {
      const pack = { ...es08, baseShock: { ...es08.baseShock, ...(dsti ? { dsti } : {}) } };
      return calibrate(pack, basePolicy(pack)).report;
    };
    const tight = capped();
    expect(new Set(tight.unfit.filter((u) => u.reason !== 'slow').map((u) => u.zone))).toEqual(
      new Set(['bizkaia', 'malaga', 'gipuzkoa', 'araba', 'pontevedra', 'cadiz', 'huelva']),
    );
    const loose = capped(0.55);
    expect(loose.unfit.filter((u) => u.reason !== 'slow')).toEqual([]);
    expect(loose.worst).toBeLessThan(0.01);
  }, 30_000);

  it('runs the 2008 pack through the 2008-2025 path within the invariants', () => {
    const out = JSON.parse(run(['--pack', 'packs/es-2008.json', '--shocks', 'packs/es-shocks-2008.json', '--fields', 'price', '--json']));
    expect(out.pack).toBe('es-2008');
    expect(out.series).toHaveLength(73);
    expect(out.series[72].zones).toHaveLength(52);
  }, 20_000);

  it('calibrates the start to the first quarter of the shock path, so a run starts at rest', () => {
    // At rest means the pack's own drift, not a jump: a dearer, tighter first quarter used to cut prices 2-5 %.
    const drift = (argv: string[]) => {
      const out = JSON.parse(run(['--pack', 'lab', '--quarters', '1', '--fields', 'price', '--json', ...argv]));
      return out.series[1].zones.map((z: { price: number }, k: number) => z.price / out.series[0].zones[k].price - 1);
    };
    const flat = drift([]);
    const shocked = drift(['--shocks', JSON.stringify({ quarters: [{ i: lab.baseShock.i + 0.03, dsti: 0.3 }, {}] })]);
    shocked.forEach((d: number, k: number) => expect(Math.abs(d - flat[k])).toBeLessThan(1e-3));
  });

  it('says where the shock path starts', () => {
    const out = JSON.parse(run(['--pack', 'lab', '--shocks', '{"start":"2008Q1","quarters":[{}]}', '--json']));
    expect(out.start).toBe('2008Q1');
    expect(out.pack).toBe(lab.id);
    expect(n).toBeGreaterThan(0);
  });
});
