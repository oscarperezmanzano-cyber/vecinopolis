// Builds the t0 world from a pack and fits the constants that make the observed state the baseline.
import { attractiveness, landlordWeights, landlordYields, youngBurden } from './econ';
import { clamp, sum } from './math';
import { homesPerHousehold, housedIn, step } from './step';
import { LANDLORD_USES, N_A, N_C, N_Q, TENURES, T, ca, cq, type Pack, type Policy, type Shock, type WorldState, type ZoneInit, type ZoneState } from './types';

export function basePolicy(pack: Pack): Policy {
  const n = pack.zones.length;
  return {
    rentCap: new Array(n).fill(null),
    legalT: 1,
    strQuota: new Array(n).fill(null),
    vacancySurcharge: 0,
    bono: 0,
    socBuild: new Array(n).fill(0),
    licenceLag: null,
    epsMultiplier: 1,
    startsMultiplier: 1,
    recoveryMonths: 12,
  };
}

/** Spread a total over cohorts with relative weights by age band and quintile. */
function spread(total: number, prof: { age: number[]; q: number[] }): number[] {
  const w = Array.from({ length: N_C }, (_, c) => (prof.q[cq(c)] ?? 0) * (prof.age[ca(c)] ?? 0));
  const s = sum(w);
  return w.map((x) => (s > 0 ? (total * x) / s : 0));
}

function buildZone(zi: ZoneInit, pack: Pack): ZoneState {
  const p = pack.params;
  const totals = [zi.D.ownocc, zi.occupied.rent, zi.occupied.temp, zi.occupied.soc, zi.nohh];
  const byTenure = TENURES.map((k, i) => spread(totals[i]!, pack.profiles.tenure[k]));
  const H = Array.from({ length: N_C }, (_, c) => TENURES.map((_, i) => byTenure[i]![c]!));
  const Y = Array.from({ length: N_C }, (_, c) => (zi.incomeByQ[cq(c)] ?? 0) * (zi.incomeAge[ca(c)] ?? 0));
  const sv = pack.profiles.savingsYears;
  const S = Y.map((y, c) => y * 12 * (sv.age[ca(c)] ?? 0) * (sv.q[cq(c)] ?? 0));
  const stock = sum(Object.values(zi.D));
  return {
    id: zi.id,
    H,
    homeless: zi.homeless,
    due: null,
    damp: { R: { last: 0, share: 1 }, RT: { last: 0, share: 1 } },
    D: { ...zi.D },
    // The pack's own pipeline if it has one (padded with steady-state starts, cut at L), else steady state.
    pipe: Array.from({ length: p.L }, (_, k) => zi.pipe0?.[k] ?? (zi.starts0 ?? p.starts0) * stock),
    socPipe: new Array(p.Ls).fill(0),
    R: zi.R,
    RT: zi.RT,
    P: zi.P,
    Eg: zi.Eg,
    Y,
    S,
    calib: {
      ascLandlord: { rent: 0, temp: 0, str: 0, vacant: 0 },
      ascTenure: [0, 0, 0, 0, 0],
      ascZone: 0,
      thetaStar: { rent: 1, temp: 1, own: 1 },
      Pref: zi.P,
      Yref: Y[0]!,
      iref: pack.baseShock.i,
      burdenRef: 1, // set by calibrate
      homelessRef: zi.homeless,
      homesRef: 1, // set by calibrate
    },
  };
}

export function validatePack(pack: Pack): string[] {
  const err: string[] = [];
  const s = sum(pack.intlProfile);
  if (pack.intlProfile.length !== N_C || Math.abs(s - 1) > 1e-9) err.push('intlProfile must have 20 shares summing to 1');
  for (const z of pack.zones) {
    if (z.occupied.rent > z.D.rent) err.push(`${z.id}: occupied rent exceeds rent stock`);
    if (z.occupied.temp > pack.params.rho * z.D.temp) err.push(`${z.id}: occupied seasonal slots exceed capacity`);
    if (z.occupied.soc > z.D.soc) err.push(`${z.id}: occupied social exceeds social stock`);
    if (z.incomeByQ.length !== N_Q || z.incomeAge.length !== N_A) err.push(`${z.id}: income profile shape`);
    if (z.pipe0) {
      // init keeps the first L quarters: a longer pipeline would be dropped without a word
      if (z.pipe0.length > pack.params.L) err.push(`${z.id}: pipe0 has ${z.pipe0.length} quarters, more than the lag L = ${pack.params.L}`);
      // 5 % of the stock finishing in one quarter is beyond any boom on record (Spain 2006: about 0.5 %)
      const cap = 0.05 * sum(Object.values(z.D));
      if (z.pipe0.some((x) => x > cap)) err.push(`${z.id}: pipe0 above 5 % of the stock in a quarter`);
    }
  }
  if (pack.dist.length !== pack.zones.length) err.push('dist must be zones x zones');
  const r = pack.params.rhoYS;
  if (!(typeof r === 'number' && r >= 0 && r <= 0.95)) err.push(`params.rhoYS ${r} outside [0, 0.95]`);
  const { priceDown, startsTheta } = pack.params;
  if (!(priceDown >= 0 && priceDown <= 1)) err.push(`params.priceDown ${priceDown} outside [0, 1]`);
  if (!(startsTheta >= 0 && startsTheta <= 3)) err.push(`params.startsTheta ${startsTheta} outside [0, 3]`);
  for (const k of ['expGain', 'forcedShare', 'anchor', 'overvalued'] as const) {
    const v = pack.params[k];
    if (!(v >= 0 && v <= 1)) err.push(`params.${k} ${v} outside [0, 1]`);
  }
  for (const k of ['anchorRate', 'anchorStock', 'formRent', 'homelessRent'] as const) {
    const v = pack.params[k];
    if (!(v >= 0 && v <= 20)) err.push(`params.${k} ${v} outside [0, 20]`);
  }
  return err;
}

/** A market of a zone whose tenure constant could not bring demand to its target. */
export interface UnfitMarket {
  zone: string;
  market: 'rent' | 'temp' | 'own';
  /** log(target / demand) after the last iteration. */
  logErr: number;
  target: number;
  demand: number;
  /** Own market only: demand if every household able to buy chose to. */
  ceiling: number;
  /** ceiling: the target is above what buyers can pay; bound: the constant hit its limit; slow: neither. */
  reason: 'ceiling' | 'bound' | 'slow';
}

export interface CalibrationReport {
  converged: boolean;
  iterations: number;
  worst: number;
  unfit: UnfitMarket[];
}

/**
 * t0 world calibrated so that, with the base policy and shock, landlords keep the observed mix of
 * uses, zones keep their share of movers, and prices start flat.
 */
export function initWorld(pack: Pack, pol: Policy = basePolicy(pack)): WorldState {
  return calibrate(pack, pol).world;
}

/** initWorld plus the report of what the tenure calibration could not fit. */
export function calibrate(pack: Pack, pol: Policy = basePolicy(pack)): { world: WorldState; report: CalibrationReport } {
  const errors = validatePack(pack);
  if (errors.length) throw new Error(`Invalid pack ${pack.id}: ${errors.join('; ')}`);
  const p = pack.params;
  const w: WorldState = { t: 0, zones: pack.zones.map((z) => buildZone(z, pack)), fiscal: 0 };

  w.zones.forEach((z, zi) => {
    const K = sum(LANDLORD_USES.map((u) => z.D[u]));
    const raw = landlordWeights(landlordYields(z, zi, p, pol, pack.baseShock), z, p, pol);
    LANDLORD_USES.forEach((u, i) => (z.calib.ascLandlord[u] = Math.log(Math.max(z.D[u], 1e-6) / K) - raw[i]!));
  });

  const hh = w.zones.map((z) => sum(z.H.map((h) => sum(h))));
  const tot = sum(hh);
  w.zones.forEach((z, zi) => {
    const a = Array.from({ length: N_C }, (_, c) => attractiveness(z, zi, c, p, pol));
    z.calib.ascZone = Math.log(hh[zi]! / tot) - sum(a) / N_C;
  });

  w.zones.forEach((z, zi) => (z.calib.burdenRef = youngBurden(z, zi, pol)));
  const report = calibrateTenure(w, pack, pol);
  const dry = step(w, pack, pol, pack.baseShock, { dryRun: true });
  w.zones.forEach((z, zi) => {
    z.calib.thetaStar = { ...dry.stats[zi]!.theta };
    z.calib.homesRef = homesPerHousehold(dry.state.zones[zi]!); // after the moves of the first quarter, as prices() sees it
  });
  return { world: w, report };
}

/** Net households a zone gains in the quarter of t0 when the base shock carries the count (`natural`), else 0. `all`: the
 * households of every zone, to share the foreign balance when there is no `arrivals`. */
function growthAtStart(z: ZoneState, zi: number, sh: Shock, all: number): number {
  if (sh.natural === undefined) return 0;
  const housed = housedIn(z);
  return sh.natural * housed + (sh.arrivals ? sh.arrivals[zi]! : (sh.intl * housed) / all);
}

/**
 * Tenure constants such that, at t0, each market receives as many searchers as it loses occupants per
 * quarter (stationary turnover). Fixed-point iteration on log(target/actual), BLP-style.
 */
const ASC_BOUND = 30;
const CALIB_TOL = 1e-4;

function calibrateTenure(w: WorldState, pack: Pack, pol: Policy, iters = 60): CalibrationReport {
  const p = pack.params;
  const all = sum(w.zones.map(housedIn));
  const targets = w.zones.map((z, zi) => {
    const occ = (k: number) => sum(z.H.map((h) => h[k]!));
    const old = (k: number) => sum(z.H.filter((_, c) => ca(c) === N_A - 1).map((h) => h[k]!));
    // Households the zone was gaining at t0: they find a home too, in the mix of tenures of those already there.
    const market = occ(T.rent) + occ(T.temp) + occ(T.own);
    const grow = market > 0 ? growthAtStart(z, zi, pack.baseShock, all) / market : 0;
    const target = (k: number, leave: number) => {
      const out = leave * occ(k) + p.dissolution * old(k);
      return Math.max(out + grow * occ(k), 0.2 * out); // a shrinking zone still replaces some of those who leave
    };
    return { rent: target(T.rent, p.hR), temp: target(T.temp, p.hT), own: target(T.own, p.hO) };
  });
  const keys = [['rent', T.rent], ['temp', T.temp], ['own', T.own]] as const;
  const counted = pack.baseShock.natural !== undefined;
  const scales = w.zones.map(() => 1);
  const aims = targets.map((t) => ({ ...t }));
  let worst = 0;
  let it = 0;
  let last: ReturnType<typeof step>['stats'] = [];
  for (; it < iters; it++) {
    const dry = step(w, pack, pol, pack.baseShock, { dryRun: true });
    last = dry.stats;
    worst = 0;
    w.zones.forEach((z, zi) => {
      // With the count in the path nobody stays put by choice, so the number of searches is given: the constants only
      // split it between the markets.
      const t = { ...targets[zi]! };
      const ceiling = 0.95 * dry.stats[zi]!.ownCeiling;
      if (counted && t.own > ceiling) { // more growth than those able to buy: the rest of the new households rent
        t.rent += t.own - ceiling;
        t.own = ceiling;
      }
      aims[zi] = t;
      const scale = counted ? sum(keys.map(([m]) => dry.stats[zi]!.seekers[m])) / sum(keys.map(([m]) => t[m])) : 1;
      scales[zi] = scale;
      for (const [m, k] of keys) {
        const actual = Math.max(dry.stats[zi]!.seekers[m], 1e-9);
        const target = Math.max(t[m] * scale, 1e-9);
        const d = Math.log(target / actual);
        worst = Math.max(worst, Math.abs(d));
        z.calib.ascTenure[k] = clamp(z.calib.ascTenure[k]! + 0.9 * d, -ASC_BOUND, ASC_BOUND);
      }
    });
    if (worst < CALIB_TOL) break;
  }
  // The errors measured on the last iteration, before its update: the state the report describes is one step
  // behind the constants, which is the same lag the loop itself tolerates.
  const unfit: UnfitMarket[] = [];
  w.zones.forEach((z, zi) => {
    const st = last[zi];
    if (!st) return;
    for (const [m, k] of keys) {
      const demand = st.seekers[m];
      const target = aims[zi]![m] * scales[zi]!;
      const logErr = Math.log(Math.max(target, 1e-9) / Math.max(demand, 1e-9));
      if (Math.abs(logErr) < CALIB_TOL) continue;
      const ceiling = m === 'own' ? st.ownCeiling : Infinity;
      const reason = m === 'own' && target >= 0.999 * ceiling ? 'ceiling'
        : Math.abs(z.calib.ascTenure[k]!) >= ASC_BOUND ? 'bound' : 'slow';
      unfit.push({ zone: z.id, market: m, logErr, target, demand, ceiling, reason });
    }
  });
  unfit.sort((a, b) => Math.abs(b.logErr) - Math.abs(a.logErr));
  return { converged: worst < CALIB_TOL, iterations: Math.min(it + 1, iters), worst, unfit };
}
