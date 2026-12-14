// The t0 calibration says which zones it could not fit, and why, instead of stopping silently at its iteration cap.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { lab } from '../packs/lab';
import { basePolicy, calibrate } from '../src/init';
import { parsePack } from '../src/packio';

const es = parsePack(JSON.parse(readFileSync(new URL('../packs/es.json', import.meta.url), 'utf8')));

describe('calibration report', () => {
  it('the lab pack fits everywhere: what is left is slow convergence, not a wall', () => {
    // Measured 2026-12-14: 60 iterations leave 2e-4 (log) against a tolerance of 1e-4, with no market capped.
    const { report } = calibrate(lab, basePolicy(lab));
    expect(report.worst).toBeLessThan(1e-3);
    expect(report.unfit.every((u) => u.reason === 'slow')).toBe(true);
  });

  it('names the zones whose own market is capped by affordability, with the gap', () => {
    const { report } = calibrate(es, basePolicy(es));
    const malaga = report.unfit.find((u) => u.zone === 'malaga' && u.market === 'own');
    expect(malaga).toBeDefined();
    expect(malaga!.reason).toBe('ceiling');
    expect(malaga!.target).toBeGreaterThan(malaga!.ceiling); // the target is above what buyers can pay
    expect(report.converged).toBe(false);
  });
});
