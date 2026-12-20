// The backtest page: what the reference fit gives for 2008-2025 against the official series, province by province.
// No engine here: every number comes from the report written by scripts/report_es.py.
import { dotChart, esc, lineChart, type Dot, type LineChart } from './linechart';
import { KEYS, REPORT, SERIES, SPANS, change, percent, provinces, signed, type SeriesKey, type Span } from './report';
import { TILE_GRIDS } from './tilegrid';
import { tileMapSvg } from './tilemap';

import { carryGame } from './links';
const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const R = REPORT;
const codeOf = new Map(Object.entries(R.ids).map(([code, id]) => [id, code]));
const nameOf = (code: string) => (code === 'es' ? 'España' : R.names[code]!);
const LABELLED = ['29', '28', '07', '13', '45'];
let zone = 'es';
let mapSeries: SeriesKey = 'price';

/** Provinces where the rule "the province does what the country did" beats the model. Ties are nobody's. */
const beatsNation = (key: SeriesKey) => {
  const e = provinces.map((z) => R.errors[z]?.[key]?.all).filter((x) => x !== undefined);
  return { lost: e.filter((x) => x.nation !== null && x.mape > x.nation).length, of: e.length };
};
const apart = (series: string, from: string) => R.apart.find((a) => a.series === series && a.from === from)!;
const corr = (v: number) => v.toFixed(2).replace('.', ',').replace('-', '−');

// ---- charts of the chosen territory ----
function renderZone(): void {
  const box = $('#charts');
  hideTip(); // a focused chart that is replaced does not always send blur
  box.replaceChildren();
  for (const key of KEYS) {
    const s = R.zones[zone]?.[key];
    const fig = document.createElement('figure');
    if (!s) {
      fig.className = 'empty';
      fig.textContent = `${SERIES[key].short}: sin dato oficial en ${nameOf(zone)}.`;
      box.append(fig);
      continue;
    }
    const c = lineChart(s, { title: SERIES[key].title, fmt: SERIES[key].fmt });
    fig.innerHTML = c.svg;
    hover(fig, c, key);
    box.append(fig);
  }
  const rows = KEYS.flatMap((key) => (Object.keys(SPANS) as Span[]).map((span) => {
    const e = R.errors[zone]?.[key]?.[span];
    return e ? `<tr><td>${SERIES[key].short}</td><td>${SPANS[span]}</td><td>${percent(e.mape)}</td><td>${signed(e.bias)}</td><td>${percent(e.flat)}</td><td>${e.nation === null ? '—' : percent(e.nation)}</td></tr>` : '';
  }));
  $('#errors').innerHTML = '<tr><th>Serie</th><th>Años</th><th>Error medio</th><th>Sesgo</th><th>Error si nada cambia</th><th>Error si copia al país</th></tr>' + rows.join('');
  const years = Array.from({ length: 18 }, (_, i) => String(2008 + i));
  const cell = (key: SeriesKey, y: string, side: 'data' | 'model') => {
    const s = R.zones[zone]?.[key];
    const v = s ? s[side].filter((_, i) => s.periods[i]!.startsWith(y)) : [];
    return `<td>${v.length ? SERIES[key].fmt(v.reduce((a, b) => a + b, 0) / v.length) : '—'}</td>`;
  };
  $('#values').innerHTML = `<tr><th>Año</th>${KEYS.map((k) => `<th>${SERIES[k].short}, dato</th><th>modelo</th>`).join('')}</tr>`
    + years.map((y) => `<tr><td>${y}</td>${KEYS.map((k) => cell(k, y, 'data') + cell(k, y, 'model')).join('')}</tr>`).join('');
  $('#zone-note').textContent = zone === 'es' ? 'El precio y el alquiler del país son medias de las provincias; las compraventas y las viviendas terminadas, sumas.'
    : 'En una provincia pequeña el dato trimestral salta mucho: hay pocas tasaciones y pocas ventas.';
  ($('#zone') as HTMLSelectElement).value = zone;
  renderDots();
  renderMap();
}

const tip = $('#tip');
function showTip(x: number, y: number, title: string, lines: [string, string, string][]): void {
  tip.replaceChildren();
  const h = document.createElement('p');
  h.textContent = title;
  tip.append(h);
  for (const [cls, value, label] of lines) {
    const row = document.createElement('div');
    const key = document.createElement('i'), strong = document.createElement('b'), span = document.createElement('span');
    key.className = cls;
    strong.textContent = value;
    span.textContent = label;
    row.append(key, strong, span);
    tip.append(row);
  }
  tip.hidden = false;
  const w = tip.offsetWidth, hgt = tip.offsetHeight;
  tip.style.left = `${Math.max(8, Math.min(x + 14, innerWidth - w - 8))}px`;
  tip.style.top = `${Math.max(8, Math.min(y - hgt - 10, innerHeight - hgt - 8))}px`;
}
const hideTip = () => { tip.hidden = true; };

/** Crosshair that snaps to the nearest period; left and right arrows move it from the keyboard. */
function hover(fig: HTMLElement, c: LineChart, key: SeriesKey): void {
  const s = R.zones[zone]![key]!;
  const svg = fig.querySelector('svg')!;
  const rule = document.createElementNS('http://www.w3.org/2000/svg', 'line');
  for (const [k, v] of Object.entries({ y1: c.top, y2: c.bottom, stroke: '#6d675c', 'stroke-width': 1, visibility: 'hidden' })) rule.setAttribute(k, String(v));
  svg.append(rule);
  svg.setAttribute('tabindex', '0');
  let at = s.periods.length - 1;
  const show = (i: number) => {
    at = Math.max(0, Math.min(s.periods.length - 1, i));
    const box = svg.getBoundingClientRect();
    const x = c.x[at]!;
    rule.setAttribute('x1', String(x));
    rule.setAttribute('x2', String(x));
    rule.setAttribute('visibility', 'visible');
    const d = s.data[at]!, m = s.model[at]!;
    showTip(box.left + (x / c.width) * box.width, box.top + 60, `${nameOf(zone)}, ${s.periods[at]!.replace('Q', 'T')}`,
      [['k-data', SERIES[key].fmt(d), 'dato'], ['k-model', SERIES[key].fmt(m), 'modelo'], ['', signed(m / d - 1), 'diferencia']]);
  };
  const hide = () => { rule.setAttribute('visibility', 'hidden'); hideTip(); };
  svg.addEventListener('pointermove', (e) => {
    const box = svg.getBoundingClientRect();
    const x = ((e.clientX - box.left) / box.width) * c.width;
    let best = 0;
    c.x.forEach((v, i) => { if (Math.abs(v - x) < Math.abs(c.x[best]! - x)) best = i; });
    show(best);
  });
  svg.addEventListener('pointerleave', hide);
  svg.addEventListener('focus', () => show(at));
  svg.addEventListener('blur', hide);
  svg.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    show(at + step);
  });
}

// ---- provinces ----
function renderDots(): void {
  const dots: Dot[] = provinces.flatMap((code) => {
    const c = change(code, 'price', '2013', '2025');
    return c ? [{ id: code, name: nameOf(code), x: c.data, y: c.model }] : [];
  });
  $('#dots').innerHTML = dotChart(dots, {
    title: 'Cambio del precio de 2013 a 2025, por provincia', xTitle: 'Lo que pasó', yTitle: 'Lo que da el modelo',
    fmt: (v) => percent(v, 0), label: LABELLED, selected: zone,
  });
}
function renderMap(): void {
  const data = provinces.flatMap((code) => {
    const e = R.errors[code]?.[mapSeries]?.all;
    return e ? [{ id: R.ids[code]!, name: nameOf(code), value: e.mape, label: `error medio ${percent(e.mape)}` }] : [];
  });
  const { svg, legend } = tileMapSvg(TILE_GRIDS.es!, data, { mode: 'level', better: -1, selected: R.ids[zone] ?? '', governed: '', fmt: (v) => percent(v, 0) });
  $('#map').innerHTML = svg;
  $('#map-legend').innerHTML = legend.map((l) => `<li><i style="background:${l.color}"></i>${esc(l.text)}</li>`).join('');
  $('#map-table').innerHTML = '<tr><th>Provincia</th><th>Error medio</th></tr>'
    + [...data].sort((a, b) => b.value - a.value).map((d) => `<tr><td>${esc(d.name)}</td><td>${percent(d.value)}</td></tr>`).join('');
}

// ---- text and tables that do not depend on the territory ----
const CHECKS: Record<string, [string, string]> = {
  price_mape: ['Precio en España, error medio', 'hasta el 10 %'],
  price_peak: ['Precio más alto antes de la caída', '2008T1, un año arriba o abajo'],
  price_trough: ['Precio más bajo', '2014T3, un año arriba o abajo'],
  price_fall_2008_2013: ['Caída del precio de 2008 a 2013', 'entre el 25 % y el 45 %'],
  price_province_median: ['Precio por provincia, error de la provincia mediana', 'hasta el 15 %'],
  price_province_worst: ['Precio por provincia, error de la peor', 'hasta el 30 %'],
  rent_mape: ['Alquiler en España, error medio', 'hasta el 10 %'],
  rent_province_median: ['Alquiler por provincia, error de la provincia mediana', 'hasta el 15 %'],
  sales_mape: ['Compraventas en España, error medio', 'hasta el 25 %'],
  sales_cycle: ['Compraventas: bajan hasta 2013 y luego suben', 'mismo sentido que el dato'],
};
function renderFixed(): void {
  const t = R.tolerance;
  const passed = Object.values(t).filter((c) => c.ok).length;
  const price = beatsNation('price'), rents = beatsNation('rent'), sales = beatsNation('sales');
  const es = R.errors.es!;
  $('#verdicts').innerHTML = [
    ['ok', `<b>España en conjunto: sí, con reservas.</b> El precio se desvía un ${percent(es.price!.all!.mape)} de media y el alquiler, un ${percent(es.rent!.all!.mape)}. Pasa ${passed} de las ${Object.keys(t).length} comprobaciones.`],
    ['ko', `<b>Comparar provincias: con mucha cautela.</b> Desde 2013 ordena bastante bien dónde subió más el precio, pero se equivoca en cuánto. Suponer que cada provincia hace lo mismo que el país acierta más en ${price.lost} de ${price.of} en precio, en ${rents.lost} de ${rents.of} en alquiler y en ${sales.lost} de ${sales.of} en compraventas.`],
    ['ko', '<b>Predecir el futuro: no está probado.</b> El modelo se ajustó con los mismos años que se enseñan aquí.'],
  ].map(([c, s]) => `<li class="${c}"><span aria-hidden="true">${c === 'ok' ? '✓' : '✗'}</span><p>${s}</p></li>`).join('');

  const a = apart('price', '2013'), p = R.price_follows_people;
  $('#apart-text').textContent = `Si el modelo acertara, los puntos caerían sobre la línea discontinua. El orden se parece (correlación ${corr(a.r)}), pero las diferencias se quedan cortas: entre provincias, el cambio del precio varía ${percent(a.sd_model, 0).replace(' %', '')} puntos en el modelo y ${percent(a.sd_data, 0).replace(' %', '')} en la realidad. Ese parecido sale sobre todo de que le damos al modelo adónde fue la gente: en los datos, basta con saber cuánto creció la población de cada provincia para acertar igual de bien o mejor (${corr(p.data)}).`;

  $('#build').innerHTML = '<tr><th>Cuánto pesa el número de viviendas en el precio</th><th>Precio en 2025</th><th>Alquiler en 2025</th></tr>'
    + R.build.map((b) => {
      const ref = b.anchorStock === 2.3;
      return `<tr${ref ? ' class="ref"' : ''}><td>${b.anchorStock === 0 ? 'Nada a largo plazo' : corr(b.anchorStock)}${ref ? ' (el que usamos)' : ''}</td><td>${signed(b.price_2025Q4)}</td><td>${signed(b.rent_2025Q4)}</td></tr>`;
    }).join('');

  $('#checks').innerHTML = '<tr><th>Comprobación</th><th>Modelo</th><th>Límite</th><th>¿Cumple?</th></tr>' + Object.entries(t).map(([k, c]) => {
    const [name, limit] = CHECKS[k] ?? [k, c.limit];
    let v = typeof c.model === 'number' ? percent(c.model) : String(c.model ?? '—').replace(/(\d{4})Q/, '$1T');
    const cyc = /^([+-][\d.]+) to 2013, ([+-][\d.]+) after$/.exec(v);
    if (cyc) v = `${signed(Number(cyc[1]), 0)} y ${signed(Number(cyc[2]), 0)}`;
    return `<tr><td>${esc(name)}</td><td>${esc(v)}</td><td>${esc(limit)}</td><td class="${c.ok ? 'ok' : 'ko'}">${c.ok ? '✓ cumple' : '✗ no cumple'}</td></tr>`;
  }).join('');

  const off = (bias: number) => (bias > 0 ? `se pasa un ${percent(bias, 0)}` : `se queda un ${percent(-bias, 0)} corto`);
  $('#misses').innerHTML = [
    `<b>Cuánto se separan las provincias.</b> En precio, ${percent(apart('price', '2013').sd_model, 0).replace(' %', '')} puntos frente a los ${percent(apart('price', '2013').sd_data, 0).replace(' %', '')} reales desde 2013. En alquiler, ${percent(apart('rent', '2011').sd_model, 0).replace(' %', '')} frente a ${percent(apart('rent', '2011').sd_data, 0).replace(' %', '')}. En compraventas apenas acierta el orden (correlación ${corr(apart('sales', '2013').r)}).`,
    `<b>Cuántos hogares hay.</b> No lo calcula: se lo damos. Que coincida con la realidad no es un acierto.`,
    `<b>El precio reciente.</b> De 2020 a 2025 ${off(es.price!.last!.bias)}.`,
    `<b>La obra reciente.</b> De 2020 a 2025, las viviendas terminadas: ${off(es.completions!.last!.bias)}.`,
    `<b>El alquiler de 2014 a 2019</b> ${off(es.rent!.recovery!.bias)}.`,
    `<b>Las compraventas de 2014 a 2019</b>: ${off(es.sales!.recovery!.bias)}. El modelo no tiene las ventas entre propietarios.`,
    `<b>La caída del precio de 2008 a 2013</b> es del ${percent(-Number(t.price_fall_2008_2013!.model))}. Se pedía entre el 25 % y el 45 %.`,
    `<b>El mínimo del precio</b> llega en ${String(t.price_trough!.model).replace('Q', 'T')}, y en la realidad fue en 2014T3.`,
    `<b>La burbuja.</b> El modelo arranca con los precios de 2008 ya por encima de lo sostenible: describe la caída, no por qué se infló.`,
  ].map((s) => `<li>${s}</li>`).join('');
}

// ---- wiring ----
const select = $('#zone') as HTMLSelectElement;
select.append(...['es', ...provinces].map((c) => new Option(nameOf(c), c)));
select.addEventListener('change', () => { zone = select.value; renderZone(); });
const metric = $('#map-series') as HTMLSelectElement;
metric.append(...KEYS.map((k) => new Option(SERIES[k].short.toLowerCase(), k)));
metric.addEventListener('change', () => { mapSeries = metric.value as SeriesKey; renderMap(); });

/** Picking a province on the map or the dots shows it in the charts above. The focus stays on the same mark. */
function pick(box: string, code: string | undefined): void {
  if (!code || code === zone) return;
  zone = code;
  renderZone();
  $(`${box} [data-zone="${box === '#map' ? R.ids[code] : code}"]`)?.focus({ preventScroll: true });
}
for (const [box, read] of [['#map', (id: string) => codeOf.get(id)], ['#dots', (id: string) => id]] as const) {
  const from = (e: Event) => (e.target as Element).closest<SVGGElement>('[data-zone]')?.dataset.zone;
  $(box).addEventListener('click', (e) => { const z = from(e); if (z) pick(box, read(z)); });
  $(box).addEventListener('keydown', (e) => {
    const z = from(e);
    if (z && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); pick(box, read(z)); }
  });
}
renderFixed();
renderZone();

carryGame(['index.html']); // back to the same game
