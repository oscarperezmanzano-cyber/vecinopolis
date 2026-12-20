// Targets of the Spain challenges by province: what each of the two routes of the neutrality rule achieves (src/game.ts).
// Usage: npm run challenges (prints) | npm run challenges -- --apply (writes packs/es-challenges.json). About two minutes.
import { readFileSync, writeFileSync } from 'node:fs';
import { CHALLENGE_IDS, gainOf, targetFor, type ChallengeTable } from '../src/game';
import { parsePack } from '../src/packio';
import { esRuns } from './routes';

const file = new URL('../packs/es-challenges.json', import.meta.url);
const es = parsePack(JSON.parse(readFileSync(new URL('../packs/es.json', import.meta.url), 'utf8')));
const runs = esRuns(es);
const table: ChallengeTable = {};
es.zones.forEach((z, i) => {
  const at = (k: 'nothing' | 'supply' | 'touristAndVacancy') => runs(k, i).at(-1)!.zones[i]!;
  const gain = (id: (typeof CHALLENGE_IDS)[number], k: 'supply' | 'touristAndVacancy') => gainOf(id, at(k), at('nothing'));
  table[z.id] = Object.fromEntries(CHALLENGE_IDS.map((id) => [id, targetFor(gain(id, 'supply'), gain(id, 'touristAndVacancy'))])) as ChallengeTable[string];
  console.log(z.id.padEnd(24), CHALLENGE_IDS.map((id) => `${id} ${(100 * gain(id, 'supply')).toFixed(1)}/${(100 * gain(id, 'touristAndVacancy')).toFixed(1)} -> ${(100 * table[z.id]![id].cut).toFixed(1)}`).join('   '));
});
if (process.argv.includes('--apply')) {
  writeFileSync(file, JSON.stringify(table, null, 1) + '\n');
  console.log('wrote packs/es-challenges.json');
} else console.log('DRY RUN: nothing written');
