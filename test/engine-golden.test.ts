// The engine's results must not move with performance work: indicators match the reference in
// test/fixtures/engine-golden.json up to floating-point reassociation. A commit that changes the model on purpose
// rewrites the reference with `npm run golden` and says so in its message.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GOLDEN_CASES } from './golden-cases';

const golden = JSON.parse(readFileSync(new URL('./fixtures/engine-golden.json', import.meta.url), 'utf8'));

function close(got: number[][][], want: number[][][], label: string): void {
  got.forEach((zones, qi) => zones.forEach((vals, zi) => vals.forEach((v, k) => {
    const w = want[qi]![zi]![k]!;
    expect(Math.abs(v - w), `${label} q${qi} zone ${zi} indicator ${k}: ${v} vs ${w}`).toBeLessThanOrEqual(1e-9 * Math.max(1, Math.abs(w)));
  })));
}

describe('engine results are unchanged by performance work', () => {
  it('lab baseline', () => close(GOLDEN_CASES.labBase(), golden.labBase, 'lab'));
  it('Spain baseline', () => close(GOLDEN_CASES.esBase(), golden.esBase, 'es'));
  it('Spain with levers in Madrid', () => close(GOLDEN_CASES.esLevers(), golden.esLevers, 'es+levers'), 30_000);
});
