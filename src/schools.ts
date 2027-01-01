// Six ready-made games, one for each school of thought on housing, built with the levers the game has. The mix is ours, not the
// programme of an author or of a party: each one puts together the measures its authors defend (web/schools.ts has the words
// and the sources). One rule keeps the comparison fair: a measure that two schools share goes at the same level in both.
import { CHALLENGE, DEFAULT_LEVERS, clampLevers, type LeverRanges, type Levers } from './game';
import type { ZoneIndicators } from './indicators';

export const SCHOOL_IDS = ['urban', 'welfare', 'imperfect', 'unitary', 'critical', 'ecological'] as const;
export type SchoolId = (typeof SCHOOL_IDS)[number];

/**
 * Land, bono and public housing go at three quarters of what their lever gives. Land, quota and surcharge are those of the two
 * routes of the challenges (scripts/routes.ts), which were fixed before this existed.
 */
export const LEVELS = {
  supply: 2.5, bono: 300, vacancySurcharge: 1.5,
  /** Share of today's tourist flats that stay. */ strQuota: 0.3,
  /** Share of the lever, which is sized to the province. */ social: 0.75,
  /** A mild cap lets rents grow a little every year. The cap of the game is one figure, so it takes the one of the last year. */ mildGrowth: 0.02,
} as const;

/** `cap`: 'mild' lets rents grow LEVELS.mildGrowth a year from today's; 'hard' is the level the lever starts at, 15 % under today's. */
export interface Recipe { supply?: true; bono?: true; social?: true; strQuota?: true; vacancySurcharge?: true; cap?: 'mild' | 'hard' }
export const RECIPES: Record<SchoolId, Recipe> = {
  urban: { supply: true },
  welfare: { supply: true, bono: true },
  imperfect: { supply: true, cap: 'mild' },
  unitary: { social: true },
  critical: { cap: 'hard', strQuota: true, vacancySurcharge: true, social: true },
  ecological: { strQuota: true, vacancySurcharge: true },
};

/** The levers of a school in a zone, on the steps of its sliders. `today` is the zone at the start. */
export function schoolLevers(id: SchoolId, r: LeverRanges, today: ZoneIndicators): Levers {
  const has = RECIPES[id];
  const mild = today.rent * (1 + LEVELS.mildGrowth) ** (CHALLENGE.quarters / 4);
  return clampLevers({
    ...DEFAULT_LEVERS,
    ...(has.supply && { supply: LEVELS.supply }),
    ...(has.bono && { bono: LEVELS.bono }),
    ...(has.vacancySurcharge && { vacancySurcharge: LEVELS.vacancySurcharge }),
    ...(has.strQuota && { strQuota: LEVELS.strQuota * today.stockStr }),
    ...(has.social && { social: LEVELS.social * r.social.max }),
    ...(has.cap && { rentCap: has.cap === 'mild' ? mild : r.rentCap.on }),
  }, r);
}

/** The school whose game this is, if it is exactly one of them. */
export function schoolOf(l: Levers, r: LeverRanges, today: ZoneIndicators): SchoolId | null {
  return SCHOOL_IDS.find((id) => {
    const s = schoolLevers(id, r, today);
    return (Object.keys(s) as (keyof Levers)[]).every((k) => s[k] === l[k]);
  }) ?? null;
}
