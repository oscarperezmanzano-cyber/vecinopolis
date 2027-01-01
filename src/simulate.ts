// Runs a scenario: a policy applied from quarter 0 under a shock path.
import { indicators, type Indicators } from './indicators';
import { basePolicy, initWorld } from './init';
import { checkInvariants } from './invariants';
import { CHANNEL_IDS, cloneWorld, step, type Channel, type Ports, type ZoneStats } from './step';
import type { Pack, Policy, Shock, WorldState } from './types';

export interface RunOptions {
  quarters: number;
  policy?: Partial<Policy>;
  /** Per-quarter overrides of the base shock. */
  shocks?: (t: number, base: Shock) => Shock;
  /** Throw on the first invariant violation (default true). */
  strict?: boolean;
  /** The policy each channel sees (step.ts); a channel left out sees `policy`. */
  ports?: Partial<Record<Channel, Partial<Policy>>>;
  /** Called with the world at t0 and after every quarter. */
  watch?: (w: WorldState, stats?: ZoneStats[]) => void;
}

export interface RunResult { series: Indicators[]; final: WorldState; violations: string[] }

/**
 * The calibrated t0 world of a pack, computed once: calibration is the same for every scenario of a pack and cost
 * as much as 30 quarters of simulation. Keyed by the pack object and checked against its content, so a pack that
 * was changed after a first run is calibrated again instead of getting a stale t0.
 */
const t0Cache = new WeakMap<Pack, { key: string; world: WorldState }>();
function calibratedT0(pack: Pack, base: Policy): WorldState {
  const key = JSON.stringify(pack);
  const hit = t0Cache.get(pack);
  if (hit && hit.key === key) return cloneWorld(hit.world);
  const world = initWorld(pack, base);
  t0Cache.set(pack, { key, world: cloneWorld(world) });
  return world;
}

export function simulate(pack: Pack, opts: RunOptions): RunResult {
  const base = basePolicy(pack);
  const pol: Policy = { ...base, ...opts.policy };
  const ports = opts.ports && (Object.fromEntries(CHANNEL_IDS.map((c) => [c, opts.ports![c] ? { ...base, ...opts.ports![c] } : pol])) as Ports);
  const paid = ports?.money ?? pol; // what is signed and paid
  // t0 is calibrated under the base policy: the policy under test is a change from the observed world.
  let w = calibratedT0(pack, base);
  const series: Indicators[] = [indicators(w, pack, paid)];
  const violations: string[] = [];
  opts.watch?.(w);
  for (let t = 0; t < opts.quarters; t++) {
    const sh = opts.shocks ? opts.shocks(t, pack.baseShock) : pack.baseShock;
    const r = step(w, pack, pol, sh, { ports });
    const v = checkInvariants(w, r.state, r.ledger, pack);
    if (v.length) {
      if (opts.strict ?? true) throw new Error(`Invariant violated at t=${t + 1}: ${v.join('; ')}`);
      violations.push(...v.map((x) => `t=${t + 1} ${x}`));
    }
    w = r.state;
    series.push(indicators(w, pack, paid, r.stats));
    opts.watch?.(w, r.stats);
  }
  return { series, final: w, violations };
}
