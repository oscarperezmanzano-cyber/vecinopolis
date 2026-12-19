// Loads a pack from JSON (the format the country builders write) and checks its shape before the engine sees it.
// A pack is data from outside the engine: every field is type-checked, every number must be finite.
import { DEFAULT_PARAMS } from './params';
import { N_A, N_C, N_Q, TENURES, USES, type Pack, type Params, type Shock, type ZoneInit } from './types';

export class PackError extends Error {}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

function num(v: unknown, where: string, min = -Infinity, max = Infinity): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
    throw new PackError(`${where}: expected a finite number${min > -Infinity ? ` >= ${min}` : ''}${max < Infinity ? ` <= ${max}` : ''}`);
  }
  return v;
}
/** An initial construction pipeline: dwellings per quarter, at most 40 quarters (10 years). */
function pipeline(v: unknown, where: string): number[] {
  if (!Array.isArray(v) || v.length === 0 || v.length > 40) throw new PackError(`${where}: expected 1 to 40 numbers`);
  return v.map((x, k) => num(x, `${where}[${k}]`, 0));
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
    ...(z.pipe0 === undefined ? {} : { pipe0: pipeline(z.pipe0, at('pipe0')) }),
    ...(z.eps === undefined ? {} : { eps: num(z.eps, at('eps'), 0, 10) }),
  };
}

function profile(v: unknown, where: string): { age: number[]; q: number[] } {
  const p = obj(v, where);
  return { age: nums(p.age, `${where}.age`, N_A, 0), q: nums(p.q, `${where}.q`, N_Q, 0) };
}

/** Overrides are allowed only for parameters the engine knows, with the same shape as the default. An object
 * parameter (gamma, mu) may name only some of its keys: the rest keep the base value. */
export function parseParamOverrides(v: unknown, base: Params): Params {
  const o = obj(v, 'params');
  const out: Record<string, unknown> = { ...base };
  for (const [k, val] of Object.entries(o)) {
    // own keys only: 'constructor' or 'toString' must not pass as parameters through the prototype
    if (!Object.hasOwn(base, k)) throw new PackError(`params.${k}: unknown parameter`);
    const def = (base as unknown as Obj)[k];
    if (typeof def === 'number') out[k] = num(val, `params.${k}`);
    else if (Array.isArray(def)) out[k] = nums(val, `params.${k}`, def.length);
    else {
      const d = def as Obj, vo = obj(val, `params.${k}`);
      for (const kk of Object.keys(vo)) if (!Object.hasOwn(d, kk)) throw new PackError(`params.${k}.${kk}: unknown key`);
      out[k] = Object.fromEntries(Object.keys(d).map((kk) => [kk, Object.hasOwn(vo, kk) ? num(vo[kk], `params.${k}.${kk}`) : d[kk]]));
    }
  }
  return out as unknown as Params;
}

function shock(v: unknown, where: string, n: number): Shock {
  const s = obj(v, where);
  // Plausibility bounds: an annual rate above 100 % or income moving by half in a quarter is a unit error.
  const out: Shock = { gY: num(s.gY, `${where}.gY`, -0.5, 0.5), i: num(s.i, `${where}.i`, 0, 1), str: nums(s.str, `${where}.str`, n, 0), intl: num(s.intl, `${where}.intl`), cc: num(s.cc, `${where}.cc`, 0) };
  if (s.forced !== undefined) out.forced = nums(s.forced, `${where}.forced`, n, 0);
  if (s.arrivals !== undefined) out.arrivals = nums(s.arrivals, `${where}.arrivals`, n);
  // Optional demography and credit conditions; a payment cap or loan-to-value of zero would make buying impossible by a unit error.
  for (const [k, lo, hi] of [['natural', -0.05, 0.05], ['dsti', 0.01, 1], ['ltv', 0.01, 1], ['years', 1, 50], ['loans', 0, 1]] as const) {
    if (s[k] !== undefined) out[k] = num(s[k], `${where}.${k}`, lo, hi);
  }
  return out;
}

export interface ShockPath { start?: string; path: Shock[] }

const SHOCK_KEYS = ['gY', 'i', 'str', 'intl', 'cc', 'natural', 'arrivals', 'forced', 'dsti', 'ltv', 'years', 'loans'];

/**
 * A quarterly shock path: `{start?: "2008Q1", quarters: [{gY?, i?, intl?, cc?, str?}, ...]}`. Quarter t drives step t.
 * A field a quarter leaves out keeps the pack's base value. cc must be positive (it divides the price in construction).
 * `meta` (provenance) is carried by the file for people and ignored here.
 */
export function parseShocks(raw: unknown, pack: Pack): ShockPath {
  const o = obj(raw, 'shocks');
  for (const k of Object.keys(o)) if (k !== 'start' && k !== 'quarters' && k !== 'meta') throw new PackError(`shocks.${k}: unknown key`);
  if (o.start !== undefined && (typeof o.start !== 'string' || !/^\d{4}Q[1-4]$/.test(o.start))) {
    throw new PackError('shocks.start: expected a quarter like 2008Q1');
  }
  if (!Array.isArray(o.quarters) || o.quarters.length === 0) throw new PackError('shocks.quarters: expected a non-empty list');
  const path = o.quarters.map((q, t) => {
    const where = `quarters[${t}]`;
    const qo = obj(q, where);
    for (const k of Object.keys(qo)) if (!SHOCK_KEYS.includes(k)) throw new PackError(`${where}.${k}: unknown shock`);
    const sh = shock({ ...pack.baseShock, ...qo }, where, pack.zones.length);
    if (!(sh.cc > 0)) throw new PackError(`${where}.cc: expected a positive index`);
    return sh;
  });
  return { ...(o.start === undefined ? {} : { start: o.start as string }), path };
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
    params: p.params === undefined ? DEFAULT_PARAMS : parseParamOverrides(p.params, DEFAULT_PARAMS),
    baseShock: shock(sh, 'baseShock', n),
  };
  if (isObj(p.meta)) pack.meta = p.meta as unknown as Pack['meta'];
  return pack;
}
