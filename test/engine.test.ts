import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { lab } from '../packs/lab';
import { basePolicy, initWorld, validatePack } from '../src/init';
import { checkInvariants } from '../src/invariants';
import { simulate } from '../src/simulate';
import { step } from '../src/step';
import type { Policy } from '../src/types';

const policyArb: fc.Arbitrary<Partial<Policy>> = fc.record({
  rentCap: fc.tuple(fc.option(fc.integer({ min: 500, max: 1600 })), fc.option(fc.integer({ min: 400, max: 1100 })), fc.option(fc.integer({ min: 250, max: 700 }))),
  legalT: fc.constantFrom(0, 0.5, 1),
  strQuota: fc.tuple(fc.option(fc.integer({ min: 0, max: 30_000 })), fc.option(fc.integer({ min: 0, max: 6_000 })), fc.option(fc.integer({ min: 0, max: 10_000 }))),
  vacancySurcharge: fc.double({ min: 0, max: 1.5, noNaN: true }),
  bono: fc.integer({ min: 0, max: 400 }),
  socBuild: fc.tuple(fc.integer({ min: 0, max: 2000 }), fc.integer({ min: 0, max: 1000 }), fc.integer({ min: 0, max: 300 })),
  licenceLag: fc.option(fc.integer({ min: 4, max: 20 })),
  epsMultiplier: fc.double({ min: 0.2, max: 3, noNaN: true }),
  startsMultiplier: fc.double({ min: 0.3, max: 3, noNaN: true }),
  recoveryMonths: fc.integer({ min: 1, max: 30 }),
});

describe('engine invariants', () => {
  it('baseline runs 10 years without violating I1-I5', () => {
    expect(() => simulate(lab, { quarters: 40 })).not.toThrow();
  });

  it('any lever combination and shock path keeps I1-I5', () => {
    fc.assert(
      fc.property(
        policyArb,
        fc.double({ min: -0.01, max: 0.015, noNaN: true }),
        fc.double({ min: 0, max: 0.08, noNaN: true }),
        fc.integer({ min: -15_000, max: 15_000 }), // net emigration too (Spain 2010-2015)
        fc.double({ min: 0.7, max: 1.5, noNaN: true }),
        fc.record({ loans: fc.double({ min: 0, max: 1, noNaN: true }), priceDown: fc.double({ min: 0, max: 1, noNaN: true }), startsTheta: fc.double({ min: 0, max: 3, noNaN: true }), expGain: fc.double({ min: 0, max: 1, noNaN: true }), forcedShare: fc.double({ min: 0, max: 1, noNaN: true }), anchor: fc.double({ min: 0, max: 0.5, noNaN: true }), overvalued: fc.double({ min: 0, max: 1, noNaN: true }), homes: fc.double({ min: 0, max: 1e6, noNaN: true }) }),
        (policy, gY, i, intl, cc, { loans, priceDown, startsTheta, expGain, forcedShare, anchor, overvalued, homes }) => {
          const pack = { ...lab, params: { ...lab.params, priceDown, startsTheta, expGain, forcedShare, anchor, overvalued } };
          const res = simulate(pack, { quarters: 24, policy, shocks: (_t, b) => ({ ...b, gY, i, intl, cc, loans, forced: lab.zones.map(() => homes) }) });
          return res.violations.length === 0;
        },
      ),
      { numRuns: 40 },
    );
  }, 60_000);

  it('a pack can start with its own construction pipeline (the boom still under way in 2008)', () => {
    const z0 = { ...lab.zones[0]!, pipe0: [1000, 2000, 3000] };
    const pack = { ...lab, zones: [z0, ...lab.zones.slice(1)] };
    const r = simulate(pack, { quarters: 3 });
    expect(r.series.slice(1).map((s) => s.zones[0]!.completions)).toEqual([1000, 2000, 3000]);
  });

  it('refuses an initial pipeline longer than the lag or larger than a plausible quarter', () => {
    const withPipe = (pipe0: number[]) => ({ ...lab, zones: [{ ...lab.zones[0]!, pipe0 }, ...lab.zones.slice(1)] });
    expect(validatePack(withPipe(new Array(lab.params.L).fill(10)))).toEqual([]);
    expect(validatePack(withPipe(new Array(lab.params.L + 1).fill(10))).join()).toMatch(/pipe0/);
    expect(validatePack(withPipe([1e12])).join()).toMatch(/pipe0/);
  });

  it('refuses price and starts parameters outside their meaning', () => {
    const withParams = (o: Partial<typeof lab.params>) => validatePack({ ...lab, params: { ...lab.params, ...o } }).join();
    expect(withParams({ priceDown: 0, startsTheta: 3 })).toBe('');
    for (const bad of [{ priceDown: -0.1 }, { priceDown: 1.1 }]) expect(withParams(bad)).toMatch(/priceDown/);
    for (const k of ['anchor', 'overvalued', 'anchorRate', 'anchorStock']) for (const v of [-0.1, 21]) expect(withParams({ [k]: v })).toMatch(new RegExp(k));
    for (const k of ['expGain', 'forcedShare']) for (const v of [-0.1, 1.1]) expect(withParams({ [k]: v })).toMatch(new RegExp(k));
    for (const bad of [{ startsTheta: -1 }, { startsTheta: 3.1 }]) expect(withParams(bad)).toMatch(/startsTheta/);
  });

  it('a market with almost nothing for sale does not build without limit', () => {
    const pol = basePolicy(lab);
    const started = (startsTheta: number, scale: number) => {
      const w = initWorld(lab, pol);
      for (const z of w.zones) z.calib.thetaStar.own *= scale;
      return step(w, { ...lab, params: { ...lab.params, startsTheta } }, pol, lab.baseShock).state.zones[0]!.pipe.at(-1)!;
    };
    expect(started(2, 1e-4) / started(0, 1e-4)).toBeCloseTo(9, 6); // speed capped at 3
    expect(started(1, 1e6) / started(0, 1e6)).toBeCloseTo(0.01, 8); // and floored at 0.01
  });

  it('a repossession moves the household in with others and its home to the empty stock, under 65 only', () => {
    const pol = basePolicy(lab);
    const w = initWorld(lab, pol);
    const run = (forcedShare: number) =>
      step(w, { ...lab, params: { ...lab.params, forcedShare, sigma: 0, reallocShare: 0 } }, pol, { ...lab.baseShock, forced: lab.zones.map(() => 1000) }, { dryRun: true }).state.zones[0]!;
    const owners = (z: ReturnType<typeof run>, senior: boolean) =>
      z.H.reduce((a, h, c) => a + (Math.floor(c % 4) === 3 === senior ? h[0]! : 0), 0);
    const none = run(0), half = run(0.5);
    expect(half.D.ownocc).toBeLessThan(none.D.ownocc - 400);
    const seniorShare = Math.abs(owners(half, true) - owners(none, true));
    expect(seniorShare).toBeLessThan(25); // seniors move only through the market, which is a little looser
  });

  it('natural growth is a share of the households that live on their own, and formation is never negative', () => {
    const pol = basePolicy(lab);
    const w = initWorld(lab, pol);
    const housed = w.zones.reduce((a, z) => a + z.H.reduce((s, h) => s + h.slice(0, 4).reduce((x, y) => x + y, 0), 0), 0);
    const all = w.zones.reduce((a, z) => a + z.H.flat().reduce((x, y) => x + y, 0), 0);
    expect(housed / all).toBeLessThan(0.97); // otherwise this test could not tell the two bases apart
    const led = step(w, lab, pol, { ...lab.baseShock, natural: 0.01 }).ledger;
    expect((led.formed - led.dissolved) / (0.01 * housed)).toBeCloseTo(1, 1.5);
    expect(step(w, lab, pol, { ...lab.baseShock, natural: -0.05 }).ledger.formed).toBe(0);
  });

  it('net arrivals given as data decide where people go: no internal moves, and the sum is the foreign balance', () => {
    const pol = basePolicy(lab);
    const w = initWorld(lab, pol);
    const people = (x: typeof w) => x.zones.map((z) => z.homeless + z.H.flat().reduce((a, b) => a + b, 0));
    const quiet = { ...lab.baseShock, natural: 0, intl: 12345 };
    const still = step(w, lab, pol, { ...quiet, arrivals: lab.zones.map(() => 0) });
    const moved = step(w, lab, pol, { ...quiet, arrivals: [500, -300, 100] });
    const [a, b] = [people(still.state), people(moved.state)];
    expect(b[0]! - a[0]!).toBeCloseTo(500, 6);
    expect(b[1]! - a[1]!).toBeCloseTo(-300, 6);
    expect(b[2]! - a[2]!).toBeCloseTo(100, 6);
    expect(moved.ledger.intl).toBeCloseTo(300, 6); // `intl` is not added on top
    expect(checkInvariants(w, moved.state, moved.ledger, lab)).toEqual([]);
    // A zone cannot lose more than the households that are searching.
    const drained = step(w, lab, pol, { ...quiet, arrivals: [-1e9, 0, 0] });
    expect(checkInvariants(w, drained.state, drained.ledger, lab)).toEqual([]);
    expect(drained.ledger.intl).toBeGreaterThan(-people(w)[0]!);
  });

  it('with the count of households in the path, the count ends in a home while there are homes', () => {
    const housed = (w: ReturnType<typeof initWorld>) => w.zones.map((z) => z.H.reduce((s, h) => s + h.slice(0, 4).reduce((x, y) => x + y, 0), 0));
    const sh = { ...lab.baseShock, natural: 0.001, arrivals: [300, -100, 0] };
    const start = housed(initWorld({ ...lab, baseShock: sh }));
    const count = start.map((h, k) => Array.from({ length: 24 }).reduce((x: number) => x * 1.001 + sh.arrivals[k]!, h));
    const run = (pack: typeof lab) => simulate(pack, { quarters: 24, shocks: () => sh });
    const empty = { ...lab, baseShock: sh, zones: lab.zones.map((z) => ({ ...z, D: { ...z.D, vacant: 3 * z.D.vacant } })) };
    housed(run(empty).final).forEach((h, k) => expect(h / count[k]!).toBeCloseTo(1, 1.8)); // within 0.8 %
    // Where the homes run out the count cannot be met, and who is left out is still looking when they appear.
    const jam = { ...sh, arrivals: [20_000, 0, 0] };
    const short = simulate(lab, { quarters: 24, shocks: () => jam }).final.zones[0]!;
    expect(short.due!).toBeGreaterThan(1.02 * housed({ zones: [short] } as never)[0]!);
    const relief = simulate(lab, { quarters: 48, shocks: (t) => (t < 24 ? jam : { ...sh, natural: 0, arrivals: [0, 0, 0] }), policy: { socBuild: [5_000, 0, 0] } }).final.zones[0]!;
    expect(relief.due! - housed({ zones: [relief] } as never)[0]!).toBeLessThan(0.6 * (short.due! - housed({ zones: [short] } as never)[0]!));
  });

  it('rents above those of t0 mean fewer households and more in the street, only if the pack says so', () => {
    const sh = { ...lab.baseShock, natural: 0.002, arrivals: [0, 0, 0] };
    const housed = (w: ReturnType<typeof initWorld>) => w.zones[0]!.H.reduce((s, h) => s + h.slice(0, 4).reduce((x, y) => x + y, 0), 0);
    const run = (params: Partial<typeof lab.params>, dear: number) => {
      const pack = { ...lab, baseShock: sh, params: { ...lab.params, ...params } };
      let w = initWorld(pack);
      w.zones[0]!.R *= dear;
      const before = w;
      const s = step(w, pack, basePolicy(pack), sh);
      expect(checkInvariants(before, s.state, s.ledger, pack)).toEqual([]);
      w = s.state;
      return w;
    };
    const on = { formRent: 0.2, homelessRent: 1 };
    // At the rents of t0 the response changes nothing in the households, and as many fall to the street as leave it.
    expect(housed(run(on, 1)) / housed(run({ homelessRent: 1 }, 1))).toBeCloseTo(1, 6);
    expect(run(on, 1).zones[0]!.homeless / lab.zones[0]!.homeless).toBeGreaterThan(0.95);
    // 50 % dearer: the households there would be are 0.2 log points x ln 1.5 fewer. They go through the searches, so in one
    // quarter those without a contract ending stay.
    expect(housed(run(on, 1.5))).toBeLessThan(housed(run({ homelessRent: 1 }, 1.5)) - 1000);
    expect(run(on, 1.5).zones[0]!.homeless).toBeGreaterThan(1.05 * run(on, 1).zones[0]!.homeless);
    expect(housed(run({}, 1.5)) / housed(run({}, 1))).toBeGreaterThan(0.98); // some go for seasonal lets and wait
  });

  it('is deterministic', () => {
    const policy: Partial<Policy> = { rentCap: [1100, null, null], bono: 250 };
    const a = JSON.stringify(simulate(lab, { quarters: 20, policy }).series);
    const b = JSON.stringify(simulate(lab, { quarters: 20, policy }).series);
    expect(a).toBe(b);
  });

  it('runs 10 years of 3 zones in well under a frame budget per quarter', () => {
    const t0 = performance.now();
    simulate(lab, { quarters: 40 });
    expect(performance.now() - t0).toBeLessThan(1000);
  });
});

describe('sequential search', () => {
  it('people who find no long rental spill over into seasonal letting', () => {
    const pol = basePolicy(lab);
    const w = initWorld(lab, pol);
    // Same world, but the long-rental market barely matches (e.g. landlords demand guarantees nobody has).
    const frictional = { ...lab, params: { ...lab.params, mu: { ...lab.params.mu, rent: 0.05 } } };
    const plenty = step(w, lab, pol, lab.baseShock, { dryRun: true }).stats[0]!;
    const tight = step(w, frictional, pol, lab.baseShock, { dryRun: true }).stats[0]!;
    expect(tight.matches.rent).toBeLessThan(plenty.matches.rent);
    expect(tight.seekers.temp).toBeGreaterThan(plenty.seekers.temp * 1.05);
  });
});
