// Packs the page can load. Both the page and the worker import this file from the same bundle.
import esRaw from '../packs/es.json';
import { lab } from '../packs/lab';
import { parsePack } from '../src/packio';
import type { Pack } from '../src/types';

export interface PackEntry {
  label: string;
  /** Banner under the title: where the numbers come from. */
  provenance: string;
  /** How the whole territory is named in sentences ("todo el laboratorio", "toda España"). */
  whole: string;
  /** Zone the local levers start on. */
  defaultZone: string;
  load: () => Pack;
}

export const PACKS: Record<string, PackEntry> = {
  lab: {
    label: 'Laboratorio (3 zonas inventadas)',
    provenance: 'Datos sintéticos: ninguna cifra describe un lugar real.',
    whole: 'todo el laboratorio',
    defaultZone: 'capital',
    load: () => lab,
  },
  es: {
    label: 'España (52 provincias)',
    provenance: 'Datos oficiales: Censo 2021 y ECP, SERPAVI 2024, valor tasado del MIVAU y ECV del INE. Lo que no es dato es un supuesto con nombre.',
    whole: 'toda España',
    defaultZone: 'madrid',
    load: () => parsePack(esRaw),
  },
};

export const DEFAULT_PACK = 'lab';

/**
 * The only way to look a pack up. Ids arrive from shared links: a plain PACKS[id] would resolve 'constructor' or
 * 'toString' to Object's own members.
 */
export const packEntry = (id: string): PackEntry | undefined => (Object.hasOwn(PACKS, id) ? PACKS[id] : undefined);
