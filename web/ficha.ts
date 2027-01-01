// The technical sheet. Every number comes from the pack, the fit or the sensitivity analysis.
import { MODEL } from '../src/version';
import { esc } from './linechart';
import { SENSITIVITY, assumptions, drivers, fixedParams, identified, offered } from './sheet';

import { SCHOOL_IDS } from '../src/schools';
import { carryGame } from './links';
import { SCHOOLS, measures, refHtml } from './schools';
const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const row = (cells: string[], tag = 'td') => `<tr>${cells.map((c) => `<${tag}>${c}</${tag}>`).join('')}</tr>`;

$('#version').textContent = `modelo ${MODEL.version}, ${MODEL.date}`;
$('#runs').textContent = String(SENSITIVITY.runs).replace(/\B(?=(\d{3})+$)/g, '.');
$('#building-wins').textContent = String(Math.round(100 * SENSITIVITY.building_wins));
for (const id of ['#nfactors', '#nfactors-expert']) $(id).textContent = String(Object.keys(SENSITIVITY.factors).length);
$('#drivers').innerHTML = row(['Resultado', 'Valor central', 'Nueve de cada diez veces', 'Lo que más pesa'], 'th')
  + drivers().map((d) => row([esc(d.name), `<b>${esc(d.mid)}</b>`, esc(d.range), d.drivers.map(esc).join('<br>')])).join('');

const ident = identified();
const no = ident.filter((r) => !r.ok).length;
$('#ident-text').textContent = `El ajuste a 2008–2025 elige los valores que mejor reproducen aquellos años, pero eso no siempre significa que los mida. De los ${ident.length} que usa el juego, ${no === ident.length ? 'ninguno queda' : no === 1 ? 'uno no queda' : `${no} no quedan`} bien determinado${no === 1 || no === ident.length ? '' : 's'}.`;
$('#ident').innerHTML = row(['Parámetro', 'Valor', '¿Lo miden los datos?'], 'th') + ident.map((r) => row([esc(r.name), r.value, `<span class="${r.ok ? 'ok' : 'ko'}">${r.ok ? '✓' : '✗'}</span> ${esc(r.ok ? r.why : `No: ${r.why}`)}`])).join('');

$('#assumptions').innerHTML = row(['Supuesto', 'Valor', 'Por qué'], 'th') + [...assumptions(), ...fixedParams()].map((a) => row([esc(a.name), esc(a.value), esc(a.why)])).join('');

const NAMES: Record<string, string> = { effort: 'el de emanciparse', rent: 'el de los pisos en alquiler', homeless: 'el de la gente en la calle' };
$('#offered').textContent = `El objetivo se calcula en cada provincia según lo que consigue el camino que menos da, con un máximo del 5 %. Si uno de los dos no da casi nada, el reto no se ofrece y la página lo dice. ${offered().map((o, i) => `${i ? NAMES[o.id] : NAMES[o.id]![0]!.toUpperCase() + NAMES[o.id]!.slice(1)} está en ${o.any} de ${o.of} provincias, ${o.full ? `en ${o.full} con el máximo` : 'ninguna con el máximo'}`).join('; ')}.`;

$('#schools').innerHTML = row(['Partida', 'Qué mueve', 'De dónde sale', 'Quién le contesta'], 'th')
  + SCHOOL_IDS.map((id) => { const s = SCHOOLS[id]; return row([`<b>${esc(s.name)}</b><br>${esc(s.school)}`, measures(id).map(esc).join('<br>'), s.sources.map(refHtml).join('<br>'), refHtml(s.against)]); }).join('');

carryGame(['index.html']); // back to the same game
