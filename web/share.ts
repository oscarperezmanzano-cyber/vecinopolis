// The card a player shares: a PNG drawn in the browser. It always carries the assumptions and the version of the model.
import { eur, longLets, pct, thousands, type Levers } from '../src/game';
import type { ZoneIndicators } from '../src/indicators';
import { MODEL } from '../src/version';

export interface Card { title: string; place: string; levers: string[]; rows: { label: string; run: string; base: string }[]; small: string[] }

const times = (x: number) => `×${x.toFixed(1).replace('.', ',')}`;

export function leverLines(l: Levers): string[] {
  const out: string[] = [];
  if (l.rentCap !== null) out.push(`Tope al alquiler: ${eur(l.rentCap)}/mes`);
  if (l.strQuota !== null) out.push(`Cupo turístico: ${thousands(l.strQuota)} pisos`);
  if (l.vacancySurcharge > 0) out.push(`Recargo a vacías: ${Math.round(100 * l.vacancySurcharge)} % del IBI, a parte de ellas`);
  if (l.bono > 0) out.push(`Bono joven: ${eur(l.bono)}/mes`);
  if (l.supply !== 1) out.push(`Suelo y licencias: ${times(l.supply)}`);
  if (l.social > 0) out.push(`Vivienda pública: ${thousands(l.social)} por trimestre`);
  return out.length ? out : ['No hacer nada'];
}

/** Public money against doing nothing is national and over the eight years; the rest, the governed province in year 8. */
export function cardFor(l: Levers, place: string, synthetic: boolean, z: ZoneIndicators, b: ZoneIndicators, fiscal: number): Card {
  const money = `${fiscal >= 0 ? '+' : '−'}${Math.abs(Math.round(fiscal / 1e6)).toString().replace(/\B(?=(\d{3})+$)/g, '.')} M€`;
  return {
    title: 'Vecinópolis', place, levers: leverLines(l),
    rows: [
      { label: 'Alquiler, contrato nuevo', run: eur(z.rent), base: eur(b.rent) },
      { label: 'Esfuerzo de un joven', run: pct(z.youngEffort), base: pct(b.youngEffort) },
      { label: 'Pisos de alquiler largo', run: thousands(longLets(z)), base: thousands(longLets(b)) },
      { label: 'Cuenta pública en 8 años', run: money, base: '0 M€' },
    ],
    small: [
      synthetic ? 'Territorio inventado: ninguna cifra describe un lugar real.' : 'Es una simulación, no un pronóstico. Supone tipos al 3 %, sueldos que suben como los precios y hogares al ritmo de 2022–2025.',
      `Modelo ${MODEL.version} (${MODEL.date}), abierto. Los supuestos y lo que no acierta, en la ficha técnica.`,
    ],
  };
}

const INK = '#23211d', MUTED = '#6d675c', SANS = 'system-ui, "Segoe UI", sans-serif', SERIF = 'Georgia, serif';

/** The longest start of a text that fits, with an ellipsis if it was cut. */
export function fit(s: string, fits: (t: string) => boolean): string {
  if (fits(s)) return s;
  for (let n = s.length - 1; n > 0; n--) {
    const t = `${s.slice(0, n).trimEnd()}\u2026`;
    if (fits(t)) return t;
  }
  return '';
}

/** 1200 x 630, the size social networks expect. */
export function drawCard(cv: HTMLCanvasElement, c: Card, url: string): void {
  cv.width = 1200; cv.height = 630;
  const g = cv.getContext('2d')!;
  /** Writes text cut to a width: a long province name must not run over the next column. */
  const text = (s: string, x: number, y: number, font: string, color: string, max = 1080, align: CanvasTextAlign = 'left') => {
    g.font = font; g.fillStyle = color; g.textAlign = align;
    g.fillText(fit(s, (t) => g.measureText(t).width <= max), x, y);
  };
  g.fillStyle = '#f4f1ea'; g.fillRect(0, 0, 1200, 630);
  g.fillStyle = '#d9542b'; g.fillRect(0, 0, 1200, 14);
  text(c.title, 60, 88, `700 52px ${SERIF}`, INK, 500);
  text(c.place, 1140, 88, `700 34px ${SERIF}`, '#1f4fa0', 560, 'right');
  text('Si se hace esto', 60, 146, `600 20px ${SANS}`, MUTED);
  c.levers.slice(0, 6).forEach((l, i) => text(l, 60, 186 + 34 * i, `600 25px ${SANS}`, INK, 500));
  text('Dentro de 8 años', 620, 146, `600 20px ${SANS}`, MUTED);
  text('sin cambios', 1140, 146, `600 20px ${SANS}`, MUTED, 200, 'right');
  c.rows.forEach((r, i) => {
    const y = 192 + 84 * i;
    text(r.label, 620, y, `20px ${SANS}`, MUTED, 360);
    text(r.run, 620, y + 40, `700 36px ${SANS}`, INK, 340);
    text(r.base, 1140, y + 40, `28px ${SANS}`, MUTED, 200, 'right');
  });
  g.fillStyle = INK; g.fillRect(60, 530, 1080, 2);
  c.small.forEach((s, i) => text(s, 60, 562 + 26 * i, `18px ${SANS}`, MUTED, i ? 760 : 1080));
  text(url, 1140, 588, `600 20px ${SANS}`, '#1f4fa0', 300, 'right');
}
