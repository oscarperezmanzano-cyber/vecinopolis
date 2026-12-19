// Charts of the backtest page as SVG strings: observed against model over time, and provinces as dots. Pure functions:
// the page adds the hover layer, and scripts/figures.ts writes the same drawings to files for the review document.

// Validated on the card surface #fffdf8 (dataviz validate_palette.js, light: all checks pass).
export const DATA = '#d9542b';
export const MODEL = '#1f4fa0';
const SURFACE = '#fffdf8', INK = '#23211d', MUTED = '#6d675c', GRID = '#e9e3d5', AXIS = '#bdb4a1';
const FONT = `font-family="system-ui, -apple-system, 'Segoe UI', sans-serif"`;

export interface LineData { periods: string[]; data: number[]; model: number[] }
export interface LineOptions { title: string; fmt: (v: number) => string; width?: number; height?: number }
export interface LineChart {
  svg: string;
  /** Horizontal position of every period, in viewBox units, for the crosshair. */
  x: number[];
  width: number;
  top: number;
  bottom: number;
}

export const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

/** Round ticks (1, 2 or 5 times a power of ten) that cover lo..hi. */
export function ticks(lo: number, hi: number, about = 4): number[] {
  if (!(hi > lo)) return [lo];
  const raw = (hi - lo) / about;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((k) => k * mag).find((s) => s >= raw * 0.999)!;
  const from = Math.floor(lo / step + 1e-9), to = Math.ceil(hi / step - 1e-9);
  return Array.from({ length: to - from + 1 }, (_, i) => Number(((from + i) * step).toPrecision(12)));
}

/** "2013Q4" -> 2013.75, "2013" -> 2013.5: a year sits in the middle of its quarters. */
export const when = (p: string): number => (p.length > 4 ? Number(p.slice(0, 4)) + (Number(p.slice(-1)) - 0.5) / 4 : Number(p) + 0.5);

const path = (xs: number[], ys: number[]) => xs.map((x, i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${ys[i]!.toFixed(1)}`).join('');

export function lineChart(s: LineData, opt: LineOptions): LineChart {
  const W = opt.width ?? 560, H = opt.height ?? 250;
  const L = 46, R = 92, T = 34, B = H - 24;
  const all = [...s.data, ...s.model];
  const tk = ticks(Math.min(...all, 0), Math.max(...all));
  const lo = tk[0]!, hi = tk[tk.length - 1]!;
  const X = (p: string) => L + ((when(p) - 2008) / 18) * (W - L - R);
  const Y = (v: number) => B - ((v - lo) / (hi - lo)) * (B - T);
  const xs = s.periods.map(X);
  const grid = tk.map((v) => `<line x1="${L}" x2="${W - R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" stroke="${v === lo ? AXIS : GRID}"/>`
    + `<text x="${L - 6}" y="${(Y(v) + 4).toFixed(1)}" text-anchor="end">${esc(opt.fmt(v))}</text>`).join('');
  const years = [2008, 2012, 2016, 2020, 2024].map((y) => `<text x="${(L + ((y + 0.5 - 2008) / 18) * (W - L - R)).toFixed(1)}" y="${B + 17}" text-anchor="middle">${y}</text>`).join('');
  const end = xs.length - 1;
  const ends = [
    { name: 'Dato', color: DATA, v: s.data[end]!, y: Y(s.data[end]!) },
    { name: 'Modelo', color: MODEL, v: s.model[end]!, y: Y(s.model[end]!) },
  ];
  // End labels only when they sit apart; otherwise the legend above the charts and the tooltip name the lines.
  const apart = Math.abs(ends[0]!.y - ends[1]!.y) >= 15;
  const marks = ends.map((e) => `<circle cx="${xs[end]!.toFixed(1)}" cy="${e.y.toFixed(1)}" r="4" fill="${e.color}" stroke="${SURFACE}" stroke-width="2"/>`
    + (apart ? `<text x="${(xs[end]! + 9).toFixed(1)}" y="${(e.y + 4).toFixed(1)}" fill="${INK}">${e.name} ${esc(opt.fmt(e.v))}</text>` : '')).join('');
  const line = (v: number[], color: string) => `<path d="${path(xs, v.map(Y))}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" ${FONT} font-size="12" fill="${MUTED}" role="img" aria-label="${esc(opt.title)}: dato y modelo, 2008 a 2025">`
    + `<text x="0" y="16" font-size="14" font-weight="600" fill="${INK}">${esc(opt.title)}</text>${grid}${years}${line(s.data, DATA)}${line(s.model, MODEL)}${marks}</svg>`;
  return { svg, x: xs, width: W, top: T, bottom: B };
}

export interface Dot { id: string; name: string; x: number; y: number }
export interface DotOptions { title: string; xTitle: string; yTitle: string; fmt: (v: number) => string; label: string[]; selected?: string; size?: number }

/** One dot per province, the observed change across and the modelled change up, with the line where both agree. */
export function dotChart(dots: Dot[], opt: DotOptions): string {
  const W = opt.size ?? 520, L = 50, R = 20, T = 34, B = W - 44;
  const tk = ticks(Math.min(...dots.map((d) => Math.min(d.x, d.y))), Math.max(...dots.map((d) => Math.max(d.x, d.y))), 6);
  const lo = tk[0]!, hi = tk[tk.length - 1]!;
  const X = (v: number) => L + ((v - lo) / (hi - lo)) * (W - L - R);
  const Y = (v: number) => B - ((v - lo) / (hi - lo)) * (B - T);
  const grid = tk.map((v) => `<line x1="${L}" x2="${W - R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" stroke="${v === lo ? AXIS : GRID}"/>`
    + `<text x="${L - 6}" y="${(Y(v) + 4).toFixed(1)}" text-anchor="end">${esc(opt.fmt(v))}</text>`
    + `<text x="${X(v).toFixed(1)}" y="${B + 16}" text-anchor="middle">${esc(opt.fmt(v))}</text>`).join('');
  const agree = `<line x1="${X(lo)}" y1="${Y(lo)}" x2="${X(hi)}" y2="${Y(hi)}" stroke="${MUTED}" stroke-width="1.5" stroke-dasharray="6 4"/>`
    + `<text x="${(X(hi) - 8).toFixed(1)}" y="${(Y(hi) + 22).toFixed(1)}" text-anchor="end">acierto exacto</text>`;
  const marks = dots.map((d) => {
    const on = d.id === opt.selected;
    const x = X(d.x).toFixed(1), y = Y(d.y).toFixed(1);
    return `<g class="dot" data-zone="${esc(d.id)}" tabindex="0" role="button" aria-label="${esc(d.name)}: dato ${esc(opt.fmt(d.x))}, modelo ${esc(opt.fmt(d.y))}">`
      + `<title>${esc(d.name)}: dato ${esc(opt.fmt(d.x))}, modelo ${esc(opt.fmt(d.y))}</title>`
      + `<circle cx="${x}" cy="${y}" r="12" fill="transparent"/>`
      + `<circle cx="${x}" cy="${y}" r="${on ? 6 : 4.5}" fill="${on ? DATA : MODEL}" stroke="${SURFACE}" stroke-width="2"/></g>`;
  }).join('');
  const labels = dots.filter((d) => opt.label.includes(d.id) || d.id === opt.selected).map((d) => {
    const right = X(d.x) > W - R - 90;
    return `<text x="${(X(d.x) + (right ? -9 : 9)).toFixed(1)}" y="${(Y(d.y) + 4).toFixed(1)}" text-anchor="${right ? 'end' : 'start'}" fill="${INK}" pointer-events="none" paint-order="stroke" stroke="${SURFACE}" stroke-width="3">${esc(d.name)}</text>`;
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${W}" ${FONT} font-size="12" fill="${MUTED}" role="group" aria-label="${esc(opt.title)}">`
    + `<text x="0" y="16" font-size="14" font-weight="600" fill="${INK}">${esc(opt.title)}</text>${grid}${agree}${marks}${labels}`
    + `<text x="${(L + W - R) / 2}" y="${W - 8}" text-anchor="middle">${esc(opt.xTitle)}</text>`
    + `<text x="12" y="${(T + B) / 2}" text-anchor="middle" transform="rotate(-90 12 ${(T + B) / 2})">${esc(opt.yTitle)}</text></svg>`;
}
