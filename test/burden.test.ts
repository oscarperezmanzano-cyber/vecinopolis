// How far the surcharge on empty homes reaches, and who pays each measure.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { whoPays } from '../src/burden';
import { SCHOOLS } from '../web/schools';
import { DEFAULT_LEVERS, leversToPolicy, type Levers } from '../src/game';
import { parsePack } from '../src/packio';
import { simulate } from '../src/simulate';

const es = parsePack(JSON.parse(readFileSync(new URL('../packs/es.json', import.meta.url), 'utf8')));
const madrid = es.zones.findIndex((z) => z.id === 'madrid');
const play = (l: Partial<Levers>, pack = es) => simulate(pack, { quarters: 8, policy: leversToPolicy({ ...DEFAULT_LEVERS, ...l }, pack, madrid) }).series;
const base = play({});
const says = (l: Partial<Levers>) => whoPays({ ...DEFAULT_LEVERS, ...l }, es, madrid, 'Madrid', play(l), base);
const fiscal = (s: ReturnType<typeof play>, b: ReturnType<typeof play>) => s.at(-1)!.fiscal - b.at(-1)!.fiscal;

describe('reach of the surcharge on empty homes', () => {
  it('is a small part of the empty homes in the Spain pack: the law keeps the maximum for a few owners', () => {
    expect(es.params.vacancyReach).toBeGreaterThanOrEqual(0.05);
    expect(es.params.vacancyReach).toBeLessThanOrEqual(0.4);
  });
  it('scales both what owners feel and what is collected', () => {
    const all = { ...es, params: { ...es.params, vacancyReach: 1 } };
    const some = { ...es, params: { ...es.params, vacancyReach: 0.5 } };
    const b = play({}, all);
    const full = play({ vacancySurcharge: 0.5 }, all), half = play({ vacancySurcharge: 1 }, some);
    expect(half.at(-1)!.zones[madrid]!.stockVacant).toBeCloseTo(full.at(-1)!.zones[madrid]!.stockVacant, 6);
    expect(fiscal(half, b)).toBeCloseTo(fiscal(full, b), 0);
    expect(fiscal(half, b)).toBeLessThan(fiscal(play({ vacancySurcharge: 1 }, all), b));
  }, 30_000); // four runs of the 52 provinces: over five seconds on a busy machine
});

describe('who pays each measure', () => {
  it('says something of every measure, moved or not, and never a broken number', () => {
    for (const l of [{}, { rentCap: 900, strQuota: 1000, vacancySurcharge: 1.5, bono: 300, supply: 2.5, social: 500 }]) {
      const w = says(l);
      expect(Object.keys(w).sort()).toEqual(Object.keys(DEFAULT_LEVERS).sort());
      for (const [k, t] of Object.entries(w)) {
        expect(t.length, k).toBeGreaterThan(15);
        expect(t, k).not.toMatch(/undefined|NaN|Infinity|null|−/);
      }
    }
  });
  it('gives a figure once the measure is moved, and none before', () => {
    const rest = says({});
    for (const [k, v] of [['rentCap', 900], ['strQuota', 1000], ['vacancySurcharge', 1.5], ['bono', 300], ['social', 500]] as const) {
      expect(rest[k], k).not.toMatch(/\d{2}/);
      expect(says({ [k]: v })[k], k).toMatch(/\d/);
    }
  });
  it('charges the surcharge per home at the bill of the province, to the homes it reaches', () => {
    const t = says({ vacancySurcharge: 1.5 }).vacancySurcharge;
    const s = play({ vacancySurcharge: 1.5 }).at(-1)!;
    const each = 1.5 * es.params.ibiRate * s.zones[madrid]!.price;
    const shown = Number(/unos ([\d.]+) €/.exec(t)![1]!.replace(/\./g, ''));
    expect(Math.abs(shown / each - 1)).toBeLessThan(0.02);
    expect(t).toContain('ayuntamientos');
  });
  it('measures what a cap takes from a landlord against doing nothing, not against the rent of a starved market', () => {
    const l = { rentCap: 900, bono: 200 };
    const s = play(l).at(-1)!, b = base.at(-1)!;
    const shown = Number(/unos ([\d.]+) €/.exec(says(l).rentCap)![1]!.replace(/\./g, ''));
    expect(Math.abs(shown / (12 * (b.zones[madrid]!.rent - s.zones[madrid]!.rent)) - 1)).toBeLessThan(0.02);
  });
  it('says that a cap at the rent there would be only stops the rise the bono brings', () => {
    const t = says({ rentCap: Math.ceil(base.at(-1)!.zones[madrid]!.rent), bono: 400 }).rentCap;
    expect(t).toContain('no pueden subir');
  });
  it('ties the help text of the surcharge to the reach of the pack', () => {
    const app = readFileSync(new URL('../web/app.ts', import.meta.url), 'utf8');
    expect(app).toContain('100 * p.params.vacancyReach');
    expect(app).not.toMatch(/15 % de las vacías/);
  });
  it('adds up what a bono and public housing cost in a year', () => {
    expect(says({ social: 500 }).social).toContain('320 M€'); // 500 a quarter x 4 x 160,000 EUR
    const s = play({ bono: 300 });
    const lastYear = Math.abs((s[8]!.fiscal - s[4]!.fiscal) - (base[8]!.fiscal - base[4]!.fiscal));
    expect(Math.abs(s[8]!.bonoYear / lastYear - 1)).toBeLessThan(0.25); // the account also moves with rents
  });
  it('says so when a cap or a quota is above what there would be', () => {
    expect(says({ rentCap: 5000 }).rentCap).toContain('no cambia nada');
    expect(says({ strQuota: 10_000_000 }).strQuota).toContain('no cambia nada');
  });
  it('does not hide that the model leaves out the cost of new land', () => {
    expect(says({ supply: 2 }).supply).toContain('no cuenta');
  });
});

describe('who pays for a new neighbourhood (docs/review/2027-01-02-barrios-nuevos-quien-paga.md)', () => {
  const sheet = readFileSync(new URL('../web/ficha.html', import.meta.url), 'utf8');
  const everywhere = [says({ supply: 2.5 }).supply, SCHOOLS.urban.missing, sheet].join(' ');
  it('puts streets and water on whoever develops the land, as the law does, and never on the public account', () => {
    expect(says({}).supply).toContain('por ley quien urbaniza');
    expect(sheet).toContain('artículo 18');
    expect(everywhere).not.toMatch(/no cobra lo que cuesta urbanizar|parte con ventaja|sale casi gratis/);
  });
  it('tells both things the public account leaves out: schools and taxes', () => {
    for (const t of [says({}).supply, SCHOOLS.urban.missing, sheet]) {
      expect(t).toMatch(/colegios/);
      expect(t).toMatch(/impuestos|IVA/);
    }
    expect(sheet.match(/href="#new-homes"/g)).toHaveLength(2);
    expect(sheet).toContain('id="new-homes"');
  });
});
