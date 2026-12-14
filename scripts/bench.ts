// Engine benchmark: the Spain pack, or its 52 provinces tiled TILES times (TILES=8: 416 zones).
// Spec target (section 345): 80 quarters x 400 zones in under 1 s. Usage: TILES=8 npm run bench
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { basePolicy, initWorld } from '../src/init';
import { parsePack } from '../src/packio';
import { simulate } from '../src/simulate';

const es = parsePack(JSON.parse(readFileSync(new URL('../packs/es.json', import.meta.url), 'utf8')));
const k = Number(process.env.TILES ?? 1);
const n = es.zones.length;
const big = {
  ...es,
  zones: Array.from({ length: k * n }, (_, i) => ({ ...es.zones[i % n]!, id: `${es.zones[i % n]!.id}-${Math.floor(i / n)}` })),
  dist: Array.from({ length: k * n }, (_, i) => Array.from({ length: k * n }, (_, j) => es.dist[i % n]![j % n]! + (Math.floor(i / n) === Math.floor(j / n) ? 0 : 0.5))),
  baseShock: { ...es.baseShock, str: Array.from({ length: k * n }, (_, i) => es.baseShock.str[i % n]!), intl: es.baseShock.intl * k },
};
for (let r = 0; r < Number(process.env.REPS ?? 2); r++) {
  const t0 = performance.now();
  initWorld(big, basePolicy(big));
  const t1 = performance.now();
  simulate(big, { quarters: 80, strict: false });
  const t2 = performance.now();
  simulate(big, { quarters: 80, strict: false });
  const t3 = performance.now();
  console.log(`${big.zones.length} zones: calib ${(t1 - t0).toFixed(0)} ms | 80q first run ${(t2 - t1).toFixed(0)} ms | 80q with cached t0 ${(t3 - t2).toFixed(0)} ms`);
}
