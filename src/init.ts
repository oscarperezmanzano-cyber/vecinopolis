// Builds the t0 world from a pack and fits the constants that make the observed state the baseline.
import { attractiveness, landlordWeights, landlordYields } from './econ';
import { clamp, sum } from './math';
import { step } from './step';
import { LANDLORD_USES, N_A, N_C, N_Q, TENURES, T, ca, cq, type Pack, type Policy, type WorldState, type ZoneInit, type ZoneState } from './types';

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
    D: { ...zi.D },
    pipe: new Array(p.L).fill(p.starts0 * stock),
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
  }
  if (pack.dist.length !== pack.zones.length) err.push('dist must be zones x zones');
  return err;
}

/**
 * t0 world calibrated so that, with the base policy and shock, landlords keep the observed mix of
 * uses, zones keep their share of movers, and prices start flat.
 */
export function initWorld(pack: Pack, pol: Policy = basePolicy(pack)): WorldState {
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

  calibrateTenure(w, pack, pol);
  const dry = step(w, pack, pol, pack.baseShock, { dryRun: true });
  w.zones.forEach((z, zi) => (z.calib.thetaStar = { ...dry.stats[zi]!.theta }));
  return w;
}

/**
 * Tenure constants such that, at t0, each market receives as many searchers as it loses occupants per
 * quarter (stationary turnover). Fixed-point iteration on log(target/actual), BLP-style.
 */
function calibrateTenure(w: WorldState, pack: Pack, pol: Policy, iters = 60): void {
  const p = pack.params;
  const targets = w.zones.map((z) => {
    const occ = (k: number) => sum(z.H.map((h) => h[k]!));
    const old = (k: number) => sum(z.H.filter((_, c) => ca(c) === N_A - 1).map((h) => h[k]!));
    return {
      rent: p.hR * occ(T.rent) + p.dissolution * old(T.rent),
      temp: p.hT * occ(T.temp) + p.dissolution * old(T.temp),
      own: p.hO * occ(T.own) + p.dissolution * old(T.own),
      soc: Math.max(z.D.soc - occ(T.soc), 0) + p.dissolution * old(T.soc),
    };
  });
  const keys = [['rent', T.rent], ['temp', T.temp], ['own', T.own], ['soc', T.soc]] as const;
  for (let it = 0; it < iters; it++) {
    const dry = step(w, pack, pol, pack.baseShock, { dryRun: true });
    let worst = 0;
    w.zones.forEach((z, zi) => {
      for (const [m, k] of keys) {
        const actual = Math.max(dry.stats[zi]!.seekers[m], 1e-9);
        const target = Math.max(targets[zi]![m], 1e-9);
        const d = Math.log(target / actual);
        worst = Math.max(worst, Math.abs(d));
        z.calib.ascTenure[k] = clamp(z.calib.ascTenure[k]! + 0.9 * d, -30, 30);
      }
    });
    if (worst < 1e-4) break;
  }
}
