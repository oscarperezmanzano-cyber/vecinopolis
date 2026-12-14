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

  it.each([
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
    const ref = simulate(lab, { quarters: 3, shocks: (t) => path[t]! });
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

  it('the 2008 pack calibrates except the documented own-market ceilings (spec F3, B2; fixed in B3)', () => {
    const es08 = parsePack(JSON.parse(readFileSync(new URL('../packs/es-2008.json', import.meta.url), 'utf8')));
    const { report } = calibrate(es08, basePolicy(es08));
    const capped = report.unfit.filter((u) => u.reason !== 'slow');
    expect(capped.every((u) => u.reason === 'ceiling' && u.market === 'own')).toBe(true);
    expect(new Set(capped.map((u) => u.zone))).toEqual(new Set(['bizkaia', 'malaga', 'gipuzkoa', 'araba', 'pontevedra', 'cadiz', 'huelva', 'alicante']));
    expect(report.worst).toBeLessThan(0.5);
  }, 20_000);

  it('runs the 2008 pack through the 2008-2025 path within the invariants', () => {
    const out = JSON.parse(run(['--pack', 'packs/es-2008.json', '--shocks', 'packs/es-shocks-2008.json', '--fields', 'price', '--json']));
    expect(out.pack).toBe('es-2008');
    expect(out.series).toHaveLength(73);
    expect(out.series[72].zones).toHaveLength(52);
  }, 20_000);

  it('says where the shock path starts', () => {
    const out = JSON.parse(run(['--pack', 'lab', '--shocks', '{"start":"2008Q1","quarters":[{}]}', '--json']));
    expect(out.start).toBe('2008Q1');
    expect(out.pack).toBe(lab.id);
    expect(n).toBeGreaterThan(0);
  });
});
