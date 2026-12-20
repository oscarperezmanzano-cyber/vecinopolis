// "Tu caso": the same policy seen from one household. Arithmetic over what the engine gives for its province; nobody is
// simulated here, so it says what the household would face, not what it would end up doing.
import { annuity } from './math';
import type { ZoneIndicators } from './indicators';
import type { Pack } from './types';

export interface Household {
  income: number; // net EUR a month, whole household
  savings: number; // EUR for a down payment, family help included
  young: boolean; // the person signing is 18-34
}

export interface CaseYear {
  rent: number; // what it would pay for a new long contract, net of the bono
  rentShare: number; // of its income
  down: number; // down payment and purchase tax of the average dwelling
  instalment: number;
  instalmentShare: number;
  /** null = it can buy the average dwelling; if not, what stops it. */
  buyBlock: 'savings' | 'income' | 'both' | null;
}

/** The share of income above which Eurostat counts a household as overburdened by housing. */
export const OVERBURDEN = 0.4;

/** Net income under which the bono of the game reaches a young household: up to the third income quintile of its province,
 * with what those aged 18-34 earn in each (as the engine, which multiplies the income of the quintile by that of the age). */
export function bonoLimit(pack: Pack, zone: number): number {
  const { incomeByQ: q, incomeAge } = pack.zones[zone]!;
  return incomeAge[0]! * Math.sqrt(q[2]! * q[3]!); // halfway, in logs, between the means of the third and the fourth quintile
}

export function caseYear(h: Household, z: ZoneIndicators, pack: Pack, zone: number, bono: number): CaseYear {
  const p = pack.params, sh = pack.baseShock;
  const help = h.young && h.income <= bonoLimit(pack, zone) ? bono : 0;
  const rent = Math.max(z.rent - help, 0.05 * z.rent); // the engine's floor
  const ltv = sh.ltv ?? p.LTV;
  const down = (1 - ltv) * z.price * (1 + p.itp); // as the engine: what its buyers must put down
  const instalment = annuity(ltv * z.price, sh.i, sh.years ?? p.mortgageYears);
  const instalmentShare = instalment / h.income;
  const noSavings = h.savings < down, noIncome = instalmentShare > (sh.dsti ?? p.dstiMax);
  return {
    rent, rentShare: rent / h.income, down, instalment, instalmentShare,
    buyBlock: noSavings && noIncome ? 'both' : noSavings ? 'savings' : noIncome ? 'income' : null,
  };
}

/** A number typed by a person: digits with Spanish separators. null if it is not a sensible amount. */
export function parseAmount(text: string, max: number): number | null {
  const t = text.trim().replace(/\s|€/g, '');
  if (!/^(\d{1,9}|\d{1,3}(\.\d{3}){1,2})(,\d{1,2})?$/.test(t)) return null;
  const v = Number(t.replace(/\./g, '').replace(',', '.'));
  return v <= max ? v : null;
}
