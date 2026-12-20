import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { STEPS, type TourView } from '../web/tour';

const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
const app = readFileSync(new URL('../web/app.ts', import.meta.url), 'utf8');
const goal = (ok: boolean) => ({ id: 'effort', label: 'Esfuerzo joven < 48,4 %', ok, value: '50,4 %' });
const view = (v: Partial<TourView> = {}): TourView => ({
  place: 'Soria', rentNow: 500, rentLater: 600, effortNow: 0.3, effortLater: 0.35, moved: [], headline: 'El alquiler baja un 5 %', goals: [goal(false)], won: false, ...v,
});
const LEVERS = ['Tope al alquiler (Soria)', 'Cupo de pisos turísticos (Soria)', 'Recargo del IBI a vacías', 'Bono alquiler joven', 'Suelo y licencias', 'Vivienda pública (Soria)'];
const said = (v: TourView) => STEPS.map((s) => `${s.title} ${s.body(v).join(' ')}`).join(' ');

describe('guided tour', () => {
  it('never suggests a policy: names only the one the player moved, in the same words for all (spec 11)', () => {
    for (const v of [view(), view({ goals: [goal(true)], won: true }), view({ goals: [] })]) {
      expect(said(v)).not.toMatch(/tope|cupo|recargo|bono|suelo|licencias|vivienda pública|vacías|turístic/i);
    }
    const texts = LEVERS.map((l) => said(view({ moved: [l] })).replaceAll(l, 'X'));
    expect(new Set(texts).size).toBe(1);
  });
  it('waits for the player to move something, whatever it is, and then talks about it', () => {
    const move = STEPS.find((s) => s.id === 'move')!;
    expect(move.done!(view())).toBe(false);
    for (const l of LEVERS) {
      expect(move.done!(view({ moved: [l] }))).toBe(true);
      expect(move.body(view({ moved: [l] })).join(' ')).toContain(l);
    }
  });
  it('tells what is missing, or that there are other ways', () => {
    const r = STEPS.find((s) => s.id === 'result')!;
    expect(r.body(view()).join(' ')).toContain('Esfuerzo joven < 48,4 %');
    expect(r.body(view({ won: true })).join(' ')).toContain('más de un camino');
  });
  it('points at things the page has', () => {
    for (const s of STEPS) expect(html.includes(`id="${s.target.slice(1)}"`) || (s.target.startsWith('#card-') && app.includes('id="card-${')), s.target).toBe(true);
  });
  it('is short: at most nine steps of some forty words', () => {
    expect(STEPS.length).toBeLessThanOrEqual(9);
    for (const s of STEPS) expect(s.body(view({ moved: ['Bono alquiler joven'] })).join(' ').split(/\s+/).length, s.id).toBeLessThanOrEqual(60);
  });
});
