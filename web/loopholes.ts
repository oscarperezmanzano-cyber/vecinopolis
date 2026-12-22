// How each measure can be dodged, and whether the model counts it. Shown folded under every lever, all alike, so that no
// measure looks cleaner than the others. Check the second half against src/step.ts when the engine changes.
import type { Levers } from '../src/game';

export const LOOPHOLES: Record<keyof Levers, { dodge: string; model: string }> = {
  rentCap: {
    dodge: 'Pasarse al alquiler de temporada, cobrar una parte en negro o vender el piso. Y con más gente en la cola, el casero puede quedarse con quien más gana.',
    model: 'El modelo cuenta con que algunos cambien de uso o vendan, pero no con los pagos en negro.',
  },
  strQuota: {
    dodge: 'Seguir alquilando a turistas sin licencia. Quien ya tiene una sale ganando: cuantas menos hay, más vale la suya.',
    model: 'El modelo supone que nadie sigue sin licencia y que los pisos que sobran dejan de ser turísticos en cuanto quedan libres.',
  },
  vacancySurcharge: {
    dodge: 'Decir que es una segunda residencia, ponerla en venta sin querer venderla o repartir los pisos entre familiares y sociedades. Es el ayuntamiento quien tiene que probar que está vacía.',
    model: 'El modelo supone una parte fija de vacías que sí pagan. Con poca inspección serían menos.',
  },
  bono: {
    dodge: 'Subir el precio a quien lo cobra: el casero se queda con parte de la ayuda sin hacer nada.',
    model: 'El modelo cuenta con que los alquileres suban porque hay más gente que puede pagar, pero no con que un casero le suba el precio a quien tiene el bono.',
  },
  supply: {
    dodge: 'Conseguir que un terreno pase a ser urbanizable, que lo hace mucho más caro, y no construir: guardarlo o venderlo.',
    model: 'El modelo supone que todo lo que se empieza se termina, y que nadie guarda el suelo esperando a que suba.',
  },
  social: {
    dodge: 'Dar los pisos a conocidos en vez de a quien le toca, o revenderlos más tarde a precio de mercado.',
    model: 'El modelo supone que van a hogares sin techo o con pocos ingresos, y que siguen siendo públicos los ocho años.',
  },
};
