import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_LEVERS, leversToPolicy, type Levers } from '../src/game';
import { parsePack } from '../src/packio';
import { simulate } from '../src/simulate';

const es = parsePack(JSON.parse(readFileSync(new URL('../packs/es.json', import.meta.url), 'utf8')));
const play = (l: Partial<Levers>) => simulate(es, { quarters: 8, policy: leversToPolicy({ ...DEFAULT_LEVERS, ...l }, es, 0) }).series;
const total = (s: ReturnType<typeof play>, q: number, k: 'households' | 'homeless') => s[q]!.zones.reduce((a, z) => a + z[k], 0);

describe('size of the levers in the Spain pack', () => {
  it('a bono for the young does not make the rest of the country form new households', () => {
    const none = play({}), bono = play({ bono: 400 });
    for (const q of [1, 4, 8]) {
      const extra = total(bono, q, 'households') - total(none, q, 'households');
      // Those aged 18-34 head 11 % of the 20 million households: hundreds of thousands more would be new homes for others.
      expect(extra, `quarter ${q}`).toBeGreaterThan(-20_000);
      expect(extra, `quarter ${q}`).toBeLessThan(400_000);
    }
    expect(total(bono, 4, 'homeless')).toBeLessThan(1.1 * total(none, 4, 'homeless'));
  }, 60_000);

  it('the surcharge on empty homes is a share of a real property tax bill', () => {
    // Average bill of 2024: 646 EUR in the city of Madrid, 640 EUR in Barcelona (Catastro, quoted by the OCU).
    const bill = (id: string) => es.params.ibiRate * es.zones.find((z) => z.id === id)!.P;
    for (const id of ['madrid', 'barcelona']) {
      expect(bill(id), id).toBeGreaterThan(400);
      expect(bill(id), id).toBeLessThan(900);
    }
  });
});
