// Player-facing layer of the lab prototype: levers -> Policy, the challenge, and headlines.
// Pure functions: the web page only renders what this module decides.
import type { Indicators, ZoneIndicators } from './indicators';
import type { Pack, Policy } from './types';

export interface Levers {
  rentCap: number | null; // EUR/month in the Capital, null = off
  strQuota: number | null; // tourist flats allowed in the Capital, null = off
  vacancySurcharge: number; // 0..1.5 (share of IBI)
  bono: number; // EUR/month for renters aged 18-34, quintiles 1-3
  supply: number; // 1..3: land, permits and licensing speed
  social: number; // public flats started per quarter in the Capital
}

export const DEFAULT_LEVERS: Levers = { rentCap: null, strQuota: null, vacancySurcharge: 0, bono: 0, supply: 1, social: 0 };

export interface LeverRange { min: number; max: number; step: number; /** value a toggle switches on at */ on: number }
export type LeverRanges = Record<keyof Levers, LeverRange>;

/** Ranges of the lab pack. Fixed: the challenge and its neutrality tests are calibrated on them. */
export const LEVER_RANGES: LeverRanges = {
  rentCap: { min: 700, max: 1500, step: 25, on: 1100 },
  strQuota: { min: 0, max: 25_000, step: 1_000, on: 10_000 },
  vacancySurcharge: { min: 0, max: 1.5, step: 0.05, on: 0 },
  bono: { min: 0, max: 400, step: 10, on: 0 },
  supply: { min: 1, max: 3, step: 0.1, on: 1 },
  social: { min: 0, max: 1_500, step: 50, on: 0 },
};

/** Round to 1, 2 or 5 times a power of ten. */
function nice(x: number): number {
  if (!(x > 0)) return 1;
  const e = 10 ** Math.floor(Math.log10(x));
  const f = x / e;
  return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * e;
}
const snap = (x: number, step: number) => Math.round(x / step) * step;

/**
 * Ranges for the levers of one pack, sized to the governed zone at t0. A province with 90,000 dwellings and one with
 * three million cannot share a slider: the local levers are scaled to the zone's own rent, tourist flats and stock.
 */
export function leverRanges(pack: Pack, z0: ZoneIndicators): LeverRanges {
  if (pack.id === 'lab') return LEVER_RANGES;
  const rs = z0.rent < 600 ? 10 : 25;
  const rMin = Math.max(rs, Math.floor((0.6 * z0.rent) / rs) * rs);
  const rMax = Math.ceil((1.3 * z0.rent) / rs) * rs;
  const strMax = nice(Math.max(1.5 * z0.stockStr, 50));
  const strStep = Math.max(1, nice(strMax / 50));
  const socMax = nice(Math.max(0.0015 * z0.stock, 50));
  const socStep = Math.max(1, nice(socMax / 30));
  return {
    ...LEVER_RANGES,
    rentCap: { min: rMin, max: rMax, step: rs, on: Math.max(rMin, snap(0.85 * z0.rent, rs)) },
    strQuota: { min: 0, max: snap(strMax, strStep), step: strStep, on: snap(0.5 * z0.stockStr, strStep) },
    social: { min: 0, max: snap(socMax, socStep), step: socStep, on: 0 },
  };
}

/** Clamp every lever into its range and onto the slider's step grid. Off (null) stays off. */
export function clampLevers(l: Levers, r: LeverRanges): Levers {
  const fit = (k: keyof Levers, v: number) => {
    const { min, max, step } = r[k];
    const x = min + Math.round((Math.min(max, Math.max(min, v)) - min) / step) * step;
    return Math.min(max, Math.round(x * 1e9) / 1e9);
  };
  return {
    rentCap: l.rentCap === null ? null : fit('rentCap', l.rentCap),
    strQuota: l.strQuota === null ? null : fit('strQuota', l.strQuota),
    vacancySurcharge: fit('vacancySurcharge', l.vacancySurcharge),
    bono: fit('bono', l.bono),
    supply: fit('supply', l.supply),
    social: fit('social', l.social),
  };
}

/** Local levers act on the governed zone; the rest are national. */
export function leversToPolicy(l: Levers, pack: Pack, zone = 0): Partial<Policy> {
  const n = pack.zones.length;
  const at = <T>(v: T, off: T) => Array.from({ length: n }, (_, i) => (i === zone ? v : off));
  const k = 1 + (l.supply - 1) / 2; // supply 3 -> elasticity x2 and lag halved
  return {
    rentCap: at(l.rentCap, null),
    strQuota: at(l.strQuota, null),
    vacancySurcharge: l.vacancySurcharge,
    bono: l.bono,
    startsMultiplier: l.supply,
    epsMultiplier: k,
    licenceLag: Math.round(pack.params.L / k),
    socBuild: at(l.social, 0),
  };
}

export interface Scenario { pack?: string; zone?: string; levers: Partial<Levers> }

const ID = /^[a-z][a-z0-9-]{0,39}$/;
const OPTIONAL: (keyof Levers)[] = ['rentCap', 'strQuota'];

/**
 * Reads the scenario from a URL hash. The hash travels in shared links, so it is untrusted: only known keys survive,
 * levers must be finite numbers (or null for the levers that can be switched off) and ids must look like ids.
 * Ranges are applied later with clampLevers, once the pack is known.
 */
export function parseScenario(hash: string): Scenario {
  let raw: unknown;
  try {
    const h = decodeURIComponent(hash.replace(/^#/, ''));
    raw = h ? JSON.parse(h) : {};
  } catch {
    return { levers: {} };
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { levers: {} };
  const o = raw as Record<string, unknown>;
  const out: Scenario = { levers: {} };
  const own = (k: string) => Object.prototype.hasOwnProperty.call(o, k);
  if (own('pack') && typeof o.pack === 'string' && ID.test(o.pack)) out.pack = o.pack;
  if (own('zone') && typeof o.zone === 'string' && ID.test(o.zone)) out.zone = o.zone;
  for (const k of Object.keys(DEFAULT_LEVERS) as (keyof Levers)[]) {
    if (!own(k)) continue;
    const v = o[k];
    if (typeof v === 'number' && Number.isFinite(v)) (out.levers as Record<string, number | null>)[k] = v;
    else if (v === null && OPTIONAL.includes(k)) (out.levers as Record<string, number | null>)[k] = null;
  }
  return out;
}

export const CHALLENGE = {
  quarters: 32,
  zone: 0,
  title: 'Que emanciparse sea posible',
  text: 'En 8 años, baja el esfuerzo de los jóvenes de la Capital por debajo del 46 % sin perder pisos de alquiler largo, sin más hogares en la calle y sin que la cuenta pública empeore más de 1.000 M€ respecto a no hacer nada.',
  effortMax: 0.46,
  fiscalMin: -1_000e6,
};

export interface Goal { id: string; label: string; ok: boolean; value: string }

export function evaluateChallenge(run: Indicators[], base: Indicators[]): Goal[] {
  const Q = CHALLENGE.quarters;
  const z = run[Q]!.zones[CHALLENGE.zone]!;
  const z0 = run[0]!.zones[CHALLENGE.zone]!;
  const dF = run[Q]!.fiscal - base[Q]!.fiscal;
  return [
    { id: 'effort', label: 'Esfuerzo joven < 46 %', ok: z.youngEffort < CHALLENGE.effortMax, value: pct(z.youngEffort) },
    { id: 'rent', label: 'Alquiler largo ≥ hoy', ok: z.stockRent >= z0.stockRent, value: `${thousands(z.stockRent)} (hoy ${thousands(z0.stockRent)})` },
    { id: 'homeless', label: 'Sinhogarismo ≤ hoy', ok: z.homeless <= z0.homeless, value: `${Math.round(z.homeless)} (hoy ${Math.round(z0.homeless)})` },
    { id: 'fiscal', label: 'Coste fiscal ≤ 1.000 M€', ok: dF >= CHALLENGE.fiscalMin, value: `${dF >= 0 ? '+' : ''}${Math.round(dF / 1e6)} M€` },
  ];
}

/**
 * Spain challenge, played in the governed province. Calibrated on 2026-12-13 over the 52 provinces
 * (test/challenge-es.test.ts, VECINOPOLIS_SLOW=1 for all of them):
 * - Targets are against doing nothing in year 8, not against today: in Spain the baseline moves on its own
 *   (migration adds 20 % of long rental stock in eight years), so "no less rental stock than today" would be free.
 * - Effort: 5 % below the province's own baseline. Recalibrated on 2026-12-14 twice: when each province got its
 *   building rate from MIVAU completions, and with F3 block B1 (province income, correlated income and savings,
 *   savings scale). Supply x2.5 lowers effort 3.2-19.2 % and the tourist quota (30 % of t0) plus the full vacancy
 *   surcharge 5.4-19.4 %. Rule: the national 5 % where both routes beat it by half a point or more (Leon, the
 *   tightest, at 5.51 %); elsewhere 85 % of the weaker route, rounded down to half a point (localCut). Three
 *   provinces fall short on supply because they build least (Lugo, Ourense, Zamora: 0.07-0.11 % of the stock a
 *   year) and one on the tourist and vacancy route because it has the fewest empty homes of all 52 (Bizkaia, 5.9 %
 *   of the stock against a median of 15 %). The page says which and why. The slow test checks the rule in all 52.
 * - Public account: national, because the bono, the surcharge and land policy are national. 2,000 M EUR in eight
 *   years is about 250 M EUR a year, the order of magnitude of the real Bono Alquiler Joven. A 300 EUR bono alone
 *   costs about 25,200 M EUR and loses; a rent cap alone loses 6-53 % of the province's long rental stock where it
 *   binds (in Ceuta rents fall in the baseline, a cap at 85 % barely binds and it loses on effort instead).
 */
export type WeakRoute = 'supply' | 'touristAndVacancy';
export const ES_CHALLENGE: {
  effortCut: number;
  fiscalMin: number;
  localCut: Readonly<Record<string, { cut: number; weak: WeakRoute }>>;
} = {
  effortCut: 0.05,
  fiscalMin: -2_000e6,
  localCut: Object.freeze(Object.assign(Object.create(null), {
    lugo: { cut: 0.03, weak: 'supply' },
    ourense: { cut: 0.025, weak: 'supply' },
    zamora: { cut: 0.04, weak: 'supply' },
    bizkaia: { cut: 0.045, weak: 'touristAndVacancy' },
  })),
};

const WHY: Record<WeakRoute, string> = {
  supply: 'Aquí se construye poco, así que liberar suelo baja menos el esfuerzo',
  touristAndVacancy: 'Aquí hay pocas viviendas vacías y turísticas que recuperar, así que el cupo y el recargo bajan menos el esfuerzo',
};

export interface Challenge {
  title: string;
  text: string;
  /** Effort the governed zone must end below (share of income). */
  effortTarget: number;
  evaluate: (run: Indicators[], base: Indicators[]) => Goal[];
}

/** Integer with a dot every three digits from 1.000 on (es-ES locales leave 4-digit numbers ungrouped). */
const grouped = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const signedMeur = (x: number) => `${x >= 0 ? '+' : '\u2212'}${grouped(Math.abs(x / 1e6))} M€`;

/** The challenge of a pack, for the zone the player governs; null if the pack has none. */
export function challengeFor(packId: string, zone: number, base: Indicators[], place: string): Challenge | null {
  const Q = CHALLENGE.quarters;
  if (packId === 'lab') {
    return { title: CHALLENGE.title, text: CHALLENGE.text, effortTarget: CHALLENGE.effortMax, evaluate: evaluateChallenge };
  }
  if (packId !== 'es' || !base[Q]?.zones[zone]) return null;
  const eB = base[Q]!.zones[zone]!.youngEffort;
  const own = ES_CHALLENGE.localCut[base[Q]!.zones[zone]!.id];
  const target = Math.floor(1000 * eB * (1 - (own?.cut ?? ES_CHALLENGE.effortCut))) / 1000;
  const why = own === undefined ? '' : ` ${WHY[own.weak]}: el objetivo es un ${pct(own.cut)} menos que sin hacer nada, y no el ${pct(ES_CHALLENGE.effortCut)} del resto de España.`;
  const budget = grouped(-ES_CHALLENGE.fiscalMin / 1e6);
  return {
    title: `Que emanciparse sea posible en ${place}`,
    text: `En 8 años, baja el esfuerzo de los jóvenes de ${place} por debajo del ${pct(target)} (sin hacer nada acabaría en el ${pct(eB)}), sin perder pisos de alquiler largo ni sumar hogares sin techo respecto a no hacer nada, y sin que la cuenta pública del Estado empeore más de ${budget} M€.${why}`,
    effortTarget: target,
    evaluate: (run, b) => {
      const z = run[Q]!.zones[zone]!;
      const bz = b[Q]!.zones[zone]!;
      const dF = run[Q]!.fiscal - b[Q]!.fiscal;
      return [
        { id: 'effort', label: `Esfuerzo joven < ${pct(target)}`, ok: z.youngEffort < target, value: pct(z.youngEffort) },
        { id: 'rent', label: 'Alquiler largo ≥ sin cambios', ok: z.stockRent >= bz.stockRent, value: `${thousands(z.stockRent)} (sin cambios ${thousands(bz.stockRent)})` },
        { id: 'homeless', label: 'Sinhogarismo ≤ sin cambios', ok: z.homeless <= bz.homeless, value: `${Math.round(z.homeless)} (sin cambios ${Math.round(bz.homeless)})` },
        { id: 'fiscal', label: `Coste fiscal ≤ ${budget} M€`, ok: dF >= ES_CHALLENGE.fiscalMin, value: signedMeur(dF) },
      ];
    },
  };
}

/**
 * Headlines from the largest effects against "doing nothing". Neutral by construction: they report the
 * size and the side effect, never a judgement.
 */
export function headlines(run: Indicators[], base: Indicators[], q: number, zone = 0, max = 3): string[] {
  if (q === 0) return ['Año 0: punto de partida, antes de cualquier cambio.'];
  const z = run[q]!.zones[zone]!;
  const b = base[q]!.zones[zone]!;
  const years = q % 4 === 0 ? `${q / 4} años` : `${(q / 4).toFixed(1)} años`;
  const items: { w: number; text: string }[] = [];
  const rel = (a: number, c: number) => (c === 0 ? 0 : a / c - 1);
  const add = (r: number, text: string) => Math.abs(r) >= 0.02 && items.push({ w: Math.abs(r), text });

  const rRent = rel(z.rent, b.rent);
  add(rRent, `El alquiler de un contrato nuevo ${rRent < 0 ? 'baja' : 'sube'} un ${pctAbs(rRent)} en ${years} respecto a no hacer nada`);
  if (z.rent < z.rentShadow * 0.97) {
    items.push({ w: rel(z.rentShadow, z.rent), text: `El tope muerde: sin él, el alquiler estaría en ${eur(z.rentShadow)}; la cola de candidatos por piso se alarga` });
  }
  const rStock = rel(z.stockRent, b.stockRent);
  add(rStock, `${rStock < 0 ? 'Se pierden' : 'Se suman'} ${thousands(Math.abs(z.stockRent - b.stockRent))} pisos de alquiler largo`);
  const rTemp = rel(z.stockTemp, b.stockTemp);
  add(rTemp * 0.8, `Los pisos de temporada y por habitaciones ${rTemp < 0 ? 'caen' : 'crecen'} un ${pctAbs(rTemp)}`);
  const rStr = rel(z.stockStr, b.stockStr);
  add(rStr * 0.15, `Los pisos turísticos ${rStr < 0 ? 'caen' : 'crecen'} un ${pctAbs(rStr)}`);
  const rP = rel(z.price, b.price);
  add(rP, `El precio de compra ${rP < 0 ? 'baja' : 'sube'} un ${pctAbs(rP)}`);
  const rH = rel(z.homeless, b.homeless);
  add(rH * 0.7, `${rH < 0 ? 'Bajan' : 'Suben'} un ${pctAbs(rH)} los hogares sin techo`);
  const dE = z.youngEmancipation - b.youngEmancipation;
  add(dE * 4, `La emancipación joven ${dE < 0 ? 'retrocede' : 'avanza'} ${Math.abs(100 * dE).toFixed(1).replace('.', ',')} puntos`);
  const dF = run[q]!.fiscal - base[q]!.fiscal;
  if (Math.abs(dF) > 200e6) items.push({ w: Math.min(Math.abs(dF) / 5e9, 0.5), text: `Cuenta pública: ${dF > 0 ? 'ingresa' : 'gasta'} ${Math.round(Math.abs(dF) / 1e6).toLocaleString('es-ES')} M€ más que sin cambios` });

  items.sort((x, y) => y.w - x.w);
  return items.length ? items.slice(0, max).map((x) => x.text) : [`Tras ${years}, nada se mueve más de un 2 % respecto a no hacer nada.`];
}

export const pct = (x: number) => `${(100 * x).toFixed(1).replace('.', ',')} %`;
const pctAbs = (x: number) => `${Math.abs(100 * x).toFixed(0)} %`;
export const eur = (x: number) => `${Math.round(x).toLocaleString('es-ES')} €`;
export const thousands = (x: number) => (Math.abs(x) >= 10_000 ? `${(x / 1000).toFixed(0)} mil` : Math.round(x).toLocaleString('es-ES'));

export type { ZoneIndicators };
