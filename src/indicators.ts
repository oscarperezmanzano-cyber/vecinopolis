// Outcome indicators shown to the player (spec 6.4 step 11).
import { bonoFor, postedRent } from './econ';
import { shareBelow, sum } from './math';
import type { ZoneStats } from './step';
import { N_C, T, USES, ca, type Pack, type Policy, type WorldState, type ZoneState } from './types';

export interface ZoneIndicators {
  id: string;
  rent: number; // posted rent of a new long contract (EUR/month)
  rentShadow: number; // market-clearing rent (differs from rent when a cap binds)
  rentTemp: number;
  price: number;
  youngEffort: number; // long rent net of the bono / mean income of households aged 18-34 (CJE-style theoretical effort)
  overburden: number; // share of formed households paying > 40 % of income
  youngEmancipation: number; // formed young households / all potential young households
  homeless: number;
  vacancyRate: number;
  stockRent: number; stockTemp: number; stockStr: number; stockVacant: number; stock: number;
  stockOwn: number; stockSoc: number; stockSecond: number;
  transactions: number;
  completions: number; // dwellings completed this quarter, private and public
  households: number; // formed households (own, rent, seasonal, social)
}

export interface Indicators {
  t: number; zones: ZoneIndicators[]; fiscal: number;
  bonoYear: number; // what the bono costs in a year at the pace of this quarter, all zones (EUR)
}


export function zoneIndicators(z: ZoneState, zi: number, pol: Policy, st: ZoneStats | undefined, incomeSd: number): ZoneIndicators {
  const posted = postedRent(z, pol.rentCap[zi] ?? null);
  let effW = 0, effN = 0, over = 0, formed = 0, yForm = 0, yPot = 0;
  for (let c = 0; c < N_C; c++) {
    const h = z.H[c]!;
    const Y = z.Y[c]!;
    const rentCost = Math.max(posted - bonoFor(c, pol), 0.05 * posted);
    if (ca(c) === 0) {
      effW += sum(h) * rentCost; // what a young household searching today would pay, net of the bono
      effN += sum(h) * Y;
      yForm += h[T.own]! + h[T.rent]! + h[T.temp]! + h[T.soc]!;
      yPot += sum(h);
    }
    formed += h[T.own]! + h[T.rent]! + h[T.temp]! + h[T.soc]!;
    over += h[T.rent]! * shareBelow(rentCost / 0.4, Y, incomeSd) + h[T.temp]! * shareBelow(z.RT / 0.4, Y, incomeSd);
  }
  const stock = sum(USES.map((u) => z.D[u]));
  return {
    id: z.id,
    rent: posted,
    rentShadow: z.R,
    rentTemp: z.RT,
    price: z.P,
    youngEffort: effN > 0 ? effW / effN : 0,
    overburden: formed > 0 ? over / formed : 0,
    youngEmancipation: yPot > 0 ? yForm / yPot : 0,
    homeless: z.homeless,
    vacancyRate: z.D.vacant / stock,
    stockRent: z.D.rent, stockTemp: z.D.temp, stockStr: z.D.str, stockVacant: z.D.vacant, stock,
    stockOwn: z.D.ownocc, stockSoc: z.D.soc, stockSecond: z.D.second,
    transactions: st?.matches.own ?? 0,
    completions: st?.completions ?? 0,
    households: formed,
  };
}

export function indicators(w: WorldState, pack: Pack, pol: Policy, stats?: ZoneStats[]): Indicators {
  const bonoYear = 12 * sum(w.zones.map((z) => sum(z.H.map((h, c) => bonoFor(c, pol) * h[T.rent]!))));
  return { t: w.t, bonoYear, zones: w.zones.map((z, zi) => zoneIndicators(z, zi, pol, stats?.[zi], pack.params.incomeSd)), fiscal: w.fiscal };
}
