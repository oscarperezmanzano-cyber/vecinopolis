// The t0 calibration says which zones it could not fit, and why, instead of stopping silently at its iteration cap.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { lab } from '../packs/lab';
import { basePolicy, calibrate } from '../src/init';
import { parsePack } from '../src/packio';

const es = parsePack(JSON.parse(readFileSync(new URL('../packs/es.json', import.meta.url), 'utf8')));
let esReport: ReturnType<typeof calibrate>['report'] | undefined;
const esBase = () => (esReport ??= calibrate(es, basePolicy(es)).report);

describe('calibration report', () => {
  it('the lab pack fits everywhere: what is left is slow convergence, not a wall', () => {
    // Measured 2026-12-14: 60 iterations leave 2e-4 (log) against a tolerance of 1e-4, with no market capped.
    const { report } = calibrate(lab, basePolicy(lab));
    expect(report.worst).toBeLessThan(1e-3);
    expect(report.unfit.every((u) => u.reason === 'slow')).toBe(true);
  });

  it('names the zones whose own market is capped by affordability, with the gap', () => {
    // Before F3 block B1 (independent income and savings, regional income, unscaled savings) Malaga was capped.
    const pack = { ...es, params: { ...es.params, rhoYS: 0 }, profiles: { ...es.profiles, savingsYears: { age: [0.3, 1.2, 2.5, 3.5], q: [0.2, 0.5, 1, 1.6, 2.8] } } };
    const report = calibrate(pack, basePolicy(pack)).report;
    const malaga = report.unfit.find((u) => u.zone === 'malaga' && u.market === 'own');
    expect(malaga).toBeDefined();
    expect(malaga!.reason).toBe('ceiling');
    expect(malaga!.target).toBeGreaterThan(malaga!.ceiling); // the target is above what buyers can pay
    expect(report.converged).toBe(false);
  });

  it('the Spain pack fits every province, with one capped by what its buyers can pay', () => {
    const report = esBase();
    // Malaga is the exception: its households grow faster than those able to buy, so its target is the most they can pay
    // (init.ts) and stays 2 % short of it.
    expect(report.unfit.filter((u) => u.reason !== 'slow' && u.zone !== 'malaga')).toEqual([]);
    expect(report.worst).toBeLessThan(2e-2);
  });
});

describe('affordability with correlated income and savings', () => {
  it('more of a cohort can buy when income and savings go together', () => {
    const ceiling = (r: ReturnType<typeof calibrate>['report']) =>
      r.unfit.find((u) => u.zone === 'malaga' && u.market === 'own')?.ceiling ?? Infinity;
    const unscaled = { ...es.profiles, savingsYears: { age: [0.3, 1.2, 2.5, 3.5], q: [0.2, 0.5, 1, 1.6, 2.8] } };
    const pack = { ...es, profiles: unscaled, params: { ...es.params, rhoYS: 0.6 } };
    const base = { ...es, profiles: unscaled, params: { ...es.params, rhoYS: 0 } };
    expect(ceiling(calibrate(pack, basePolicy(pack)).report)).toBeGreaterThan(1.15 * ceiling(calibrate(base, basePolicy(base)).report));
  });
  it('rejects a correlation outside [0, 0.95]', () => {
    const pack = { ...lab, params: { ...lab.params, rhoYS: 0.99 } };
    expect(() => calibrate(pack, basePolicy(pack))).toThrow(/rhoYS/);
  });
});

describe('pack validation of rhoYS', () => {
  it('rejects a non-number that compares as one (null, a string) when parsePack is bypassed', () => {
    for (const bad of [null, '0.5'] as unknown as number[]) {
      const pack = { ...lab, params: { ...lab.params, rhoYS: bad } };
      expect(() => calibrate(pack, basePolicy(pack))).toThrow(/rhoYS/);
    }
  });
});
