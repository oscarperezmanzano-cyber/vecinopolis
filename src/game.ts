// Player-facing layer of the lab prototype: levers -> Policy, the challenge, and headlines.
// Pure functions: the web page only renders what this module decides.
import esTable from '../packs/es-challenges.json';
import type { Indicators, ZoneIndicators } from './indicators';
import type { Pack, Policy } from './types';

export interface Levers {
  rentCap: number | null; // EUR/month in the Capital, null = off
  strQuota: number | null; // tourist flats allowed in the Capital, null = off
  vacancySurcharge: number; // 0..1.5 (share of IBI), charged to params.vacancyReach of the empty homes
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

export interface Scenario { pack?: string; zone?: string; challenge?: ChallengeChoice; view?: 'expert'; levers: Partial<Levers> }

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
  if (own('challenge') && typeof o.challenge === 'string' && Object.hasOwn(CHALLENGE_NAMES, o.challenge)) out.challenge = o.challenge as ChallengeChoice;
  if (own('view') && o.view === 'expert') out.view = 'expert';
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
    { id: 'rent', label: 'Alquiler largo ≥ hoy', ok: longLets(z) >= longLets(z0), value: `${thousands(longLets(z))} (hoy ${thousands(longLets(z0))})` },
    { id: 'homeless', label: 'Sinhogarismo ≤ hoy', ok: z.homeless <= z0.homeless, value: `${Math.round(z.homeless)} (hoy ${Math.round(z0.homeless)})` },
    { id: 'fiscal', label: 'El sector público gasta como mucho 1.000 M€ más', ok: dF >= CHALLENGE.fiscalMin, value: publicAccount(dF) },
  ];
}

/**
 * Spain challenges, played in the governed province. Each asks for one thing to be clearly better than doing nothing in
 * year 8, and for the other two and the public account not to be worse. Against doing nothing, not against today: the
 * baseline moves on its own, so "no worse than today" would be free in some provinces and impossible in others.
 *
 * The targets are not chosen by hand. packs/es-challenges.json (npm run challenges) holds, for each province, what two
 * routes achieve: more land and faster permits (supply x2.5), and public action: a quota on tourist flats (30 % of t0),
 * the full surcharge on empty homes and the public housing that fits in the budget (scripts/routes.ts). The target is the national 5 % where both routes beat it by half a point or more, and 85 % of
 * the weaker route, rounded down to half a point, where they do not; under 1 % there is no challenge and the page says why.
 * So the same rule leaves both routes open everywhere, and a rent cap alone or a subsidy alone never wins
 * (test/challenge-es.test.ts, VECINOPOLIS_SLOW=1 for all the provinces).
 *
 * Public account: national, because the bono, the surcharge and land policy are national. 2,000 M EUR in eight years is
 * about 250 M EUR a year, the order of magnitude of the real Bono Alquiler Joven.
 */
export type WeakRoute = 'supply' | 'publicAction';
export type ChallengeId = 'effort' | 'rent' | 'homeless';
export const CHALLENGE_IDS: readonly ChallengeId[] = ['effort', 'rent', 'homeless'];
export type ChallengeChoice = ChallengeId | 'none';
export const CHALLENGE_NAMES: Record<ChallengeChoice, string> = {
  effort: 'Que emanciparse sea posible', rent: 'Más pisos en alquiler', homeless: 'Menos gente en la calle', none: 'Sin reto, a mi aire',
};
export interface LocalTarget { cut: number; weak: WeakRoute }
export type ChallengeTable = Record<string, Record<ChallengeId, LocalTarget>>;
export const ES_CHALLENGE = { national: 0.05, margin: 0.005, share: 0.85, least: 0.01, fiscalMin: -2_000e6 } as const;

/** The target the rule gives to a route pair: gains are relative improvements over doing nothing (positive = better). */
export function targetFor(supply: number, publicAction: number): LocalTarget {
  const weak: WeakRoute = supply <= publicAction ? 'supply' : 'publicAction';
  const gain = Math.min(supply, publicAction);
  const { national, margin, share, least } = ES_CHALLENGE;
  const cut = gain >= national + margin ? national : Math.floor(200 * share * gain + 1e-9) / 200;
  return { cut: cut >= least ? cut : 0, weak };
}

/** Flats let on long contracts, private and public: a public flat is as much of a home to rent as a private one. */
export const longLets = (z: ZoneIndicators): number => z.stockRent + z.stockSoc;

/** Improvement of each challenge's magnitude over doing nothing, as a share. */
export const gainOf = (id: ChallengeId, z: ZoneIndicators, b: ZoneIndicators): number =>
  id === 'rent' ? longLets(z) / longLets(b) - 1 : id === 'effort' ? 1 - z.youngEffort / b.youngEffort : 1 - z.homeless / b.homeless;

const ES_TABLE = esTable as ChallengeTable;

const WHY: Record<WeakRoute, string> = {
  supply: 'construir más',
  publicAction: 'sumar cupo turístico, recargo a las vacías y vivienda pública',
};

export interface Challenge {
  id: ChallengeId;
  title: string;
  text: string;
  /** False where the province gives no room for it: `text` says why and there is nothing to evaluate. */
  offered: boolean;
  evaluate: (run: Indicators[], base: Indicators[]) => Goal[];
}

/** Integer with a dot every three digits from 1.000 on (es-ES locales leave 4-digit numbers ungrouped). */
export const grouped = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
/** What the public sector (the surcharge is municipal, the rest is not) spends or takes in against doing nothing, in words: a bare sign was read the wrong way round. */
export const publicAccount = (d: number): string => (Math.abs(d) < 0.5e6 ? 'igual' : `${d > 0 ? 'ingresa' : 'gasta'} ${grouped(Math.abs(d) / 1e6)} M€ más`);

const TITLES: Record<ChallengeId, (place: string) => string> = {
  effort: (p) => `Que emanciparse sea posible en ${p}`,
  rent: (p) => `Más pisos en alquiler en ${p}`,
  homeless: (p) => `Menos gente en la calle en ${p}`,
};

/** How a challenge stands, in the few words that fit in the bar at the foot of a phone. */
export const challengeStatus = (offered: boolean, goals: Goal[]): string =>
  !offered ? 'no se ofrece aquí' : goals.every((g) => g.ok) ? 'superado' : `${goals.filter((g) => g.ok).length} de ${goals.length}`;

/** The challenge `id` of a pack, for the zone the player governs; null if the pack does not have it. */
export function challengeFor(packId: string, zone: number, base: Indicators[], place: string, id: ChallengeId = 'effort', table: ChallengeTable = ES_TABLE): Challenge | null {
  const Q = CHALLENGE.quarters;
  if (packId === 'lab') {
    return id === 'effort' ? { id, title: CHALLENGE.title, text: CHALLENGE.text, offered: true, evaluate: evaluateChallenge } : null;
  }
  const bz = base[Q]?.zones[zone];
  if (packId !== 'es' || !bz) return null;
  const local = Object.hasOwn(table, bz.id) ? table[bz.id]![id] : undefined;
  if (!local) return null;
  const title = TITLES[id](place);
  if (local.cut === 0) {
    return { id, title, offered: false, text: `En ${place} este reto no se ofrece: ${WHY[local.weak]} apenas cambia las cosas, y no sería justo pedir algo que solo se consigue por un camino. Puedes probar las palancas igual o elegir otra provincia.`, evaluate: () => [] };
  }
  const budget = grouped(-ES_CHALLENGE.fiscalMin / 1e6);
  const k = (x: ChallengeId) => (x === id ? local.cut : 0);
  const limit = { // a whole tenth, so that the figure shown is the one that counts; upwards, or it would ask for more than the rule
    effort: id === 'effort' ? Math.ceil(1000 * bz.youngEffort * (1 - k('effort')) - 1e-9) / 1000 : bz.youngEffort,
    rent: id === 'rent' ? Math.ceil(longLets(bz) * (1 + k('rent'))) : longLets(bz),
    homeless: bz.homeless * (1 - k('homeless')), // asked as a percentage: small provinces have a few dozen
  };
  const ask: Record<ChallengeId, string> = {
    effort: `baja el esfuerzo de los jóvenes de ${place} por debajo del ${pct(limit.effort)} (sin hacer nada acabaría en el ${pct(bz.youngEffort)})`,
    rent: `consigue en ${place} al menos ${grouped(limit.rent)} pisos de alquiler largo, privados o públicos (sin hacer nada habría ${grouped(longLets(bz))})`,
    homeless: `reduce en ${place} los hogares sin techo al menos un ${pct(local.cut)} (sin hacer nada serían ${grouped(bz.homeless)})`,
  };
  const rest: Record<ChallengeId, string> = {
    effort: 'sin perder pisos de alquiler largo ni sumar hogares sin techo',
    rent: 'sin que suba el esfuerzo de los jóvenes ni haya más hogares sin techo',
    homeless: 'sin que suba el esfuerzo de los jóvenes ni se pierdan pisos de alquiler largo',
  };
  const why = local.cut >= ES_CHALLENGE.national ? '' : ` Aquí se pide un ${pct(local.cut)} y no un ${pct(ES_CHALLENGE.national)}: es lo que alcanza aquí ${WHY[local.weak]}, y el reto tiene que poder ganarse por más de un camino.`;
  return {
    id, title, offered: true,
    text: `En 8 años, ${ask[id]}, ${rest[id]} respecto a no hacer nada, y sin que la cuenta pública empeore más de ${budget} M€.${why}`,
    evaluate: (run, b) => {
      const z = run[Q]!.zones[zone]!;
      const dF = run[Q]!.fiscal - b[Q]!.fiscal;
      const goals: Record<ChallengeId, Goal> = {
        effort: { id: 'effort', label: id === 'effort' ? `Esfuerzo joven < ${pct(limit.effort)}` : 'Esfuerzo joven ≤ sin cambios', ok: id === 'effort' ? z.youngEffort < limit.effort : z.youngEffort <= limit.effort, value: pct(z.youngEffort) },
        rent: { id: 'rent', label: id === 'rent' ? `Alquiler largo ≥ ${grouped(limit.rent)}` : 'Alquiler largo ≥ sin cambios', ok: longLets(z) >= limit.rent, value: `${thousands(longLets(z))} (sin cambios ${thousands(longLets(bz))})` },
        homeless: { id: 'homeless', label: id === 'homeless' ? `Sin techo: −${pct(local.cut)} o más` : 'Sinhogarismo ≤ sin cambios', ok: z.homeless <= limit.homeless, value: `${grouped(z.homeless)} (sin cambios ${grouped(bz.homeless)})` },
      };
      return [goals[id], ...CHALLENGE_IDS.filter((x) => x !== id).map((x) => goals[x]),
        { id: 'fiscal', label: `El sector público gasta como mucho ${budget} M€ más`, ok: dF >= ES_CHALLENGE.fiscalMin, value: publicAccount(dF) }];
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
  const years = `${inYears(q)} ${q === 4 ? 'año' : 'años'}`;
  const items: { w: number; text: string }[] = [];
  const rel = (a: number, c: number) => (c === 0 ? 0 : a / c - 1);
  const add = (r: number, text: string) => Math.abs(r) >= 0.02 && items.push({ w: Math.abs(r), text });

  const rRent = rel(z.rent, b.rent);
  add(rRent, `El alquiler de un contrato nuevo ${rRent < 0 ? 'baja' : 'sube'} un ${pctAbs(rRent)} en ${years} respecto a no hacer nada`);
  if (z.rent < z.rentShadow * 0.97) {
    items.push({ w: rel(z.rentShadow, z.rent), text: `El tope muerde: sin él, el alquiler estaría en ${eur(z.rentShadow)}` });
  }
  const rStock = rel(longLets(z), longLets(b));
  add(rStock, `${rStock < 0 ? 'Se pierden' : 'Se suman'} ${thousands(Math.abs(longLets(z) - longLets(b)))} pisos de alquiler largo`);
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
  if (Math.abs(dF) > 200e6) items.push({ w: Math.min(Math.abs(dF) / 5e9, 0.5), text: `Cuenta pública: ${dF > 0 ? 'ingresa' : 'gasta'} ${grouped(Math.abs(dF) / 1e6)} M€ más que sin cambios` });

  items.sort((x, y) => y.w - x.w);
  return items.length ? items.slice(0, max).map((x) => x.text) : [`Tras ${years}, nada se mueve más de un 2 % respecto a no hacer nada.`];
}

export const pct = (x: number) => `${(100 * x).toFixed(1).replace('.', ',')} %`;
const pctAbs = (x: number) => `${Math.abs(100 * x).toFixed(0)} %`;
export const eur = (x: number) => `${grouped(x)} €`;
/** A quarter of the run, in years: 21 -> '5,25'. */
export const inYears = (q: number) => String(q / 4).replace('.', ',');
export const thousands = (x: number) => (Math.abs(x) >= 10_000 ? `${(x / 1000).toFixed(0)} mil` : grouped(x));

export type { ZoneIndicators };
