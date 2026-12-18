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

  // Structure added for the 2008-2025 backtest (spec F3, B3c). Every piece is off by default.
  const bust = (params: Partial<typeof lab.params>, sh: Partial<Shock> = { i: lab.baseShock.i + 0.03 }) =>
    simulate({ ...lab, params: { ...lab.params, ...params } }, { quarters: 12, shocks: () => ({ ...lab.baseShock, ...sh }) }).series;

  it('sellers who resist losses slow the fall of prices, not their rise', () => {
    const price = (s: ReturnType<typeof bust>) => s.at(-1)!.zones[0]!.price;
    const p0 = bust({})[0]!.zones[0]!.price;
    expect(price(bust({}))).toBeLessThan(0.95 * p0); // the bust bites
    expect(price(bust({ priceDown: 0.3 }))).toBeGreaterThan(price(bust({})));
    const boom = { i: lab.baseShock.i - 0.02 };
    // Until the first fall the two runs are the same: rises are not slowed.
    expect(bust({ priceDown: 0.3 }, boom)[4]!.zones[0]!.price).toBeCloseTo(bust({}, boom)[4]!.zones[0]!.price, 6);
  });

  it('slow sales cut starts beyond the price effect', () => {
    const L = lab.params.L;
    const done = (params: Partial<typeof lab.params>) =>
      simulate({ ...lab, params: { ...lab.params, ...params } }, { quarters: L + 8, shocks: () => ({ ...lab.baseShock, i: lab.baseShock.i + 0.03 }) })
        .series.slice(L + 1).reduce((a, s) => a + s.zones[0]!.completions, 0);
    expect(done({ startsTheta: 1 })).toBeLessThan(0.9 * done({}));
  });

  it('rationed loans cut sales and prices', () => {
    const flat = bust({}, {}), dry = bust({}, { loans: 0.5 });
    const sales = (s: ReturnType<typeof bust>) => s.slice(1).reduce((a, x) => a + x.zones[0]!.transactions, 0);
    expect(sales(dry)).toBeLessThan(0.9 * sales(flat));
    expect(dry.at(-1)!.zones[0]!.price).toBeLessThan(flat.at(-1)!.zones[0]!.price);
    expect(bust({}, { loans: 1 }).at(-1)).toEqual(flat.at(-1));
  });

  it('a quarter can carry the natural growth of households, net of dissolution', () => {
    const run = (sh: Partial<Shock>) =>
      simulate(lab, { quarters: 8, shocks: () => ({ ...lab.baseShock, intl: 0, ...sh }) });
    const last = (r: ReturnType<typeof run>) => r.final.zones.reduce((a, z) => a + z.homeless + z.H.flat().reduce((s, x) => s + x, 0), 0);
    const none = last(run({ natural: 0 })), some = last(run({ natural: 0.005 }));
    expect(some / none).toBeGreaterThan(1.02);
    expect(some / none).toBeLessThan(1.005 ** 8);
    expect(last(run({ natural: -0.005 }))).toBeLessThan(none);
  });

  it('buyers who expect falls wait, and buyers who expect rises hurry', () => {
    const boom = { i: lab.baseShock.i - 0.02 };
    const price = (s: ReturnType<typeof bust>) => s.at(-1)!.zones[0]!.price;
    const sales = (s: ReturnType<typeof bust>) => s.slice(1).reduce((a, x) => a + x.zones[0]!.transactions, 0);
    expect(price(bust({ expGain: 0.5 }))).toBeLessThan(0.99 * price(bust({})));
    expect(sales(bust({ expGain: 0.5 }))).toBeLessThan(sales(bust({})));
    expect(price(bust({ expGain: 0.5 }, boom))).toBeGreaterThan(1.01 * price(bust({}, boom)));
  });

  it('repossessed homes add supply and push prices down', () => {
    const forced = lab.zones.map((z) => 0.002 * z.D.ownocc);
    const none = bust({}, {}), off = bust({}, { forced }), on = bust({ forcedShare: 1 }, { forced });
    expect(off.at(-1)).toEqual(none.at(-1)); // forcedShare 0: the data alone do nothing
    expect(on.at(-1)!.zones[0]!.price).toBeLessThan(0.995 * none.at(-1)!.zones[0]!.price);
    expect(on[4]!.zones[0]!.stockOwn).toBeLessThan(none[4]!.zones[0]!.stockOwn);
  });

  it('the price closes its gap to what income and the mortgage rate support', () => {
    // Tightness and momentum off, so only the anchor moves the price.
    const alone = { kappaP: 0, omega: 0, anchor: 0.1, anchorStock: 0 };
    const logs = (over: object, shock: object) => {
      const r = bust({ ...alone, ...over }, { gY: 0, i: lab.baseShock.i, ...shock });
      return r.map((s) => Math.log(s.zones[0]!.price / r[0]!.zones[0]!.price));
    };
    const fall = logs({ overvalued: 0.3 }, {});
    expect(fall[1]).toBeCloseTo(-0.03, 3);
    expect(fall[2]).toBeCloseTo(-0.057, 3);
    expect(logs({}, {}).at(-1)).toBeCloseTo(0, 6);
    expect(logs({}, { i: lab.baseShock.i + 0.02 })[1]).toBeCloseTo(-0.1 * 4.5 * 0.02, 3);
    // With no gap at t0 the first quarter is at rest, also with the dwellings per household in the level.
    expect(logs({ anchorStock: 2.3 }, {})[1]).toBeCloseTo(0, 6);
    // More building means more dwellings per household, and a lower level, only through anchorStock.
    const built = (anchorStock: number, startsMultiplier: number) =>
      simulate({ ...lab, params: { ...lab.params, ...alone, anchorStock } }, { quarters: 40, policy: { startsMultiplier }, shocks: () => lab.baseShock }).series.at(-1)!.zones[0]!.price;
    expect(built(0, 4)).toBeCloseTo(built(0, 1), 6);
    expect(built(2, 4)).toBeLessThan(0.98 * built(2, 1));
    expect(logs({}, { gY: 0.01 })[2]).toBeCloseTo(0.1 * Math.log(1.01), 3); // the income of the quarter before
  });
});
