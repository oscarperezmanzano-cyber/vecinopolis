// Content of the technical sheet, from the files the analysis writes. Pure: web/ficha.ts puts it on the page.
import rawSens from '../data/fit/es/sensitivity/report.json';
import challenges from '../packs/es-challenges.json';
import es from '../packs/es.json';
import { CHALLENGE_IDS, ES_CHALLENGE, type ChallengeTable } from '../src/game';
import { DEFAULT_PARAMS } from '../src/params';
import { ASSUMPTIONS, OUTPUTS, PARAMS } from './sheet-texts';

export interface Sensitivity {
  n: number; runs: number; failed: number;
  factors: Record<string, { lo: number; hi: number; why: string }>;
  indices: { output: string; factor: string; first: number; total: number; total_lo: number; total_hi: number }[];
  spread: Record<string, number[]>; // quantiles 5, 25, 50, 75, 95 %
  building_wins: number; // share of the tests in which building more lowers the effort further than the public route
  identification: { parameter: string; value: number; identified: boolean; why_not: string }[];
}
export const SENSITIVITY = rawSens as unknown as Sensitivity;
const TABLE = challenges as ChallengeTable;

const dec = (v: number, d: number) => v.toFixed(d).replace('.', ',').replace('-', '−');
/** Three significant figures, without exponents. */
export const figure = (v: number) => dec(v, v === 0 ? 0 : Math.max(0, Math.min(4, 2 - Math.floor(Math.log10(Math.abs(v)))))).replace(/(,\d*?)0+$/, '$1').replace(/,$/, '');
const change = (v: number) => `${v > 0 ? '+' : ''}${dec(100 * (Math.exp(v) - 1), 0)} %`;

export interface DriverRow { name: string; mid: string; range: string; drivers: string[] }
export function drivers(s: Sensitivity = SENSITIVITY, top = 3): DriverRow[] {
  return Object.entries(OUTPUTS).map(([id, o]) => {
    const q = s.spread[id]!;
    const fmt = (v: number) => (o.unit === 'log' ? change(v) : `${dec(v, 0)}.000 M€`);
    const rows = s.indices.filter((r) => r.output === id).sort((a, b) => b.total - a.total).slice(0, top);
    return { name: o.name, mid: fmt(q[2]!), range: `${fmt(q[0]!)} a ${fmt(q[4]!)}`, drivers: rows.map((r) => `${PARAMS[r.factor]!.name} (${Math.round(100 * Math.min(1, r.total))} %)`) };
  });
}

const REASONS: Record<string, string> = {
  'at a bound': 'el ajuste lo lleva al límite permitido', 'starts disagree': 'valores muy distintos ajustan igual de bien', 'flat cost': 'cambiarlo apenas empeora el ajuste',
};
export interface IdentRow { name: string; value: string; ok: boolean; why: string }
/** Only the parameters the game uses: the credit of 2008-2012 is of the past. */
export function identified(s: Sensitivity = SENSITIVITY): IdentRow[] {
  return s.identification.filter((r) => Object.hasOwn(PARAMS, r.parameter)).map((r) => ({
    name: PARAMS[r.parameter]!.name, value: figure(r.value), ok: r.identified,
    why: r.identified ? 'sí' : r.why_not.split('; ').map((w) => REASONS[w] ?? w).join('; '),
  }));
}

export interface AssumptionRow { name: string; value: string; why: string }
export function assumptions(): AssumptionRow[] {
  const a = es.meta.assumptions as Record<string, { value: unknown }>;
  return Object.entries(ASSUMPTIONS).map(([k, t]) => {
    const v = a[k]!.value;
    return { name: t.name, why: t.why, value: t.show ? t.show(v as number) : figure(v as number) };
  });
}

/** Parameters that are neither fitted nor a named assumption of the pack, with their source. */
export function fixedParams(): AssumptionRow[] {
  const p = { ...DEFAULT_PARAMS, ...(es.params as object) } as unknown as Record<string, number>;
  return ['anchorStock', 'anchorRate', 'LTV', 'dstiMax', 'hR', 'alpha', 'betaC', 'forSaleShare', 'reallocShare'].map((k) => ({ name: PARAMS[k]!.name, value: figure(p[k]!), why: `${PARAMS[k]!.source}.` }));
}

/** In how many provinces each challenge is offered, and in how many at the full target. */
export function offered(): { id: string; any: number; full: number; of: number }[] {
  const rows = Object.values(TABLE);
  return CHALLENGE_IDS.map((id) => ({ id, any: rows.filter((r) => r[id].cut > 0).length, full: rows.filter((r) => r[id].cut >= ES_CHALLENGE.national).length, of: rows.length }));
}
