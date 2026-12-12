// Lab prototype page. All numbers come from the engine; this file only wires levers, runs and renders.
import { lab } from '../packs/lab';
import { CHALLENGE, DEFAULT_LEVERS, LEVER_RANGES, eur, evaluateChallenge, headlines, leversToPolicy, pct, thousands, type Levers } from '../src/game';
import type { Indicators, ZoneIndicators } from '../src/indicators';
import { simulate } from '../src/simulate';
import { USE_COLORS, USE_LABELS, drawDiorama, type UseKey } from './diorama';

const Q = CHALLENGE.quarters;
const FLOORS: [number, number][] = [[4, 8], [2, 4], [1, 2]];
const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;

let levers: Levers = { ...DEFAULT_LEVERS, ...readHash() };
let zone = 0;
let quarter = Q;
const base = simulate(lab, { quarters: Q }).series;
let run: Indicators[] = base;

interface LeverDef { key: keyof Levers; label: string; help: string; fmt: (v: number) => string; optional?: boolean; offLabel?: string }
const LEVERS: LeverDef[] = [
  { key: 'rentCap', label: 'Tope al alquiler (Capital)', help: 'Precio máximo de los contratos nuevos de alquiler largo. La temporada y lo turístico quedan fuera, como en la ley real.', fmt: (v) => eur(v) + '/mes', optional: true, offLabel: 'Sin tope' },
  { key: 'strQuota', label: 'Cupo de pisos turísticos (Capital)', help: 'Número máximo de viviendas de uso turístico con licencia.', fmt: (v) => thousands(v) + ' pisos', optional: true, offLabel: 'Sin cupo' },
  { key: 'vacancySurcharge', label: 'Recargo del IBI a vacías', help: 'Recargo sobre el IBI de las viviendas vacías (hasta el 150 % que permite la ley).', fmt: (v) => `${Math.round(v * 100)} %` },
  { key: 'bono', label: 'Bono alquiler joven', help: 'Ayuda mensual a inquilinos de 18-34 años con rentas bajas y medias. La paga el Estado.', fmt: (v) => eur(v) + '/mes' },
  { key: 'supply', label: 'Suelo y licencias', help: 'Más suelo urbanizable, más densidad y licencias más rápidas. 1 = como hoy.', fmt: (v) => `×${v.toFixed(1).replace('.', ',')}` },
  { key: 'social', label: 'Vivienda pública (Capital)', help: 'Viviendas públicas que se empiezan cada trimestre. Tardan 3 años en entregarse; cada una cuesta 160.000 €.', fmt: (v) => `${v} / trimestre` },
];

function buildLevers(): void {
  const host = $('#levers');
  host.innerHTML = '';
  for (const d of LEVERS) {
    const r = LEVER_RANGES[d.key];
    const val = levers[d.key];
    const on = val !== null;
    const row = document.createElement('div');
    row.className = 'lever';
    row.innerHTML = `
      <div class="lever-head">
        <label for="lv-${d.key}">${d.label}</label>
        ${d.optional ? `<label class="toggle"><input type="checkbox" id="on-${d.key}" ${on ? 'checked' : ''}> activar</label>` : ''}
      </div>
      <input type="range" id="lv-${d.key}" min="${r.min}" max="${r.max}" step="${r.step}" value="${on ? val : d.optional ? (d.key === 'rentCap' ? 1100 : 10_000) : r.min}" ${on || !d.optional ? '' : 'disabled'}>
      <div class="lever-val" id="val-${d.key}"></div>
      <p class="help">${d.help}</p>`;
    host.appendChild(row);
    const slider = row.querySelector('input[type=range]') as HTMLInputElement;
    const toggle = row.querySelector('input[type=checkbox]') as HTMLInputElement | null;
    const sync = () => {
      const active = !toggle || toggle.checked;
      slider.disabled = !active;
      (levers as unknown as Record<string, number | null>)[d.key] = active ? Number(slider.value) : null;
      $('#val-' + d.key).textContent = active ? d.fmt(Number(slider.value)) : (d.offLabel ?? '—');
    };
    slider.addEventListener('input', () => { sync(); schedule(); });
    toggle?.addEventListener('change', () => { sync(); schedule(); });
    sync();
  }
}

let pending: ReturnType<typeof setTimeout> | undefined;
/** Debounced re-run. setTimeout, not requestAnimationFrame: rAF never fires in a hidden tab. */
function schedule(): void {
  clearTimeout(pending);
  pending = setTimeout(() => {
    run = simulate(lab, { quarters: Q, policy: leversToPolicy(levers) }).series;
    writeHash();
    render();
  }, 30);
}

const CARDS: { id: string; label: string; get: (z: ZoneIndicators, s: Indicators) => number; fmt: (v: number) => string; better: 1 | -1; note: string }[] = [
  { id: 'rent', label: 'Alquiler, contrato nuevo', get: (z) => z.rent, fmt: eur, better: -1, note: 'Lo que se firma hoy por un piso medio de alquiler largo.' },
  { id: 'effort', label: 'Esfuerzo de un joven', get: (z) => z.youngEffort, fmt: pct, better: -1, note: 'Alquiler (menos el bono) sobre el ingreso medio de un hogar de 18-34 años.' },
  { id: 'eman', label: 'Jóvenes emancipados', get: (z) => z.youngEmancipation, fmt: pct, better: 1, note: 'Hogares de 18-34 años con casa propia, de alquiler o pública.' },
  { id: 'stock', label: 'Pisos de alquiler largo', get: (z) => z.stockRent, fmt: thousands, better: 1, note: 'Viviendas dedicadas a contratos de vivienda habitual.' },
  { id: 'homeless', label: 'Hogares sin techo', get: (z) => z.homeless, fmt: (v) => Math.round(v).toLocaleString('es-ES'), better: -1, note: 'Hogares que no encuentran nada asequible y caen en la calle o en albergues.' },
  { id: 'fiscal', label: 'Cuenta pública vs. no hacer nada', get: (_z, s) => s.fiscal, fmt: (v) => `${v >= 0 ? '+' : ''}${Math.round(v / 1e6).toLocaleString('es-ES')} M€`, better: 1, note: 'Impuestos ganados menos ayudas y obra pública, acumulado. Todo el laboratorio.' },
];

function render(): void {
  const s = run[quarter]!;
  const b = base[quarter]!;
  const z = s.zones[zone]!;
  const bz = b.zones[zone]!;

  // Diorama.
  const cv = $<HTMLCanvasElement>('#diorama');
  const views = s.zones.map((zz, i) => ({ name: lab.zones[i]!.name, z: zz, floors: FLOORS[i] ?? [1, 2] }));
  const d = drawDiorama(cv, views, zone);
  cv.onclick = (ev) => {
    const rect = cv.getBoundingClientRect();
    const i = d.hit(((ev.clientX - rect.left) / rect.width) * cv.width, 0);
    if (i >= 0) { zone = i; render(); }
  };

  $('#year').textContent = `Año ${(quarter / 4).toFixed(quarter % 4 ? 1 : 0)}`;
  $('#zone-name').textContent = lab.zones[zone]!.name;

  // Cards with sparkline: grey = no change, blue = your policy.
  $('#cards').innerHTML = CARDS.map((c) => {
    const isFiscal = c.id === 'fiscal';
    const v = isFiscal ? s.fiscal - b.fiscal : c.get(z, s);
    const bv = isFiscal ? 0 : c.get(bz, b);
    const delta = isFiscal ? v : v - bv;
    const good = delta * c.better > 0;
    const series = run.map((x, i) => (isFiscal ? x.fiscal - base[i]!.fiscal : c.get(x.zones[zone]!, x)));
    const bseries = base.map((x) => (isFiscal ? 0 : c.get(x.zones[zone]!, x)));
    const same = Math.abs(delta) < 1e-9 * Math.max(1, Math.abs(bv));
    const deltaText = same ? 'igual que sin cambios' : isFiscal ? 'acumulado en 8 años, todo el laboratorio' : `${deltaLabel(c.id, delta, c.fmt)}${bv !== 0 ? ` (${signed(Math.round((100 * delta) / Math.abs(bv)))} %)` : ''} vs. sin cambios`;
    return `<article class="card" title="${c.note}">
      <h3>${c.label}</h3>
      <div class="big">${c.fmt(v)}</div>
      <div class="delta ${same || isFiscal ? '' : good ? 'good' : 'bad'}">${deltaText}</div>
      ${spark(series, bseries, quarter)}
    </article>`;
  }).join('');

  // Challenge.
  const goals = evaluateChallenge(run, base);
  const won = goals.every((g) => g.ok);
  $('#goals').innerHTML = goals.map((g) => `<li class="${g.ok ? 'ok' : 'ko'}"><span>${g.ok ? '✓' : '✗'}</span> ${g.label} <em>${g.value}</em></li>`).join('');
  $('#challenge').classList.toggle('won', won);
  $('#verdict').textContent = won ? '¡Reto superado! Prueba otra ruta: hay más de una.' : 'Aún no. Mira qué casilla falla y por qué.';

  // Press.
  $('#press').innerHTML = headlines(run, base, quarter, zone).map((h) => `<li>${h}</li>`).join('');

  // Legend with live shares for the selected zone.
  const total = z.stock;
  const shares: Record<UseKey, number> = { ownocc: z.stockOwn, rent: z.stockRent, temp: z.stockTemp, str: z.stockStr, soc: z.stockSoc, second: z.stockSecond, vacant: z.stockVacant };
  $('#legend').innerHTML = (Object.keys(USE_COLORS) as UseKey[]).map((u) =>
    `<li><i style="background:${USE_COLORS[u][1]}"></i>${USE_LABELS[u]} <b>${((100 * shares[u]) / total).toFixed(1).replace('.', ',')} %</b></li>`).join('');
}

/** Signed number with a typographic minus. */
const signed = (x: number, txt = String(Math.abs(x))) => `${x < 0 ? '\u2212' : '+'}${txt}`;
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

function readHash(): Partial<Levers> {
  try {
    const h = decodeURIComponent(location.hash.slice(1));
    return h ? (JSON.parse(h) as Partial<Levers>) : {};
  } catch {
    return {};
  }
}
function writeHash(): void {
  const diff = Object.fromEntries(Object.entries(levers).filter(([k, v]) => DEFAULT_LEVERS[k as keyof Levers] !== v));
  history.replaceState(null, '', Object.keys(diff).length ? '#' + encodeURIComponent(JSON.stringify(diff)) : location.pathname);
}

function init(): void {
  $('#challenge-title').textContent = CHALLENGE.title;
  $('#challenge-text').textContent = CHALLENGE.text;
  buildLevers();
  const t = $<HTMLInputElement>('#time');
  t.max = String(Q);
  t.value = String(quarter);
  t.addEventListener('input', () => { quarter = Number(t.value); render(); });
  $('#reset').addEventListener('click', () => { levers = { ...DEFAULT_LEVERS }; buildLevers(); schedule(); });
  schedule();
}

init();
