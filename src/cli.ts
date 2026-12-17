// Usage:
//   npm run sim -- [--pack lab|es|<pack.json>] [--quarters 40] [--policy <json|file>] [--json]
//   npm run sim -- --pack <pack.json> --shocks <json|file> --params <json|file> --fields price,rent --json
// The F3 fit calls the second form: the engine is the only model, Python only drives it (spec F3, section 2 B2).
// --shocks sets the number of quarters (one step per entry) unless --quarters is given. No I/O besides reading the
// inputs and writing stdout.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { lab } from '../packs/lab';
import { validatePack } from './init';
import type { ZoneIndicators } from './indicators';
import { parsePack, parseParamOverrides, parseShocks } from './packio';
import { simulate } from './simulate';
import type { Pack, Policy } from './types';

const BUILTIN: Record<string, () => Pack> = {
  lab: () => lab,
  es: () => loadPack(new URL('../packs/es.json', import.meta.url)),
};

function loadPack(where: string | URL): Pack {
  return parsePack(JSON.parse(readFileSync(where, 'utf8')));
}

/** An argument given inline (starts with `{`) or as a path to a JSON file. */
function jsonArg(raw: string): unknown {
  return JSON.parse(raw.trim().startsWith('{') ? raw : readFileSync(raw, 'utf8'));
}

const ZONE_FIELDS = new Set<string>([
  'rent', 'rentShadow', 'rentTemp', 'price', 'youngEffort', 'overburden', 'youngEmancipation', 'homeless', 'vacancyRate',
  'stockRent', 'stockTemp', 'stockStr', 'stockVacant', 'stock', 'stockOwn', 'stockSoc', 'stockSecond', 'transactions',
  'completions', 'households',
] satisfies (keyof ZoneIndicators)[]);

export function run(argv: string[]): string {
  const arg = (name: string): string | undefined => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const which = arg('pack') ?? 'lab';
  let pack = Object.hasOwn(BUILTIN, which) ? BUILTIN[which]!() : loadPack(which);
  const rawParams = arg('params');
  if (rawParams) pack = { ...pack, params: parseParamOverrides(jsonArg(rawParams), pack.params) };
  const errs = validatePack(pack);
  if (errs.length) throw new Error(`Invalid pack: ${errs.join('; ')}`);

  const rawShocks = arg('shocks');
  const shocks = rawShocks ? parseShocks(jsonArg(rawShocks), pack) : undefined;
  const rawPolicy = arg('policy');
  const policy: Partial<Policy> = rawPolicy ? (jsonArg(rawPolicy) as Partial<Policy>) : {};
  const rawQuarters = arg('quarters');
  if (rawQuarters !== undefined && !/^\d+$/.test(rawQuarters)) throw new Error('--quarters: expected a whole number');
  const quarters = Number(rawQuarters ?? shocks?.path.length ?? 40);
  if (shocks && quarters > shocks.path.length) throw new Error(`--quarters ${quarters} is longer than the shock path (${shocks.path.length})`);
  const fields = arg('fields')?.split(',').map((f) => f.trim());
  for (const f of fields ?? []) if (!ZONE_FIELDS.has(f)) throw new Error(`--fields: unknown field ${f}`);

  // The start is calibrated to the conditions of the path's first quarter, so a run starts at rest instead of
  // jumping in its first step when those conditions differ from the pack's base shock.
  if (shocks) pack = { ...pack, baseShock: shocks.path[0]! };
  const res = simulate(pack, { quarters, policy, ...(shocks ? { shocks: (t: number) => shocks.path[t]! } : {}) });

  if (argv.includes('--json')) {
    const series = fields
      ? res.series.map((s) => ({
          t: s.t,
          fiscal: s.fiscal,
          zones: s.zones.map((z) => Object.fromEntries([['id', z.id], ...fields.map((f) => [f, z[f as keyof ZoneIndicators]])])),
        }))
      : res.series;
    return JSON.stringify({ pack: pack.id, ...(shocks?.start ? { start: shocks.start } : {}), series });
  }
  const pct = (x: number) => (100 * x).toFixed(1).padStart(5) + '%';
  const eur = (x: number) => Math.round(x).toLocaleString('es-ES').padStart(9);
  const out: string[] = [];
  for (const zi of pack.zones.map((_, i) => i)) {
    out.push(`\n${pack.zones[zi]!.name}`);
    out.push('  año   alquiler  sombra  temporada     precio  esfuerzo  sobrecarga  emancip  sinhogar  alq.largo  temporada  turístico  vacías');
    for (const s of res.series.filter((x) => x.t % 4 === 0)) {
      const z = s.zones[zi]!;
      out.push(
        `  ${String(s.t / 4).padStart(3)} ${eur(z.rent)} ${eur(z.rentShadow)} ${eur(z.rentTemp)} ${eur(z.price)}  ${pct(z.youngEffort)}      ${pct(z.overburden)}   ${pct(z.youngEmancipation)} ${eur(z.homeless)} ${eur(z.stockRent)}  ${eur(z.stockTemp)}  ${eur(z.stockStr)} ${eur(z.stockVacant)}`,
      );
    }
  }
  const last = res.series.at(-1)!;
  out.push(`\nSaldo fiscal acumulado: ${eur(last.fiscal)} EUR · paquete «${pack.name}»${pack.synthetic ? ' (sintético)' : ''}`);
  return out.join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.stdout.write(run(process.argv.slice(2)) + '\n');
}
