// Loads a pack from JSON (the format the country builders write) and checks its shape before the engine sees it.
// A pack is data from outside the engine: every field is type-checked, every number must be finite.
import { DEFAULT_PARAMS } from './params';
import { N_A, N_C, N_Q, TENURES, USES, type Pack, type Params, type ZoneInit } from './types';

export class PackError extends Error {}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

function num(v: unknown, where: string, min = -Infinity, max = Infinity): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
    throw new PackError(`${where}: expected a finite number${min > -Infinity ? ` >= ${min}` : ''}${max < Infinity ? ` <= ${max}` : ''}`);
  }
  return v;
}
function nums(v: unknown, where: string, len: number, min = -Infinity): number[] {
  if (!Array.isArray(v) || v.length !== len) throw new PackError(`${where}: expected ${len} numbers`);
  return v.map((x, i) => num(x, `${where}[${i}]`, min));
}
function str(v: unknown, where: string): string {
  if (typeof v !== 'string' || !v) throw new PackError(`${where}: expected a non-empty string`);
  return v;
}
function obj(v: unknown, where: string): Obj {
  if (!isObj(v)) throw new PackError(`${where}: expected an object`);
  return v;
}

function zone(v: unknown, i: number): ZoneInit {
  const z = obj(v, `zones[${i}]`);
  const id = str(z.id, `zones[${i}].id`);
  const at = (k: string) => `zone ${id}.${k}`;
  const D = obj(z.D, at('D'));
  const occ = obj(z.occupied, at('occupied'));
  return {
    id,
    name: str(z.name, at('name')),
    ...(z.code === undefined ? {} : { code: str(z.code, at('code')) }),
    D: Object.fromEntries(USES.map((u) => [u, num(D[u], at(`D.${u}`), 0)])) as ZoneInit['D'],
    occupied: { rent: num(occ.rent, at('occupied.rent'), 0), temp: num(occ.temp, at('occupied.temp'), 0), soc: num(occ.soc, at('occupied.soc'), 0) },
    nohh: num(z.nohh, at('nohh'), 0),
    homeless: num(z.homeless, at('homeless'), 0),
    R: num(z.R, at('R'), 1), RT: num(z.RT, at('RT'), 1), P: num(z.P, at('P'), 1), Eg: num(z.Eg, at('Eg'), -0.1),
    incomeByQ: nums(z.incomeByQ, at('incomeByQ'), N_Q, 1),
    incomeAge: nums(z.incomeAge, at('incomeAge'), N_A, 0),
    // Plausibility caps: 2 % of the stock started per quarter is far above any recorded boom; eps above 10 is not a supply curve.
    ...(z.starts0 === undefined ? {} : { starts0: num(z.starts0, at('starts0'), 0, 0.02) }),
    ...(z.eps === undefined ? {} : { eps: num(z.eps, at('eps'), 0, 10) }),
  };
}

function profile(v: unknown, where: string): { age: number[]; q: number[] } {
  const p = obj(v, where);
  return { age: nums(p.age, `${where}.age`, N_A, 0), q: nums(p.q, `${where}.q`, N_Q, 0) };
}

/** Overrides are allowed only for parameters the engine knows, with the same shape as the default. */
function params(v: unknown): Params {
  if (v === undefined) return DEFAULT_PARAMS;
  const o = obj(v, 'params');
  const out: Record<string, unknown> = { ...DEFAULT_PARAMS };
  for (const [k, val] of Object.entries(o)) {
    const def = (DEFAULT_PARAMS as unknown as Obj)[k];
    if (def === undefined) throw new PackError(`params.${k}: unknown parameter`);
    if (typeof def === 'number') out[k] = num(val, `params.${k}`);
    else if (Array.isArray(def)) out[k] = nums(val, `params.${k}`, def.length);
    else {
      const d = def as Obj, vo = obj(val, `params.${k}`);
      out[k] = Object.fromEntries(Object.keys(d).map((kk) => [kk, num(vo[kk], `params.${k}.${kk}`)]));
    }
  }
  return out as unknown as Params;
}

export function parsePack(raw: unknown): Pack {
  const p = obj(raw, 'pack');
  if (!Array.isArray(p.zones) || p.zones.length === 0) throw new PackError('zones: expected a non-empty list');
  const zones = p.zones.map(zone);
  const ids = new Set(zones.map((z) => z.id));
  if (ids.size !== zones.length) throw new PackError('zones: duplicate id');
  const n = zones.length;
  if (!Array.isArray(p.dist) || p.dist.length !== n) throw new PackError('dist: expected zones x zones');
  const dist = p.dist.map((row, i) => nums(row, `dist[${i}]`, n, 0));
  const prof = obj(p.profiles, 'profiles');
  const ten = obj(prof.tenure, 'profiles.tenure');
  const sh = obj(p.baseShock, 'baseShock');
  const pack: Pack = {
    id: str(p.id, 'id'),
    name: str(p.name, 'name'),
    synthetic: p.synthetic === true,
    zones,
    dist,
    intlProfile: nums(p.intlProfile, 'intlProfile', N_C, 0),
    profiles: {
      tenure: Object.fromEntries(TENURES.map((t) => [t, profile(ten[t], `profiles.tenure.${t}`)])) as Pack['profiles']['tenure'],
      savingsYears: profile(prof.savingsYears, 'profiles.savingsYears'),
    },
    params: params(p.params),
    baseShock: { gY: num(sh.gY, 'baseShock.gY'), i: num(sh.i, 'baseShock.i', 0), str: nums(sh.str, 'baseShock.str', n, 0), intl: num(sh.intl, 'baseShock.intl', 0), cc: num(sh.cc, 'baseShock.cc', 0) },
  };
  if (isObj(p.meta)) pack.meta = p.meta as unknown as Pack['meta'];
  return pack;
}
