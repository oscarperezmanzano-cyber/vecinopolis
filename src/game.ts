// Player-facing layer of the lab prototype: levers -> Policy, the challenge, and headlines.
// Pure functions: the web page only renders what this module decides.
import type { Indicators, ZoneIndicators } from './indicators';
import type { Policy } from './types';

export interface Levers {
  rentCap: number | null; // EUR/month in the Capital, null = off
  strQuota: number | null; // tourist flats allowed in the Capital, null = off
  vacancySurcharge: number; // 0..1.5 (share of IBI)
  bono: number; // EUR/month for renters aged 18-34, quintiles 1-3
  supply: number; // 1..3: land, permits and licensing speed
  social: number; // public flats started per quarter in the Capital
}

export const DEFAULT_LEVERS: Levers = { rentCap: null, strQuota: null, vacancySurcharge: 0, bono: 0, supply: 1, social: 0 };

export const LEVER_RANGES = {
  rentCap: { min: 700, max: 1500, step: 25 },
  strQuota: { min: 0, max: 25_000, step: 1_000 },
  vacancySurcharge: { min: 0, max: 1.5, step: 0.05 },
  bono: { min: 0, max: 400, step: 10 },
  supply: { min: 1, max: 3, step: 0.1 },
  social: { min: 0, max: 1_500, step: 50 },
} as const;

/** Base licence-and-build lag of the lab pack, in quarters. */
const BASE_LAG = 10;

export function leversToPolicy(l: Levers): Partial<Policy> {
  const k = 1 + (l.supply - 1) / 2; // supply 3 -> elasticity x2 and lag halved
  return {
    rentCap: [l.rentCap, null, null],
    strQuota: [l.strQuota, null, null],
    vacancySurcharge: l.vacancySurcharge,
    bono: l.bono,
    startsMultiplier: l.supply,
    epsMultiplier: k,
    licenceLag: Math.round(BASE_LAG / k),
    socBuild: [l.social, 0, 0],
  };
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
 * Headlines from the largest effects against "doing nothing". Neutral by construction: they report the
 * size and the side effect, never a judgement.
 */
export function headlines(run: Indicators[], base: Indicators[], q: number, zone = 0, max = 3): string[] {
  if (q === 0) return ['Año 0: el laboratorio arranca en su situación inicial.'];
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
