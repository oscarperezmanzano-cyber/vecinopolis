import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { lab } from '../packs/lab';
import { OUTCOMES } from '../src/contributions';
import { CHALLENGE, DEFAULT_LEVERS, leverRanges, parseScenario, clampLevers, type Levers } from '../src/game';
import { parsePack } from '../src/packio';
import { simulate } from '../src/simulate';
import { LEVELS, RECIPES, SCHOOL_IDS, schoolLevers, schoolOf } from '../src/schools';
import { compare, design, trial } from '../src/uncertainty';
import { CARDS } from '../web/cards';
import { CompareJobs, TESTS, type CompareReply, type CompareRequest } from '../web/expert-jobs';
import { SCHOOLS, compareTable, compareText, holds, holdsText, measures, schoolCard } from '../web/schools';
import { handleCompare } from '../web/worker';

const es = parsePack(JSON.parse(readFileSync(new URL('../packs/es.json', import.meta.url), 'utf8')));
const Q = CHALLENGE.quarters;
const today = simulate(es, { quarters: 0 }).series[0]!.zones;
const sets = (z: number) => SCHOOL_IDS.map((id) => schoolLevers(id, leverRanges(es, today[z]!), today[z]!));
const madrid = es.zones.findIndex((z) => z.id === 'madrid');

describe('the games of the schools', () => {
  it('give a measure the same level in every school that uses it', () => {
    for (const [z] of es.zones.entries()) {
      const s = sets(z);
      for (const k of ['supply', 'bono', 'vacancySurcharge', 'strQuota', 'social'] as const) {
        const used = s.filter((l) => l[k] !== DEFAULT_LEVERS[k]).map((l) => l[k]);
        expect(new Set(used).size, `${es.zones[z]!.id} ${k}`).toBe(1);
      }
    }
  });
  it('put land, bono and public housing at three quarters of their levers', () => {
    const r = leverRanges(es, today[madrid]!);
    expect((LEVELS.supply - r.supply.min) / (r.supply.max - r.supply.min)).toBeCloseTo(0.75, 9);
    expect(LEVELS.bono / r.bono.max).toBeCloseTo(0.75, 9);
    expect(schoolLevers('unitary', r, today[madrid]!).social / r.social.max).toBeCloseTo(0.75, 1);
  });
  it('sit on the steps of the sliders, survive a link and are recognised', () => {
    for (const [z] of es.zones.entries()) {
      const r = leverRanges(es, today[z]!);
      for (const [i, l] of sets(z).entries()) {
        const back = clampLevers({ ...DEFAULT_LEVERS, ...parseScenario('#' + encodeURIComponent(JSON.stringify(l))).levers }, r);
        expect(back).toEqual(l);
        expect(schoolOf(back, r, today[z]!)).toBe(SCHOOL_IDS[i]);
      }
      expect(schoolOf({ ...DEFAULT_LEVERS }, r, today[z]!)).toBeNull();
      expect(schoolOf({ ...sets(z)[0]!, bono: 10 }, r, today[z]!)).toBeNull();
    }
  });
  it('let rents grow under the mild cap, and hold them under today’s with the hard one', () => {
    const [, , imperfect, , critical] = sets(madrid) as [Levers, Levers, Levers, Levers, Levers];
    expect(imperfect.rentCap! / today[madrid]!.rent).toBeCloseTo(1.17, 1);
    expect(critical.rentCap!).toBeLessThan(0.9 * today[madrid]!.rent);
    expect(RECIPES.imperfect.cap).toBe('mild');
  });
  it('work in the imaginary city too', () => {
    const t0 = simulate(lab, { quarters: 0 }).series[0]!.zones[0]!;
    const r = leverRanges(lab, t0);
    for (const id of SCHOOL_IDS) expect(schoolOf(schoolLevers(id, r, t0), r, t0)).toBe(id);
  });
});

describe('comparing them', () => {
  it('runs every set against the same world', () => {
    const s = sets(madrid);
    const c = compare(es, madrid, s, Q)!;
    expect(c.runs).toHaveLength(6);
    const [x] = design(3);
    const one = trial(es, madrid, s[2]!, Q, x!)!;
    const all = compare(es, madrid, s, Q, x!)!;
    expect(all.runs[2]).toEqual(one.run);
    expect(all.base).toEqual(one.base);
  });
  it('says the same as the game, but for the public account, which is that of the province alone', () => {
    const s = sets(madrid);
    const c = compare(es, madrid, s, Q)!;
    const base = simulate(es, { quarters: Q }).series[Q]!.zones[madrid]!;
    for (const card of CARDS) if (card.id !== 'fiscal') expect(c.base[card.id][Q]! / card.get(base, undefined as never), card.id).toBeCloseTo(1, 3);
    expect(c.runs[1]!.fiscal[Q]! / 1e6).toBeGreaterThan(-10_000); // the bono of the whole country costs four times as much
  });
  // What the page says under the table. If a change in the model makes a school win everywhere, the words have to be looked at again.
  it('leaves no school ahead in all six figures, in any province', () => {
    for (const [z, zone] of es.zones.entries()) {
      const c = compare(es, z, sets(z), Q)!;
      const best = OUTCOMES.map((o) => {
        const sign = CARDS.find((x) => x.id === o)!.better;
        const v = c.runs.map((r) => sign * r[o][Q]!);
        return v.indexOf(Math.max(...v));
      });
      expect(new Set(best).size, zone.id).toBeGreaterThan(1);
    }
  }, 60_000); // 312 games: about five seconds, the default limit
});

describe('what is said of them', () => {
  const words = (s: string) => s.replace(/<[^>]+>/g, ' ').split(/\s+/).filter(Boolean).length;
  it('gives every school the same sections, of a like length, with somebody for it and somebody against', () => {
    for (const k of ['says', 'reply', 'missing'] as const) {
      const n = SCHOOL_IDS.map((id) => words(SCHOOLS[id][k]));
      expect(Math.max(...n) / Math.min(...n), `${k}: ${n}`).toBeLessThan(2.2);
    }
    for (const id of SCHOOL_IDS) {
      const s = SCHOOLS[id];
      expect(s.sources.length, id).toBeGreaterThan(0);
      expect(s.against.url, id).toMatch(/^https:/);
      for (const r of [...s.sources, s.against]) expect(r.url ?? 'https:', id).toMatch(/^https:/);
      expect(schoolCard(id)).toContain('Qué le contestan');
    }
  });
  it('names no party and calls nobody right', () => {
    const all = JSON.stringify(SCHOOLS) + CARDS.map((x) => compareText(c, x.id, Q, 'Madrid')).join(' ');
    expect(all).not.toMatch(/\b(mejor|peor|éxito|fracas\w*|injust\w*|abus\w*|derechas?|izquierdas?|liberal(?:es)?|PP|PSOE|Vox|Sumar|Podemos)\b/i);
  });
  it('lists what each one moves, and only that', () => {
    expect(measures('urban')).toEqual(['suelo y licencias a ×2,5']);
    expect(measures('imperfect')[1]).toBe('tope en el alquiler de hoy más un 2 % al año');
    for (const id of SCHOOL_IDS) expect(measures(id), id).toHaveLength(Object.keys(RECIPES[id]).length);
  });

  const c = compare(es, madrid, sets(madrid), Q)!;
  const ts = design(200).slice(0, 12).map((x) => compare(es, madrid, sets(madrid), Q, x)!);
  it('says which one moves a figure most, and where that one comes last', () => {
    expect(compareText(c, 'rent', Q, 'Madrid')).toMatch(/^En Madrid, en el año 8, la que más baja el alquiler es «Limitar el negocio» \(−\d+ €\)\. Con ella, el sector público gasta [\d.]+ M€ más en Madrid\. También es la que deja menos pisos de alquiler largo/);
    expect(compareText(c, 'stock', Q, 'Madrid')).toMatch(/la que más sube el número de pisos de alquiler largo es «[^»]+» \(\+/);
    expect(compareText(c, 'fiscal', Q, 'Madrid')).not.toContain('Con ella'); // it is the figure itself
    for (const x of CARDS) for (const q of [0, 4, Q]) expect(compareText(c, x.id, q, 'Madrid'), `${x.id} ${q}`).not.toMatch(/undefined|NaN/);
    expect(compareText(compare(es, madrid, Array<Levers>(6).fill({ ...DEFAULT_LEVERS }), 4)!, 'rent', 4, 'Madrid')).toContain('las seis dejan esta cifra igual');
  });
  it('says so when two of them read the same: a mild cap that never binds adds nothing', () => {
    const z = es.zones.findIndex((x) => x.id === 'soria');
    expect(compareText(compare(es, z, [sets(z)[0]!, ...Array<Levers>(4).fill({ ...DEFAULT_LEVERS }), sets(z)[0]!], Q)!, 'rent', Q, 'Soria')).toMatch(/«Construir más» y «Usar lo que ya hay» empatan/);
  });
  it('counts the tests in which the first one stays first', () => {
    const n = holds(c, ts, 'rent', Q);
    expect(n).toBeGreaterThan(0);
    expect(n).toBeLessThanOrEqual(12);
    expect(holds(c, [c, c], 'rent', Q)).toBe(2);
    expect(holdsText(c, [c, c], 'rent', Q)).toBe('Con otros supuestos, sigue por delante en esta cifra en 2 de 2 pruebas.');
    expect(holdsText(c, [], 'rent', Q)).toBe('');
    expect(holdsText(c, [c, c], 'fiscal', 0)).toBe(''); // nobody is ahead: the six read the same
  });
  it('draws a row for each one, with its bar inside the table and the stretch of the tests', () => {
    for (const x of CARDS) {
      const html = compareTable(c, ts, x.id, Q, 'Madrid', 'welfare');
      expect(html.match(/data-school=/g), x.id).toHaveLength(6);
      expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
      expect(html.match(/<s /g)).toHaveLength(6);
      expect(html).not.toMatch(/undefined|NaN/);
      for (const [, left, width] of html.matchAll(/left:(-?[\d.]+)%;width:([\d.]+)%/g)) {
        expect(Number(left)).toBeGreaterThanOrEqual(-0.1);
        expect(Number(left) + Number(width)).toBeLessThanOrEqual(100.2);
      }
      expect(html.includes('class="money"')).toBe(x.id !== 'fiscal');
    }
    expect(compareTable(c, [], 'rent', Q, 'Madrid', null)).not.toContain('<s ');
  });
  it('writes "no cambia" and never a zero with a sign, in any province and year', () => {
    for (const z of [madrid, 0, es.zones.findIndex((x) => x.id === 'soria')]) {
      const all = compare(es, z, sets(z), Q)!;
      expect(compareTable(all, [all, all], 'homeless', 0, 'x', null)).toContain('<small>de ');
      for (const x of CARDS) for (const q of [0, 1, 2, Q]) expect(compareTable(all, [all, all], x.id, q, 'x', null)).not.toMatch(/[−+]0(,0)?(?![\d.,])/);
      for (const x of CARDS) for (let q = 0; q <= Q; q++) expect(compareTable(all, [], x.id, q, 'x', null) + compareText(all, x.id, q, 'x'), `${z} ${x.id} ${q}`).not.toMatch(/[−+]0(,0)?(?![\d.,])/);
    }
  });
});

describe('the work behind the comparison', () => {
  const reply = (r: CompareRequest, more: Partial<CompareReply>): CompareReply => ({ id: r.id, kind: 'compare', ...more });
  const some = compare(lab, 0, [{ ...DEFAULT_LEVERS }], 4)!;
  it('asks for the six once, and for the tests only when somebody wants them', () => {
    const sent: CompareRequest[] = [];
    const jobs = new CompareJobs((r) => sent.push(r), () => {});
    jobs.set('es', madrid, sets(madrid));
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBeUndefined();
    jobs.received(reply(sent[0]!, { results: [some] }));
    jobs.set('es', madrid, sets(madrid));
    expect(sent).toHaveLength(1);
    jobs.test();
    while (jobs.done < TESTS) { const r = sent.at(-1)!; jobs.received(reply(r, { results: Array.from({ length: r.to! - r.from! }, () => some) })); }
    expect(jobs.trials).toHaveLength(TESTS);
    expect(sent.length).toBe(1 + TESTS / 5);
  });
  it('drops what belongs to the province before, and says so when the model fails', () => {
    const sent: CompareRequest[] = [];
    const jobs = new CompareJobs((r) => sent.push(r), () => {});
    jobs.set('es', 1, sets(1));
    jobs.set('es', 2, sets(2));
    jobs.received(reply(sent[0]!, { results: [some] }));
    expect(jobs.now).toBeNull();
    expect(sent[1]!.zone).toBe(2);
    jobs.received(reply(sent[1]!, { results: [null] }));
    expect(jobs.error).toBeTruthy();
    expect(sent).toHaveLength(2);
  });
  it('tries again the next time the page asks, after the worker broke', () => {
    const sent: CompareRequest[] = [];
    const jobs = new CompareJobs((r) => sent.push(r), () => {});
    jobs.set('es', 1, sets(1));
    jobs.broken('boom');
    expect(sent).toHaveLength(1);
    jobs.set('es', 1, sets(1));
    expect(sent).toHaveLength(2);
    jobs.received(reply(sent[1]!, { results: [some] }));
    expect([jobs.error, jobs.now]).toEqual(['', some]);
  });
  it('is done by the worker, with the same draws as the other tests', () => {
    const r: CompareRequest = { id: 1, kind: 'compare', pack: 'es', zone: madrid, sets: sets(madrid), quarters: 8 };
    expect(handleCompare(r).results).toEqual([compare(es, madrid, r.sets, 8)]);
    expect(handleCompare({ ...r, from: 3, to: 5 }).results![0]).toEqual(compare(es, madrid, r.sets, 8, design(TESTS)[3]!));
    expect(handleCompare({ ...r, pack: 'constructor' }).error).toMatch(/unknown pack/);
  });
});

describe('the page and the technical sheet', () => {
  const read = (f: string) => readFileSync(new URL(`../web/${f}`, import.meta.url), 'utf8');
  it('explain that the mixes are ours and that the levels matter', () => {
    expect(read('index.html')).toContain('no el programa de nadie');
    expect(read('index.html')).toContain(`Repetir las seis con ${TESTS} supuestos distintos`);
    expect(read('ficha.html')).toContain('no es el programa de esos autores ni el de ningún partido');
    expect(read('ficha.html')).toContain('id="schools"');
  });
});
