// The backtest report the page and the figures read: data/backtest/es/report/report.json, written by scripts/report_es.py.
import raw from '../data/backtest/es/report/report.json';
import type { LineData } from './linechart';

export type SeriesKey = 'price' | 'rent' | 'sales' | 'completions';
export type Span = 'all' | 'bust' | 'recovery' | 'last';
export interface ZoneError { mape: number; bias: number; flat: number; nation: number | null }
export interface Report {
  variant: string;
  tolerance: Record<string, { ok: boolean; model: number | string | null; limit: string }>;
  names: Record<string, string>;
  ids: Record<string, string>;
  zones: Record<string, Partial<Record<SeriesKey, LineData>>>;
  errors: Record<string, Partial<Record<SeriesKey, Partial<Record<Span, ZoneError>>>>>;
  apart: { series: string; from: string; to: string; n: number; r: number; rank_r: number; sd_model: number; sd_data: number }[];
  price_follows_people: { data: number; model: number };
  build: { anchorStock: number; starts: number; completions: number; price_2025Q4: number; rent_2025Q4: number }[];
}
export const REPORT = raw as unknown as Report;

const num = (v: number, d: number) => v.toFixed(d).replace('.', ',').replace('-', '−');
export const index = (v: number) => num(v, 2);
export const homes = (v: number) => Math.round(v).toString().replace(/\B(?=(\d{3})+$)/g, '.');
export const percent = (v: number, d = 1) => `${num(100 * v, d)} %`;
export const signed = (v: number, d = 1) => `${v > 0 ? '+' : ''}${percent(v, d)}`;

export const SERIES: Record<SeriesKey, { title: string; short: string; fmt: (v: number) => string }> = {
  price: { title: 'Precio de compra (2008T1 = 1)', short: 'Precio de compra', fmt: index },
  rent: { title: 'Alquiler de los contratos en vigor (primer año = 1)', short: 'Alquiler', fmt: index },
  sales: { title: 'Compraventas (media de 2008 = 1)', short: 'Compraventas', fmt: index },
  completions: { title: 'Viviendas terminadas al año', short: 'Viviendas terminadas', fmt: homes },
};
export const KEYS = Object.keys(SERIES) as SeriesKey[];
export const SPANS: Record<Span, string> = { all: 'Todo el periodo', bust: '2008–2013', recovery: '2014–2019', last: '2020–2025' };

/** Change of the yearly mean of one province between two years, data and model. */
export function change(code: string, key: SeriesKey, from: string, to: string): { data: number; model: number } | null {
  const s = REPORT.zones[code]?.[key];
  if (!s) return null;
  const mean = (v: number[], y: string) => {
    const k = v.filter((_, i) => s.periods[i]!.startsWith(y));
    return k.length ? k.reduce((a, b) => a + b, 0) / k.length : NaN;
  };
  const out = { data: mean(s.data, to) / mean(s.data, from) - 1, model: mean(s.model, to) / mean(s.model, from) - 1 };
  return Number.isFinite(out.data) && Number.isFinite(out.model) ? out : null;
}

export const provinces = Object.keys(REPORT.names).sort((a, b) => REPORT.names[a]!.localeCompare(REPORT.names[b]!, 'es'));
