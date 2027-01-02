// Who bears each measure, in words and with one figure where the model has it. The page shows it under every lever, all
// alike: a measure that wins the challenge at no visible cost reads as a free one, and none of them is.
import { eur, grouped, thousands, type Levers } from './game';
import type { Indicators } from './indicators';
import type { Pack } from './types';

const millions = (x: number) => `${grouped(x / 1e6)} M€`;
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

/**
 * One sentence or two per lever, for the last quarter of the run. `zone` is the governed one, called `place`. The figures
 * come from the run with all the measures together, so each one is about its own payers, not about a share of the total.
 */
export function whoPays(l: Levers, pack: Pack, zone: number, place: string, run: Indicators[], base: Indicators[]): Record<keyof Levers, string> {
  const p = pack.params;
  const s = run.at(-1)!, b = base.at(-1)!;
  const z = s.zones[zone]!, bz = b.zones[zone]!;

  // Against doing nothing. Not against the shadow rent: once the cap has shrunk the supply, that one runs away.
  const lost = 12 * (bz.rent - z.rent);
  const rentCap = l.rentCap === null ? 'Los caseros, que cobran menos, y quien busca piso si parte de ellos deja de alquilar.'
    : z.rentShadow - z.rent < 1 ? 'Queda por encima del alquiler que habría: no cambia nada.'
      : lost < 1 ? `Los caseros de ${place}, que no pueden subir los contratos nuevos. Y quien busca, si parte de ellos deja de alquilar.`
        : `Los caseros de ${place}: unos ${eur(Math.round(lost / 10) * 10)} menos al año por cada contrato nuevo. Y quien busca, si parte de ellos deja de alquilar.`;

  const out = bz.stockStr - z.stockStr;
  const strQuota = l.strQuota === null ? 'Los dueños de pisos turísticos que se quedan sin licencia.'
    : l.strQuota >= bz.stockStr || out < 1 ? 'Queda por encima de los pisos turísticos que habría: no cambia nada.'
      : `Los dueños de unos ${thousands(out)} pisos de ${place}, que pasan a un uso que les renta menos.`;

  const reached = p.vacancyReach * sum(s.zones.map((x) => x.stockVacant));
  const vacancySurcharge = l.vacancySurcharge === 0 ? 'Los dueños de viviendas vacías a los que llega. El dinero es de los ayuntamientos.'
    : `Los dueños de unas ${thousands(reached)} viviendas vacías${pack.zones.length > 1 ? ', contando todas las zonas' : ''}. En ${place}, unos ${eur(Math.round((l.vacancySurcharge * p.ibiRate * z.price) / 10) * 10)} más al año por cada una. El dinero es de los ayuntamientos.`;

  const bono = l.bono === 0 ? 'Los contribuyentes.' : `Los contribuyentes: unos ${millions(s.bonoYear)} al año, contando todas las zonas.`;
  const supply = 'Calles, agua y luz las paga por ley quien urbaniza, y van en el precio de la casa. El modelo no cuenta los colegios y centros de salud, que paga el sector público, ni los impuestos que deja cada casa nueva.';
  const social = l.social === 0 ? 'Los contribuyentes.' : `Los contribuyentes: unos ${millions(4 * l.social * p.socUnitCost)} al año.`;
  return { rentCap, strQuota, vacancySurcharge, bono, supply, social };
}
