// Runs the Spain challenge for many parameter sets (scripts/sensitivity_es.py draws them and reads this output).
// Usage: tsx scripts/sensitivity.ts <samples.json> <from> <to>: one JSON line per sample, {i, y: {output: value}} or {i, error}.
import { readFileSync } from 'node:fs';
import { esRoutes } from './routes';
import { DEFAULT_LEVERS, leversToPolicy, type Levers } from '../src/game';
import type { Indicators } from '../src/indicators';
import { parsePack, parseParamOverrides } from '../src/packio';
import { simulate } from '../src/simulate';
import type { Pack, Policy } from '../src/types';

const Q = 32;
const [file, from, to] = process.argv.slice(2);
const samples = JSON.parse(readFileSync(file!, 'utf8')) as Record<string, number>[];
const es = parsePack(JSON.parse(readFileSync(new URL('../packs/es.json', import.meta.url), 'utf8')));
const LEVERS: Record<string, Partial<Levers>> = { supply: { supply: 2.5 }, publicAction: { vacancySurcharge: 1.5 }, cap: {}, bono: { bono: 300 } };
/** Public housing of the public action route in each province: what its budget pays with the parameters of the pack. */
const ROUTES = esRoutes(es);
const HOUSING = es.zones.map((_, i) => ROUTES.levers.publicAction(i).social!);

/** Household-weighted mean over the provinces at the end of the run, with the weights of t0 so that moves do not count. */
const mean = (s: Indicators[], w: number[], get: (z: Indicators['zones'][number]) => number) =>
  s[Q]!.zones.reduce((a, z, i) => a + w[i]! * get(z), 0) / w.reduce((a, x) => a + x, 0);

function outputs(x: Record<string, number>): Record<string, number> {
  const { rate, pace, ...params } = x;
  const b = es.baseShock;
  const pack: Pack = { ...es, params: parseParamOverrides(params, es.params), baseShock: { ...b, i: rate ?? b.i, natural: (pace ?? 1) * b.natural!, arrivals: b.arrivals!.map((a) => (pace ?? 1) * a) } };
  const base = simulate(pack, { quarters: Q }).series;
  const w = base[0]!.zones.map((z) => z.households);
  const run = (k: string) => {
    const policy: Partial<Policy> = leversToPolicy({ ...DEFAULT_LEVERS, ...LEVERS[k] }, pack, 0);
    // The local levers of the game, here in every province at once
    if (k === 'publicAction') {
      policy.strQuota = base[0]!.zones.map((z) => Math.round(0.3 * z.stockStr));
      policy.socBuild = HOUSING;
    }
    if (k === 'cap') policy.rentCap = base[0]!.zones.map((z) => 0.85 * z.rent);
    return simulate(pack, { quarters: Q, policy }).series;
  };
  const y: Record<string, number> = {
    rent_growth: mean(base, w, (z) => Math.log(z.rent)) - w.reduce((a, x, i) => a + x * Math.log(base[0]!.zones[i]!.rent), 0) / w.reduce((a, x) => a + x, 0),
  };
  const effort0 = mean(base, w, (z) => Math.log(z.youngEffort)), stock0 = mean(base, w, (z) => z.stockRent / z.stock);
  for (const k of Object.keys(LEVERS)) {
    const s = run(k);
    y[`${k}_effort`] = mean(s, w, (z) => Math.log(z.youngEffort)) - effort0;
    if (k === 'cap') y.cap_rent_stock = Math.log(mean(s, w, (z) => z.stockRent / z.stock) / stock0);
    if (k === 'bono') y.bono_cost = (base[Q]!.fiscal - s[Q]!.fiscal) / 1e9;
  }
  for (const [k, v] of Object.entries(y)) if (!Number.isFinite(v)) throw new Error(`${k} is ${v}`);
  return y;
}

for (let i = Number(from); i < Number(to); i++) {
  let line: unknown;
  try { line = { i, y: outputs(samples[i]!) }; } catch (e) { line = { i, error: String(e).slice(0, 200) }; }
  process.stdout.write(JSON.stringify(line) + '\n');
}
