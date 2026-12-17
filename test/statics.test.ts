// Comparative statics (spec 12): the SIGN of each effect is a property of the model, whatever the parameters.
import { describe, expect, it } from 'vitest';
import { lab } from '../packs/lab';
import type { ZoneIndicators } from '../src/indicators';
import { simulate } from '../src/simulate';
import type { Policy, Shock } from '../src/types';

const Q = 20;
const CAP = 0; // Capital zone index
const at = (policy: Partial<Policy>, shocks?: (t: number, b: Shock) => Shock): ZoneIndicators =>
  simulate(lab, { quarters: Q, policy, shocks }).series[Q]!.zones[CAP]!;
const base = at({});

describe('comparative statics (Capital, 5 years)', () => {
  it('a binding rent cap shrinks long rental and grows seasonal letting', () => {
    // The seasonal price itself is NOT sign-tested: spillover demand pushes it up, flats switching to
    // seasonal (2.5 slots each) push it down. Which wins is a calibration question (spec 6.6).
    const r = at({ rentCap: [1100, null, null] });
    expect(r.rent).toBe(1100);
    expect(r.rentShadow).toBeGreaterThan(1100);
    expect(r.stockRent).toBeLessThan(base.stockRent);
    expect(r.stockTemp).toBeGreaterThan(base.stockTemp);
  });

  it('a tourist-flat quota returns flats to long rental and lowers rent', () => {
    const r = at({ strQuota: [10_000, null, null] });
    expect(r.stockStr).toBeLessThanOrEqual(10_000 + 1e-6); // the quota binds at once on free units
    expect(r.stockRent).toBeGreaterThan(base.stockRent);
    expect(r.rentShadow).toBeLessThan(base.rentShadow);
  });

  it('more elastic supply lowers prices', () => {
    const r = at({ epsMultiplier: 2.5 });
    expect(r.price).toBeLessThan(base.price);
    expect(r.stock).toBeGreaterThan(base.stock);
  });

  it('releasing land and permits adds dwellings and lowers rents', () => {
    const r = at({ startsMultiplier: 2.5, licenceLag: 6 });
    expect(r.stock).toBeGreaterThan(base.stock);
    expect(r.rentShadow).toBeLessThan(base.rentShadow);
  });

  it('a demand-side rent subsidy raises the market rent', () => {
    expect(at({ bono: 250 }).rentShadow).toBeGreaterThan(base.rentShadow);
  });

  it('a vacancy surcharge reduces empty dwellings', () => {
    expect(at({ vacancySurcharge: 1.5 }).stockVacant).toBeLessThan(base.stockVacant);
  });

  it('stronger immigration raises rents', () => {
    expect(at({}, (_t, b) => ({ ...b, intl: b.intl * 4 })).rentShadow).toBeGreaterThan(base.rentShadow);
  });

  it('net emigration leaves from the search: fewer households, lower rents (Spain 2010-2015)', () => {
    const out = (_t: number, b: Shock) => ({ ...b, intl: -b.intl });
    const r = simulate(lab, { quarters: 16, shocks: out });
    const pop = (s: typeof r.series[number]) => s.zones.reduce((a, z) => a + z.households, 0);
    expect(pop(r.series[16]!)).toBeLessThan(pop(simulate(lab, { quarters: 16 }).series[16]!));
    expect(at({}, out).rentShadow).toBeLessThan(base.rentShadow);
    expect(r.violations).toEqual([]);
  });

  it('building public housing grows the social stock and lowers homelessness', () => {
    const r = at({ socBuild: [800, 0, 0] });
    expect(r.stock).toBeGreaterThan(base.stock);
    expect(r.homeless).toBeLessThan(base.homeless);
  });

  it('banning seasonal letting empties it and moves flats to long rental', () => {
    const r = at({ legalT: 0 });
    expect(r.stockTemp).toBeLessThan(base.stockTemp * 0.1);
    expect(r.stockRent).toBeGreaterThan(base.stockRent);
  });

  it('higher mortgage rates lower sale prices', () => {
    expect(at({}, (_t, b) => ({ ...b, i: 0.06 })).price).toBeLessThan(base.price);
  });

  it('looser credit (higher payment cap, longer term) makes more owners', () => {
    const owners = (sh: Partial<Shock>) => {
      const r = simulate(lab, { quarters: 12, shocks: () => ({ ...lab.baseShock, ...sh }) });
      return r.series.at(-1)!.zones.reduce((a, z) => a + z.stockOwn, 0);
    };
    const base = owners({});
    expect(owners({ dsti: 0.5 })).toBeGreaterThan(base);
    expect(owners({ years: 35 })).toBeGreaterThan(base);
    expect(owners({ ltv: 0.95, dsti: 0.6 })).not.toBe(base);
  });
});
