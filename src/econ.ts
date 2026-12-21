// Shared economic formulas: yields of landlords, utilities of households, zone attractiveness.
import { annuity, bvnUpper, shareBelow, softmax } from './math';
import { T, ca, cq, type LandlordUse, type Params, type Policy, type Shock, type ZoneState } from './types';

/** Rent at which new long contracts are signed: the market rent, or the cap if it binds. */
export const postedRent = (z: ZoneState, cap: number | null): number => (cap == null ? z.R : Math.min(z.R, cap));

/** Rent subsidy for renters aged 18-34 in quintiles 1-3. */
export const bonoFor = (c: number, pol: Policy): number => (ca(c) === 0 && cq(c) <= 2 ? pol.bono : 0);

/** Net annual yield of each use for a free dwelling (share of its price). */
export function landlordYields(z: ZoneState, zi: number, p: Params, pol: Policy, sh: Shock): Record<LandlordUse, number> {
  const r = postedRent(z, pol.rentCap[zi] ?? null);
  const lostShare = p.defaultProb * (pol.recoveryMonths / 12); // share of a year's rent lost to non-payment
  return {
    rent: ((r * 12 * (1 - p.vR) * (1 - lostShare) - p.cR) * (1 - p.tauR)) / z.P,
    temp: ((z.RT * p.rho * 12 * (1 - p.vT) - p.cT) * (1 - p.tauT)) / z.P,
    str: ((sh.str[zi] ?? 0) - p.cS) / z.P,
    vacant: -pol.vacancySurcharge * p.vacancyReach * p.ibiRate, // what the average owner of an empty home expects to pay
  };
}

/** Logit weights of landlord uses: yield, calibrated constant, and legal room for seasonal letting. */
export function landlordWeights(y: Record<LandlordUse, number>, z: ZoneState, p: Params, pol: Policy): number[] {
  const a = z.calib.ascLandlord;
  return [
    p.thetaL * y.rent + a.rent,
    pol.legalT > 0 ? p.thetaL * y.temp + a.temp + Math.log(pol.legalT) : -Infinity,
    p.thetaL * y.str + a.str,
    p.thetaL * y.vacant + a.vacant,
  ];
}

/** Rent of a new long contract, net of the subsidy, over income: mean of the cohorts aged 18-34. */
export function youngBurden(z: ZoneState, zi: number, pol: Policy): number {
  const r = postedRent(z, pol.rentCap[zi] ?? null);
  const young = Array.from({ length: z.Y.length }, (_, c) => c).filter((c) => ca(c) === 0);
  return young.reduce((a, c) => a + Math.max(r - bonoFor(c, pol), 0.05 * r) / z.Y[c]!, 0) / young.length;
}

export interface Options {
  u: number[]; // utility per tenure (T index), -Infinity if not available
  firm: number[]; // the same for a household that will have a home: renting above costMax hurts but is not ruled out
  cost: number[]; // monthly cost per tenure
  ownShare: number; // share of the cohort able to buy
}

/** Tenure options of a searching household of cohort c in zone z. */
/**
 * Share of a cohort with both the down payment (savings S, lognormal) and the income the instalment needs (income Y,
 * lognormal), the two correlated with rhoYS. With rhoYS = 0 it is the product of the two shares.
 */
export function ableToBuy(down: number, S: number, incomeNeeded: number, Y: number, p: Params): number {
  const hasDown = 1 - shareBelow(down, S, p.savingsSd);
  const hasIncome = 1 - shareBelow(incomeNeeded, Y, p.incomeSd);
  if (p.rhoYS === 0 || hasDown <= 0 || hasIncome <= 0 || hasDown >= 1 || hasIncome >= 1) return hasDown * hasIncome;
  return bvnUpper(Math.log(down / S) / p.savingsSd, Math.log(incomeNeeded / Y) / p.incomeSd, p.rhoYS);
}

export function tenureOptions(z: ZoneState, zi: number, c: number, p: Params, pol: Policy, sh: Shock): Options {
  const Y = z.Y[c] ?? 1;
  const cost = [0, 0, 0, 0, 0];
  const u = [0, 0, 0, 0, 0];
  const util = (k: number, share: number) =>
    -p.betaC * Math.log(share) - (p.gamma as Record<string, number>)[TEN[k]!]! + (z.calib.ascTenure[k] ?? 0);

  // Buying needs the down payment and an instalment within the debt-to-income limit. Savings and income
  // vary inside a cohort (lognormal), so a share of the cohort can buy rather than all or none.
  // Credit conditions can move over time (a shock), as they did in Spain from 2008; the parameters are the default.
  const ltv = sh.ltv ?? p.LTV;
  const down = (1 - ltv) * z.P * (1 + p.itp);
  const instalment = annuity(ltv * z.P, sh.i, sh.years ?? p.mortgageYears);
  cost[T.own] = instalment + ((p.ibiRate + p.maintRate) * z.P) / 12;
  const ownShare = (sh.loans ?? 1) * ableToBuy(down, z.S[c] ?? 0, instalment / (sh.dsti ?? p.dstiMax), Y, p);
  // User cost: what the owner expects to gain on the home lowers the cost compared with renting, an expected fall raises
  // it. It changes who wants to buy, not who can (the bank looks at the instalment). Floor: owning is never free.
  const userCost = Math.max(cost[T.own]! - (p.expGain * z.Eg * z.P) / 3, 0.1 * cost[T.own]!);
  u[T.own] = ownShare > 0 ? util(T.own, userCost / Y) : -Infinity;

  const firm = [u[T.own]!, 0, 0, -Infinity, 0];
  const posted = postedRent(z, pol.rentCap[zi] ?? null);
  cost[T.rent] = Math.max(posted - bonoFor(c, pol), 0.05 * posted);
  cost[T.temp] = z.RT;
  for (const k of [T.rent, T.temp]) {
    const s = cost[k]! / Y;
    firm[k] = util(k, s);
    u[k] = s > p.costMax ? -Infinity : firm[k]!;
  }
  if (pol.legalT <= 0) u[T.temp] = firm[T.temp] = -Infinity;

  cost[T.soc] = p.socRentShare * Y;
  u[T.soc] = -Infinity; // social housing is allocated from a waiting list, not chosen in a market (step.ts)

  cost[T.nohh] = p.nohhCostShare * Y;
  u[T.nohh] = firm[T.nohh] = util(T.nohh, p.nohhCostShare);
  return { u, firm, cost, ownShare };
}

/** Takes staying put out of the options, unless it is the only one left. */
export function settle(u: number[]): number[] {
  if (u.some((x, k) => k !== T.nohh && x > -Infinity)) u[T.nohh] = -Infinity;
  return u;
}

/** Tenure shares of a searching cohort: those who can buy choose among all options, the rest without buying. `firm`
 * searchers do not choose to stay put (settle) nor give up over the rent. */
export function tenureShares(o: Options, firm = false): number[] {
  const among = (u: number[]) => softmax(firm ? settle(u) : u);
  const all = firm ? o.firm : o.u;
  const withOwn = among([...all]);
  const noOwn = among(all.map((x, k) => (k === T.own ? -Infinity : x)));
  return withOwn.map((x, k) => o.ownShare * x + (1 - o.ownShare) * noOwn[k]!);
}

const TEN = ['own', 'rent', 'temp', 'soc', 'nohh'] as const;

/** Attractiveness of a zone for a moving household of cohort c (before distance). */
export function attractiveness(z: ZoneState, zi: number, c: number, p: Params, pol: Policy): number {
  const rent = postedRent(z, pol.rentCap[zi] ?? null);
  return p.betaY * Math.log(z.Y[c] ?? 1) - p.betaH * Math.log(rent) + z.calib.ascZone;
}
