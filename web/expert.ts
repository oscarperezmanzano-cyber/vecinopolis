// What the expert mode shows, as text and SVG: why a figure changes, which part is due to each measure and through which
// channel (src/contributions.ts), and how far it holds with other assumptions (src/uncertainty.ts). Pure functions:
// web/expert-panel.ts puts them on the page. The words describe what happens and judge nothing (spec 11).
import { CHANNELS, type Explanation, type Outcome, type Part } from '../src/contributions';
import { inYears, publicAccount, type Levers } from '../src/game';
import { CHANNEL_IDS, type Channel } from '../src/step';
import { band, drivers, sameWay, type Trial } from '../src/uncertainty';
import { CARDS, deltaLabel } from './cards';
import { esc, ticks } from './linechart';
import { PARAMS } from './sheet-texts';

type Lever = keyof Levers;
export const LEVER_NAMES: Record<Lever, string> = {
  rentCap: 'Tope al alquiler', strQuota: 'Cupo turístico', vacancySurcharge: 'Recargo a vacías', bono: 'Bono joven', supply: 'Suelo y licencias', social: 'Vivienda pública',
};
export const CHANNEL_NAMES: Record<Channel, string> = {
  money: 'Lo que se paga', landlords: 'Qué hacen los caseros', households: 'Quién busca casa', works: 'Qué se construye',
};
/** How each measure acts through each channel. Check them against src/step.ts when the engine changes. */
export const WAYS: Record<Lever, Partial<Record<Channel, string>>> = {
  rentCap: {
    money: 'Los contratos nuevos no pasan del tope, y el Estado recauda menos por cada uno.',
    landlords: 'Alquilar renta menos, y parte de los caseros saca el piso del alquiler largo: lo vende, lo deja vacío o le da otro uso.',
    households: 'Con un alquiler más bajo se forman más hogares. Hay más gente buscando piso, y parte de la que no encuentra alquiler compra.',
  },
  strQuota: { landlords: 'Los pisos turísticos que sobran pasan a otros usos.' },
  vacancySurcharge: {
    money: 'Los ayuntamientos cobran el recargo.',
    landlords: 'Tener un piso vacío sale más caro, y a parte de sus dueños deja de compensarles.',
  },
  bono: {
    money: 'El Estado paga una parte del alquiler a los jóvenes con derecho a la ayuda.',
    households: 'Con la ayuda, más jóvenes buscan alquiler, y hay más gente para los mismos pisos.',
  },
  supply: { works: 'Se empiezan más viviendas y se terminan antes.' },
  social: { works: 'Se construyen pisos públicos. Los paga el sector público y se entregan a los tres años.' },
};
const SUBJECT: Record<Exclude<Outcome, 'fiscal'>, (place: string) => string> = {
  rent: (p) => `el alquiler de un contrato nuevo en ${p}`,
  effort: (p) => `el esfuerzo de un joven en ${p}`,
  eman: (p) => `la parte de jóvenes emancipados en ${p}`,
  stock: (p) => `el número de pisos de alquiler largo en ${p}`,
  homeless: (p) => `el número de hogares sin techo en ${p}`,
};

const cardOf = (o: Outcome) => CARDS.find((c) => c.id === o)!;
const shown = (txt: string) => /[1-9]/.test(txt); // false if it rounds to nothing
const diffText = (o: Outcome, d: number) => deltaLabel(o, d, cardOf(o).fmt);
/** A part, in words where it rounds to nothing: "+0 €" says neither that it is nothing nor that it is something. */
const partText = (o: Outcome, v: number) => (shown(diffText(o, v)) ? diffText(o, v) : Math.abs(v) > 0 ? 'casi nada' : 'nada');
const total = (e: Explanation, o: Outcome, q: number) => e.run[o][q]! - e.base[o][q]!;
const direction = (o: Outcome, v: number) => (!shown(diffText(o, v)) ? 'nil' : v > 0 ? 'up' : 'down');
const wayName = (p: { lever: Lever; channel: Channel }) => `«${LEVER_NAMES[p.lever]} → ${CHANNEL_NAMES[p.channel]}»`;

/** One or two sentences: where the figure goes, what weighs most in it, and what pushes the other way. */
export function summary(e: Explanation, o: Outcome, q: number, place: string): string {
  const fmt = cardOf(o).fmt;
  const d = total(e, o, q);
  const year = `En el año ${inYears(q)}`;
  const parts = e.parts.map((p) => ({ ...p, v: p.by[o][q]! })).filter((p) => shown(diffText(o, p.v))).sort((a, b) => Math.abs(b.v) - Math.abs(a.v));
  const moves = shown(diffText(o, d));
  const head = o === 'fiscal'
    ? moves ? `Hasta el año ${inYears(q)}, el sector público ${publicAccount(d)} con tus medidas que sin ellas, contando todo el territorio.` : `Hasta el año ${inYears(q)}, la cuenta pública no cambia con tus medidas.`
    : moves ? `${year}, ${SUBJECT[o](place)} es de ${fmt(e.run[o][q]!)} con tus medidas y de ${fmt(e.base[o][q]!)} sin ellas: ${diffText(o, d).slice(1)} ${d > 0 ? 'más' : 'menos'}.`
      : `${year}, ${SUBJECT[o](place)} no cambia con tus medidas: ${fmt(e.base[o][q]!)}.`;
  if (!parts.length || e.parts.length < 2) return head;
  const top = parts[0]!;
  const against = parts.find((p) => p.v * top.v < 0);
  const counts = against && Math.abs(against.v) >= 0.1 * Math.abs(top.v);
  return `${head} Lo que más pesa es el camino ${wayName(top)}: ${diffText(o, top.v)}.${counts ? ` Al revés empuja sobre todo ${wayName(against)}: ${diffText(o, against.v)}.` : ''}`;
}

/** Every measure and, under it, the ways it acts, with a bar from zero for each part. */
export function partsTable(e: Explanation, o: Outcome, q: number): string {
  const levers = [...new Set(e.parts.map((p) => p.lever))];
  const of = (k: Lever) => e.parts.filter((p) => p.lever === k);
  const sum = (ps: Part[]) => ps.reduce((a, p) => a + p.by[o][q]!, 0);
  const many = levers.length > 1;
  const values = [0, ...levers.map((k) => sum(of(k))), ...e.parts.map((p) => p.by[o][q]!)];
  const lo = Math.min(...values), span = Math.max(...values) - lo || 1;
  const bar = (v: number) => `<td class="bar" aria-hidden="true"><i class="${direction(o, v)}" style="left:${((100 * (Math.min(v, 0) - lo)) / span).toFixed(1)}%;width:${((100 * Math.abs(v)) / span).toFixed(1)}%"></i><u style="left:${((-100 * lo) / span).toFixed(1)}%"></u></td>`;
  const rows = levers.map((k) => `<tr class="measure"><th scope="row">${esc(LEVER_NAMES[k])}</th>${bar(sum(of(k)))}<td>${esc(partText(o, sum(of(k))))}</td>${many ? `<td class="alone">${esc(partText(o, e.alone[k]![o][q]!))}</td>` : ''}</tr>`
    + of(k).map((p) => `<tr class="way">${wayCell(k, p.channel)}${bar(p.by[o][q]!)}<td>${esc(partText(o, p.by[o][q]!))}</td>${many ? '<td></td>' : ''}</tr>`).join(''));
  return `<table class="parts"><thead><tr><th scope="col">Medida y por dónde actúa</th><td></td><th scope="col">Aporta</th>${many ? '<th scope="col">Ella sola</th>' : ''}</tr></thead>
    <tbody>${rows.join('')}<tr class="sum"><th scope="row">En total</th><td></td><td>${esc(shown(diffText(o, total(e, o, q))) ? diffText(o, total(e, o, q)) : 'no cambia')}</td>${many ? '<td></td>' : ''}</tr></tbody></table>`;
}

const wayCell = (k: Lever, c: Channel) => `<th scope="row"><b>${esc(CHANNEL_NAMES[c])}.</b> ${esc(WAYS[k][c]!)}</th>`;
/** Every way a measure can act, before any is taken. */
export const waysTable = (): string => `<table class="parts"><tbody>${(Object.keys(CHANNELS) as Lever[]).map((k) => `<tr class="measure"><th scope="row">${esc(LEVER_NAMES[k])}</th></tr>`
  + CHANNELS[k].map((c) => `<tr class="way">${wayCell(k, c)}</tr>`).join('')).join('')}</tbody></table>`;

// ---- the network: measures, channels, figure ------------------------------------------------------------------------
const W = 860, BAR = 8, THIN = 1.5, GAP = 2, TALL = 170; // TALL: height of all the ribbons together
const X = { lever: 196, channel: 436, figure: 676 };
type Ribbon = { lever: Lever; channel: Channel; v: number; w: number; dir: string; label: string };

function draw(rs: Ribbon[], notes: { lever: (k: Lever) => string; channel: (c: Channel) => string; figure: string[] }, title: string): string {
  const levers = (Object.keys(CHANNELS) as Lever[]).filter((k) => rs.some((r) => r.lever === k));
  const channels = CHANNEL_IDS.filter((c) => rs.some((r) => r.channel === c));
  const stack = (xs: Ribbon[]) => xs.reduce((a, r) => a + r.w, 0) + GAP * Math.max(0, xs.length - 1);
  const ofLever = (k: Lever) => channels.flatMap((c) => rs.filter((r) => r.lever === k && r.channel === c));
  const ofChannel = (c: Channel) => levers.flatMap((k) => rs.filter((r) => r.channel === c && r.lever === k));
  const all = channels.flatMap(ofChannel);
  const HEAD = 38; // room for the name of a channel, above it
  const lSlot = (k: Lever) => Math.max(stack(ofLever(k)), 36) + 16;
  const cSlot = (c: Channel) => HEAD + stack(ofChannel(c)) + 20;
  const H = Math.ceil(Math.max(levers.reduce((a, k) => a + lSlot(k), 0), channels.reduce((a, c) => a + cSlot(c), 0), stack(all), 90) + 16);
  const at = new Map<Ribbon, { a: number; b: number; c: number; d: number }>(all.map((r) => [r, { a: 0, b: 0, c: 0, d: 0 }]));
  const place = (xs: Ribbon[], y: number, set: (p: { a: number; b: number; c: number; d: number }, y: number) => void) => { for (const r of xs) { set(at.get(r)!, y); y += r.w + GAP; } };
  const svg: string[] = [];
  const node = (x: number, y: number, h: number) => `<rect class="node" x="${x}" y="${y.toFixed(1)}" width="${BAR}" height="${h.toFixed(1)}" rx="2"/>`;
  const text = (x: number, y: number, s: string, cls: string, anchor: string) => `<text class="${cls}" x="${x}" y="${y.toFixed(1)}" text-anchor="${anchor}">${esc(s)}</text>`;

  let y = (H - levers.reduce((a, k) => a + lSlot(k), 0)) / 2;
  for (const k of levers) {
    const h = stack(ofLever(k)), mid = y + lSlot(k) / 2, note = notes.lever(k);
    place(ofLever(k), mid - h / 2, (p, v) => { p.a = v; });
    svg.push(node(X.lever, mid - h / 2, h), text(X.lever - 10, mid + (note ? -3 : 4), LEVER_NAMES[k], 'name', 'end'), note ? text(X.lever - 10, mid + 14, note, 'note', 'end') : '');
    y += lSlot(k);
  }
  y = (H - channels.reduce((a, c) => a + cSlot(c), 0)) / 2;
  for (const c of channels) {
    const h = stack(ofChannel(c)), top = y + HEAD, note = notes.channel(c);
    place(ofChannel(c), top, (p, v) => { p.b = v; p.c = v; });
    svg.push(node(X.channel, top, h), text(X.channel + BAR / 2, top - (note ? 23 : 8), CHANNEL_NAMES[c], 'name', 'middle'), note ? text(X.channel + BAR / 2, top - 7, note, 'note', 'middle') : '');
    y += cSlot(c);
  }
  const h = stack(all);
  place(all, (H - h) / 2, (p, v) => { p.d = v; });
  svg.push(node(X.figure, (H - h) / 2, h));
  notes.figure.forEach((s, i) => svg.push(text(X.figure + BAR + 10, H / 2 + 5 + 19 * (i - (notes.figure.length - 1) / 2), s, i === 0 ? 'name' : i === 1 ? 'big' : 'note', 'start')));

  const ribbon = (r: Ribbon, x0: number, y0: number, x1: number, y1: number) => {
    const m = (x0 + x1) / 2, n = (v: number) => v.toFixed(1);
    return `<path class="rib ${r.dir}" data-way="${r.lever}/${r.channel}" data-w="${n(r.w)}" d="M${x0} ${n(y0)}C${m} ${n(y0)} ${m} ${n(y1)} ${x1} ${n(y1)}V${n(y1 + r.w)}C${m} ${n(y1 + r.w)} ${m} ${n(y0 + r.w)} ${x0} ${n(y0 + r.w)}Z"><title>${esc(r.label)}</title></path>`;
  };
  const ribs = all.flatMap((r) => {
    const p = at.get(r)!;
    return [ribbon(r, X.lever + BAR, p.a, X.channel, p.b), ribbon(r, X.channel + BAR, p.c, X.figure, p.d)];
  });
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}">${ribs.join('')}${svg.join('')}</svg>`;
}

/** Ribbons as wide as what they add or take away. */
export function networkSvg(e: Explanation, o: Outcome, q: number): string {
  const vs = e.parts.map((p) => p.by[o][q]!);
  const size = vs.reduce((a, v) => a + Math.abs(v), 0);
  const rs = e.parts.map((p, i): Ribbon => ({
    lever: p.lever, channel: p.channel, v: vs[i]!, w: Math.max(THIN, size > 0 ? (TALL * Math.abs(vs[i]!)) / size : 0), dir: direction(o, vs[i]!),
    label: `${wayName(p)}: ${partText(o, vs[i]!)}`,
  }));
  const net = (f: (r: Ribbon) => boolean) => partText(o, rs.filter(f).reduce((a, r) => a + r.v, 0));
  const c = cardOf(o), d = total(e, o, q);
  const figure = [c.label.split(/,| vs\./)[0]!, shown(diffText(o, d)) ? diffText(o, d) : 'no cambia', ...(o === 'fiscal' ? ['frente a no hacer nada'] : [`de ${c.fmt(e.base[o][q]!)} a ${c.fmt(e.run[o][q]!)}`])];
  return draw(rs, { lever: (k) => net((r) => r.lever === k), channel: (k) => net((r) => r.channel === k), figure }, `Red de causas: ${rs.map((r) => r.label).join('; ')}.`);
}

/** The same network before any measure is taken: which ways there are. */
export function skeleton(): string {
  const rs = (Object.keys(CHANNELS) as Lever[]).flatMap((lever) => CHANNELS[lever].map((channel): Ribbon => ({ lever, channel, v: 0, w: THIN, dir: 'nil', label: `${wayName({ lever, channel })}. ${WAYS[lever][channel]}` })));
  return draw(rs, { lever: () => '', channel: () => '', figure: ['La cifra que elijas'] }, 'Red de causas: por dónde puede actuar cada medida.');
}

// ---- other assumptions ------------------------------------------------------------------------------------------------
/** What the tests say of a figure, next to what the game says (`game`: its difference with doing nothing). */
export function testsText(ts: Trial[], o: Outcome, q: number, game: number): string {
  const b = band(ts, o, q), year = `en el año ${inYears(q)}`;
  const d = (v: number) => (shown(diffText(o, v)) ? diffText(o, v) : '0');
  if (![b.lo, b.hi, game].some((v) => shown(diffText(o, v)))) return `Con tus medidas esta cifra no cambia ${year}, y en casi todas las pruebas tampoco.`;
  const range = `En nueve de cada diez, el cambio queda entre ${d(b.lo)} y ${d(b.hi)}. Con los supuestos del juego es de ${d(game)}.`;
  if (!shown(diffText(o, game))) return `Estas son ${ts.length} pruebas ${year}. ${range}`;
  const sign = Math.sign(game), verb = (s: number) => (s > 0 ? 'suben' : 'bajan');
  const n = sameWay(ts, o, q, sign), against = sameWay(ts, o, q, -sign);
  const count = n === ts.length ? `En las ${n} pruebas tus medidas ${verb(sign)} esta cifra ${year}, como en el juego.`
    : `En ${n} de las ${ts.length} pruebas tus medidas ${verb(sign)} esta cifra ${year}${against ? `; en ${against} la ${verb(-sign)}` : ''}.`;
  return `${count}${against > 0.2 * ts.length ? ' Con lo que se sabe, no está claro hacia dónde la mueven.' : ''} ${range}`;
}

/** The assumptions behind the spread, most first. Empty if none stands out. */
export function driverLines(ts: Trial[], o: Outcome, q: number): { name: string; share: string }[] {
  return drivers(ts, o, q).map((d) => ({ name: PARAMS[d.factor]!.name, share: `${Math.round(100 * d.share)} %` }));
}

export interface BandChart { svg: string; x: number[]; width: number; top: number; bottom: number }
/** The effect of the measures year by year: the band that holds nine of every ten tests, and the line of the game. */
export function bandChart(ts: Trial[], e: Explanation, o: Outcome, q: number, width = 620): BandChart {
  const H = 250, L = 74, R = 16, top = 16, bottom = H - 26;
  const Q = e.run[o].length - 1;
  const bands = Array.from({ length: Q + 1 }, (_, i) => band(ts, o, i));
  const game = Array.from({ length: Q + 1 }, (_, i) => total(e, o, i));
  const all = [0, ...game, ...bands.flatMap((b) => [b.lo, b.hi])];
  const from = Math.min(...all), to = Math.max(...all);
  const tk = ticks(from, to > from ? to : from + 1);
  const lo = tk[0]!, hi = tk.at(-1)!;
  const x = game.map((_, i) => L + (i / Q) * (width - L - R));
  const Y = (v: number) => bottom - ((v - lo) / (hi - lo)) * (bottom - top);
  const n = (v: number) => v.toFixed(1);
  const line = (ys: number[]) => ys.map((v, i) => `${i ? 'L' : 'M'}${n(x[i]!)} ${n(Y(v))}`).join('');
  const back = bands.map((b, i) => `L${n(x[i]!)} ${n(Y(b.lo))}`).reverse().join('');
  const grid = tk.map((v) => `<line class="${v === 0 ? 'zero' : 'grid'}" x1="${L}" x2="${width - R}" y1="${n(Y(v))}" y2="${n(Y(v))}"/><text x="${L - 8}" y="${n(Y(v) + 4)}" text-anchor="end">${esc(v === 0 ? '0' : diffText(o, v))}</text>`).join('');
  const years = Array.from({ length: Q / 4 + 1 }, (_, y) => `<text x="${n(x[4 * y]!)}" y="${bottom + 18}" text-anchor="middle">${y}</text>`).join('');
  const svg = `<svg viewBox="0 0 ${width} ${H}" role="img" aria-label="Cambio año a año frente a no hacer nada: la franja con nueve de cada diez pruebas y la línea del juego">${grid}${years}`
    + `<path class="band" d="${line(bands.map((b) => b.hi))}${back}Z"/><line class="now" x1="${n(x[q]!)}" x2="${n(x[q]!)}" y1="${top}" y2="${bottom}"/>`
    + `<path class="game" d="${line(game)}"/><circle class="dot" cx="${n(x[q]!)}" cy="${n(Y(game[q]!))}" r="4"/></svg>`;
  return { svg, x, width, top, bottom };
}
