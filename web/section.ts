// The building in section (spec 5, closest zoom): twenty flats that stand for the homes of the province, 5 % each.
import type { ZoneIndicators } from '../src/indicators';
import { USE_COLORS, USE_LABELS, type UseKey } from './diorama';

export const FLATS = 20;
const ORDER: UseKey[] = ['str', 'temp', 'rent', 'ownocc', 'soc', 'second', 'vacant'];

/** How many of the flats go to each use: largest remainders, so they always add up. */
export function flatsByUse(z: ZoneIndicators, n = FLATS): Record<UseKey, number> {
  const homes: Record<UseKey, number> = { ownocc: z.stockOwn, rent: z.stockRent, temp: z.stockTemp, str: z.stockStr, soc: z.stockSoc, second: z.stockSecond, vacant: z.stockVacant };
  const total = ORDER.reduce((a, u) => a + homes[u], 0);
  const out = Object.fromEntries(ORDER.map((u) => [u, Math.floor((n * homes[u]) / total)])) as Record<UseKey, number>;
  let left = n - ORDER.reduce((a, u) => a + out[u], 0);
  for (const u of [...ORDER].sort((a, b) => ((n * homes[b]) / total) % 1 - ((n * homes[a]) / total) % 1)) if (left-- > 0) out[u]++;
  return out;
}

const person = (x: number, y: number, c: string) => `<circle cx="${x}" cy="${y - 13}" r="3.5" fill="${c}"/><path d="M${x - 4.5} ${y}v-5a4.5 4.5 0 0 1 9 0v5z" fill="${c}"/>`;
/** What each flat shows, drawn and not only coloured: the use must be readable without the colour. */
const INSIDE: Record<UseKey, (x: number, y: number) => string> = {
  ownocc: (x, y) => person(x + 20, y, '#23211d') + person(x + 34, y, '#23211d') + `<path d="M${x + 48} ${y}v-9h16v9M${x + 50} ${y - 9}v-5h12v5" fill="none" stroke="#23211d" stroke-width="1.5"/>`,
  rent: (x, y) => person(x + 20, y, '#fff') + person(x + 34, y, '#fff') + `<path d="M${x + 48} ${y}v-9h16v9" fill="none" stroke="#fff" stroke-width="1.5"/>`,
  temp: (x, y) => [14, 36, 58].map((d) => person(x + d, y, '#23211d')).join('') + `<path d="M${x + 25} ${y}v-22M${x + 47} ${y}v-22" stroke="#23211d" stroke-dasharray="2 2"/>`,
  str: (x, y) => person(x + 24, y, '#fff') + `<rect x="${x + 36}" y="${y - 11}" width="12" height="11" rx="1.5" fill="none" stroke="#fff" stroke-width="1.5"/><path d="M${x + 40} ${y - 11}v-4h4v4" fill="none" stroke="#fff" stroke-width="1.5"/>`,
  soc: (x, y) => person(x + 20, y, '#fff') + person(x + 34, y, '#fff') + person(x + 48, y, '#fff'),
  second: (x, y) => `<path d="M${x + 22} ${y}v-13h32v13M${x + 22} ${y - 7}h32" fill="none" stroke="#fff" stroke-width="1.5" stroke-dasharray="3 2"/>`,
  vacant: (x, y) => `<path d="M${x + 14} ${y - 20}l48 16M${x + 62} ${y - 20}l-48 16" stroke="#cfcfc8" stroke-width="1.5"/>`,
};

export function sectionSvg(z: ZoneIndicators, name: string): string {
  const W = 76, H = 30, COLS = 4, ROWS = FLATS / COLS, X = 14, Y = 34;
  const n = flatsByUse(z);
  const flats = ORDER.flatMap((u) => Array<UseKey>(n[u]).fill(u)).reverse();
  const w = 2 * X + COLS * W, h = Y + ROWS * (H + 4) + 12;
  const cells = flats.map((u, i) => {
    const x = X + (i % COLS) * W, y = Y + (ROWS - 1 - Math.floor(i / COLS)) * (H + 4);
    return `<g><title>${USE_LABELS[u]}</title><rect x="${x + 1.5}" y="${y}" width="${W - 3}" height="${H}" fill="${USE_COLORS[u][1]}"/>${INSIDE[u](x, y + H)}</g>`;
  }).join('');
  const text = ORDER.filter((u) => n[u]).map((u) => `${USE_LABELS[u]}: ${n[u]}`).join('; ');
  return `<svg class="section" viewBox="0 0 ${w} ${h}" role="img" aria-label="Edificio de ${FLATS} pisos que representa las viviendas de ${name}. ${text}.">`
    + `<path d="M4 ${Y - 4}L${w / 2} 6L${w - 4} ${Y - 4}z" fill="#d9542b" stroke="#23211d" stroke-width="1.5"/>`
    + `<rect x="${X - 3}" y="${Y - 4}" width="${COLS * W + 6}" height="${ROWS * (H + 4) + 4}" fill="#fffdf8" stroke="#23211d" stroke-width="1.5"/>${cells}`
    + `<path d="M0 ${h - 8}h${w}" stroke="#23211d" stroke-width="2"/></svg>`;
}
