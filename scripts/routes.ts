// The policies of the neutrality rule (spec 11), sized to the governed province like the page does, and their runs.
import { CHALLENGE, DEFAULT_LEVERS, leverRanges, leversToPolicy, type Levers } from '../src/game';
import type { Indicators } from '../src/indicators';
import { simulate } from '../src/simulate';
import type { Pack } from '../src/types';

export type Route = 'nothing' | 'supply' | 'touristAndVacancy' | 'capAlone' | 'bonoAlone' | 'publicHousing';

/** Runs of each route with province `z` governed. Those that only use national levers are run once for all. */
export function esRuns(pack: Pack): (route: Route, z: number) => Indicators[] {
  const cache = new Map<string, Indicators[]>();
  const base = simulate(pack, { quarters: CHALLENGE.quarters }).series;
  const levers: Record<Route, (z: number) => Partial<Levers>> = {
    nothing: () => ({}),
    supply: () => ({ supply: 2.5 }),
    touristAndVacancy: (z) => ({ strQuota: Math.round(0.3 * base[0]!.zones[z]!.stockStr), vacancySurcharge: 1.5 }),
    capAlone: (z) => ({ rentCap: leverRanges(pack, base[0]!.zones[z]!).rentCap.on }),
    bonoAlone: () => ({ bono: 300 }),
    publicHousing: (z) => { const { max, step } = leverRanges(pack, base[0]!.zones[z]!).social; return { social: Math.max(step, Math.round((0.5 * max) / step) * step) }; },
  };
  return (route, z) => {
    if (route === 'nothing') return base;
    const key = route === 'supply' || route === 'bonoAlone' ? route : `${route}:${z}`;
    let out = cache.get(key);
    if (!out) {
      out = simulate(pack, { quarters: CHALLENGE.quarters, policy: leversToPolicy({ ...DEFAULT_LEVERS, ...levers[route](z) }, pack, z) }).series;
      cache.set(key, out);
    }
    return out;
  };
}
