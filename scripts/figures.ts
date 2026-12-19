// Static drawings of the backtest for docs/review (GitHub shows SVG files but not the interactive page).
// npm run figures: reads the committed report and overwrites docs/review/img/backtest-*.svg.
import { mkdirSync, writeFileSync } from 'node:fs';
import { DATA, MODEL, dotChart, lineChart } from '../web/linechart';
import { KEYS, REPORT, SERIES, change, percent, provinces } from '../web/report';

const OUT = new URL('../docs/review/img/', import.meta.url);
const INNER = /^<svg [^>]*>([\s\S]*)<\/svg>$/;
const BG = '#fffdf8';

const W = 560, H = 250, GAP = 28, PAD = 18, HEAD = 30;
const cells = KEYS.map((k, i) => {
  const s = REPORT.zones.es![k]!;
  const { svg } = lineChart(s, { title: SERIES[k].title, fmt: SERIES[k].fmt });
  const head = svg.slice(0, svg.indexOf('>') + 1);
  const font = /font-family="[^"]*"/.exec(head)![0];
  return `<g transform="translate(${PAD + (i % 2) * (W + GAP)} ${PAD + HEAD + Math.floor(i / 2) * (H + GAP)})" ${font} font-size="12" fill="#6d675c">${INNER.exec(svg)![1]}</g>`;
});
const w = 2 * PAD + 2 * W + GAP, h = 2 * PAD + HEAD + 2 * H + GAP;
const key = (x: number, color: string, text: string) => `<line x1="${x}" x2="${x + 20}" y1="${PAD + 6}" y2="${PAD + 6}" stroke="${color}" stroke-width="3"/><text x="${x + 27}" y="${PAD + 11}" font-family="system-ui, sans-serif" font-size="13" fill="#23211d">${text}</text>`;

mkdirSync(OUT, { recursive: true });
writeFileSync(new URL('backtest-spain.svg', OUT), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="${BG}"/>${key(PAD, DATA, 'Dato oficial')}${key(PAD + 130, MODEL, 'Modelo')}${cells.join('')}</svg>\n`);

const dots = provinces.flatMap((id) => {
  const c = change(id, 'price', '2013', '2025');
  return c ? [{ id, name: REPORT.names[id]!, x: c.data, y: c.model }] : [];
});
const scatter = dotChart(dots, { title: 'Cambio del precio de 2013 a 2025, por provincia', xTitle: 'Lo que pasó', yTitle: 'Lo que da el modelo', fmt: (v) => percent(v, 0), label: ['29', '28', '07', '13', '45'] });
writeFileSync(new URL('backtest-provinces.svg', OUT), scatter.replace('viewBox="0 0 520 520"', 'viewBox="-14 -10 548 544"').replace(/^(<svg [^>]*>)/, `$1<rect x="-14" y="-10" width="548" height="544" fill="${BG}"/>`) + '\n');
console.log('written docs/review/img/backtest-spain.svg and backtest-provinces.svg');
