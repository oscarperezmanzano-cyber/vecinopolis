import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { caseYear, bonoLimit, parseAmount, type Household } from '../src/case';
import { CHALLENGE, DEFAULT_LEVERS } from '../src/game';
import { parsePack } from '../src/packio';
import { simulate } from '../src/simulate';
import { MODEL } from '../src/version';
import { FLATS, flatsByUse, sectionSvg } from '../web/section';
import { cardFor, fit, leverLines } from '../web/share';

const at = (f: string) => new URL(f, import.meta.url);
const es = parsePack(JSON.parse(readFileSync(at('../packs/es.json'), 'utf8')));
const t0 = simulate(es, { quarters: 0 }).series[0]!;
const madrid = es.zones.findIndex((z) => z.id === 'madrid');
const z = { ...t0.zones[madrid]!, rent: 1000, price: 300_000 };

describe('tu caso', () => {
  const h: Household = { income: 2000, savings: 100_000, young: true };
  it('works out the rent share and what buying takes, with the rules of the engine', () => {
    const c = caseYear(h, z, es, madrid, 0);
    expect(c.rentShare).toBeCloseTo(0.5, 9);
    expect(c.down).toBeCloseTo(0.2 * 300_000 * (1 + es.params.itp), 6);
    expect(c.instalment).toBeGreaterThan(1_130); // 240,000 EUR at 3 % over 25 years: 1,138 EUR a month
    expect(c.instalment).toBeLessThan(1_145);
    expect(c.buyBlock).toBe('income');
    expect(caseYear({ ...h, savings: 0 }, z, es, madrid, 0).buyBlock).toBe('both');
    expect(caseYear({ ...h, savings: 0, income: 6000 }, z, es, madrid, 0).buyBlock).toBe('savings');
    expect(caseYear({ ...h, income: 6000 }, z, es, madrid, 0).buyBlock).toBeNull();
  });
  it('gives the bono only to the young of low and middle incomes', () => {
    expect(caseYear(h, z, es, madrid, 250).rent).toBe(750);
    expect(caseYear({ ...h, young: false }, z, es, madrid, 250).rent).toBe(1000);
    expect(caseYear({ ...h, income: bonoLimit(es, madrid) + 1 }, z, es, madrid, 250).rent).toBe(1000);
  });
  it('puts the limit of the bono between the young households the engine pays and those it does not', () => {
    for (const [i, zone] of es.zones.entries()) {
      const young = zone.incomeByQ.map((y) => y * zone.incomeAge[0]!); // income of the 18-34 by quintile, as src/init.ts
      expect(bonoLimit(es, i), zone.id).toBeGreaterThan(young[2]!);
      expect(bonoLimit(es, i), zone.id).toBeLessThan(young[3]!);
    }
  });
  it('reads amounts as people write them and refuses the rest', () => {
    expect(['1500', '1.500', ' 1.500 € ', '1.500,50', '0'].map((t) => parseAmount(t, 1e6))).toEqual([1500, 1500, 1500, 1500.5, 0]);
    for (const bad of ['', '-5', '1e9', 'abc', '1.50', '1,500.00', '9999999', '<b>']) expect(parseAmount(bad, 1e6), bad).toBeNull();
  });
});

describe('building in section', () => {
  it('always has twenty flats, in proportion to the homes of the province', () => {
    for (const zz of t0.zones) {
      const n = flatsByUse(zz);
      expect(Object.values(n).reduce((a, b) => a + b, 0), zz.id).toBe(FLATS);
      expect(Math.abs(n.ownocc / FLATS - zz.stockOwn / zz.stock), zz.id).toBeLessThan(1 / FLATS);
    }
    expect(sectionSvg(t0.zones[madrid]!, 'Madrid').match(/<title>/g)).toHaveLength(FLATS);
  });
});

describe('shared card', () => {
  it('carries what was done, the assumptions and the version of the model (spec 11)', () => {
    const c = cardFor({ ...DEFAULT_LEVERS, bono: 250, rentCap: 900 }, 'Madrid', false, z, z, -1.234e9);
    expect(c.levers).toEqual(['Tope al alquiler: 900 €/mes', 'Bono joven: 250 €/mes']);
    expect(c.rows.at(-1)!.run).toBe('−1.234 M€');
    expect(c.small.join(' ')).toContain(`Modelo ${MODEL.version}`);
    expect(c.small[0]).toContain('no un pronóstico');
    expect(cardFor(DEFAULT_LEVERS, 'Capital', true, z, z, 0).small[0]).toContain('inventado');
    expect(leverLines(DEFAULT_LEVERS)).toEqual(['No hacer nada']);
  });
});

describe('text that does not fit in the card', () => {
  it('is cut with an ellipsis and always ends', () => {
    expect(fit('Santa Cruz de Tenerife', (t) => t.length <= 40)).toBe('Santa Cruz de Tenerife');
    expect(fit('Santa Cruz de Tenerife', (t) => t.length <= 12)).toBe('Santa Cruz\u2026');
    expect(fit('abc', () => false)).toBe('');
  });
});

describe('neutral wording (spec 11)', () => {
  it('names no party, politician or ideology in anything the player reads', () => {
    const banned = /\b(PSOE|PP|Partido Popular|Vox|Sumar|Podemos|Ciudadanos|ERC|Junts|Bildu|PNV|BNG|derechas?|izquierdas?|liberal(?:es)?|comunistas?|socialistas?|fachas?|rojos?|S[áa]nchez|Feij[óo]o|Abascal|Ayuso|D[íi]az)\b/;
    const files = [...readdirSync(at('../web/')).filter((f) => /\.(html|ts)$/.test(f)).map((f) => `../web/${f}`), '../src/game.ts', '../src/case.ts'];
    for (const f of files) expect(banned.exec(readFileSync(at(f), 'utf8'))?.[0], f).toBeUndefined();
    expect(CHALLENGE.text).not.toMatch(banned);
  });
});
