// Usage: npm run sim -- [--quarters 40] [--policy '{"rentCap":[1100,null,null]}'] [--json]
import { readFileSync } from 'node:fs';
import { lab } from '../packs/lab';
import { simulate } from './simulate';
import type { Pack, Policy } from './types';

const PACKS: Record<string, Pack> = { lab };

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function main(): void {
  const pack = PACKS[arg('pack') ?? 'lab'];
  if (!pack) throw new Error(`Unknown pack. Available: ${Object.keys(PACKS).join(', ')}`);
  const raw = arg('policy');
  const policy: Partial<Policy> = raw ? JSON.parse(raw.trim().startsWith('{') ? raw : readFileSync(raw, 'utf8')) : {};
  const quarters = Number(arg('quarters') ?? 40);
  const res = simulate(pack, { quarters, policy });
  if (process.argv.includes('--json')) {
    process.stdout.write(JSON.stringify(res.series) + '\n');
    return;
  }
  const pct = (x: number) => (100 * x).toFixed(1).padStart(5) + '%';
  const eur = (x: number) => Math.round(x).toLocaleString('es-ES').padStart(9);
  for (const zi of pack.zones.map((_, i) => i)) {
    console.log(`\n${pack.zones[zi]!.name}`);
    console.log('  año   alquiler  sombra  temporada     precio  esfuerzo  sobrecarga  emancip  sinhogar  alq.largo  temporada  turístico  vacías');
    for (const s of res.series.filter((x) => x.t % 4 === 0)) {
      const z = s.zones[zi]!;
      console.log(
        `  ${String(s.t / 4).padStart(3)} ${eur(z.rent)} ${eur(z.rentShadow)} ${eur(z.rentTemp)} ${eur(z.price)}  ${pct(z.youngEffort)}      ${pct(z.overburden)}   ${pct(z.youngEmancipation)} ${eur(z.homeless)} ${eur(z.stockRent)}  ${eur(z.stockTemp)}  ${eur(z.stockStr)} ${eur(z.stockVacant)}`,
      );
    }
  }
  const last = res.series.at(-1)!;
  console.log(`\nSaldo fiscal acumulado: ${eur(last.fiscal)} EUR · paquete «${pack.name}»${pack.synthetic ? ' (sintético)' : ''}`);
}

main();
