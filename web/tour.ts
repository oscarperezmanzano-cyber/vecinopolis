// The guided tour: a first game, step by step. This file is what it says and when it moves on; web/tour-panel.ts draws it.
// Two rules, checked in test/tour.test.ts: it never suggests a policy (spec 11), and it never blocks the player.
import { eur, pct, type Goal } from '../src/game';

/** What the player has on screen. The tour speaks about this game, not about an example. */
export interface TourView {
  place: string;
  rentNow: number; rentLater: number; // today, and in year 8 if nothing is done
  effortNow: number; effortLater: number;
  moved: string[]; // names of the policies that are not at rest
  headline: string; // the largest effect of the player's policies
  goals: Goal[]; // of the challenge; empty without one
  won: boolean;
}

export interface TourStep {
  id: string;
  target: string; // selector of what is pointed at
  title: string;
  body: (v: TourView) => string[]; // paragraphs, plain text
  /** Steps that ask for something: false until it is done. The player can always go on without doing it. */
  done?: (v: TourView) => boolean;
}

const list = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} y ${xs.at(-1)}`);
const trend = (a: number, b: number) => (Math.abs(b / a - 1) < 0.005 ? 'seguirá igual' : b > a ? 'subirá' : 'bajará');

export const STEPS: TourStep[] = [
  {
    id: 'place', target: '#governed-wrap', title: 'Elige dónde gobiernas',
    body: (v) => [`Gobiernas una provincia durante 8 años: cambias las reglas de la vivienda y comparas con lo que pasaría sin hacer nada.`, `Ahora es ${v.place}. Si quieres otra, cámbiala aquí.`],
  },
  {
    id: 'nothing', target: '#card-rent', title: 'Qué pasa si no haces nada',
    body: (v) => [
      `En ${v.place}, un alquiler nuevo cuesta hoy unos ${eur(v.rentNow)}. Según el modelo, si no cambia nada, dentro de 8 años ${trend(v.rentNow, v.rentLater)}${trend(v.rentNow, v.rentLater) === 'seguirá igual' ? '' : ` a unos ${eur(v.rentLater)}`}, en euros de hoy.`,
      `A un joven le cuesta ahora el ${pct(v.effortNow)} de lo que ingresa su hogar; entonces sería el ${pct(v.effortLater)}. Eso es el «esfuerzo».`,
    ],
  },
  {
    id: 'challenge', target: '#challenge', title: 'Tu reto',
    body: (v) => (v.goals.length
      ? ['Tienes que conseguir todas las casillas a la vez. Las que llevan ✗ son las que faltan.', 'Arreglar una cosa suele estropear otra: de eso va el juego.']
      : ['Ahora no hay un reto que cumplir. Puedes elegir otro aquí, cambiar de provincia o jugar a tu aire.']),
  },
  {
    id: 'move', target: '#levers', title: 'Mueve una medida, la que quieras',
    body: (v) => (v.moved.length === 0
      ? ['Aquí no hay una respuesta buena. Prueba la que te parezca mejor, o la que te parezca peor, y mira qué pasa.', 'Unas medidas actúan solo en tu provincia y otras en todo el país: lo dice cada una.']
      : [`Has movido ${list(v.moved.map((m) => `«${m}»`))}. ${v.headline}.`, 'Puedes mover más de una a la vez.']),
    done: (v) => v.moved.length > 0,
  },
  {
    id: 'result', target: '#challenge', title: 'Mira si lo has conseguido',
    body: (v) => {
      if (!v.goals.length) return ['Sin reto no se gana ni se pierde: compara las cifras con las de no hacer nada.'];
      if (v.won) return ['Lo has conseguido. Prueba ahora con medidas distintas: hay más de un camino.'];
      const failing = v.goals.filter((g) => !g.ok).map((g) => g.label);
      return [`Te falta: ${list(failing)}.`, 'Vuelve a las medidas cuando quieras y prueba otra cosa. «Volver a no hacer nada» lo deja como al principio.'];
    },
  },
  {
    id: 'cards', target: '#cards', title: 'Qué ha cambiado',
    body: () => ['Cada cifra se compara con no hacer nada. En las gráficas, la línea gris es sin cambios y la azul, con tus medidas.'],
  },
  {
    id: 'map', target: '#map-wrap', title: 'Qué pasa en el resto',
    body: (v) => [`Pulsa una provincia para ver sus cifras. Solo la miras: sigues gobernando en ${v.place}.`, 'Marca «diferencia con no hacer nada» para ver dónde cambian las cosas con lo que has hecho.'],
  },
  {
    id: 'case', target: '#case', title: 'Y a ti, ¿qué te toca?',
    body: () => ['Pon los ingresos y los ahorros de tu casa y verás qué parte se iría en alquiler y si podrías comprar. No sale de tu navegador.'],
  },
  {
    id: 'trust', target: '#simplify', title: 'No te lo creas del todo',
    body: () => ['Es una simulación, no un pronóstico: sirve para discutir qué empuja cada medida y cuánto, no para saber qué alquiler habrá. La ficha técnica cuenta de dónde sale cada número y en qué falla.', '«Copiar el enlace» guarda esta partida para enseñarla o seguir otro día.'],
  },
];
