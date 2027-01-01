// The six figures of the page: how each one is read from a run, written and compared with doing nothing. The game shows them as
// cards (web/app.ts) and the expert mode takes them apart (web/expert.ts).
import type { Outcome } from '../src/contributions';
import { eur, grouped, longLets, pct, thousands } from '../src/game';
import type { Indicators, ZoneIndicators } from '../src/indicators';

export interface CardDef<Id extends string = string> { id: Id; label: string; get: (z: ZoneIndicators, s: Indicators) => number; fmt: (v: number) => string; better: 1 | -1; note: string; map?: boolean }
export const CARDS: CardDef<Outcome>[] = [
  { id: 'rent', label: 'Alquiler, contrato nuevo', get: (z) => z.rent, fmt: eur, better: -1, note: 'Lo que se firma hoy por un piso medio de alquiler largo.', map: true },
  { id: 'effort', label: 'Esfuerzo de un joven', get: (z) => z.youngEffort, fmt: pct, better: -1, note: 'Alquiler (menos el bono) sobre el ingreso medio de un hogar de 18-34 años.', map: true },
  { id: 'eman', label: 'Jóvenes emancipados', get: (z) => z.youngEmancipation, fmt: pct, better: 1, note: 'Hogares de 18-34 años con casa propia, de alquiler o pública.', map: true },
  { id: 'stock', label: 'Pisos de alquiler largo', get: longLets, fmt: thousands, better: 1, note: 'Viviendas con contrato de vivienda habitual, privadas o públicas.', map: true },
  { id: 'homeless', label: 'Hogares sin techo', get: (z) => z.homeless, fmt: grouped, better: -1, note: 'Hogares que no encuentran nada asequible y caen en la calle o en albergues.', map: true },
  { id: 'fiscal', label: 'Cuenta pública vs. no hacer nada', get: (_z, s) => s.fiscal, fmt: (v) => `${v >= 0 ? '+' : '−'}${grouped(Math.abs(v) / 1e6)} M€`, better: 1, note: 'Impuestos ganados menos ayudas y obra pública, acumulado.' },
];

/** Signed number with a typographic minus. */
export const signed = (x: number, txt = String(Math.abs(x))) => `${x < 0 ? '−' : '+'}${txt}`;
/** A difference in one of the figures. */
export function deltaLabel(id: string, d: number, fmt: (v: number) => string): string {
  if (id === 'fiscal') return fmt(d); // it has its sign already
  if (id === 'effort' || id === 'eman') return signed(d, `${Math.abs(100 * d).toFixed(1).replace('.', ',')} pts`);
  return signed(d, fmt(Math.abs(d)));
}
