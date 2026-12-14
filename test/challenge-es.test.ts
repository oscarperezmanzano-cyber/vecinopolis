import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { lab } from '../packs/lab';
import { CHALLENGE, DEFAULT_LEVERS, ES_CHALLENGE, challengeFor, evaluateChallenge, leverRanges, leversToPolicy, type Levers } from '../src/game';
import type { Indicators } from '../src/indicators';
import { parsePack } from '../src/packio';
import { simulate } from '../src/simulate';
import type { Pack } from '../src/types';

const es = parsePack(JSON.parse(readFileSync(new URL('../packs/es.json', import.meta.url), 'utf8')));
const Q = CHALLENGE.quarters;
const base = simulate(es, { quarters: Q }).series;
const zi = (id: string) => es.zones.findIndex((z) => z.id === id);

/** The routes of the neutrality rule (spec 11), sized to the governed province like the page does. */
function routes(pack: Pack, z: number): Record<string, Partial<Levers>> {
  const z0 = base[0]!.zones[z]!;
  return {
    nothing: {},
    supply: { supply: 2.5 },
    touristAndVacancy: { strQuota: Math.round(0.3 * z0.stockStr), vacancySurcharge: 1.5 },
    capAlone: { rentCap: leverRanges(pack, z0).rentCap.on },
    bonoAlone: { bono: 300 },
  };
}
const play = (z: number, l: Partial<Levers>): Indicators[] =>
  simulate(es, { quarters: Q, policy: leversToPolicy({ ...DEFAULT_LEVERS, ...l }, es, z) }).series;

function checkNeutrality(id: string): void {
  const z = zi(id);
  const ch = challengeFor('es', z, base, es.zones[z]!.name)!;
  const r = routes(es, z);
  const runs = new Map<string, Indicators[]>();
  const runOf = (k: string) => runs.get(k) ?? runs.set(k, play(z, r[k]!)).get(k)!;
  const goals = (k: string) => ch.evaluate(runOf(k), base);
  const wins = (k: string) => goals(k).every((g) => g.ok);
  // Rule of the effort target (spec 11): the national 5 % where both winning routes beat it by half a point or more
  // (Zaragoza, the tightest, at 5.8 %); elsewhere 85 % of the weaker route, rounded down to half a point.
  const cut = (k: string) => 1 - runOf(k)[Q]!.zones[z]!.youngEffort / base[Q]!.zones[z]!.youngEffort;
  const weakRoute = cut('supply') <= cut('touristAndVacancy') ? 'supply' : 'touristAndVacancy';
  const weaker = cut(weakRoute);
  const ruled = weaker >= ES_CHALLENGE.effortCut + 0.005 ? ES_CHALLENGE.effortCut : Math.floor(200 * 0.85 * weaker) / 200;
  const local = ES_CHALLENGE.localCut[id];
  expect(local?.cut ?? ES_CHALLENGE.effortCut, `${id}: effort cut follows the rule (weaker route ${weakRoute} ${weaker})`).toBeCloseTo(ruled, 9);
  if (local) expect(local.weak, `${id}: the page names the route that falls short`).toBe(weakRoute);
  expect(wins('nothing'), `${id}: doing nothing`).toBe(false);
  expect(wins('supply'), `${id}: supply`).toBe(true);
  expect(wins('touristAndVacancy'), `${id}: tourist quota + vacancy`).toBe(true);
  expect(wins('capAlone'), `${id}: cap alone`).toBe(false);
  expect(wins('bonoAlone'), `${id}: bono alone`).toBe(false);
  // Why they lose. A bono is national, so it always breaks the budget. A cap loses long rental stock wherever it
  // binds; where rents fall in the baseline (Ceuta) a cap at 85 % of today's rent barely binds and loses on effort.
  expect(goals('bonoAlone').find((g) => g.id === 'fiscal')!.ok, `${id}: bono alone is affordable`).toBe(false);
  const cap = runOf('capAlone')[Q]!.zones[z]!;
  if (cap.rentShadow > cap.rent * 1.02) {
    expect(goals('capAlone').find((g) => g.id === 'rent')!.ok, `${id}: a binding cap keeps rental stock`).toBe(false);
  }
}

describe('Spain challenge', () => {
  it('sets the effort target 5 % below doing nothing in the governed province, and says so', () => {
    const z = zi('madrid');
    const ch = challengeFor('es', z, base, 'Madrid')!;
    const eB = base[Q]!.zones[z]!.youngEffort;
    expect(ch.effortTarget).toBeCloseTo(Math.floor(1000 * eB * 0.95) / 1000, 9);
    expect(ch.text).toContain('Madrid');
    expect(ch.text).toContain('2.000 M€'); // Spanish groups thousands from 1.000, unlike toLocaleString('es-ES')
    expect(ch.text).toContain(`${(100 * ch.effortTarget).toFixed(1).replace('.', ',')} %`);
    const g = ch.evaluate(base, base);
    expect(g.map((x) => x.id)).toEqual(['effort', 'rent', 'homeless', 'fiscal']);
    expect(g.find((x) => x.id === 'effort')!.ok).toBe(false);
    expect(g.filter((x) => x.id !== 'effort').every((x) => x.ok)).toBe(true); // ties with doing nothing pass
  });

  it('is neutral in Madrid: supply wins, tourist quota + vacancy wins, a cap alone and a bono alone lose', () => checkNeutrality('madrid'), 60_000);
  it('is neutral in Lugo, the province that builds least, with its own lower effort target', () => {
    const z = zi('lugo');
    const eB = base[Q]!.zones[z]!.youngEffort;
    const ch = challengeFor('es', z, base, 'Lugo')!;
    expect(ch.effortTarget).toBeCloseTo(Math.floor(1000 * eB * 0.97) / 1000, 9);
    expect(ch.text).toContain('se construye poco');
    expect(challengeFor('es', zi('madrid'), base, 'Madrid')!.text).not.toContain('se construye poco');
    checkNeutrality('lugo');
  }, 60_000);
  it('says why where the tourist quota and the vacancy surcharge are the route that falls short (Bizkaia)', () => {
    const ch = challengeFor('es', zi('bizkaia'), base, 'Bizkaia')!;
    expect(ch.text).toContain('pocas viviendas vacías');
    expect(ch.text).not.toContain('se construye poco');
    checkNeutrality('bizkaia');
  }, 60_000);
  it('is neutral in Leon, the tightest margin at the national target (5.51 % for supply)', () => checkNeutrality('leon'), 60_000);

  // All 52 provinces take about four minutes: run with VECINOPOLIS_SLOW=1 after touching the engine or the pack.
  it.skipIf(!process.env.VECINOPOLIS_SLOW)('is neutral in every province', () => {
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
