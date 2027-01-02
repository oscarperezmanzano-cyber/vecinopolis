// The games of six schools of thought (src/schools.ts) in words, and the table that sets them side by side. Every school gets the
// same: what it says, what it is answered, what does not fit in the game and where that comes from. Nobody is called right.
import { OUTCOMES, type Outcome } from '../src/contributions';
import { inYears, pct, publicAccount } from '../src/game';
import { LEVELS, RECIPES, SCHOOL_IDS, type SchoolId } from '../src/schools';
import { quantile, type Compared } from '../src/uncertainty';
import { CARDS, deltaLabel } from './cards';
import { esc } from './linechart';

export interface Ref { cite: string; url?: string }
export interface School { name: string; school: string; says: string; reply: string; missing: string; sources: Ref[]; against: Ref }

const doi = (d: string) => `https://doi.org/${d}`;
const BERTAUD: Ref = { cite: 'Bertaud, Order without Design (MIT Press, 2018)' };
export const SCHOOLS: Record<SchoolId, School> = {
  urban: {
    name: 'Construir más', school: 'economía urbana',
    says: 'La vivienda es cara donde las normas dejan construir poco. Con más suelo y licencias más rápidas, acabaría costando lo que cuesta construirla.',
    reply: 'En España, los mayores aumentos de precio llegaron en los años en que más se construía.',
    missing: 'La cuenta pública no suma los colegios y centros de salud de los barrios nuevos, ni el IVA y las licencias que deja cada casa.',
    sources: [{ cite: 'Glaeser y Gyourko (2018)', url: doi('10.1257/jep.32.1.3') }, BERTAUD],
    against: { cite: 'Jiménez Romera y Fernández Ramírez (2014)', url: doi('10.4067/s0718-83582014000300005') },
  },
  welfare: {
    name: 'Construir y dar ayudas', school: 'economía del bienestar',
    says: 'Una ayuda para pagar el alquiler da una vivienda igual de buena que un piso público y cuesta mucho menos. Pero antes hay que quitar las trabas para construir, o la ayuda acaba en el precio.',
    reply: 'En Francia, de cada euro más de ayuda, 78 céntimos acabaron en un alquiler más alto.',
    missing: 'Aquí la ayuda es solo para jóvenes con rentas bajas y medias, no para cualquier familia que no llega.',
    sources: [{ cite: 'Olsen (2003)', url: 'https://www.nber.org/chapters/c10259' }, BERTAUD],
    against: { cite: 'Fack (2006)', url: doi('10.1016/j.labeco.2006.01.001') },
  },
  imperfect: {
    name: 'Construir y frenar las subidas', school: 'mercados imperfectos',
    says: 'Lo que se sabe contra congelar los alquileres no vale contra un límite suave, que los deja subir un poco cada año. Quien busca piso no puede compararlos todos, y cada límite hay que juzgarlo por separado.',
    reply: 'En San Francisco, los caseros a los que llegó el límite sacaron del alquiler un 15 % de sus pisos.',
    missing: 'En el juego el tope es una sola cifra para los ocho años: la de subir un 2 % anual desde hoy. Al principio no se nota.',
    sources: [{ cite: 'Arnott (1995)', url: doi('10.1257/jep.9.1.99') }],
    against: { cite: 'Diamond, McQuade y Qian (2019)', url: doi('10.1257/aer.20181289') },
  },
  unitary: {
    name: 'Mucha vivienda pública', school: 'mercado unitario',
    says: 'Cuando muchas viviendas sin ánimo de lucro compiten con las privadas, moderan los alquileres de todas y hacen falta menos normas. Estudian Suecia, Países Bajos y Suiza.',
    reply: 'En Estados Unidos, la mayor parte de la vivienda hecha con ayudas a la construcción ocupó el sitio de otra que se habría hecho sin ellas.',
    missing: 'En el modelo los pisos públicos van a hogares sin techo o con pocos ingresos. Esta escuela los quiere abiertos a muchos más.',
    sources: [{ cite: 'Kemeny, Kersloot y Thalmann (2005)', url: doi('10.1080/02673030500290985') }],
    against: { cite: 'Eriksen y Rosenthal (2010)', url: doi('10.1016/j.jpubeco.2010.07.002') },
  },
  critical: {
    name: 'Limitar el negocio', school: 'economía política crítica',
    says: 'La vivienda sube porque se compra para vivir de las rentas, no porque falten pisos. Piden alquileres limitados, más impuestos a los pisos vacíos y turísticos y un gran parque público.',
    reply: 'En Nueva York, con los alquileres controlados, una parte importante de los pisos no la ocupaban las familias que más partido les habrían sacado.',
    missing: 'El juego no tiene impuestos a quien compra varias casas ni límites a los fondos, y a los pisos turísticos les pone un cupo, no un impuesto.',
    sources: [{ cite: 'Palomera, El secuestro de la vivienda (Península, 2025)' }, { cite: 'Gil (2025)', url: doi('10.5565/rev/papers.3372') }],
    against: { cite: 'Glaeser y Luttmer (2003)', url: doi('10.1257/000282803769206188') },
  },
  ecological: {
    name: 'Usar lo que ya hay', school: 'economía ecológica',
    says: 'Construir gasta suelo y calienta el clima. Antes de levantar casas nuevas hay que aprovechar más las que existen y frenar la compra como inversión.',
    reply: 'El 45 % de las viviendas vacías de España está en municipios de menos de 10.000 habitantes, donde vive una de cada cinco personas.',
    missing: 'El modelo no cuenta emisiones ni rehabilitación, y supone que el recargo solo llega a una parte pequeña de las vacías.',
    sources: [{ cite: 'zu Ermgassen y otros (2022)', url: doi('10.1016/j.ecolecon.2022.107562') }],
    against: { cite: 'INE, Censo de 2021', url: 'https://www.ine.es/prensa/censo_2021_jun.pdf' },
  },
};

/** What the game of a school moves, in words that hold for any province. */
export function measures(id: SchoolId): string[] {
  const r = RECIPES[id];
  return [
    r.supply && `suelo y licencias a ×${LEVELS.supply.toFixed(1).replace('.', ',')}`,
    r.bono && `bono joven de ${LEVELS.bono} €`,
    r.cap === 'mild' && `tope en el alquiler de hoy más un ${pct(LEVELS.mildGrowth).replace(',0', '')} al año`,
    r.cap === 'hard' && 'tope un 15 % por debajo del alquiler de hoy',
    r.social && 'vivienda pública a tres cuartos de su palanca',
    r.strQuota && `cupo para ${10 * LEVELS.strQuota} de cada 10 pisos turísticos de hoy`,
    r.vacancySurcharge && `recargo del ${Math.round(100 * LEVELS.vacancySurcharge)} % a las vacías`,
  ].filter((x): x is string => typeof x === 'string');
}
const upper = (s: string) => s[0]!.toUpperCase() + s.slice(1);
const join = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} y ${xs.at(-1)}`);
export const refHtml = (r: Ref) => (r.url ? `<a href="${esc(r.url)}">${esc(r.cite)}</a>` : esc(r.cite));

/** What is said of a school once its game is on the levers. */
export function schoolCard(id: SchoolId): string {
  const s = SCHOOLS[id];
  return `<h4>${esc(s.name)} <span>${esc(s.school)}</span></h4>
    <p><b>Qué dice.</b> ${esc(s.says)} <small>${s.sources.map(refHtml).join(' · ')}</small></p>
    <p><b>Qué le contestan.</b> ${esc(s.reply)} <small>${refHtml(s.against)}</small></p>
    <p><b>Qué mueve aquí.</b> ${esc(upper(join(measures(id))))}.</p>
    <p><b>Qué se queda fuera.</b> ${esc(s.missing)}</p>`;
}

// ---- side by side ----------------------------------------------------------------------------------------------------
const card = (o: Outcome) => CARDS.find((c) => c.id === o)!;
const text = (o: Outcome, d: number) => deltaLabel(o, d, card(o).fmt);
const shown = (s: string) => /[1-9]/.test(s);
const edge = (o: Outcome, d: number) => (shown(text(o, d)) ? text(o, d) : text(o, d).replace(/^[−+]/, '')); // a zero carries no sign
const cell = (o: Outcome, d: number) => (shown(text(o, d)) ? text(o, d) : 'no cambia');
/** Change against doing nothing of school `i`. */
const change = (c: Compared, i: number, o: Outcome, q: number) => c.runs[i]![o][q]! - c.base[o][q]!;
const changes = (c: Compared, o: Outcome, q: number) => SCHOOL_IDS.map((_, i) => change(c, i, o, q));

const NOUN: Record<Exclude<Outcome, 'fiscal'>, string> = {
  rent: 'el alquiler', effort: 'el esfuerzo de los jóvenes', eman: 'la parte de jóvenes emancipados', stock: 'el número de pisos de alquiler largo', homeless: 'el número de hogares sin techo',
};
const LAST: Record<Outcome, string> = {
  rent: 'la que deja el alquiler más alto', effort: 'la que más esfuerzo deja a los jóvenes', eman: 'la que menos jóvenes emancipa', stock: 'la que deja menos pisos de alquiler largo',
  homeless: 'la que deja más hogares sin techo', fiscal: 'la que más cuesta a la cuenta pública',
};
/** Schools at one end of a figure: the end it is meant to go to (`way` 1) or the other (-1). More than one if they read the same. */
function atEnd(c: Compared, o: Outcome, q: number, way: 1 | -1): SchoolId[] {
  const v = changes(c, o, q), s = way * card(o).better;
  const top = v.reduce((a, x) => (s * x > s * a ? x : a));
  return SCHOOL_IDS.filter((_, i) => text(o, v[i]!) === text(o, top));
}

/** Which school moves the figure most, what it does to the public account and in which of the other figures it comes last. */
export function compareText(c: Compared, o: Outcome, q: number, place: string): string {
  const first = atEnd(c, o, q, 1), year = `En ${place}, en el año ${inYears(q)}`;
  const d = change(c, SCHOOL_IDS.indexOf(first[0]!), o, q);
  if (first.length === SCHOOL_IDS.length) return `${year}, las seis dejan esta cifra igual.`;
  const names = join(first.map((id) => `«${SCHOOLS[id].name}»`));
  const end = o === 'fiscal' ? (d < 0 ? 'menos cuesta a la cuenta pública' : 'más deja a la cuenta pública')
    : `${card(o).better * d >= 0 ? 'más' : 'menos'} ${d > 0 ? 'sube' : 'baja'} ${NOUN[o]}`;
  const amount = cell(o, d);
  if (first.length > 1) return `${year}, ${names} empatan: son las que ${end} (${amount}).`;
  const last = OUTCOMES.filter((x) => x !== o && atEnd(c, x, q, -1).join() === first[0]).map((x) => LAST[x]);
  const account = change(c, SCHOOL_IDS.indexOf(first[0]!), 'fiscal', q);
  const cost = o !== 'fiscal' && shown(text('fiscal', account)) ? ` Con ella, el sector público ${publicAccount(account)} en ${place}.` : '';
  return `${year}, la que ${end} es ${names} (${amount}).${cost} ${last.length ? `También es ${join(last)}.` : 'En las demás cifras no es la última.'}`;
}

/** In how many tests the school that is ahead in the game is still ahead. */
export function holds(c: Compared, ts: Compared[], o: Outcome, q: number): number {
  const first = atEnd(c, o, q, 1).map((id) => SCHOOL_IDS.indexOf(id)), s = card(o).better;
  return ts.filter((t) => {
    const v = changes(t, o, q).map((x) => s * x);
    return Math.max(...first.map((i) => v[i]!)) >= Math.max(...v) - 1e-9;
  }).length;
}

/** The same in words. Nothing to say where the six read the same: nobody is ahead. */
export function holdsText(c: Compared, ts: Compared[], o: Outcome, q: number): string {
  const n = atEnd(c, o, q, 1).length;
  if (!ts.length || n === SCHOOL_IDS.length) return '';
  return `Con otros supuestos, ${n > 1 ? 'alguna de ellas sigue' : 'sigue'} por delante en esta cifra en ${holds(c, ts, o, q)} de ${ts.length} pruebas.`;
}

/** The six schools on one figure, with a bar from zero and, once there are tests, the stretch that holds nine of every ten. */
export function compareTable(c: Compared, ts: Compared[], o: Outcome, q: number, place: string, on: SchoolId | null): string {
  const v = changes(c, o, q);
  const spread = ts.length ? SCHOOL_IDS.map((_, i) => { const e = ts.map((t) => change(t, i, o, q)); return [quantile(e, 0.05), quantile(e, 0.95)] as const; }) : null;
  const all = [0, ...v, ...(spread ?? []).flat()];
  const lo = Math.min(...all), span = Math.max(...all) - lo || 1;
  const at = (x: number) => `${((100 * (x - lo)) / span).toFixed(1)}%`, wide = (x: number) => `${((100 * Math.abs(x)) / span).toFixed(1)}%`;
  const account = o !== 'fiscal';
  const rows = SCHOOL_IDS.map((id, i) => {
    const d = v[i]!, s = spread?.[i];
    return `<tr><th scope="row"><button type="button" data-school="${id}" aria-pressed="${id === on}">${esc(SCHOOLS[id].name)}</button></th>`
      + `<td class="bar" aria-hidden="true"><i class="${!shown(text(o, d)) ? 'nil' : d > 0 ? 'up' : 'down'}" style="left:${at(Math.min(d, 0))};width:${wide(d)}"></i>${s ? `<s style="left:${at(s[0])};width:${wide(s[1] - s[0])}"></s>` : ''}<u style="left:${at(0)}"></u></td>`
      + `<td>${esc(cell(o, d))}${s ? `<small>de ${esc(edge(o, s[0]))} a ${esc(edge(o, s[1]))}</small>` : ''}</td>${account ? `<td class="money" data-label="Cuenta pública en ${esc(place)}: ">${esc(cell('fiscal', change(c, i, 'fiscal', q)))}</td>` : ''}</tr>`;
  });
  return `<table class="parts schools"><thead><tr><th scope="col">Partida</th><td></td><th scope="col">${esc(card(o).label.split(/,| vs\./)[0]!)}</th>${account ? `<th scope="col">Cuenta pública en ${esc(place)}</th>` : ''}</tr></thead><tbody>${rows.join('')}</tbody></table>`;
}
