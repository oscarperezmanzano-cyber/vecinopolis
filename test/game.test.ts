import { describe, expect, it } from 'vitest';
import { lab } from '../packs/lab';
import { CHALLENGE, DEFAULT_LEVERS, evaluateChallenge, headlines, leversToPolicy, type Levers } from '../src/game';
import { simulate } from '../src/simulate';

const run = (l: Partial<Levers>) => simulate(lab, { quarters: CHALLENGE.quarters, policy: leversToPolicy({ ...DEFAULT_LEVERS, ...l }, lab) }).series;
const base = run({});
const wins = (l: Partial<Levers>) => evaluateChallenge(run(l), base).every((g) => g.ok);

describe('challenge', () => {
  it('doing nothing does not win', () => {
    expect(wins({})).toBe(false);
  });

  // Neutrality (spec 11): routes from different political traditions must be able to win,
  // and single-lever answers from either side must not.
  it('can be won through supply (land and permits)', () => expect(wins({ supply: 2.5 })).toBe(true));
  it('can be won through regulation of tourist flats and vacancy', () => expect(wins({ strQuota: 5_000, vacancySurcharge: 1.5 })).toBe(true));
  it('a rent cap alone loses long rental supply', () => {
    const g = evaluateChallenge(run({ rentCap: 1_100 }), base);
    expect(g.find((x) => x.id === 'effort')!.ok).toBe(true);
    expect(g.find((x) => x.id === 'rent')!.ok).toBe(false);
  });
  it('a youth rent bonus alone is too expensive', () => {
    expect(evaluateChallenge(run({ bono: 300 }), base).find((x) => x.id === 'fiscal')!.ok).toBe(false);
  });
});

describe('headlines', () => {
  it('reports a binding cap and its side effect', () => {
    const h = headlines(run({ rentCap: 1_000 }), base, CHALLENGE.quarters).join(' | ');
    expect(h).toMatch(/tope muerde/);
    expect(h).toMatch(/Se pierden/);
  });
  it('says nothing moved when nothing moved', () => {
    expect(headlines(base, base, 8)[0]).toMatch(/nada se mueve/);
  });
});
