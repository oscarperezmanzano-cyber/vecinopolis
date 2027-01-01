// Simulation worker: runs the engine off the main thread so the page stays responsive (the Spain pack takes about
// a second per run). The base run of each pack is computed once and kept. The expert mode starts a second one of these for its
// own work, which is longer: the game must not wait for it.
import { explain, explainRest } from '../src/contributions';
import { DEFAULT_LEVERS, leversToPolicy, type Levers } from '../src/game';
import type { Indicators } from '../src/indicators';
import { simulate } from '../src/simulate';
import type { Pack } from '../src/types';
import { compare, design, trial } from '../src/uncertainty';
import { TESTS, type CompareReply, type CompareRequest, type ExpertReply, type ExpertRequest } from './expert-jobs';
import { packEntry } from './packs';

export interface SimRequest { id: number; pack: string; zone: number; levers: Levers; quarters: number }
export interface SimReply {
  id: number;
  pack: string;
  zones: { id: string; name: string }[];
  base: Indicators[];
  series: Indicators[];
  ms: number;
  error?: string;
}

const cache = new Map<string, { pack: Pack; base: Indicators[]; quarters: number }>();

function baseFor(id: string, quarters: number): { pack: Pack; base: Indicators[] } {
  const hit = cache.get(id);
  if (hit && hit.quarters === quarters) return hit;
  const entry = packEntry(id);
  if (!entry) throw new Error(`unknown pack ${id}`);
  const pack = entry.load();
  const base = simulate(pack, { quarters }).series;
  const out = { pack, base, quarters };
  cache.set(id, out);
  return out;
}

const isDefault = (l: Levers) => (Object.keys(DEFAULT_LEVERS) as (keyof Levers)[]).every((k) => l[k] === DEFAULT_LEVERS[k]);

export function handle(req: SimRequest): SimReply {
  const t = performance.now();
  try {
    const { pack, base } = baseFor(req.pack, req.quarters);
    const series = isDefault(req.levers) ? base : simulate(pack, { quarters: req.quarters, policy: leversToPolicy(req.levers, pack, req.zone) }).series;
    return { id: req.id, pack: req.pack, zones: pack.zones.map((z) => ({ id: z.id, name: z.name })), base, series, ms: performance.now() - t };
  } catch (e) {
    return { id: req.id, pack: req.pack, zones: [], base: [], series: [], ms: performance.now() - t, error: String(e) };
  }
}

const packs = new Map<string, Pack>();
function packOf(id: string): Pack {
  const entry = packEntry(id);
  if (!entry) throw new Error(`unknown pack ${id}`);
  if (!packs.has(id)) packs.set(id, entry.load());
  return packs.get(id)!;
}

export function handleExpert(r: ExpertRequest): ExpertReply {
  const { id, kind } = r;
  try {
    const pack = packOf(r.pack);
    if (kind === 'tests') return { id, kind, trials: design(TESTS).slice(r.from, r.to).map((x) => trial(pack, r.zone, r.levers, r.quarters, x)) };
    return { id, kind, e: (kind === 'zone' ? explain : explainRest)(pack, r.zone, r.levers, r.quarters) };
  } catch (e) {
    return { id, kind, error: String(e) };
  }
}

export function handleCompare(r: CompareRequest): CompareReply {
  const { id, kind } = r;
  try {
    const pack = packOf(r.pack);
    const draws = r.to === undefined ? [{}] : design(TESTS).slice(r.from, r.to);
    return { id, kind, results: draws.map((x) => compare(pack, r.zone, r.sets, r.quarters, x)) };
  } catch (e) {
    return { id, kind, error: String(e) };
  }
}

export function startWorker(): void {
  const scope = self as unknown as { onmessage: ((e: MessageEvent<SimRequest | ExpertRequest | CompareRequest>) => void) | null; postMessage: (m: SimReply | ExpertReply | CompareReply) => void };
  scope.onmessage = (e) => scope.postMessage(!('kind' in e.data) ? handle(e.data) : e.data.kind === 'compare' ? handleCompare(e.data) : handleExpert(e.data));
}
