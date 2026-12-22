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

describe('words a newcomer reads', () => {
  it('says whether the State spends or takes in, instead of a sign', async () => {
    const { publicAccount } = await import('../src/game');
    expect([publicAccount(-23_197e6), publicAccount(1_553e6), publicAccount(1e5)]).toEqual(['gasta 23.197 M€ más', 'ingresa 1.553 M€ más', 'igual']);
  });
  it('keeps the game when going to the technical sheet and back', async () => {
    const { withGame } = await import('../web/links');
    const game = '#%7B%22supply%22%3A1.8%7D';
    expect(withGame('ficha.html', game)).toBe('ficha.html' + game);
    expect(withGame('ficha.html', '')).toBe('ficha.html');
    expect(withGame('index.html', '#ident')).toBe('index.html'); // an anchor of the sheet is not a game
  });
});

describe('what the page says about the law', () => {
  it('does not claim that the real cap leaves out rooms, which RDL 29/2026 brings in', async () => {
    const { readFileSync } = await import('node:fs');
    const cap = readFileSync(new URL('../web/app.ts', import.meta.url), 'utf8').split('\n').find((l) => l.includes("key: 'rentCap', label"))!;
    expect(cap).not.toContain('como en la ley real');
    expect(cap).toContain('las habitaciones de un piso tampoco pueden sumar más');
  });
  it('warns that the cap stays in the same euros for the whole game', async () => {
    const { readFileSync } = await import('node:fs');
    const cap = readFileSync(new URL('../web/app.ts', import.meta.url), 'utf8').split('\n').find((l) => l.includes("key: 'rentCap', label"))!;
    expect(cap).toContain('Se queda en esos euros los ocho años, aunque los demás alquileres suban.');
  });
});
