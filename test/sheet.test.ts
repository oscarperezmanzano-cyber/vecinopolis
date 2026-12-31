import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CHALLENGE_IDS } from '../src/game';
import { ASSUMPTIONS, OUTPUTS, PARAMS } from '../web/sheet-texts';
import { SENSITIVITY, assumptions, drivers, figure, fixedParams, identified, offered } from '../web/sheet';

const es = JSON.parse(readFileSync(new URL('../packs/es.json', import.meta.url), 'utf8'));

describe('technical sheet', () => {
  it('explains every assumption of the pack, and none that is gone', () => {
    expect(Object.keys(ASSUMPTIONS).sort()).toEqual(Object.keys(es.meta.assumptions).sort());
    for (const a of [...assumptions(), ...fixedParams()]) expect(`${a.name}|${a.value}|${a.why}`).not.toMatch(/undefined|NaN|null|\[object/);
  });
  it('names every factor and every output of the sensitivity analysis', () => {
    for (const k of Object.keys(SENSITIVITY.factors)) expect(PARAMS[k], k).toBeDefined();
    expect(Object.keys(SENSITIVITY.spread).sort()).toEqual(Object.keys(OUTPUTS).sort());
    for (const d of drivers()) {
      expect(d.drivers).toHaveLength(3);
      expect(`${d.mid}${d.range}${d.drivers.join()}`).not.toMatch(/undefined|NaN/);
    }
  });
  it('shows the values the game plays with, not those of an older fit', () => {
    for (const r of SENSITIVITY.identification) if (Object.hasOwn(es.params, r.parameter)) expect(r.value, r.parameter).toBeCloseTo(es.params[r.parameter], 4);
    expect(identified().length).toBeGreaterThan(5);
  });
  it('says of the two routes what the analysis says', () => {
    const html = readFileSync(new URL('../web/ficha.html', import.meta.url), 'utf8');
    expect(html).toContain('se inclina por construir, pero no lo asegura');
    expect(SENSITIVITY.building_wins, 'rewrite that sentence of ficha.html').toBeGreaterThan(0.55);
    expect(SENSITIVITY.building_wins, 'rewrite that sentence of ficha.html').toBeLessThan(0.85);
  });
  it('counts the provinces of each challenge', () => {
    for (const o of offered()) {
      expect(CHALLENGE_IDS).toContain(o.id);
      expect(o.full).toBeLessThanOrEqual(o.any);
      expect(o.of).toBe(es.zones.length);
    }
  });
  it('writes figures the Spanish way', () => {
    expect([0.2, 1, 0.04681, 78.3571, 28552, 0, 0.005, 2.5].map(figure)).toEqual(['0,2', '1', '0,0468', '78,4', '28552', '0', '0,005', '2,5']);
  });
});
