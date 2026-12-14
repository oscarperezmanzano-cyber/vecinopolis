// What the golden test compares, shared with scripts/golden.ts that writes the reference.
import { readFileSync } from 'node:fs';
import { lab } from '../packs/lab';
import { DEFAULT_LEVERS, leversToPolicy } from '../src/game';
import { parsePack } from '../src/packio';
import { simulate } from '../src/simulate';
import type { Pack } from '../src/types';

export const es = parsePack(JSON.parse(readFileSync(new URL('../packs/es.json', import.meta.url), 'utf8')));

const pick = (p: Pack, policy?: object): number[][][] => {
  const r = simulate(p, { quarters: 24, policy });
  return [8, 24].map((q) => r.series[q]!.zones.map((z) => [z.rent, z.price, z.stockRent, z.youngEffort, z.homeless]));
};

export const GOLDEN_CASES: Record<'labBase' | 'esBase' | 'esLevers', () => number[][][]> = {
  labBase: () => pick(lab),
  esBase: () => pick(es),
  esLevers: () => {
    const madrid = es.zones.findIndex((z) => z.id === 'madrid');
    return pick(es, leversToPolicy({ ...DEFAULT_LEVERS, supply: 2, bono: 200, vacancySurcharge: 1, rentCap: 1500 }, es, madrid));
  },
};
