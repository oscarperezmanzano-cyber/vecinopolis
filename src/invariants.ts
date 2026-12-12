// Conservation laws I1-I5 (spec 6.3). A violation means a bug in the engine, never a "result".
import { sum } from './math';
import type { Ledger } from './step';
import { T, USES, type Pack, type WorldState } from './types';

const population = (w: WorldState) => sum(w.zones.map((z) => sum(z.H.map((h) => sum(h))) + z.homeless));
const stock = (w: WorldState) => sum(w.zones.map((z) => sum(USES.map((u) => z.D[u]))));

export function checkInvariants(prev: WorldState, next: WorldState, led: Ledger, pack: Pack, tol = 1e-6): string[] {
  const v: string[] = [];
  const near = (a: number, b: number) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));

  const s0 = stock(prev);
  const s1 = stock(next);
  if (!near(s1, s0 + led.completions - led.ruin)) v.push(`I1 stock: ${s1} != ${s0} + ${led.completions} - ${led.ruin}`);

  const p0 = population(prev);
  const p1 = population(next);
  if (!near(p1, p0 + led.formed - led.dissolved + led.intl)) v.push(`I4 population: ${p1} != ${p0} + flows`);

  next.zones.forEach((z) => {
    const occ = (k: number) => sum(z.H.map((h) => h[k]!));
    const slack = tol * Math.max(1, z.D.ownocc);
    if (!near(occ(T.own), z.D.ownocc)) v.push(`I2 ${z.id}: owners ${occ(T.own)} != ownocc ${z.D.ownocc}`);
    if (occ(T.rent) > z.D.rent + slack) v.push(`I3 ${z.id}: renters exceed rent stock`);
    if (occ(T.temp) > pack.params.rho * z.D.temp + slack) v.push(`I3 ${z.id}: seasonal slots exceeded`);
    if (occ(T.soc) > z.D.soc + slack) v.push(`I3 ${z.id}: social tenants exceed social stock`);
    const nums = [...z.H.flat(), z.homeless, ...USES.map((u) => z.D[u]), ...z.pipe, ...z.socPipe];
    if (nums.some((x) => !Number.isFinite(x) || x < -slack)) v.push(`I5 ${z.id}: negative or non-finite quantity`);
    if (![z.R, z.RT, z.P].every((x) => Number.isFinite(x) && x > 0)) v.push(`I5 ${z.id}: non-positive price`);
  });
  return v;
}
