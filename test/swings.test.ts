import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_LEVERS, leversToPolicy, type Levers } from '../src/game';
import { parsePack } from '../src/packio';
import { simulate } from '../src/simulate';

const raw = JSON.parse(readFileSync(new URL('../packs/es.json', import.meta.url), 'utf8'));

/** Mean quarterly change of direction of a series in logs: 0 on any smooth path, 0.12 in the worst saw-tooth. */
function roughness(v: number[], from: number): number {
  const l = v.map(Math.log);
  let sum = 0;
  for (let t = from; t < l.length - 1; t++) sum += Math.abs(l[t + 1]! - 2 * l[t]! + l[t - 1]!);
  return sum / (l.length - 1 - from);
}

describe('rents do not swing from one quarter to the next', () => {
  // A saw-tooth of 6 % a quarter is the step being too long for the market, not economics. Yearly data cannot see it, so
  // the fit does not avoid it: the engine has to.
  const cases: [string, Partial<Levers>, number][] = [['doing nothing', {}, 0.24], ['bono', { bono: 300 }, 0.24], ['supply', { supply: 2.5 }, 0.24], ['bono, slow rents', { bono: 300 }, 0.05]];
  it.each(cases)('%s', (_, l, kappaR) => {
    const es = parsePack({ ...raw, params: { ...raw.params, kappaR } });
    const s = simulate(es, { quarters: 32, policy: leversToPolicy({ ...DEFAULT_LEVERS, ...l }, es, 0) }).series;
    for (const key of ['rentShadow', 'rentTemp', 'price'] as const) {
      es.zones.forEach((z, i) => expect(roughness(s.map((x) => x.zones[i]![key]), 12), `${z.id} ${key}`).toBeLessThan(0.01));
    }
  }, 60_000);
});
