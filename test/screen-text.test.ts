import { describe, expect, it } from 'vitest';
import { eur, inYears, thousands } from '../src/game';
import { TILE_GRIDS } from '../web/tilegrid';
import { tileMapSvg } from '../web/tilemap';

describe('what the page writes', () => {
  it('groups thousands the same everywhere, from 1.000 on', () => {
    expect([eur(950), eur(1345), eur(79500), thousands(4906)]).toEqual(['950 €', '1.345 €', '79.500 €', '4.906']);
  });
  it('writes years with a decimal comma', () => {
    expect([0, 4, 21, 22, 32].map(inYears)).toEqual(['0', '1', '5,25', '5,5', '8']);
  });
  it('tells assistive technology which province is selected, and names each tile once', () => {
    const { svg } = tileMapSvg(TILE_GRIDS.es!, [{ id: 'madrid', name: 'Madrid', value: 1, label: '1 €' }, { id: 'lugo', name: 'Lugo', value: 2, label: '2 €' }],
      { mode: 'level', better: 1, selected: 'madrid', governed: 'madrid', fmt: String });
    expect(svg).toMatch(/data-zone="madrid"[^>]*aria-pressed="true"/);
    expect(svg).toMatch(/data-zone="lugo"[^>]*aria-pressed="false"/);
    expect(svg).not.toMatch(/<text(?![^>]*aria-hidden)/);
  });
});
