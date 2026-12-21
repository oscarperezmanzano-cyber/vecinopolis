// The policies of the neutrality rule (spec 11), sized to the governed province like the page does, and their runs.
import { CHALLENGE, DEFAULT_LEVERS, ES_CHALLENGE, leverRanges, leversToPolicy, type Levers } from '../src/game';
import type { Indicators } from '../src/indicators';
import { simulate } from '../src/simulate';
import type { Pack } from '../src/types';

export type Route = 'nothing' | 'supply' | 'quotaAndSurcharge' | 'publicAction' | 'capAlone' | 'bonoAlone' | 'publicHousing';

/** Runs of each route with province `z` governed. Those that only use national levers are run once for all. */
export const esRuns = (pack: Pack): ((route: Route, z: number) => Indicators[]) => esRoutes(pack).runs;

/** The same, with the levers of each route. */
export function esRoutes(pack: Pack): { runs: (route: Route, z: number) => Indicators[]; levers: Record<Route, (z: number) => Partial<Levers>> } {
  const cache = new Map<string, Indicators[]>();
  const base = simulate(pack, { quarters: CHALLENGE.quarters }).series;
  const levers: Record<Route, (z: number) => Partial<Levers>> = {
    nothing: () => ({}),
    supply: () => ({ supply: 2.5 }),
    quotaAndSurcharge: (z) => ({ strQuota: Math.round(0.3 * base[0]!.zones[z]!.stockStr), vacancySurcharge: 1.5 }),
    publicAction: (z) => ({ ...levers.quotaAndSurcharge(z), social: affordable(z) }),
    capAlone: (z) => ({ rentCap: leverRanges(pack, base[0]!.zones[z]!).rentCap.on }),
    bonoAlone: () => ({ bono: 300 }),
    publicHousing: (z) => ({ social: half(z) }),
  };
  const social = (z: number) => leverRanges(pack, base[0]!.zones[z]!).social;
  const half = (z: number) => { const { max, step } = social(z); return Math.max(step, Math.round((0.5 * max) / step) * step); };
  /** Half of the slider, or what the budget of the challenge pays along with what the surcharge brings in, if that is less. */
  const affordable = (z: number) => {
    const { step } = social(z);
    const money = 0.95 * (runs('quotaAndSurcharge', z).at(-1)!.fiscal - base.at(-1)!.fiscal - ES_CHALLENGE.fiscalMin);
    return Math.min(half(z), Math.floor(money / (pack.params.socUnitCost * CHALLENGE.quarters) / step) * step);
  };
  const runs = (route: Route, z: number): Indicators[] => {
    if (route === 'nothing') return base;
    const key = route === 'supply' || route === 'bonoAlone' ? route : `${route}:${z}`;
    let out = cache.get(key);
    if (!out) {
      out = simulate(pack, { quarters: CHALLENGE.quarters, policy: leversToPolicy({ ...DEFAULT_LEVERS, ...levers[route](z) }, pack, z) }).series;
      cache.set(key, out);
    }
    return out;
  };
  return { runs, levers };
}
