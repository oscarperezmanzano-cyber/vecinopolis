// One quarter of the simulation. Spec section 6.4. Every phase keeps invariants I1-I5.
import { attractiveness, bonoFor, landlordWeights, landlordYields, postedRent, settle, tenureOptions, tenureShares, youngBurden } from './econ';
import { clamp, match, softmax, sum, tightness } from './math';
import { LANDLORD_USES, N_A, N_C, N_Q, T, cix, cq, type Damping, type LandlordUse, type Market, type Pack, type Params, type Policy, type Shock, type WorldState, type ZoneState } from './types';

export interface Ledger {
  formed: number; dissolved: number; intl: number; completions: number; ruin: number;
}

export interface ZoneStats {
  theta: Record<Market, number>; // tightness before matching
  thetaRentShadow: number; // rent tightness evaluated at the shadow rent (differs only under a binding cap)
  matches: Record<Market | 'soc', number>;
  seekers: Record<Market | 'soc', number>;
  /** Own-market seekers if every household able to buy chose to: the ceiling of own demand. */
  ownCeiling: number;
  /** Dwellings completed this quarter, private and public (0 in a dry run). */
  completions: number;
}

export interface StepResult { state: WorldState; ledger: Ledger; stats: ZoneStats[] }

/**
 * Who sees the policy. In the game everybody sees the same one; src/contributions.ts shows it to some and not to others, to
 * tell apart the ways in which a measure acts. `households`: who forms, searches and what they choose. `landlords`: the use
 * of the free dwellings. `works`: private and public building, and what the public one costs. `money`: who pays what (taxes,
 * surcharge, subsidy); it changes no quantity, only the public account and, in indicators.ts, the rent that is paid.
 */
export const CHANNEL_IDS = ['money', 'landlords', 'households', 'works'] as const;
export type Channel = (typeof CHANNEL_IDS)[number];
export type Ports = Record<Channel, Policy>;

export interface StepOptions {
  /** Stop after matching and skip prices, construction and fiscal effects (used to calibrate t0). */
  dryRun?: boolean;
  /** A different policy for each channel; left out, all of them see `pol`. */
  ports?: Ports;
}

/** Deep copy of the world. Explicit, because structuredClone was 17 % of the run time; the object literal is typed,
 * so a new ZoneState field that is not copied here fails to compile. */
const cloneZone = (z: ZoneState): ZoneState => ({
  id: z.id,
  H: z.H.map((h) => h.slice()),
  homeless: z.homeless,
  due: z.due,
  damp: { R: { ...z.damp.R }, RT: { ...z.damp.RT } },
  D: { ...z.D },
  pipe: z.pipe.slice(),
  socPipe: z.socPipe.slice(),
  R: z.R, RT: z.RT, P: z.P, Eg: z.Eg,
  Y: z.Y.slice(),
  S: z.S.slice(),
  calib: {
    ascLandlord: { ...z.calib.ascLandlord },
    ascTenure: z.calib.ascTenure.slice(),
    ascZone: z.calib.ascZone,
    thetaStar: { ...z.calib.thetaStar },
    Pref: z.calib.Pref,
    Yref: z.calib.Yref,
    iref: z.calib.iref,
    burdenRef: z.calib.burdenRef,
    homelessRef: z.calib.homelessRef,
    homesRef: z.calib.homesRef,
  },
});
export const cloneWorld = (w: WorldState): WorldState => ({ t: w.t, zones: w.zones.map(cloneZone), fiscal: w.fiscal });

/** exp(-distCost * dist[o][d]) for a pack, computed once: the migration logit factors into attractiveness x kernel. */
const kernels = new WeakMap<Pack, { cost: number; K: Float64Array[] }>();
function distanceKernel(pack: Pack): Float64Array[] {
  const cost = pack.params.distCost;
  const hit = kernels.get(pack);
  if (hit && hit.cost === cost) return hit.K;
  const n = pack.zones.length;
  const K = Array.from({ length: n }, (_, o) => Float64Array.from({ length: n }, (_, d) => Math.exp(-cost * (pack.dist[o]?.[d] ?? 0))));
  kernels.set(pack, { cost, K });
  return K;
}

export function step(prev: WorldState, pack: Pack, pol: Policy, sh: Shock, opts: StepOptions = {}): StepResult {
  const w = cloneWorld(prev);
  const { households, landlords: owners, works, money } = opts.ports ?? { households: pol, landlords: pol, works: pol, money: pol };
  const led: Ledger = { formed: 0, dissolved: 0, intl: 0, completions: 0, ruin: 0 };

  // With `natural` the path carries a count of households (those living in a home of their own), already net of who leaves
  // the parents' home and who goes back. So nobody forms or gives up a household by choice: every search is `counted`, and
  // only who finds no home is left out. Those search again next quarter: `due` is the count, what is missing is the queue.
  const counted = w.zones.map(() => new Array<number>(N_C).fill(0));
  const queue = w.zones.map((z) => {
    if (sh.natural === undefined) {
      z.due = null;
      return 0;
    }
    const housed = housedIn(z);
    z.due ??= housed;
    return Math.max(0, z.due - housed);
  });
  w.zones.forEach((z, zi) => demography(z, pack, sh, led, counted[zi]!));
  if (sh.forced && pack.params.forcedShare > 0) w.zones.forEach((z, zi) => repossess(z, pack.params.forcedShare * sh.forced![zi]!, sh.natural === undefined ? null : counted[zi]!));
  if (sh.arrivals) w.zones.forEach((z, zi) => arrive(z, pack, sh.arrivals![zi]!, led, counted[zi]!));
  // What rents ask of every household, and what a bono takes off it: only the young get one, so only they respond to it.
  const response = (z: ZoneState, zi: number, elasticity: number) => {
    const market = youngBurden(z, zi, { ...households, bono: 0 });
    const young = sum(z.H.map((h, c) => (c % N_A === 0 ? sum(h) - h[T.nohh]! : 0))) / housedIn(z);
    return (market / z.calib.burdenRef) ** elasticity * (1 + young * ((youngBurden(z, zi, households) / market) ** elasticity - 1));
  };
  const quit = w.zones.map((z, zi) => {
    if (z.due === null || pack.params.formRent === 0) return 0;
    const r = afford(z, z.due * response(z, zi, -pack.params.formRent), counted[zi]!);
    queue[zi] = r.queue;
    return r.quit;
  });
  const seekers = w.zones.map((z, zi) => leaveForSearch(z, pack, sh.natural === undefined ? null : counted[zi]!, queue[zi]!, quit[zi]!));
  if (pack.params.homelessRent > 0) w.zones.forEach((z, zi) => { if (z.due !== null) evict(z, pack, response(z, zi, pack.params.homelessRent), counted[zi]!); });
  if (!sh.arrivals) migrate(w, pack, households, seekers, sh, led, counted);
  w.zones.forEach((z, zi) => landlords(z, zi, pack, owners, sh));
  const stats = w.zones.map((z, zi) => chooseAndMatch(w, z, zi, pack, households, sh, seekers[zi]!, counted[zi]!));
  if (opts.dryRun) return { state: w, ledger: led, stats };

  w.zones.forEach((z, zi) => {
    prices(z, stats[zi]!, pack, sh);
    stats[zi]!.completions = construction(w, z, zi, pack, works, sh, led, stats[zi]!.theta.own);
    fiscal(w, z, zi, pack, money);
    for (let c = 0; c < N_C; c++) {
      z.Y[c] = z.Y[c]! * (1 + sh.gY);
      z.S[c] = z.S[c]! * (1 + sh.gY);
    }
  });
  w.t += 1;
  return { state: w, ledger: led, stats };
}

/** Ageing, dissolution of 65+ households and arrival of new households: potential ones, or counted ones with `natural`. */
function demography(z: ZoneState, pack: Pack, sh: Shock, led: Ledger, counted: number[]): void {
  const p = pack.params;
  let gone = 0;
  let left = 0; // of them, living in a home of their own
  for (let a = N_A - 2; a >= 0; a--) {
    const rate = p.ageRate[a] ?? 0;
    for (let q = 0; q < N_Q; q++) {
      const from = z.H[cix(q, a)]!;
      const to = z.H[cix(q, a + 1)]!;
      for (let k = 0; k < from.length; k++) {
        const mv = rate * from[k]!;
        from[k]! -= mv;
        to[k]! += mv;
      }
    }
  }
  for (let q = 0; q < N_Q; q++) {
    const h = z.H[cix(q, N_A - 1)]!;
    for (let k = 0; k < h.length; k++) {
      const out = p.dissolution * h[k]!;
      h[k]! -= out;
      gone += out;
      if (k !== T.nohh) left += out;
      if (k === T.own) {
        z.D.ownocc -= out;
        z.D.vacant += out;
      }
    }
  }
  led.dissolved += gone;
  const total = sum(z.H.map((h) => sum(h)));
  const inflow = sh.natural === undefined ? p.formation * total : Math.max(0, sh.natural * z.due! + left);
  if (z.due !== null) z.due += inflow - left;
  const young = Array.from({ length: N_Q }, (_, q) => sum(z.H[cix(q, 0)]!));
  const ys = sum(young);
  for (let q = 0; q < N_Q; q++) {
    const share = ys > 0 ? young[q]! / ys : 1 / N_Q;
    if (sh.natural === undefined) z.H[cix(q, 0)]![T.nohh]! += inflow * share;
    else counted[cix(q, 0)]! += inflow * share;
  }
  led.formed += inflow;
}

/** Households living in a home of their own. */
export const housedIn = (z: ZoneState): number => sum(z.H.map((h) => sum(h) - h[T.nohh]!));

/**
 * Foreclosed owners under 65 lose the home: the household moves in with others (and may search again from there; at once
 * if the path carries the count of households) and the dwelling joins the empty stock, part of which is for sale.
 * Seniors are left out: few still owe a mortgage.
 */
function repossess(z: ZoneState, homes: number, counted: number[] | null): void {
  const young = Array.from({ length: N_C }, (_, c) => c).filter((c) => c % N_A !== N_A - 1);
  const owners = sum(young.map((c) => z.H[c]![T.own]!));
  const share = owners > 0 ? Math.min(1, homes / owners) : 0;
  for (const c of young) {
    const out = share * z.H[c]![T.own]!;
    z.H[c]![T.own]! -= out;
    if (counted) counted[c]! += out;
    else z.H[c]![T.nohh]! += out;
    z.D.ownocc -= out;
    z.D.vacant += out;
  }
}

/** Contract ends, owner moves and, unless the path carries the count, young people trying to leave home join the search. */
function leaveForSearch(z: ZoneState, pack: Pack, counted: number[] | null, queue: number, quit: number): number[] {
  const p = pack.params;
  const waiting = sum(z.H.map((h) => h[T.nohh]!));
  const leave = !counted ? p.sigma : waiting > 0 ? Math.min(1, queue / waiting) : 0;
  const s = new Array<number>(N_C).fill(0);
  const gone = new Array<number>(N_C).fill(0);
  for (let c = 0; c < N_C; c++) {
    const h = z.H[c]!;
    const r = p.hR * h[T.rent]!;
    const tm = p.hT * h[T.temp]!;
    const o = p.hO * h[T.own]!;
    const n = leave * h[T.nohh]!;
    h[T.rent]! -= r;
    h[T.temp]! -= tm;
    h[T.own]! -= o;
    h[T.nohh]! -= n;
    z.D.ownocc -= o;
    z.D.vacant += o;
    if (counted) {
      counted[c]! += r + tm + o + n;
      gone[c] = r + tm + o;
    }
    else s[c] = r + tm + o + n;
  }
  const all = sum(gone);
  if (counted && quit > 0 && all > 0) for (let c = 0; c < N_C; c++) {
    const out = Math.min(1, quit / all) * gone[c]!;
    counted[c]! -= out;
    z.H[c]![T.nohh]! += out;
  }
  const back = p.homelessExit * z.homeless;
  z.homeless -= back;
  s[cix(0, 0)]! += back;
  return s;
}

/**
 * Households that there would be at this rent (`want`) against those who have a home: the ones missing look for one, first
 * those who arrive or form this quarter (`counted`), then who was waiting (`queue`). If too many have one already, the
 * new ones stay with their family and so do some of those whose contract ends (`quit`).
 */
function afford(z: ZoneState, want: number, counted: number[]): { queue: number; quit: number } {
  const short = want - housedIn(z);
  const fresh = sum(counted);
  if (short >= fresh) return { queue: short - fresh, quit: 0 };
  const keep = Math.max(0, short) / fresh;
  for (let c = 0; c < N_C; c++) {
    z.H[c]![T.nohh]! += (1 - keep) * counted[c]!;
    counted[c]! *= keep;
  }
  return { queue: 0, quit: Math.max(0, -short) };
}

/** Households of the lowest quintile without a home of their own, searching or at somebody else's, who end in the street:
 * at t0 as many as leave it, more as the rent burden (`k`) rises. */
function evict(z: ZoneState, pack: Pack, k: number, counted: number[]): void {
  const poor = Array.from({ length: N_C }, (_, c) => c).filter((c) => cq(c) === 0);
  const pool = sum(poor.map((c) => counted[c]! + z.H[c]![T.nohh]!));
  const out = Math.min(pack.params.homelessExit * z.calib.homelessRef * k, 0.5 * pool);
  if (!(out > 0)) return;
  for (const c of poor) {
    counted[c]! -= (out * counted[c]!) / pool;
    z.H[c]![T.nohh]! -= (out * z.H[c]![T.nohh]!) / pool;
  }
  z.homeless += out;
}

/** Net arrivals of a zone taken from the path instead of the migration logit. Those who leave empty the home they had
 * (own, rent or seasonal), in proportion, and never more than half of them go in a quarter. */
function arrive(z: ZoneState, pack: Pack, arrivals: number, led: Ledger, counted: number[]): void {
  const ks = [T.own, T.rent, T.temp];
  const housed = sum(z.H.map((h) => sum(ks.map((k) => h[k]!))));
  const net = Math.max(arrivals, -0.5 * housed);
  led.intl += net;
  if (z.due !== null) z.due = Math.max(0, z.due + net);
  if (net >= 0) {
    for (let c = 0; c < N_C; c++) counted[c]! += net * pack.intlProfile[c]!;
    return;
  }
  for (const h of z.H) for (const k of ks) {
    const out = (-net * h[k]!) / housed;
    h[k]! -= out;
    if (k === T.own) {
      z.D.ownocc -= out;
      z.D.vacant += out;
    }
  }
}

/** Internal moves between zones and international arrivals, by a logit on attractiveness; net departures abroad
 * when the shock is negative. */
function migrate(w: WorldState, pack: Pack, pol: Policy, seekers: number[][], sh: Shock, led: Ledger, counted: number[][]): void {
  const p = pack.params;
  const nz = w.zones.length;
  const K = distanceKernel(pack);
  const a = new Float64Array(nz);
  const moved = new Float64Array(nz);
  for (let c = 0; c < N_C; c++) {
    // softmax over d of A[d] - distCost*dist[o][d] = a[d]*K[o][d] / sum_d a[d]*K[o][d], with a = exp(A - max A).
    const A = w.zones.map((z, zi) => attractiveness(z, zi, c, p, pol));
    const shares = softmax(A); // also the destination of international arrivals
    let mA = -Infinity;
    for (let d = 0; d < nz; d++) if (Number.isFinite(A[d]!) && A[d]! > mA) mA = A[d]!;
    for (let d = 0; d < nz; d++) a[d] = Number.isFinite(A[d]!) ? Math.exp(A[d]! - mA) : 0;
    moved.fill(0);
    for (let o = 0; o < nz; o++) {
      const movers = p.migShare * seekers[o]![c]!;
      seekers[o]![c]! -= movers;
      const Ko = K[o]!;
      let s = 0;
      for (let d = 0; d < nz; d++) s += a[d]! * Ko[d]!;
      if (!(s > 0)) continue; // no feasible destination: as before, the movers are lost
      const f = movers / s;
      for (let d = 0; d < nz; d++) moved[d]! += f * a[d]! * Ko[d]!;
    }
    const net = sh.intl * (pack.intlProfile[c] ?? 0);
    if (net >= 0) {
      const into = sh.natural === undefined ? seekers : counted;
      for (let d = 0; d < nz; d++) {
        seekers[d]![c]! += moved[d]!;
        into[d]![c]! += net * shares[d]!;
        const to = w.zones[d]!;
        if (to.due !== null) to.due += net * shares[d]!;
      }
      led.intl += net;
      continue;
    }
    // Net emigration (Spain 2010-2015): households leave from those searching, where they are, never more than
    // there are. They have already left their dwelling in leaveForSearch, so nothing else changes.
    let pool = 0;
    for (let d = 0; d < nz; d++) {
      seekers[d]![c]! += moved[d]!;
      pool += seekers[d]![c]!;
    }
    const out = Math.min(-net, pool);
    if (out > 0) for (let d = 0; d < nz; d++) seekers[d]![c]! -= (out * seekers[d]![c]!) / pool;
    led.intl -= out;
  }
}

/**
 * Landlords move their pool (long rent, seasonal, tourist, vacant) towards target shares given by a logit
 * on net yields. Only free units can switch use: nobody is evicted to change use. At t0 the targets equal
 * the observed shares, so the baseline does not drift by construction.
 */
function landlords(z: ZoneState, zi: number, pack: Pack, pol: Policy, sh: Shock): void {
  const p = pack.params;
  const occ: Record<LandlordUse, number> = {
    rent: sum(z.H.map((h) => h[T.rent]!)),
    temp: sum(z.H.map((h) => h[T.temp]!)) / p.rho,
    str: 0,
    vacant: 0,
  };
  const K = sum(LANDLORD_USES.map((u) => z.D[u]));
  if (K <= 0) return;
  const share = softmax(landlordWeights(landlordYields(z, zi, p, pol, sh), z, p, pol));
  const target = Object.fromEntries(LANDLORD_USES.map((u, i) => [u, K * share[i]!])) as Record<LandlordUse, number>;
  const quota = pol.strQuota[zi];
  const capped = (u: LandlordUse) => (u === 'str' && quota != null) || (u === 'temp' && pol.legalT <= 0);
  if (quota != null && target.str > quota) {
    const excess = target.str - quota;
    target.str = quota;
    spreadOver(target, excess, share, capped);
  }

  const free = (u: LandlordUse) => Math.max(0, z.D[u] - occ[u]);
  const dec: Record<LandlordUse, number> = { rent: 0, temp: 0, str: 0, vacant: 0 };
  const inc: Record<LandlordUse, number> = { rent: 0, temp: 0, str: 0, vacant: 0 };
  for (const u of LANDLORD_USES) {
    const want = p.reallocShare * (target[u] - z.D[u]);
    if (want < 0) dec[u] = Math.min(free(u), -want);
    else if (!capped(u)) inc[u] = want;
  }
  // Legal limits bind at once on free units: tourist flats over the quota and free seasonal flats under a ban.
  if (quota != null && z.D.str > quota) dec.str = Math.max(dec.str, z.D.str - quota);
  if (pol.legalT <= 0) dec.temp = free('temp');

  const moved = sum(LANDLORD_USES.map((u) => dec[u]));
  const wanted = sum(LANDLORD_USES.map((u) => inc[u]));
  const add: Record<LandlordUse, number> = { rent: 0, temp: 0, str: 0, vacant: 0 };
  if (wanted >= moved) {
    for (const u of LANDLORD_USES) add[u] = wanted > 0 ? (inc[u] * moved) / wanted : 0;
  } else {
    for (const u of LANDLORD_USES) add[u] = inc[u];
    spreadOver(add, moved - wanted, share, (u) => capped(u) || dec[u] > 0);
  }
  for (const u of LANDLORD_USES) z.D[u] += add[u] - dec[u];
}

/** Adds x to the uses not excluded, in proportion to their logit share (to vacant if none is left). */
function spreadOver(acc: Record<LandlordUse, number>, x: number, share: number[], excluded: (u: LandlordUse) => boolean): void {
  const open = LANDLORD_USES.filter((u) => !excluded(u));
  const s = sum(open.map((u) => share[LANDLORD_USES.indexOf(u)]!));
  if (open.length === 0 || s <= 0) {
    acc.vacant += x;
    return;
  }
  for (const u of open) acc[u] += (x * share[LANDLORD_USES.indexOf(u)]!) / s;
}

/**
 * Searchers choose a tenure and markets match with friction, in sequence (buy, long rent, seasonal).
 * Whoever is not matched in one market re-chooses among the markets still open or stays put: this is how
 * a shortage in one segment spills over into the next one. Social housing is then allocated from a
 * waiting list (allocateSocial).
 * `counted` searchers do not choose to stay put: they only do when there is no home for them in any market.
 */
function chooseAndMatch(w: WorldState, z: ZoneState, zi: number, pack: Pack, pol: Policy, sh: Shock, s: number[], counted: number[]): ZoneStats {
  const p = pack.params;
  const opts = Array.from({ length: N_C }, (_, c) => tenureOptions(z, zi, c, p, pol, sh));
  const groups = [{ s, firm: false }, { s: counted, firm: true }].filter((g) => !g.firm || g.s.some((x) => x > 0))
    .map((g) => ({ ...g, dem: Array.from({ length: 5 }, () => new Array<number>(N_C).fill(0)) }));
  let ownCeiling = 0;
  for (const g of groups) for (let c = 0; c < N_C; c++) {
    if (g.s[c]! <= 0) continue;
    ownCeiling += g.s[c]! * opts[c]!.ownShare;
    const sh2 = tenureShares(opts[c]!, g.firm);
    for (let k = 0; k < 5; k++) g.dem[k]![c] = g.s[c]! * sh2[k]!;
  }
  const firstRent = sum(groups.map((g) => sum(g.dem[T.rent]!)));
  const occ = (k: number) => sum(z.H.map((h) => h[k]!));
  const free = {
    rent: Math.max(0, z.D.rent - occ(T.rent)),
    temp: Math.max(0, p.rho * z.D.temp - occ(T.temp)),
    own: Math.max(0, p.forSaleShare * z.D.vacant),
  };
  const stats: ZoneStats = {
    theta: { rent: 1, temp: 1, own: 1 },
    thetaRentShadow: 1,
    matches: { rent: 0, temp: 0, own: 0, soc: 0 },
    seekers: { rent: 0, temp: 0, own: 0, soc: 0 },
    ownCeiling,
    completions: 0,
  };
  const order: [Market, number][] = [['own', T.own], ['rent', T.rent], ['temp', T.temp]];
  order.forEach(([m, k], idx) => {
    const U = sum(groups.map((g) => sum(g.dem[k]!)));
    const M = match(U, free[m], p.mu[m], p.alpha);
    const f = U > 0 ? M / U : 0;
    stats.theta[m] = tightness(U, free[m]);
    stats.matches[m] = M;
    stats.seekers[m] = U;
    if (m === 'own') {
      z.D.vacant -= M;
      z.D.ownocc += M;
      w.fiscal += p.itp * z.P * M;
    }
    // Who is not matched falls back to the markets still to clear, or to staying in someone else's home.
    const open = [false, false, false, false, false];
    open[T.nohh] = true;
    for (let j = idx + 1; j < order.length; j++) open[order[j]![1]] = true;
    const u = [0, 0, 0, 0, 0];
    for (const { dem, firm } of groups) for (let c = 0; c < N_C; c++) {
      const d = dem[k]![c]!;
      z.H[c]![k]! += d * f;
      const left = d * (1 - f);
      if (left <= 0) continue;
      const oc = firm ? opts[c]!.firm : opts[c]!.u;
      for (let kk = 0; kk < 5; kk++) u[kk] = open[kk] ? oc[kk]! : -Infinity;
      if (firm) settle(u);
      const pr = softmax(u);
      for (let kk = 0; kk < 5; kk++) dem[kk]![c]! += left * pr[kk]!;
    }
  });
  for (let c = 0; c < N_C; c++) {
    const stay = sum(groups.map((g) => g.dem[T.nohh]![c]!));
    const fall = cq(c) === 0 ? p.homelessShare * stay : 0;
    z.homeless += fall;
    z.H[c]![T.nohh]! += stay - fall;
  }

  // Under a binding cap the observed queue is measured at the capped rent. The shadow (market-clearing)
  // rent must react to the queue that would exist at the shadow rent itself, or it would spiral.
  stats.thetaRentShadow = stats.theta.rent;
  const cap = pol.rentCap[zi];
  if (cap != null && cap < z.R && firstRent > 0) {
    const uncapped: Policy = { ...pol, rentCap: pol.rentCap.map((x, i) => (i === zi ? null : x)) };
    let atR = 0;
    for (const g of groups) for (let c = 0; c < N_C; c++) {
      if (g.s[c]! > 0) atR += g.s[c]! * tenureShares(tenureOptions(z, zi, c, p, uncapped, sh), g.firm)[T.rent]!;
    }
    stats.thetaRentShadow = stats.theta.rent * (atR / firstRent);
  }
  allocateSocial(z, p, stats);
  return stats;
}

/** Free social flats go first to homeless people (a priority share), then to low-income applicants. */
function allocateSocial(z: ZoneState, p: Pack['params'], stats: ZoneStats): void {
  let V = Math.max(0, z.D.soc - sum(z.H.map((h) => h[T.soc]!)));
  const fromStreet = Math.min(p.socHomelessPriority * V, p.socApply * 4 * z.homeless);
  z.homeless -= fromStreet;
  z.H[cix(0, 1)]![T.soc]! += fromStreet;
  V -= fromStreet;
  const ks = [T.rent, T.temp, T.nohh];
  let A = 0;
  for (let c = 0; c < N_C; c++) if (cq(c) <= 1) for (const k of ks) A += p.socApply * z.H[c]![k]!;
  const M = Math.min(V, A);
  const f = A > 0 ? M / A : 0;
  for (let c = 0; c < N_C; c++) {
    if (cq(c) > 1) continue;
    for (const k of ks) {
      const mv = f * p.socApply * z.H[c]![k]!;
      z.H[c]![k]! -= mv;
      z.H[c]![T.soc]! += mv;
    }
  }
  stats.seekers.soc = A + fromStreet;
  stats.matches.soc = M + fromStreet;
}

/** Dwellings per household, formed or not: those living with others count as demand for a home. */
export const homesPerHousehold = (z: ZoneState): number => sum(Object.values(z.D)) / sum(z.H.map((h) => sum(h)));

/** Log gap between the price and the level that income, the mortgage rate and the dwellings per household support. */
function priceGap(z: ZoneState, p: Params, sh: Shock): number {
  const { Pref, Yref, iref, homesRef } = z.calib;
  const level = Math.log(z.Y[0]! / Yref) - p.anchorRate * (sh.i - iref) - p.anchorStock * Math.log(homesPerHousehold(z) / homesRef);
  return Math.log(z.P / Pref) + p.overvalued - level;
}

/** Change of a rent this quarter: half as fast after each turn, back to full speed while it keeps its direction. */
function damped(raw: number, d: Damping, maxStep: number): number {
  d.share = raw * d.last < 0 ? Math.max(d.share / 2, 1 / 64) : Math.min(1, 1.1 * d.share);
  d.last = clamp(d.share * raw, -maxStep, maxStep);
  return d.last;
}

/** Prices move with tightness relative to the calibrated baseline; sale prices also carry expectations
 * and an anchor. */
function prices(z: ZoneState, st: ZoneStats, pack: Pack, sh: Shock): void {
  const p = pack.params;
  const ts = z.calib.thetaStar;
  z.R *= Math.exp(damped(p.kappaR * Math.log(st.thetaRentShadow / ts.rent), z.damp.R, p.maxStep));
  z.RT *= Math.exp(damped(p.kappaT * Math.log(st.theta.temp / ts.temp), z.damp.RT, p.maxStep));
  // Pull towards the level that the fundamentals support (error correction); t0 starts `overvalued` above it.
  const pull = p.anchor > 0 ? -p.anchor * priceGap(z, p, sh) : 0;
  const raw = clamp(p.kappaP * Math.log(st.theta.own / ts.own) + p.omega * z.Eg + pull, -p.maxStep, p.maxStep);
  const gP = raw < 0 ? p.priceDown * raw : raw;
  z.P *= Math.exp(gP);
  z.Eg += p.lambda * (gP - z.Eg);
}

/** Starts respond to price over cost; completions arrive after the licence-and-build lag. */
/** Starts, completions and ruin of one zone; returns the dwellings completed this quarter. */
function construction(w: WorldState, z: ZoneState, zi: number, pack: Pack, pol: Policy, sh: Shock, led: Ledger, thetaOwn: number): number {
  const p = pack.params;
  const own = pack.zones[zi]!;
  const eps = (own.eps ?? p.eps) * pol.epsMultiplier;
  const stock = sum(Object.values(z.D));
  // Builders also look at how fast dwellings sell: few buyers per dwelling for sale (falling sales, unsold stock) hold
  // starts back before the price falls. Bounded: a market with almost nothing for sale does not build without limit.
  const speed = clamp(thetaOwn / z.calib.thetaStar.own, 0.01, 3) ** p.startsTheta;
  const starts = (own.starts0 ?? p.starts0) * pol.startsMultiplier * stock * (z.P / z.calib.Pref / sh.cc) ** eps * speed;
  const L = Math.max(1, Math.round(pol.licenceLag ?? p.L));
  const done = z.pipe.shift() ?? 0;
  while (z.pipe.length < L) z.pipe.push(0);
  z.pipe[L - 1]! += starts;
  z.D.vacant += done;

  const socDone = z.socPipe.shift() ?? 0;
  while (z.socPipe.length < p.Ls) z.socPipe.push(0);
  z.socPipe[p.Ls - 1]! += pol.socBuild[zi] ?? 0;
  z.D.soc += socDone;
  w.fiscal -= p.socUnitCost * (pol.socBuild[zi] ?? 0);
  led.completions += done + socDone;

  const rv = p.ruin * z.D.vacant;
  const rs = p.ruin * z.D.second;
  z.D.vacant -= rv;
  z.D.second -= rs;
  led.ruin += rv + rs;
  return done + socDone;
}

/** Quarterly public balance: tax on rents, vacancy surcharge, transfer tax already booked; minus rent subsidy. */
export function fiscal(w: { fiscal: number }, z: ZoneState, zi: number, pack: Pack, pol: Policy): void {
  const p = pack.params;
  const posted = postedRent(z, pol.rentCap[zi] ?? null);
  const occRent = sum(z.H.map((h) => h[T.rent]!));
  w.fiscal += p.tauR * posted * 3 * occRent;
  w.fiscal += (pol.vacancySurcharge * p.vacancyReach * p.ibiRate * z.P * z.D.vacant) / 4;
  let bono = 0;
  for (let c = 0; c < N_C; c++) bono += bonoFor(c, pol) * 3 * z.H[c]![T.rent]!;
  w.fiscal -= bono;
}
