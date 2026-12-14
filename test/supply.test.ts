// Supply is a property of each zone: its building rate and its price elasticity travel with the zone, not with its
// position in the pack (regression: params.eps was an array indexed by zone, so the lab's three elasticities leaked
// into the first three provinces of any real pack).
import { describe, expect, it } from 'vitest';
import { lab } from '../packs/lab';
import { initWorld, basePolicy } from '../src/init';
import { PackError, parsePack } from '../src/packio';
import { simulate } from '../src/simulate';
import { USES, type Pack } from '../src/types';

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const stockOf = (D: Record<string, number>) => USES.reduce((s, u) => s + D[u]!, 0);

function reversed(p: Pack): Pack {
  const q = clone(p);
  q.zones.reverse();
  q.dist = q.dist.map((row) => [...row].reverse()).reverse();
  q.baseShock.str = [...q.baseShock.str].reverse();
  return q;
}

describe('zone supply', () => {
  it('does not depend on the zone position in the pack', () => {
    // Cheaper construction makes P/cost differ from 1 at once, so the elasticity bites from the first quarter.
    const run = (p: Pack) => simulate(p, { quarters: 12, shocks: (_t, b) => ({ ...b, cc: 0.8 }) }).final;
    const a = run(lab);
    const b = run(reversed(lab));
    for (const z of a.zones) {
      const other = b.zones.find((x) => x.id === z.id)!;
      expect(stockOf(other.D) / stockOf(z.D), z.id).toBeCloseTo(1, 9);
    }
  });

  it('a zone building rate seeds its pipeline; zones without one use the pack default', () => {
    const p = clone(lab) as Pack;
    p.zones[0]!.starts0 = 0.002;
    const w = initWorld(p, basePolicy(p));
    expect(w.zones[0]!.pipe[0]).toBeCloseTo(0.002 * stockOf(p.zones[0]!.D), 6);
    expect(w.zones[1]!.pipe[0]).toBeCloseTo(p.params.starts0 * stockOf(p.zones[1]!.D), 6);
  });

  it('a zone building rate drives its starts', () => {
    const base = clone(lab) as Pack;
    const fast = clone(lab) as Pack;
    fast.zones[2]!.starts0 = 3 * base.params.starts0;
    const stock = (p: Pack) => stockOf(simulate(p, { quarters: 30 }).final.zones[2]!.D);
    expect(stock(fast)).toBeGreaterThan(stock(base));
  });

  it('the loader keeps zone supply fields and rejects bad ones', () => {
    const p = clone(lab) as any;
    p.zones[0].starts0 = 0.001;
    p.zones[0].eps = 1.2;
    const parsed = parsePack(p);
    expect(parsed.zones[0]!.starts0).toBe(0.001);
    expect(parsed.zones[0]!.eps).toBe(1.2);
    for (const [k, v] of [['starts0', -0.1], ['eps', '1'], ['starts0', Number.NaN], ['starts0', 0.5], ['eps', 1e6]] as const) {
      const q = clone(lab) as any;
      q.zones[1][k] = v;
      expect(() => parsePack(q), `${k}=${String(v)}`).toThrow(PackError);
    }
  });
});
