// The page. All numbers come from the engine, which runs in a worker; this file only wires levers, asks for runs
// and renders what comes back.
import { LOOPHOLES } from './loopholes';
import {
  CHALLENGE, CHALLENGE_IDS, CHALLENGE_NAMES, DEFAULT_LEVERS, challengeFor, clampLevers, eur, grouped, headlines, inYears, publicAccount, leverRanges, longLets, parseScenario, pct, thousands,
  type ChallengeChoice, type LeverRanges, type Levers,
} from '../src/game';
import { whoPays } from '../src/burden';
import { OVERBURDEN, bonoLimit, caseYear, parseAmount, type CaseYear, type Household } from '../src/case';
import type { Indicators, ZoneIndicators } from '../src/indicators';
import type { Pack } from '../src/types';
import { MODEL } from '../src/version';
import { USE_COLORS, USE_LABELS, drawDiorama, type UseKey } from './diorama';
import { DEFAULT_PACK, PACKS, packEntry } from './packs';
import { sectionSvg } from './section';
import { cardFor, drawCard } from './share';
import { carryGame } from './links';
import type { TourView } from './tour';
import { Tour } from './tour-panel';
import { TILE_GRIDS } from './tilegrid';
import { tileMapSvg } from './tilemap';
import type { SimReply, SimRequest } from './worker';

const Q = CHALLENGE.quarters;
const LAB_FLOORS: [number, number][] = [[4, 8], [2, 4], [1, 2]];
const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

// ---- state -------------------------------------------------------------------------------------------------------
let packId = DEFAULT_PACK;
let zones: { id: string; name: string }[] = [];
let pack: Pack | null = null;
let governed = 0; // zone the local levers act on
let viewed = 0; // zone shown in the cards and the diorama
let quarter = Q;
let levers: Levers = { ...DEFAULT_LEVERS };
let ranges: LeverRanges | null = null;
let base: Indicators[] = [];
let run: Indicators[] = [];
let mapMetric = 'rent';
let challenge: ChallengeChoice = 'effort';
let mapMode: 'level' | 'change' = 'level';
/** While a pack loads, the controls still belong to the previous one: they must not send runs. */
let loading = false;

// ---- worker: one request in flight, the latest pending one replaces any older ------------------------------------
let worker: Worker;
let seq = 0;
let inFlight = false;
let pending: SimRequest | null = null;
let onReply: ((r: SimReply) => void) | null = null;

function request(req: Omit<SimRequest, 'id' | 'quarters'>, then: (r: SimReply) => void): void {
  onReply = then;
  pending = { ...req, id: ++seq, quarters: Q };
  pump();
}
function pump(): void {
  if (inFlight || !pending) return;
  inFlight = true;
  $('#busy').hidden = false;
  worker.postMessage(pending);
  pending = null;
}
function received(r: SimReply): void {
  inFlight = false;
  if (!pending) $('#busy').hidden = true;
  // A reply that a newer request has superseded is dropped: the newer one is already queued.
  if (r.id === seq && onReply) onReply(r);
  pump();
}

// ---- levers ------------------------------------------------------------------------------------------------------
interface LeverDef { key: keyof Levers; label: (place: string) => string; help: string | ((p: Pack) => string); fmt: (v: number) => string; optional?: boolean; offLabel?: string }
const LEVERS: LeverDef[] = [
  { key: 'rentCap', label: (p) => `Tope al alquiler (${p})`, help: 'Precio máximo de los contratos nuevos de alquiler largo. Se queda en esos euros los ocho años, aunque los demás alquileres suban. Aquí la temporada, las habitaciones y lo turístico quedan fuera. La ley real es más estricta: donde hay tope, las habitaciones de un piso tampoco pueden sumar más, y en Cataluña entra también buena parte de la temporada.', fmt: (v) => eur(v) + '/mes', optional: true, offLabel: 'Sin tope' },
  { key: 'strQuota', label: (p) => `Cupo de pisos turísticos (${p})`, help: 'Número máximo de viviendas de uso turístico con licencia.', fmt: (v) => thousands(v) + ' pisos', optional: true, offLabel: 'Sin cupo' },
  { key: 'vacancySurcharge', label: () => 'Recargo del IBI a vacías', help: (p) => `La ley lo deja a cada ayuntamiento. El 150 % solo cabe para dueños de cuatro o más viviendas, con años vacías y sin motivo. Aquí se aplica en todas las zonas y ${p.params.vacancyReach < 1 ? `llega al ${Math.round(100 * p.params.vacancyReach)} % de las vacías (es un supuesto)` : 'llega a todas las vacías'}.`, fmt: (v) => `${Math.round(v * 100)} %` },
  { key: 'bono', label: () => 'Bono alquiler joven', help: 'Ayuda mensual a inquilinos de 18-34 años con rentas bajas y medias. En todas las zonas.', fmt: (v) => eur(v) + '/mes' },
  { key: 'supply', label: () => 'Suelo y licencias', help: 'Más suelo urbanizable, más densidad y licencias más rápidas, en todas las zonas. 1 = como hoy.', fmt: (v) => `×${v.toFixed(1).replace('.', ',')}` },
  { key: 'social', label: (p) => `Vivienda pública (${p})`, help: 'Viviendas públicas que se empiezan cada trimestre. Tardan 3 años en entregarse.', fmt: (v) => `${thousands(v)} / trimestre` },
];

function buildLevers(): void {
  const host = $('#levers');
  host.innerHTML = '';
  if (!ranges) return;
  const r0 = ranges;
  const place = zones[governed]?.name ?? '';
  for (const d of LEVERS) {
    const r = r0[d.key];
    const val = levers[d.key];
    const on = val !== null;
    const row = document.createElement('div');
    row.className = 'lever';
    row.innerHTML = `
      <div class="lever-head">
        <label for="lv-${d.key}">${esc(d.label(place))}</label>
        ${d.optional ? `<label class="toggle"><input type="checkbox" id="on-${d.key}" aria-label="Activar: ${esc(d.label(place))}" ${on ? 'checked' : ''}> activar</label>` : ''}
      </div>
      <input type="range" id="lv-${d.key}" min="${r.min}" max="${r.max}" step="${r.step}" class="${on || !d.optional ? '' : 'off'}">
      <div class="lever-val" id="val-${d.key}"></div>
      <p class="help">${esc(typeof d.help === 'string' ? d.help : d.help(pack!))}</p>
      <p class="help pays"><b>Quién lo paga:</b> <span id="pays-${d.key}"></span></p>
      <details class="trap"><summary>La trampa<span class="sr-only">: ${esc(d.label(place))}</span></summary>
        <p class="help">${esc(LOOPHOLES[d.key].dodge)}</p>
        <p class="help">${esc(LOOPHOLES[d.key].model)}</p></details>`;
    host.appendChild(row);
    const slider = row.querySelector('input[type=range]') as HTMLInputElement;
    slider.value = String(on ? val : r.on); // set as a property: never interpolate a value into markup
    const toggle = row.querySelector('input[type=checkbox]') as HTMLInputElement | null;
    const sync = () => {
      const active = !toggle || toggle.checked;
      slider.classList.toggle('off', !active);
      (levers as unknown as Record<string, number | null>)[d.key] = active ? Number(slider.value) : null;
      const text = active ? d.fmt(Number(slider.value)) : `${d.offLabel ?? '—'}: mueve la barra para ponerlo`;
      $('#val-' + d.key).textContent = text;
      slider.setAttribute('aria-valuetext', text);
    };
    slider.addEventListener('input', () => { if (toggle && !toggle.checked) toggle.checked = true; sync(); rerun(); });
    toggle?.addEventListener('change', () => { sync(); rerun(); });
    sync();
  }
}

function buildGoverned(): void {
  const sel = $<HTMLSelectElement>('#governed');
  const wrap = $('#governed-wrap');
  wrap.hidden = packId === 'lab';
  sel.innerHTML = '';
  [...zones].map((z, i) => ({ ...z, i })).sort((a, b) => a.name.localeCompare(b.name, 'es')).forEach((z) => {
    const o = document.createElement('option');
    o.value = String(z.i);
    o.textContent = z.name;
    sel.appendChild(o);
  });
  sel.value = String(governed);
}

// ---- runs --------------------------------------------------------------------------------------------------------
let debounce: ReturnType<typeof setTimeout> | undefined;
/** Debounced re-run. setTimeout, not requestAnimationFrame: rAF never fires in a hidden tab. */
function rerun(): void {
  clearTimeout(debounce);
  if (loading) return;
  debounce = setTimeout(() => {
    if (loading) return;
    writeHash();
    request({ pack: packId, zone: governed, levers }, (r) => {
      // Defence in depth: never render a run that does not belong to the loaded pack.
      if (r.error || r.pack !== packId || r.series[0]?.zones.length !== zones.length) return;
      run = r.series;
      render();
    });
  }, 60);
}

/** Loads a pack: base run first, then the scenario's levers clamped to that pack's ranges. */
function loadPack(id: string, zoneId: string | undefined, wanted: Partial<Levers>): void {
  clearTimeout(debounce);
  loading = true;
  packId = packEntry(id) ? id : DEFAULT_PACK;
  $<HTMLSelectElement>('#pack').value = packId;
  const entry = packEntry(packId)!;
  $('#provenance').textContent = entry.provenance;
  document.body.dataset.pack = packId;
  request({ pack: packId, zone: 0, levers: DEFAULT_LEVERS }, (r) => {
    loading = false;
    if (r.error) { document.body.classList.remove('waiting'); $('#press').innerHTML = `<li>No se pudo cargar el paquete: ${esc(r.error)}</li>`; return; }
    zones = r.zones;
    base = r.base;
    run = r.series;
    const zi = zones.findIndex((z) => z.id === (zoneId ?? entry.defaultZone));
    governed = zi >= 0 ? zi : 0;
    viewed = governed;
    pack = entry.load();
    ranges = leverRanges(pack, base[0]!.zones[governed]!);
    levers = clampLevers({ ...DEFAULT_LEVERS, ...wanted }, ranges);
    buildGoverned();
    buildLevers();
    render();
    rerun();
  });
}

function setGoverned(zi: number): void {
  if (loading || !zones[zi]) return;
  governed = zi;
  viewed = zi;
  ranges = leverRanges(packEntry(packId)!.load(), base[0]!.zones[governed]!);
  // Local levers are sized to the province: switching province switches them off rather than carry a Madrid number to Soria.
  levers = clampLevers({ ...levers, rentCap: null, strQuota: null, social: 0 }, ranges);
  buildLevers();
  render();
  rerun();
}

// ---- rendering ---------------------------------------------------------------------------------------------------
interface CardDef { id: string; label: string; get: (z: ZoneIndicators, s: Indicators) => number; fmt: (v: number) => string; better: 1 | -1; note: string; map?: boolean }
const CARDS: CardDef[] = [
  { id: 'rent', label: 'Alquiler, contrato nuevo', get: (z) => z.rent, fmt: eur, better: -1, note: 'Lo que se firma hoy por un piso medio de alquiler largo.', map: true },
  { id: 'effort', label: 'Esfuerzo de un joven', get: (z) => z.youngEffort, fmt: pct, better: -1, note: 'Alquiler (menos el bono) sobre el ingreso medio de un hogar de 18-34 años.', map: true },
  { id: 'eman', label: 'Jóvenes emancipados', get: (z) => z.youngEmancipation, fmt: pct, better: 1, note: 'Hogares de 18-34 años con casa propia, de alquiler o pública.', map: true },
  { id: 'stock', label: 'Pisos de alquiler largo', get: longLets, fmt: thousands, better: 1, note: 'Viviendas con contrato de vivienda habitual, privadas o públicas.', map: true },
  { id: 'homeless', label: 'Hogares sin techo', get: (z) => z.homeless, fmt: grouped, better: -1, note: 'Hogares que no encuentran nada asequible y caen en la calle o en albergues.', map: true },
  { id: 'fiscal', label: 'Cuenta pública vs. no hacer nada', get: (_z, s) => s.fiscal, fmt: (v) => `${v >= 0 ? '+' : '−'}${grouped(Math.abs(v) / 1e6)} M€`, better: 1, note: 'Impuestos ganados menos ayudas y obra pública, acumulado.' },
];
const EXTRA_MAP: CardDef[] = [
  { id: 'price', label: 'Precio de compra', get: (z) => z.price, fmt: eur, better: -1, note: 'Precio de una vivienda media.', map: true },
  { id: 'str', label: 'Pisos turísticos', get: (z) => z.stockStr, fmt: thousands, better: -1, note: '', map: true },
];
const MAP_METRICS = [...CARDS, ...EXTRA_MAP].filter((c) => c.map);

function render(): void {
  if (!run.length || !base.length) return;
  document.body.classList.remove('waiting');
  const s = run[quarter]!;
  const b = base[quarter]!;
  const z = s.zones[viewed]!;
  const bz = b.zones[viewed]!;
  const entry = packEntry(packId)!;

  renderStage(s);
  renderCase();
  if (pack) {
    const pays = whoPays(levers, pack, governed, zones[governed]!.name, run, base);
    for (const d of LEVERS) $('#pays-' + d.key).textContent = pays[d.key];
  }

  $('#year').textContent = `Año ${inYears(quarter)}`;
  $('#time').setAttribute('aria-valuetext', `Año ${inYears(quarter)}`);
  $('#zone-name').textContent = zones[viewed]!.name;
  $('#time-year').textContent = `Año ${inYears(quarter)}`;
  $('#cards-title').textContent = `Cifras de ${zones[viewed]!.name}, año ${inYears(quarter)}`;

  // Cards with sparkline: grey = no change, blue = your policy.
  $('#cards').innerHTML = CARDS.map((c) => {
    const isFiscal = c.id === 'fiscal';
    const v = isFiscal ? s.fiscal - b.fiscal : c.get(z, s);
    const bv = isFiscal ? 0 : c.get(bz, b);
    const delta = isFiscal ? v : v - bv;
    const good = delta * c.better > 0;
    const series = run.map((x, i) => (isFiscal ? x.fiscal - base[i]!.fiscal : c.get(x.zones[viewed]!, x)));
    const bseries = base.map((x) => (isFiscal ? 0 : c.get(x.zones[viewed]!, x)));
    const same = Math.abs(delta) < 1e-9 * Math.max(1, Math.abs(bv));
    const account = publicAccount(v);
    const deltaText = same || (isFiscal && account === 'igual') ? 'igual que sin cambios' : isFiscal ? `el sector público ${account} hasta el año ${inYears(quarter)}, en ${entry.whole}` : `${deltaLabel(c.id, delta, c.fmt)}${bv !== 0 ? ` (${signed(Math.round((100 * delta) / Math.abs(bv)))} %)` : ''} vs. sin cambios`;
    return `<article class="card" id="card-${c.id}" title="${esc(c.note)}">
      <h3>${esc(c.label)}</h3>
      <div class="big">${esc(c.fmt(v))}</div>
      <div class="delta ${same || isFiscal ? '' : good ? 'good' : 'bad'}">${esc(deltaText)}</div>
      ${spark(series, bseries, quarter)}
    </article>`;
  }).join('');

  // Challenge of the pack, in the zone the player governs (the lab's is fixed on the Capital).
  const free = challenge === 'none';
  const ch = free ? null : challengeFor(packId, governed, base, zones[governed]!.name, challenge as Exclude<ChallengeChoice, 'none'>)
    ?? challengeFor(packId, governed, base, zones[governed]!.name); // the lab only has one
  $('#challenge-pick').hidden = packId === 'lab';
  $('#challenge').hidden = !ch && packId === 'lab';
  if (!ch) {
    $('#challenge-title').textContent = 'Sin reto';
    $('#challenge-text').textContent = 'Mueve las palancas y mira qué pasa. Aquí no se gana ni se pierde.';
    $('#goals').innerHTML = '';
    $('#verdict').textContent = '';
    $('#challenge').classList.remove('won');
    $('#peek').hidden = true;
  } else {
    $('#challenge-title').textContent = ch.title;
    $('#challenge-text').textContent = ch.text;
    const goals = ch.evaluate(run, base);
    const won = ch.offered && goals.every((g) => g.ok);
    $('#goals').innerHTML = goals.map((g) => `<li class="${g.ok ? 'ok' : 'ko'}"><b><span>${g.ok ? '✓' : '✗'}</span> ${esc(g.label)}</b> <em>${esc(g.value)}</em></li>`).join('');
    $('#challenge').classList.toggle('won', won);
    $('#verdict').textContent = !ch.offered ? '' : (won ? '¡Reto superado! Prueba otra ruta: hay más de una.' : 'Aún no: falta lo marcado con ✗. Prueba otra medida, o la misma con más o menos fuerza.')
      + (quarter === Q ? '' : ' El reto se mide en el año 8, mires el año que mires.');
    $('#peek').hidden = false;
    $('#peek').textContent = `Reto: ${won ? 'superado' : `${goals.filter((g) => g.ok).length} de ${goals.length}`} · ver`;
  }

  $('#press').innerHTML = headlines(run, base, quarter, viewed).map((h) => `<li>${esc(h)}</li>`).join('');

  const total = z.stock;
  const shares: Record<UseKey, number> = { ownocc: z.stockOwn, rent: z.stockRent, temp: z.stockTemp, str: z.stockStr, soc: z.stockSoc, second: z.stockSecond, vacant: z.stockVacant };
  $('#legend').innerHTML = (Object.keys(USE_COLORS) as UseKey[]).map((u) =>
    `<li><i style="background:${USE_COLORS[u][1]}"></i>${USE_LABELS[u]} <b>${((100 * shares[u]) / total).toFixed(1).replace('.', ',')} %</b></li>`).join('');
  tour?.refresh();
}

function renderStage(s: Indicators): void {
  const grid = TILE_GRIDS[packId];
  const cv = $<HTMLCanvasElement>('#diorama');
  $('#map-wrap').hidden = !grid;
  $('#section-wrap').hidden = !grid;
  if (!grid) {
    // Lab: all zones side by side in one diorama.
    cv.width = 330; cv.height = 125;
    const views = s.zones.map((zz, i) => ({ name: zones[i]!.name, z: zz, floors: LAB_FLOORS[i] ?? [1, 2] }));
    const d = drawDiorama(cv, views, viewed);
    cv.onclick = (ev) => {
      const rect = cv.getBoundingClientRect();
      const i = d.hit(((ev.clientX - rect.left) / rect.width) * cv.width, 0);
      if (i >= 0) { viewed = i; render(); }
    };
    $('#stage-hint').textContent = 'Pulsa una zona para ver sus cifras.';
    $('#tile-note').textContent = 'Cada bloque del dibujo son unas 8.000 viviendas.';
    return;
  }

  // Real pack: tile map of all zones, diorama of the one being viewed.
  $('#stage-hint').textContent = viewed === governed ? 'Pulsa una provincia para ver sus cifras.'
    : `Estás mirando ${zones[viewed]!.name}. Sigues gobernando en ${zones[governed]!.name}: el reto y tus medidas locales son de allí.`;
  const m = MAP_METRICS.find((x) => x.id === mapMetric) ?? MAP_METRICS[0]!;
  const b = base[quarter]!;
  const data = s.zones.map((zz, i) => {
    const v = m.get(zz, s), bv = m.get(b.zones[i]!, b);
    const rel = bv !== 0 ? v / bv - 1 : 0;
    return {
      id: zz.id,
      name: zones[i]!.name,
      value: mapMode === 'level' ? v : rel,
      label: mapMode === 'level' ? m.fmt(v) : `${m.fmt(v)} (${signed(Number((100 * rel).toFixed(1)), Math.abs(100 * rel).toFixed(1).replace('.', ','))} % vs. sin cambios)`,
    };
  });
  const { svg, legend } = tileMapSvg(grid, data, {
    mode: mapMode, better: m.better, selected: zones[viewed]!.id, governed: zones[governed]!.id, fmt: m.fmt,
  });
  const host = $('#map');
  const focused = host.querySelector<SVGGElement>('g[data-zone]:focus')?.dataset.zone; // drawing it anew would lose the keyboard's place
  host.innerHTML = svg;
  host.querySelectorAll<SVGGElement>('g[data-zone]').forEach((g) => {
    const pick = () => { const i = zones.findIndex((zz) => zz.id === g.dataset.zone); if (i >= 0) { viewed = i; render(); } };
    g.addEventListener('click', pick);
    g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
    if (g.dataset.zone === focused) g.focus({ preventScroll: true });
  });
  $('#map-legend').innerHTML = legend.map((l) => `<li><i style="background:${l.color}"></i>${esc(l.text)}</li>`).join('');
  $('#map-table').innerHTML = `<tr><th>Provincia</th><th>${esc(m.label)}</th></tr>` + [...data]
    .sort((x, y) => y.value - x.value)
    .map((d) => `<tr><td>${esc(d.name)}</td><td>${esc(d.label)}</td></tr>`).join('');

  const zz = s.zones[viewed]!;
  $('#section').innerHTML = sectionSvg(zz, esc(zones[viewed]!.name));
  const perTile = Math.max(500, Math.round(zz.stock / 160 / 500) * 500);
  cv.width = 200; cv.height = 125;
  drawDiorama(cv, [{ name: zones[viewed]!.name, z: zz, floors: [2, 5] }], 0, perTile);
  cv.onclick = null;
  $('#tile-note').textContent = `Cada bloque del dibujo son unas ${grouped(perTile)} viviendas.`;
}

// ---- your case: what the policy means for one household. Nothing of it is stored, sent or put in the link ------------
function renderCase(): void {
  $('#case').hidden = packId === 'lab' || !pack;
  if (packId === 'lab' || !pack) return;
  const out = $('#case-out');
  const income = parseAmount($<HTMLInputElement>('#case-income').value, 100_000);
  const savings = parseAmount($<HTMLInputElement>('#case-savings').value, 10_000_000);
  if (!income || income < 100 || savings === null) {
    out.innerHTML = '<p class="help">Escribe unos ingresos y unos ahorros en euros, por ejemplo 1.800 y 15.000.</p>';
    return;
  }
  const h: Household = { income, savings, young: $<HTMLInputElement>('#case-young').checked };
  const at = (s: Indicators, bono: number) => caseYear(h, s.zones[viewed]!, pack!, viewed, bono);
  const cols: [string, CaseYear][] = [['Hoy', at(base[0]!, 0)], ['Año 8 sin cambios', at(base[Q]!, 0)], ['Año 8 con tus medidas', at(run[Q]!, levers.bono)]];
  const buys = { savings: 'No: faltan ahorros', income: 'No: la cuota es muy alta', both: 'No: ni ahorros ni cuota' };
  const line = (label: string, f: (c: CaseYear) => string) => `<tr><th scope="row">${label}</th>${cols.map(([, c]) => `<td>${f(c)}</td>`).join('')}</tr>`;
  const bono = h.young && levers.bono > 0
    ? `<p class="help">${income <= bonoLimit(pack, viewed) ? 'El alquiler ya descuenta el bono joven.' : `Con esos ingresos no te toca el bono: en ${esc(zones[viewed]!.name)} llega hasta unos ${eur(Math.round(bonoLimit(pack, viewed) / 50) * 50)} al mes por hogar.`}</p>` : '';
  out.innerHTML = `<div class="scroll"><table class="case-table"><tr><td></td>${cols.map(([t]) => `<th scope="col">${t}</th>`).join('')}</tr>
    ${line('Alquiler medio', (c) => eur(c.rent))}
    ${line('De tus ingresos', (c) => `<b class="${c.rentShare > OVERBURDEN ? 'bad' : ''}">${pct(c.rentShare)}</b>`)}
    ${line('Entrada e impuestos', (c) => eur(Math.round(c.down / 100) * 100))}
    ${line('Cuota de la hipoteca', (c) => eur(c.instalment))}
    ${line('¿Podrías comprar?', (c) => (c.buyBlock ? buys[c.buyBlock] : 'Sí'))}</table></div>
    <p class="help">En ${esc(zones[viewed]!.name)}, una vivienda media, en euros de hoy y con los mismos ingresos y ahorros. Por encima del 40 % de los ingresos, las estadísticas europeas hablan de sobrecarga.</p>${bono}`;
}

const renderCaseIfReady = () => { if (!loading && run.length) renderCase(); };

// ---- sharing -------------------------------------------------------------------------------------------------------
async function shareCard(): Promise<void> {
  if (loading || !run.length) return;
  const note = $('#share-note');
  const cv = document.createElement('canvas');
  const place = zones[governed]!.name;
  const card = cardFor(levers, place, packId === 'lab', run[Q]!.zones[governed]!, base[Q]!.zones[governed]!, run[Q]!.fiscal - base[Q]!.fiscal);
  drawCard(cv, card, (location.host + location.pathname).replace(/(index\.html|\/)$/, '').replace(/\/$/, ''));
  const blob = await new Promise<Blob | null>((ok) => cv.toBlob(ok, 'image/png'));
  if (!blob) { note.textContent = 'Este navegador no ha podido crear la imagen.'; return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `vecinopolis-${zones[governed]!.id}.png`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  note.textContent = 'Tarjeta guardada. Lleva los supuestos y la versión del modelo.';
}
async function copyLink(): Promise<void> {
  writeHash();
  const note = $('#share-note');
  try {
    await navigator.clipboard.writeText(location.href);
    note.textContent = 'Enlace copiado: abre esta misma partida.';
  } catch {
    note.textContent = 'No se ha podido copiar. El enlace es el de la barra de direcciones.';
  }
}

// ---- guided tour ---------------------------------------------------------------------------------------------------
let tour: Tour | null = null;
/** The game of the player as the tour tells it: always the governed province, in year 8. */
function tourView(): TourView | null {
  if (loading || !run.length || !base.length) return null;
  const z0 = base[0]!.zones[governed]!, zQ = base[Q]!.zones[governed]!;
  const ch = challenge === 'none' ? null : challengeFor(packId, governed, base, zones[governed]!.name, challenge) ?? challengeFor(packId, governed, base, zones[governed]!.name);
  const goals = ch?.offered ? ch.evaluate(run, base) : [];
  return {
    place: zones[governed]!.name, rentNow: z0.rent, rentLater: zQ.rent, effortNow: z0.youngEffort, effortLater: zQ.youngEffort,
    moved: LEVERS.filter((d) => levers[d.key] !== DEFAULT_LEVERS[d.key]).map((d) => d.label(zones[governed]!.name)),
    headline: headlines(run, base, Q, governed, 1)[0]!.replace(/\.$/, ''), goals, won: goals.length > 0 && goals.every((g) => g.ok),
  };
}

/** Signed number with a typographic minus. */
const signed = (x: number, txt = String(Math.abs(x))) => `${x < 0 ? '−' : '+'}${txt}`;
function deltaLabel(id: string, d: number, fmt: (v: number) => string): string {
  if (id === 'effort' || id === 'eman') return signed(d, `${Math.abs(100 * d).toFixed(1).replace('.', ',')} pts`);
  return signed(d, fmt(Math.abs(d)));
}

function spark(series: number[], bseries: number[], at: number): string {
  const W = 160, H = 34;
  const all = [...series, ...bseries];
  let lo = Math.min(...all), hi = Math.max(...all);
  if (hi - lo < 1e-9) { hi += 1; lo -= 1; }
  const x = (i: number) => (i / (series.length - 1)) * W;
  const y = (v: number) => H - 2 - ((v - lo) / (hi - lo)) * (H - 4);
  const path = (s: number[]) => s.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  return `<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
    <path d="${path(bseries)}" class="s-base"/><path d="${path(series)}" class="s-run"/>
    <line x1="${x(at)}" x2="${x(at)}" y1="0" y2="${H}" class="s-now"/></svg>`;
}

// ---- URL hash ----------------------------------------------------------------------------------------------------
function writeHash(): void {
  const diff: Record<string, unknown> = Object.fromEntries(Object.entries(levers).filter(([k, v]) => DEFAULT_LEVERS[k as keyof Levers] !== v));
  if (packId !== DEFAULT_PACK) diff.pack = packId;
  if (challenge !== 'effort') diff.challenge = challenge;
  if (zones[governed] && zones[governed]!.id !== packEntry(packId)!.defaultZone) diff.zone = zones[governed]!.id;
  history.replaceState(null, '', Object.keys(diff).length ? '#' + encodeURIComponent(JSON.stringify(diff)) : location.pathname);
  carryGame(['ficha.html', 'backtest.html']);
}

// ---- start -------------------------------------------------------------------------------------------------------
export function startPage(bundleUrl: string): void {
  worker = new Worker(bundleUrl);
  worker.onmessage = (e: MessageEvent<SimReply>) => received(e.data);
  worker.onerror = (e) => { document.body.classList.remove('waiting'); $('#press').innerHTML = `<li>El simulador falló: ${esc(e.message)}</li>`; };


  const packSel = $<HTMLSelectElement>('#pack');
  for (const [id, p] of Object.entries(PACKS)) {
    const o = document.createElement('option');
    o.value = id;
    o.textContent = p.label;
    packSel.appendChild(o);
  }
  packSel.addEventListener('change', () => { quarter = Q; $<HTMLInputElement>('#time').value = String(Q); loadPack(packSel.value, undefined, {}); });
  $<HTMLSelectElement>('#governed').addEventListener('change', (e) => setGoverned(Number((e.target as HTMLSelectElement).value)));

  const chSel = $<HTMLSelectElement>('#challenge-id');
  for (const id of [...CHALLENGE_IDS, 'none'] as const) {
    const o = document.createElement('option');
    o.value = id;
    o.textContent = CHALLENGE_NAMES[id];
    chSel.appendChild(o);
  }
  chSel.addEventListener('change', () => { challenge = chSel.value as ChallengeChoice; if (!loading) { writeHash(); render(); } });

  const metricSel = $<HTMLSelectElement>('#map-metric');
  for (const m of MAP_METRICS) {
    const o = document.createElement('option');
    o.value = m.id;
    o.textContent = m.label;
    metricSel.appendChild(o);
  }
  metricSel.addEventListener('change', () => { mapMetric = metricSel.value; render(); });
  $<HTMLInputElement>('#map-change').addEventListener('change', (e) => { mapMode = (e.target as HTMLInputElement).checked ? 'change' : 'level'; render(); });

  const t = $<HTMLInputElement>('#time');
  t.max = String(Q);
  t.value = String(quarter);
  t.addEventListener('input', () => { quarter = Number(t.value); render(); });
  $('#reset').addEventListener('click', () => { levers = { ...DEFAULT_LEVERS }; buildLevers(); rerun(); });

  for (const id of ['#case-income', '#case-savings']) $(id).addEventListener('input', renderCaseIfReady);
  $('#case-young').addEventListener('change', renderCaseIfReady);
  $('#case').addEventListener('submit', (e) => e.preventDefault());
  $('#share').addEventListener('click', () => void shareCard());
  $('#copy').addEventListener('click', () => void copyLink());
  tour = new Tour(tourView);
  $('.tqh-skip').addEventListener('click', (e) => { e.preventDefault(); $('#contenido').focus(); }); // following it would put #contenido where the game is
  $('#peek').addEventListener('click', () => $('#challenge').scrollIntoView({ block: 'start' }));
  new IntersectionObserver(([e]) => document.body.classList.toggle('see-challenge', e!.isIntersecting)).observe($('#challenge'));
  carryGame(['ficha.html', 'backtest.html']);
  $('#tour-start').addEventListener('click', () => tour!.start($('#tour-start')));
  $('#version').textContent = `modelo ${MODEL.version}`;

  // A link to another game pasted over this one only changes the hash (writeHash does not fire this event).
  window.addEventListener('hashchange', () => location.reload());
  const sc = parseScenario(location.hash);
  challenge = sc.challenge ?? 'effort';
  chSel.value = challenge;
  loadPack(sc.pack ?? DEFAULT_PACK, sc.zone, sc.levers);
}
