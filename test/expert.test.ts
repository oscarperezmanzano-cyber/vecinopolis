import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { lab } from '../packs/lab';
import { CHANNELS, OUTCOMES, explain, type Explanation } from '../src/contributions';
import { DEFAULT_LEVERS, parseScenario, type Levers } from '../src/game';
import { FACTORS, design, type Trial } from '../src/uncertainty';
import { CARDS, deltaLabel } from '../web/cards';
import { CHANNEL_NAMES, LEVER_NAMES, WAYS, bandChart, driverLines, networkSvg, partsTable, skeleton, summary, testsText, waysTable } from '../web/expert';
import { ExpertJobs, TESTS, type ExpertReply, type ExpertRequest } from '../web/expert-jobs';
import { PARAMS } from '../web/sheet-texts';
import { handleExpert } from '../web/worker';

const Q = 32;
const lv = (x: Partial<Levers>): Levers => ({ ...DEFAULT_LEVERS, ...x });
const L = lv({ rentCap: 950, strQuota: 5_000, vacancySurcharge: 1, bono: 200, supply: 2, social: 500 });
const e = explain(lab, 0, L, Q);
const num = (s: string) => Number(s);

describe('what the expert mode says', () => {
  it('has a name and a sentence for every way a measure can act', () => {
    for (const k of Object.keys(CHANNELS) as (keyof Levers)[]) {
      expect(LEVER_NAMES[k]).toBeTruthy();
      expect(Object.keys(WAYS[k]).sort(), k).toEqual([...CHANNELS[k]].sort());
      for (const c of CHANNELS[k]) expect(CHANNEL_NAMES[c]).toBeTruthy();
    }
    for (const f of Object.keys(FACTORS)) expect(PARAMS[f], f).toBeDefined();
    expect(CARDS.map((c) => c.id)).toEqual([...OUTCOMES]); // the same figures as in the game
  });
  it('judges no measure: the sentences say what happens, not whether it is good (spec 11)', () => {
    const all = JSON.stringify(WAYS) + OUTCOMES.map((o) => summary(e, o, Q, 'la Capital')).join(' ');
    expect(all).not.toMatch(/\b(mejor|peor|bueno|buena|mal[oa]?|éxito|fracas\w*|injust\w*|abus\w*|PP|PSOE|Vox|Sumar|Podemos)\b/i);
  });
  it('tells where the figure goes and what weighs most in it', () => {
    const s = summary(e, 'rent', Q, 'la Capital');
    expect(s).toMatch(/^En el año 8, el alquiler de un contrato nuevo en la Capital es de [\d.]+ € con tus medidas y de [\d.]+ € sin ellas: [\d.]+ € (más|menos)\./);
    expect(s).toMatch(/Lo que más pesa es el camino «[^»]+ → [^»]+»: [+−][\d.]+ €\./);
    expect(summary(explain(lab, 0, lv({ rentCap: 1e6 }), 4), 'rent', 4, 'la Capital')).toMatch(/no cambia/);
    for (const o of OUTCOMES) expect(summary(e, o, Q, 'la Capital'), o).not.toMatch(/undefined|NaN|null/);
  });
  it('writes every part in the table, and the total', () => {
    for (const o of OUTCOMES) {
      const html = partsTable(e, o, Q);
      const card = CARDS.find((c) => c.id === o)!;
      expect(html.match(/<tr class="way"/g), o).toHaveLength(e.parts.length);
      expect(html.match(/<tr class="measure"/g), o).toHaveLength(6);
      expect(html).toContain(deltaLabel(o, e.run[o][Q]! - e.base[o][Q]!, card.fmt));
      expect(html).not.toMatch(/undefined|NaN/);
    }
    // With a single measure, "on its own" is the same figure twice: it is left out.
    expect(partsTable(explain(lab, 0, lv({ social: 500 }), 8), 'rent', 8)).not.toContain('sola');
    expect(partsTable(e, 'rent', Q)).toContain('sola');
  });
});

describe('the network', () => {
  const ribbons = (svg: string) => [...svg.matchAll(/<path class="rib (up|down|nil)" data-way="(\w+)\/(\w+)" data-w="([\d.]+)"/g)].map((m) => ({ dir: m[1]!, lever: m[2]!, channel: m[3]!, w: num(m[4]!) }));
  it('draws every part twice, from the measure to its channel and from there to the figure, as wide as it weighs', () => {
    for (const o of OUTCOMES) {
      const r = ribbons(networkSvg(e, o, Q));
      expect(r, o).toHaveLength(2 * e.parts.length);
      const big = Math.max(...e.parts.map((p) => Math.abs(p.by[o][Q]!)));
      const scale = Math.max(...r.map((x) => x.w)) / big;
      for (const p of e.parts) {
        const v = p.by[o][Q]!;
        for (const x of r.filter((y) => y.lever === p.lever && y.channel === p.channel)) {
          expect(x.w).toBeCloseTo(Math.max(1.5, Math.abs(v) * scale), 0);
          if (Math.abs(v) > 0.01 * big) expect(x.dir).toBe(v > 0 ? 'up' : 'down');
        }
      }
    }
  });
  it('stays inside its frame, with the six measures and with one', () => {
    for (const ex of [e, explain(lab, 0, lv({ bono: 100 }), Q)]) {
      const svg = networkSvg(ex, 'effort', Q);
      const [, w, h] = /viewBox="0 0 (\d+) (\d+)"/.exec(svg)!.map(Number);
      for (const m of svg.matchAll(/<(?:rect|text)[^>]* x="([-\d.]+)"[^>]* y="([-\d.]+)"/g)) {
        expect(num(m[1]!)).toBeGreaterThanOrEqual(0);
        expect(num(m[1]!)).toBeLessThanOrEqual(w!);
        expect(num(m[2]!)).toBeGreaterThanOrEqual(0);
        expect(num(m[2]!)).toBeLessThanOrEqual(h!);
      }
      expect(svg).not.toMatch(/NaN|undefined/);
    }
  });
  it('before any measure shows the ways there are, without saying that any of them moves anything', () => {
    const svg = skeleton();
    expect(ribbons(svg)).toHaveLength(20);
    expect(ribbons(svg).every((r) => r.dir === 'nil' && r.w === 1.5)).toBe(true);
    const list = waysTable(); // the same in words: on a phone the drawing is left out
    for (const k of Object.keys(WAYS) as (keyof Levers)[]) for (const s of Object.values(WAYS[k])) expect(list).toContain(s);
  });
});

describe('the tests with other assumptions', () => {
  const paths = (v: number) => Object.fromEntries(OUTCOMES.map((o) => [o, Array.from({ length: Q + 1 }, (_, q) => (v * q) / Q)])) as Trial['run'];
  const ts: Trial[] = design(TESTS).map((x) => ({ x, base: paths(0), run: paths(-400 * x.pace! + 30) }));
  it('say in how many the measures push the same way, and how far apart they fall', () => {
    const t = testsText(ts, 'rent', Q, -370);
    expect(t).toMatch(/^En las 200 pruebas tus medidas bajan esta cifra/);
    expect(t).toMatch(/entre −\d+ € y −\d+ €/);
    expect(t).toContain('−370 €');
  });
  it('say that the direction is not clear when a good part of them go the other way', () => {
    const split = ts.map((x, i) => ({ ...x, run: paths(i % 5 < 3 ? -100 : 80) }));
    const t = testsText(split, 'rent', Q, -100);
    expect(t).toContain('En 120 de las 200 pruebas tus medidas bajan esta cifra en el año 8; en 80 la suben.');
    expect(t).toContain('no está claro');
    const few = testsText(ts.map((x, i) => ({ ...x, run: paths(i < 190 ? -100 : 80) })), 'rent', Q, -100);
    expect(few).toContain('en 10 la suben');
    expect(few).not.toContain('no está claro');
  });
  it('do not claim a direction where the game itself does not move', () => {
    expect(testsText(ts.map((x) => ({ ...x, run: x.base })), 'rent', Q, 0)).toMatch(/no cambia/);
  });
  it('name the assumption that matters most, in the words of the technical sheet', () => {
    expect(driverLines(ts, 'rent', Q)[0]).toEqual({ name: PARAMS.pace!.name, share: expect.stringMatching(/^(9\d|100) %$/) });
    expect(driverLines(ts, 'stock', Q)[0]!.name).toBe(PARAMS.pace!.name);
  });
  it('draw the band over the years with the game inside', () => {
    const c = bandChart(ts, e, 'rent', Q);
    expect(c.svg).toMatch(/class="band"/);
    expect(c.svg).not.toMatch(/NaN|undefined/);
    expect(c.x).toHaveLength(Q + 1);
  });
});

describe('the work behind it, one job at a time', () => {
  const es = { packId: 'es', zone: 30, levers: lv({ bono: 100 }), rest: true, tests: true };
  const reply = (r: ExpertRequest, more: Partial<ExpertReply> = {}): ExpertReply => ({ id: r.id, kind: r.kind, ...more });
  const small = { ...e, parts: [] } as Explanation;
  it('asks for the province, and for the rest of the country and the tests only when they are wanted', () => {
    const sent: ExpertRequest[] = [];
    const jobs = new ExpertJobs((r) => sent.push(r), () => {});
    jobs.set(es);
    expect(sent.map((r) => r.kind)).toEqual(['zone']);
    jobs.received(reply(sent[0]!, { e: small }));
    expect(sent).toHaveLength(1); // two seconds of work that only the public account needs
    expect(jobs.accountReady).toBe(false);
    jobs.account(true);
    expect(sent.map((r) => r.kind)).toEqual(['zone', 'rest']);
    jobs.received(reply(sent[1]!, { e: small }));
    expect(sent).toHaveLength(2);
    expect(jobs.accountReady).toBe(true);
    jobs.test();
    while (sent.at(-1)!.kind === 'tests' && jobs.done < TESTS) jobs.received(reply(sent.at(-1)!, { trials: new Array(sent.at(-1)!.to! - sent.at(-1)!.from!).fill(null) }));
    expect(jobs.done).toBe(TESTS);
    expect(jobs.failed).toBe(TESTS);
  });
  it('drops what belongs to a game that has changed, and never has two jobs in flight', () => {
    const sent: ExpertRequest[] = [];
    const jobs = new ExpertJobs((r) => sent.push(r), () => {});
    jobs.set(es);
    jobs.set({ ...es, levers: lv({ bono: 200 }) });
    jobs.set({ ...es, levers: lv({ bono: 300 }) });
    expect(sent).toHaveLength(1); // the first is still running
    jobs.received(reply(sent[0]!, { e: small }));
    expect(jobs.e).toBeNull(); // it was about a bono of 100
    expect(sent).toHaveLength(2);
    expect(sent[1]!.levers.bono).toBe(300);
  });
  it('asks nothing again when the same game is drawn again, and nothing at all without measures', () => {
    const sent: ExpertRequest[] = [];
    const jobs = new ExpertJobs((r) => sent.push(r), () => {});
    jobs.set({ ...es, rest: false });
    jobs.received(reply(sent[0]!, { e: small }));
    jobs.set({ ...es, rest: false });
    expect(sent).toHaveLength(1);
    jobs.set({ ...es, levers: DEFAULT_LEVERS });
    expect(sent).toHaveLength(1);
  });
  it('says so when the model fails, and does not insist', () => {
    const sent: ExpertRequest[] = [];
    const jobs = new ExpertJobs((r) => sent.push(r), () => {});
    jobs.set(es);
    jobs.received(reply(sent[0]!, { error: 'boom' }));
    expect(jobs.error).toBe('boom');
    expect(sent).toHaveLength(1);
  });
  it('is done by the worker, with the same figures as the engine', () => {
    const req = { id: 1, pack: 'lab', zone: 0, levers: lv({ rentCap: 950 }), quarters: 8 };
    expect(handleExpert({ ...req, kind: 'zone' }).e!.parts).toEqual(explain(lab, 0, req.levers, 8).parts);
    expect(handleExpert({ ...req, kind: 'zone', pack: 'constructor' }).error).toMatch(/unknown pack/);
    const t = handleExpert({ ...req, pack: 'es', zone: 30, kind: 'tests', from: 3, to: 5 }).trials!;
    expect(t).toHaveLength(2);
    expect(t[0]!.x).toEqual(design(TESTS)[3]);
  });
});

describe('the page', () => {
  const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
  const panel = readFileSync(new URL('../web/expert-panel.ts', import.meta.url), 'utf8');
  it('has every place the expert mode writes to', () => {
    const ids = [...panel.matchAll(/\$(?:<[^>]+>)?\('#([\w-]+)'\)/g)].map((m) => m[1]!);
    expect(ids.length).toBeGreaterThan(10);
    for (const id of ids) expect(html, id).toContain(`id="${id}"`);
  });
  it('opens in the expert mode from a link, and only from a well-formed one', () => {
    const enc = (o: unknown) => '#' + encodeURIComponent(JSON.stringify(o));
    expect(parseScenario(enc({ view: 'expert', bono: 100 }))).toEqual({ view: 'expert', levers: { bono: 100 } });
    for (const x of ['game', 'x', 1, null, { a: 1 }]) expect(parseScenario(enc({ view: x }))).toEqual({ levers: {} });
  });
  it('explains how the shares are made, here and in the technical sheet', () => {
    expect(html).toContain('Shapley');
    const sheet = readFileSync(new URL('../web/ficha.html', import.meta.url), 'utf8');
    for (const name of Object.values(CHANNEL_NAMES)) expect(sheet).toContain(`<b>${name}.</b>`);
    expect(sheet).toContain(`repetir tu partida ${TESTS} veces`);
    expect(html).toContain(`Hacer ${TESTS} pruebas`);
    expect(html).toContain(`<progress id="ex-progress" max="${TESTS}"`);
  });
});
