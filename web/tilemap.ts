// Draws a tile-grid map as SVG. Two encodings:
//   level: one blue ramp, light -> dark, five quantile classes (magnitude);
//   change vs. doing nothing: blue = better, red = worse, grey = no change (polarity).
// Colours are the validated sequential and diverging steps of the dataviz palette.
import type { TileGrid } from './tilegrid';

// Ordinal blue ramp validated against the page surface #f4f1ea (validate_palette.js --ordinal: all checks pass).
const SEQ = ['#6aabf1', '#338ced', '#2370cd', '#1757ac', '#0e3d7e'];
const DIV = { worse2: '#ec4647', worse1: '#f0a3a3', zero: '#efefef', better1: '#9dc8f7', better2: '#1b64be' };
const DARK_TEXT = '#23211d';
const LIGHT_TEXT = '#ffffff';
const NEEDS_LIGHT = new Set([SEQ[2], SEQ[3], SEQ[4], DIV.better2]); // white text only where it clears 4.5:1

export interface TileDatum { id: string; name: string; value: number; label: string }
export interface LegendItem { color: string; text: string }
export interface MapOptions {
  mode: 'level' | 'change';
  /** +1 if higher is better, -1 if lower is better (only used to colour changes). */
  better: 1 | -1;
  selected: string;
  governed: string;
  fmt: (v: number) => string;
  /** Change below this share of the base counts as no change. */
  epsilon?: number;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

/** Quantile class breaks (4 inner cut points for 5 classes). */
function quantileBreaks(values: number[]): number[] {
  const v = [...values].sort((a, b) => a - b);
  return [0.2, 0.4, 0.6, 0.8].map((q) => v[Math.min(v.length - 1, Math.floor(q * v.length))]!);
}

export function colourFor(values: number[], opt: MapOptions): { colour: (v: number) => string; legend: LegendItem[] } {
  if (opt.mode === 'level') {
    const b = quantileBreaks(values);
    const cls = (v: number) => b.filter((x) => v >= x).length;
    const lo = Math.min(...values), hi = Math.max(...values);
    const edges = [lo, ...b, hi];
    return {
      colour: (v) => SEQ[cls(v)]!,
      legend: SEQ.map((col, i) => ({ color: col, text: `${opt.fmt(edges[i]!)} – ${opt.fmt(edges[i + 1]!)}` })),
    };
  }
  // Change: values are relative changes; the sign of "good" depends on the indicator.
  const eps = opt.epsilon ?? 0.005;
  const big = Math.max(eps * 4, ...values.map((v) => Math.abs(v))) / 2;
  const colour = (v: number) => {
    const g = v * opt.better;
    if (Math.abs(v) < eps) return DIV.zero;
    if (g > 0) return g >= big ? DIV.better2 : DIV.better1;
    return -g >= big ? DIV.worse2 : DIV.worse1;
  };
  const p = (x: number) => `${(100 * x).toFixed(1).replace('.', ',')} %`;
  return {
    colour,
    legend: [
      { color: DIV.better2, text: `Mejor, ${p(big)} o más` },
      { color: DIV.better1, text: 'Mejor' },
      { color: DIV.zero, text: `Igual (±${p(eps)})` },
      { color: DIV.worse1, text: 'Peor' },
      { color: DIV.worse2, text: `Peor, ${p(big)} o más` },
    ],
  };
}

/** Returns the SVG markup. Every zone is a <g> with data-zone, a <title> and a text label, for mouse and keyboard. */
export function tileMapSvg(grid: TileGrid, data: TileDatum[], opt: MapOptions): { svg: string; legend: LegendItem[] } {
  const S = 40, G = 3; // tile size and the surface gap between tiles
  const insetGap = grid.insetFrom === undefined ? 0 : 14;
  const W = grid.cols * S, H = grid.rows * S + insetGap;
  const { colour, legend } = colourFor(data.map((d) => d.value), opt);
  const byId = new Map(data.map((d) => [d.id, d]));
  const tiles = Object.entries(grid.cells).map(([id, cell]) => {
    const d = byId.get(id);
    if (!d) return '';
    const x = cell.col * S, y = cell.row * S + (grid.insetFrom !== undefined && cell.row >= grid.insetFrom ? insetGap : 0);
    const fill = colour(d.value);
    const ink = NEEDS_LIGHT.has(fill) ? LIGHT_TEXT : DARK_TEXT;
    const cls = `tile${id === opt.selected ? ' sel' : ''}${id === opt.governed ? ' gov' : ''}`;
    return `<g class="${cls}" data-zone="${esc(id)}" tabindex="0" role="button" aria-pressed="${id === opt.selected}" aria-label="${esc(d.name)}: ${esc(d.label)}">
      <title>${esc(d.name)}: ${esc(d.label)}</title>
      <rect x="${x + G / 2}" y="${y + G / 2}" width="${S - G}" height="${S - G}" rx="3" fill="${fill}"/>
      <text aria-hidden="true" x="${x + S / 2}" y="${y + S / 2 + 4}" fill="${ink}">${esc(cell.abbr)}</text>
    </g>`;
  });
  const sep = grid.insetFrom === undefined ? '' : `<line class="inset" x1="0" x2="${W}" y1="${grid.insetFrom * S + insetGap / 2}" y2="${grid.insetFrom * S + insetGap / 2}"/>`;
  return {
    svg: `<svg viewBox="0 0 ${W} ${H}" class="tilemap" role="group" aria-label="Mapa de teselas: una por provincia">${sep}${tiles.join('')}</svg>`,
    legend,
  };
}
