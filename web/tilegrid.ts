// Tile-grid maps: one equal square per zone, placed roughly where the zone is. Soria weighs as much as Madrid on
// screen, which is the point for per-province indicators, and it needs no geometry download. A geographic map
// (GISCO/IGN boundaries) is a later step.
// Abbreviations are the old Spanish number-plate codes, which most readers still recognise.

export interface TileCell { col: number; row: number; abbr: string }
export interface TileGrid {
  cols: number;
  rows: number;
  cells: Record<string, TileCell>;
  /** Rows at or below this one are drawn as insets (islands and the North African cities). */
  insetFrom?: number;
}

const c = (col: number, row: number, abbr: string): TileCell => ({ col, row, abbr });

export const TILE_GRIDS: Record<string, TileGrid> = {
  es: {
    cols: 10,
    rows: 9,
    insetFrom: 8,
    cells: {
      'a-coruna': c(0, 0, 'C'), lugo: c(1, 0, 'LU'), asturias: c(2, 0, 'O'), cantabria: c(3, 0, 'S'),
      bizkaia: c(4, 0, 'BI'), gipuzkoa: c(5, 0, 'SS'), navarra: c(6, 0, 'NA'), huesca: c(7, 0, 'HU'),
      lleida: c(8, 0, 'L'), girona: c(9, 0, 'GI'),

      pontevedra: c(0, 1, 'PO'), ourense: c(1, 1, 'OU'), leon: c(2, 1, 'LE'), palencia: c(3, 1, 'P'),
      burgos: c(4, 1, 'BU'), araba: c(5, 1, 'VI'), 'la-rioja': c(6, 1, 'LO'), zaragoza: c(7, 1, 'Z'),
      tarragona: c(8, 1, 'T'), barcelona: c(9, 1, 'B'),

      zamora: c(1, 2, 'ZA'), valladolid: c(2, 2, 'VA'), segovia: c(3, 2, 'SG'), soria: c(4, 2, 'SO'),
      teruel: c(6, 2, 'TE'), castellon: c(7, 2, 'CS'),

      salamanca: c(1, 3, 'SA'), avila: c(2, 3, 'AV'), madrid: c(3, 3, 'M'), guadalajara: c(4, 3, 'GU'),
      cuenca: c(5, 3, 'CU'), valencia: c(6, 3, 'V'), 'illes-balears': c(8, 3, 'PM'),

      caceres: c(1, 4, 'CC'), toledo: c(2, 4, 'TO'), 'ciudad-real': c(3, 4, 'CR'), albacete: c(4, 4, 'AB'),
      alicante: c(6, 4, 'A'),

      badajoz: c(1, 5, 'BA'), cordoba: c(2, 5, 'CO'), jaen: c(3, 5, 'J'), granada: c(4, 5, 'GR'), murcia: c(5, 5, 'MU'),

      huelva: c(0, 6, 'H'), sevilla: c(1, 6, 'SE'), malaga: c(3, 6, 'MA'), almeria: c(5, 6, 'AL'),

      cadiz: c(2, 7, 'CA'),

      'santa-cruz-de-tenerife': c(0, 8, 'TF'), 'las-palmas': c(1, 8, 'GC'), ceuta: c(3, 8, 'CE'), melilla: c(5, 8, 'ML'),
    },
  },
};
