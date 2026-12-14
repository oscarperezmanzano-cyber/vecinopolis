// The engine's results must not move with performance work: indicators match the reference written before the
// refactor (test/fixtures/engine-golden.json) up to floating-point reassociation.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { lab } from '../packs/lab';
import { DEFAULT_LEVERS, leversToPolicy } from '../src/game';
import { parsePack } from '../src/packio';
import { simulate } from '../src/simulate';
import type { Pack } from '../src/types';

const golden = JSON.parse(readFileSync(new URL('./fixtures/engine-golden.json', import.meta.url), 'utf8'));
const es = parsePack(JSON.parse(readFileSync(new URL('../packs/es.json', import.meta.url), 'utf8')));
const pick = (p: Pack, policy?: object) => {
  const r = simulate(p, { quarters: 24, policy });
  return [8, 24].map((q) => r.series[q]!.zones.map((z) => [z.rent, z.price, z.stockRent, z.youngEffort, z.homeless]));
};
function close(got: number[][][], want: number[][][], label: string): void {
  got.forEach((zones, qi) => zones.forEach((vals, zi) => vals.forEach((v, k) => {
    const w = want[qi]![zi]![k]!;
    expect(Math.abs(v - w), `${label} q${qi} zone ${zi} indicator ${k}: ${v} vs ${w}`).toBeLessThanOrEqual(1e-9 * Math.max(1, Math.abs(w)));
  })));
}

describe('engine results are unchanged by performance work', () => {
  it('lab baseline', () => close(pick(lab), golden.labBase, 'lab'));
  it('Spain baseline', () => close(pick(es), golden.esBase, 'es'));
  it('Spain with levers in Madrid', () => {
    const madrid = es.zones.findIndex((z) => z.id === 'madrid');
    close(pick(es, leversToPolicy({ ...DEFAULT_LEVERS, supply: 2, bono: 200, vacancySurcharge: 1, rentCap: 1500 }, es, madrid)), golden.esLevers, 'es+levers');
  }, 30_000);
});
