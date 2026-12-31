import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { lab } from '../packs/lab';
import { esRuns, type Route } from '../scripts/routes';
import { CHALLENGE, CHALLENGE_IDS, ES_CHALLENGE, challengeFor, challengeStatus, evaluateChallenge, gainOf, targetFor, type ChallengeId, type ChallengeTable } from '../src/game';
import { parsePack } from '../src/packio';
import { simulate } from '../src/simulate';

const read = (f: string) => JSON.parse(readFileSync(new URL(f, import.meta.url), 'utf8'));
const es = parsePack(read('../packs/es.json'));
const table = read('../packs/es-challenges.json') as ChallengeTable;
const Q = CHALLENGE.quarters;
const runs = esRuns(es);
const base = runs('nothing', 0);
const zi = (id: string) => es.zones.findIndex((z) => z.id === id);

/** Every challenge of a province: its target is the rule's, both routes win, and nothing, a cap alone or a bono alone lose. */
function checkNeutrality(id: string): void {
  const z = zi(id);
  for (const c of CHALLENGE_IDS) {
    const at = `${id}, ${c}`;
    const ch = challengeFor('es', z, base, es.zones[z]!.name, c)!;
    const goals = (r: Route) => ch.evaluate(runs(r, z), base);
    const wins = (r: Route) => goals(r).every((g) => g.ok);
    const gain = (r: Route) => gainOf(c, runs(r, z)[Q]!.zones[z]!, base[Q]!.zones[z]!);
    expect(table[id]![c], `${at}: packs/es-challenges.json is stale, run npm run challenges -- --apply`).toEqual(targetFor(gain('supply'), gain('publicAction')));
    expect(ch.offered, at).toBe(table[id]![c].cut > 0);
    if (!ch.offered) continue;
    expect(wins('nothing'), `${at}: doing nothing`).toBe(false);
    expect(wins('supply'), `${at}: supply`).toBe(true);
    expect(wins('publicAction'), `${at}: quota + surcharge + public housing`).toBe(true);
    expect(wins('capAlone'), `${at}: cap alone`).toBe(false);
    expect(wins('bonoAlone'), `${at}: bono alone`).toBe(false);
    // Why they lose: a bono is national, so it always breaks the budget; a cap loses long rental stock wherever it binds.
    expect(goals('bonoAlone').find((g) => g.id === 'fiscal')!.ok, `${at}: bono alone is affordable`).toBe(false);
    const cap = runs('capAlone', z)[Q]!.zones[z]!;
    if (cap.rentShadow > cap.rent * 1.02) expect(goals('capAlone').find((g) => g.id === 'rent')!.ok, `${at}: a binding cap keeps rental stock`).toBe(false);
  }
}

describe('the rule of the targets', () => {
  it('asks for the national 5 % where both routes beat it by half a point', () => {
    expect(targetFor(0.056, 0.2)).toEqual({ cut: 0.05, weak: 'supply' });
  });
  it('asks for 85 % of the weaker route, rounded down to half a point, where they do not', () => {
    expect(targetFor(0.054, 0.2)).toEqual({ cut: 0.045, weak: 'supply' });
    expect(targetFor(0.2, 0.03)).toEqual({ cut: 0.025, weak: 'publicAction' });
  });
  it('offers nothing where a route barely moves the figure or makes it worse', () => {
    expect(targetFor(0.011, 0.2).cut).toBe(0);
    expect(targetFor(-0.03, 0.2)).toEqual({ cut: 0, weak: 'supply' });
  });
});

describe('Spain challenges', () => {
  const ids = (c: ChallengeId, offered: boolean) => es.zones.map((z) => z.id).filter((id) => table[id]![c].cut > 0 === offered);

  it('asks for what the province can give, and ties with doing nothing pass', () => {
    for (const c of CHALLENGE_IDS) {
      const id = ids(c, true).includes('madrid') ? 'madrid' : ids(c, true)[0]!;
      const { name } = es.zones[zi(id)]!;
      const ch = challengeFor('es', zi(id), base, name, c)!;
      expect(ch.text).toContain(name);
      expect(ch.text).toContain('2.000 M€'); // Spanish groups thousands from 1.000, unlike toLocaleString('es-ES')
      const g = ch.evaluate(base, base);
      expect(g.map((x) => x.id).sort()).toEqual(['effort', 'fiscal', 'homeless', 'rent']);
      expect(g[0]!.id).toBe(c);
      expect(g[0]!.ok).toBe(false);
      expect(g.slice(1).every((x) => x.ok)).toBe(true);
    }
  });

  it('is neutral in Madrid', () => checkNeutrality('madrid'), 60_000);

  it('is neutral where the target is lower, and the page says why', () => {
    const id = ids('effort', true).find((x) => table[x]!.effort.cut < ES_CHALLENGE.national)!;
    expect(challengeFor('es', zi(id), base, id)!.text).toContain(`es lo que alcanza aquí ${table[id]!.effort.weak === 'supply' ? 'construir más' : 'sumar cupo turístico'}`);
    const full = ids('effort', true).find((x) => table[x]!.effort.cut === ES_CHALLENGE.national)!;
    expect(challengeFor('es', zi(full), base, full)!.text).not.toContain('por más de un camino');
    checkNeutrality(id);
  }, 60_000);

  it('sums up how the challenge stands, also where it is not offered', () => {
    const goal = (ok: boolean) => ({ id: 'rent' as const, label: '', ok, value: '' });
    expect(challengeStatus(true, [goal(true), goal(false)])).toBe('1 de 2');
    expect(challengeStatus(true, [goal(true), goal(true)])).toBe('superado');
    expect(challengeStatus(false, [])).toBe('no se ofrece aquí');
  });

  it('counts a public flat for rent as a flat for rent', () => {
    const z = base[Q]!.zones[zi('madrid')]!;
    expect(gainOf('rent', { ...z, stockSoc: z.stockSoc + 1000 }, z)).toBeGreaterThan(0);
    const run = [...base.slice(0, Q), { ...base[Q]!, zones: base[Q]!.zones.map((x) => ({ ...x, stockRent: x.stockRent - 500, stockSoc: x.stockSoc + 1000 })) }];
    expect(challengeFor('es', zi('madrid'), base, 'Madrid')!.evaluate(run, base).find((g) => g.id === 'rent')!.ok).toBe(true);
  });

  it.skipIf(!process.env.VECINOPOLIS_SLOW)('can be won with public housing alone in most provinces, as the technical sheet says', () => {
    const won = es.zones.filter((z, i) => {
      const ch = challengeFor('es', i, base, z.name)!;
      return ch.offered && ch.evaluate(runs('publicHousing', i), base).every((g) => g.ok);
    });
    expect(won.length).toBeGreaterThan(es.zones.length / 2);
  }, 900_000);

  it('offers no challenge where only one route works, and says why', () => {
    // Building brings rents down and some landlords leave: in many provinces it hardly adds flats to rent.
    const least: Record<ChallengeId, number> = { effort: 40, rent: 26, homeless: 40 };
    for (const c of CHALLENGE_IDS) {
      for (const id of ids(c, false)) {
        const ch = challengeFor('es', zi(id), base, id, c)!;
        expect(ch.offered).toBe(false);
        expect(ch.evaluate(base, base)).toEqual([]);
        expect(ch.text).toContain('no se ofrece');
      }
      expect(ids(c, true).length, `${c}: provinces with a challenge`).toBeGreaterThan(least[c]);
    }
  });

  // All the provinces, three challenges each: run with VECINOPOLIS_SLOW=1 after touching the engine or the pack.
  it.skipIf(!process.env.VECINOPOLIS_SLOW)('is neutral in every province', () => {
    expect(Object.keys(table).sort()).toEqual(es.zones.map((z) => z.id).sort());
    for (const z of es.zones) checkNeutrality(z.id);
  }, 900_000);
});

describe('lab challenge (unchanged)', () => {
  it('keeps its fixed text and absolute target', () => {
    const labBase = simulate(lab, { quarters: Q }).series;
    const ch = challengeFor('lab', 0, labBase, 'Capital')!;
    expect(ch.text).toBe(CHALLENGE.text);
    expect(ch.evaluate(labBase, labBase)).toEqual(evaluateChallenge(labBase, labBase));
  });
  it('has no challenge for an unknown pack', () => {
    expect(challengeFor('atlantis', 0, base, 'x')).toBeNull();
  });
});
