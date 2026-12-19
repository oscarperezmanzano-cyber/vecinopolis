"""F3 B3: fit the 2008 pack to the 2008-2025 targets (mode by weighted least squares) and compare structures.

The engine runs through the CLI (`src/cli.ts`): one run is the es-2008 pack through the 2008-2025 shock path with the
parameters and the credit path of a trial point. The residuals compare model and data in logs:

- price (appraisal), sales and rent: each against its own start, because the model's levels are not the data's
  (a dwelling price, not EUR/m2; only the purchases that change tenure, not every sale). The base of sales is the
  mean of their first year: one quarter carries seasonal noise;
- rent is compared as rent in force (SERPAVI is the median of the contracts in force, the engine gives new lets):
  the new rent enters the stock at the engine's own turnover rate;
- completions: in levels, because the pack is built to the observed building rate.

Each series weighs the same: its squared residuals are divided by its number of observations and by the variance
of the data it is fitted to (spec F3, B3).

A variant is the base set of free parameters plus pieces of structure: those of B3c (asymmetric prices, starts that look
at sales, rationed loans) and those of B3d (expected gains, foreclosures, an anchor to what income, rates and dwellings
per household support). Every variant is fitted from the same number of starting points and judged by its cost, by the
tolerance approved in the spec (section 3) and by what building more does to its price: a model can follow the past
closely and still be useless for a housing policy.

Dry run by default: one run per variant at its starting point, nothing written. --apply runs the optimiser and
writes data/fit/es/<variant>/ (mode.json, evals.jsonl, model_fit.csv), data/fit/es/comparison.csv and
data/fit/es/model_fit.csv, the series of the reference variant (REFERENCE).
"""
from __future__ import annotations

import argparse
import copy
import json
import logging
import math
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
PACK = ROOT / "packs" / "es-2008.json"
SHOCKS = ROOT / "packs" / "es-shocks-2008.json"
TARGETS = ROOT / "data" / "backtest" / "es"
OUT = ROOT / "data" / "fit" / "es"
TSX = ROOT / "node_modules" / "tsx" / "dist" / "cli.mjs"
RENT_TURNOVER = 1 / 20  # src/params.ts hR: share of the rental contracts that end each quarter
BASE_DSTI = 0.35  # src/params.ts dstiMax: the cap the credit path falls back to
FIELDS = "price,rent,transactions,completions"
LOG = logging.getLogger("fit_es")


@dataclass(frozen=True)
class Free:
    name: str
    x0: float
    lo: float
    hi: float
    group: str  # "params" (engine parameter) or "credit" (shapes the dsti path)
    why: str


THETA = [
    Free("dsti0", 0.55, 0.35, 0.70, "credit", "Payment cap in 2008Q1. 0.55 calibrates all 52 provinces (spec F3, B3a)."),
    Free("dstiYears", 4.0, 0.5, 10.0, "credit", "Years for the cap to fall linearly to its later value. Bank of Spain Circular 5/2012 (responsible lending) is the usual marker of the change."),
    Free("dstiEnd", 0.35, 0.25, 0.50, "credit", "Payment cap after the fall. 0.35 is the engine's default, which calibrates the 2024 pack."),
    Free("kappaP", 0.04, 0.005, 0.2, "params", "Response of prices to buyers' tightness, per quarter."),
    Free("kappaR", 0.06, 0.01, 0.3, "params", "Response of rents to tenants' tightness, per quarter."),
    Free("lambda", 0.3, 0.05, 0.9, "params", "Speed of adaptive price expectations."),
    Free("omega", 0.5, 0.0, 1.0, "params", "Weight of expected growth in the price step (momentum)."),
    Free("eps", 1.0, 0.3, 3.0, "params", "Supply elasticity, one value for Spain. Prior 0.3-3 (Saiz form, design spec 6.6)."),
    Free("thetaL", 60.0, 10.0, 200.0, "params", "Owners' sensitivity to the yield of each use of a dwelling."),
    Free("priceDown", 0.6, 0.0, 1.0, "params", "Share of each fall that reaches the price, 1 = symmetric. Sellers resist losses (Genesove and Mayer 2001)."),
    Free("startsTheta", 0.5, 0.0, 3.0, "params", "Elasticity of starts to the speed of sales, 0 = price only."),
    Free("loansDepth", 0.4, 0.0, 0.95, "credit", "Share of otherwise eligible buyers refused a loan at the worst of the crunch."),
    Free("loansTrough", 4.0, 0.5, 7.0, "credit", "Years from 2008Q1 to the worst of the crunch."),
    Free("loansBack", 5.0, 0.5, 12.0, "credit", "Years from the worst of the crunch back to normal lending."),
    Free("expGain", 0.1, 0.0, 1.0, "params", "Weight of the expected price change in the cost of owning that buyers compare."),
    Free("forcedShare", 0.5, 0.0, 1.0, "params", "Share of the foreclosures on main homes that end with the home empty and for sale."),
    Free("anchor", 0.06, 0.0, 0.3, "params", "Share of the gap to the supported price closed each quarter. Spain 1978-2002 (Banco de Espana WP 0307, table 3): 0.19 a year, 0.05 a quarter, with the rate in the equation; up to 0.49 and 0.15 without it."),
    Free("overvalued", 0.3, 0.0, 0.6, "params", "Log gap of the 2008 price over the supported level. Same paper: 8 % to 17 % in 2002, before the last five years of the boom."),
    Free("anchorStock", 2.3, 0.0, 5.0, "params", "Fall of the supported price per log point of dwellings per household. 2.3 from DiPasquale and Wheaton (1996, eq. 10.4); fixed there except in anchor-free and all."),
]

# Structure each variant adds to the base. What it leaves out stays at the engine's default, which switches it off.
B3C = ["priceDown", "startsTheta", "loansDepth", "loansTrough", "loansBack"]
ANCHOR = ["anchor", "overvalued"]
VARIANTS: dict[str, list[str]] = {
    "base": [],
    "b3c": B3C,
    "b3c-expect": B3C + ["expGain"],
    "b3c-forced": B3C + ["forcedShare"],
    "anchor": ANCHOR,
    "anchor-starts": ANCHOR + ["startsTheta"],
    "anchor-starts-loans": ANCHOR + B3C[1:],
    "anchor-free": ANCHOR + B3C[1:] + ["anchorStock"],
    "all": B3C + ["expGain", "forcedShare"] + ANCHOR + ["anchorStock"],
}
REFERENCE = "anchor-starts-loans"


def variant(name: str) -> list[Free]:
    """Free parameters of a variant: the base set plus its own."""
    off = set(VARIANTS["all"]) - set(VARIANTS[name])
    return [t for t in THETA if t.name not in off]


def starting_points(free: list[Free], n: int, seed: int = 2008) -> list[np.ndarray]:
    """The documented start and n - 1 random ones, the same on every run, away from the bounds. The draw covers every
    parameter, so two variants start from the same values of the parameters they share."""
    rng = np.random.default_rng(seed)
    table = rng.random((len(THETA), n - 1))  # a row per parameter: one added at the end leaves the others as they were
    draws = [{t.name: u for t, u in zip(THETA, col)} for col in table.T]
    return [np.array([t.x0 for t in free])] + [
        np.array([t.lo + (0.1 + 0.8 * u[t.name]) * (t.hi - t.lo) for t in free]) for u in draws]


# ---------- trial point -> engine inputs ----------

def split(x, free: list[Free] = THETA) -> tuple[dict, dict]:
    """Engine parameter overrides and credit-path settings of a trial point."""
    params, credit = {}, {}
    for t, v in zip(free, x):
        (params if t.group == "params" else credit)[t.name] = float(v)
    return params, credit


def dsti_path(n: int, dsti0: float, years: float, base: float = BASE_DSTI) -> list[float]:
    """Payment cap per quarter: dsti0 at the start, falling linearly to `base` over `years`, then flat."""
    if not years > 0:
        raise ValueError("dstiYears must be positive")
    span = 4 * years
    return [dsti0 + (base - dsti0) * min(1.0, t / span) for t in range(n)]


def loans_path(n: int, depth: float, trough: float, back: float) -> list[float]:
    """Share of eligible buyers who get the loan: 1 at the start, down to 1 - depth after `trough` years, then back
    to 1 in `back` years."""
    if not (trough > 0 and back > 0):
        raise ValueError("loansTrough and loansBack must be positive")
    return [1 - depth * max(0.0, min(t / (4 * trough), 1 - (t - 4 * trough) / (4 * back))) for t in range(n)]


def with_credit(shocks: dict, paths: dict[str, list[float]]) -> dict:
    """A copy of the shock file whose quarters carry the credit paths (dsti, loans)."""
    out = copy.deepcopy(shocks)
    for field, path in paths.items():
        for q, v in zip(out["quarters"], path):
            q[field] = round(v, 6)
    return out


def credit_paths(n: int, credit: dict) -> dict[str, list[float]]:
    paths = {"dsti": dsti_path(n, credit["dsti0"], credit["dstiYears"], credit["dstiEnd"])}
    if "loansDepth" in credit:
        paths["loans"] = loans_path(n, credit["loansDepth"], credit["loansTrough"], credit["loansBack"])
    return paths


# ---------- engine output -> tidy frame ----------

def _quarter(start: str, t: int) -> str:
    y, q = int(start[:4]), int(start[-1]) - 1 + t
    return f"{y + q // 4}Q{q % 4 + 1}"


def model_frame(out: dict, codes: dict[str, str]) -> pd.DataFrame:
    """CLI JSON to (series, zone code, quarter, value). The state after step t is quarter t (series[t + 1])."""
    start = out.get("start")
    if not start:
        raise ValueError("model output has no start quarter")
    rows = []
    for s in out["series"][1:]:
        period = _quarter(start, s["t"] - 1)
        for z in s["zones"]:
            if z["id"] not in codes:
                raise ValueError(f"model output has an unknown zone {z['id']!r}")
            for k, v in z.items():
                if k == "id":
                    continue
                if not isinstance(v, (int, float)) or isinstance(v, bool) or not math.isfinite(v):
                    raise ValueError(f"model output {k} of {z['id']} in {period} is {v!r}")  # JSON writes NaN as null
                rows.append((k, codes[z["id"]], period, float(v)))
    return pd.DataFrame(rows, columns=["series", "zone", "period", "value"])


def rent_in_force(m: pd.DataFrame, turnover: float = RENT_TURNOVER) -> pd.DataFrame:
    """Rent of new lets to rent in force: each quarter the share `turnover` of the contracts takes the new rent. The
    first quarter counts as in force, because the pack starts from the SERPAVI rent."""
    rent = m[m.series == "rent"].sort_values(["zone", "period"]).copy()
    rent["value"] = rent.groupby("zone")["value"].transform(lambda v: v.ewm(alpha=turnover, adjust=False).mean())
    return pd.concat([m[m.series != "rent"], rent], ignore_index=True)


# ---------- residuals ----------

# model series, target file, target series, how: "index" (log change from the first common period), "index_year"
# (from the mean of the first common year) or "level"
PAIRS = [
    ("price", "price_appraisal", "price_appraisal", "quarter", "index"),
    ("transactions", "sales", "sales", "quarter", "index_year"),
    ("rent", "rent_serpavi", "rent_serpavi", "year", "index"),
    ("completions", "completions", "completions", "year", "level"),
]
NAMES = {"price": "price", "transactions": "sales", "rent": "rent", "completions": "completions"}


def _yearly(m: pd.DataFrame, how: str) -> pd.DataFrame:
    """Quarterly model values to years: the mean (rents) or the sum (completions) of complete years only."""
    m = m.assign(year=m.period.str[:4])
    g = m.groupby(["zone", "year"])["value"]
    full = g.count() == 4
    agg = (g.mean() if how == "mean" else g.sum())[full]
    return agg.rename("value").reset_index().rename(columns={"year": "period"})


def residuals(model: pd.DataFrame, targets: dict[str, pd.DataFrame]) -> tuple[np.ndarray, dict]:
    """Weighted log residuals of every series, and per-series statistics."""
    parts, stats = [], {}
    for mser, tfile, tser, freq, how in PAIRS:
        m = model[model.series == mser][["zone", "period", "value"]]
        if freq == "year":
            m = _yearly(m, "sum" if how == "level" else "mean")
        d = targets[tfile]
        d = d[(d.series == tser) & d.zone.isin(set(m.zone))][["zone", "period", "value"]]
        both = m.merge(d.astype({"period": str}), on=["zone", "period"], suffixes=("_m", "_d"))
        # Data zeros carry no log information and are left out; a model zero (no building in a year) is kept as a
        # large residual with a floor of one unit, so the residual vector keeps its length.
        both = both[both.value_d > 0].sort_values(["zone", "period"])
        lm, ld = np.log(np.maximum(both.value_m.to_numpy(), 1.0)), np.log(both.value_d.to_numpy())
        if how != "level":
            zone, year = both.zone.to_numpy(), both.period.str[:4]
            first = (year == year.groupby(zone).transform("first")).to_numpy() if how == "index_year" else ~both.zone.duplicated().to_numpy()
            base_m, base_d = (pd.Series(np.where(first, v, np.nan)).groupby(zone).transform("mean").to_numpy() for v in (lm, ld))
            xm, xd = (lm - base_m)[~first], (ld - base_d)[~first]
            spread = xd
        else:
            xm, xd = lm, ld
            spread = ld - pd.Series(ld).groupby(both.zone.to_numpy()).transform("mean").to_numpy()
        r = xm - xd
        n = len(r)
        scale = float(np.std(spread)) if n > 1 and np.std(spread) > 0 else 1.0
        w = r / (scale * math.sqrt(max(n, 1)))
        name = NAMES[mser]
        stats[name] = {"n": n, "sse_log": float(r @ r), "rmse_log": float(math.sqrt(r @ r / n)) if n else math.nan,
                       "mape": float(np.mean(np.abs(np.exp(r) - 1))) if n else math.nan,
                       "scale": scale, "weighted_sse": float(w @ w)}
        parts.append(w)
    return np.concatenate(parts), stats


# ---------- tolerance (spec F3, section 3) ----------

def _national(m: pd.DataFrame, weights: dict[str, float]) -> pd.Series:
    """Weighted mean over the zones present in every period."""
    t = m.pivot(index="period", columns="zone", values="value").dropna(axis=1)
    w = np.array([weights[z] for z in t.columns])
    return (t * w).sum(axis=1) / w.sum()


def _mape(m: pd.Series, d: pd.Series, base: slice = slice(0, 1)) -> float:
    """Mean absolute error of two indices, each against the mean of its base periods, which are left out."""
    both = pd.concat([m, d], axis=1, keys=["m", "d"]).dropna().sort_index()
    idx = both / both.iloc[base].mean()
    rest = idx.drop(idx.index[base])
    return float((rest.m / rest.d - 1).abs().mean())


def _q(period: str) -> int:
    return 4 * int(period[:4]) + int(period[-1]) - 1


def tolerance(model: pd.DataFrame, targets: dict[str, pd.DataFrame], stock: dict[str, float], let: dict[str, float]) -> dict:
    """The approved tolerance, check by check. `stock` and `let` weigh the provinces in the national price and rent."""
    out: dict[str, dict] = {}

    def check(name: str, ok: bool, value, limit) -> None:
        if not isinstance(value, str):
            value = round(float(value), 4) if math.isfinite(value) else None  # NaN is not JSON; it never passes
        out[name] = {"ok": bool(ok) and value is not None, "model": value, "limit": limit}

    def pick(df: pd.DataFrame, ser: str) -> pd.DataFrame:
        return df[df.series == ser][["zone", "period", "value"]]

    def by_zone(m: pd.DataFrame, d: pd.DataFrame) -> pd.Series:
        zones = sorted(set(m.zone) & set(d.zone[d.groupby("zone").period.transform("count") > 1]))
        return pd.Series({z: _mape(*(x[x.zone == z].set_index("period").value for x in (m, d))) for z in zones})

    mp, dp = pick(model, "price"), pick(targets["price_appraisal"], "price_appraisal")
    lost = sorted(set(stock) - set(mp.zone))
    if lost:
        raise ValueError(f"model output lacks the zones {', '.join(lost)}")
    nat, dat = _national(mp, stock), dp[dp.zone == "es"].set_index("period").value.sort_index()
    check("price_mape", _mape(nat, dat) <= 0.10, _mape(nat, dat), "<= 0.10")
    until_2013 = [p for p in nat.index if p < "2014"]
    for name, mod, ref in (("price_peak", nat[until_2013].idxmax(), dat[until_2013].idxmax()),
                           ("price_trough", nat.idxmin(), dat.idxmin())):
        check(name, abs(_q(mod) - _q(ref)) <= 4, mod, f"{ref} +- 4 quarters")
    fall = nat["2013Q4"] / nat["2008Q1"] - 1
    check("price_fall_2008_2013", -0.45 <= fall <= -0.25, fall, "-0.45 to -0.25")
    zp = by_zone(mp, dp)
    check("price_province_median", zp.median() <= 0.15, zp.median(), "<= 0.15")
    check("price_province_worst", zp.max() <= 0.30, zp.max(), "<= 0.30")

    mr, dr = _yearly(pick(model, "rent"), "mean"), pick(targets["rent_serpavi"], "rent_serpavi")
    whole = dr.groupby("zone").period.transform("count") == dr.period.nunique()
    nr = _mape(_national(mr[mr.zone.isin(set(dr[whole].zone))], let), _national(dr[whole & dr.zone.isin(set(mr.zone))], let))
    check("rent_mape", nr <= 0.10, nr, "<= 0.10")
    zr = by_zone(mr, dr)
    check("rent_province_median", zr.median() <= 0.15, zr.median(), "<= 0.15")

    ms = pick(model, "transactions").groupby("period").value.sum()
    ds = pick(targets["sales"], "sales")
    ds = ds[ds.zone == "es"].set_index("period").value.sort_index()
    check("sales_mape", _mape(ms, ds, slice(0, 4)) <= 0.25, _mape(ms, ds, slice(0, 4)), "<= 0.25")

    def cycle(s: pd.Series) -> tuple[float, float]:
        y = s.groupby(s.index.str[:4]).mean()
        return y["2013"] / y["2008"] - 1, y["2025"] / y["2013"] - 1

    (down, up), (dd, du) = cycle(ms), cycle(ds)
    check("sales_cycle", down * dd > 0 and up * du > 0, f"{down:+.2f} to 2013, {up:+.2f} after", f"{dd:+.2f}, {du:+.2f}: same signs")
    return out


# ---------- running the engine ----------

class Model:
    """Runs the CLI for trial points, remembers what it ran, and logs every evaluation."""

    def __init__(self, workers: int = 8, log_path: Path | None = None, free: list[Free] = THETA):
        self.free = free
        self.pack = json.loads(PACK.read_text(encoding="utf-8"))
        self.codes = {z["id"]: z["code"] for z in self.pack["zones"]}
        self.shocks = json.loads(SHOCKS.read_text(encoding="utf-8"))
        self.targets = {f: pd.read_csv(TARGETS / f"{f}.csv", dtype={"zone": str, "period": str})
                        for f in {p[1] for p in PAIRS}}
        self.stock = {z["code"]: float(sum(z["D"].values())) for z in self.pack["zones"]}
        self.let = {z["code"]: float(z["D"]["rent"]) for z in self.pack["zones"]}
        self.workers = workers
        self.log_path = log_path
        self.cache: dict[tuple, tuple[np.ndarray, dict]] = {}
        self.size: int | None = None
        self.lock = threading.Lock()  # the jacobian evaluates in threads; the log and the cache are shared

    def frame(self, x, policy: dict | None = None, fields: str = FIELDS) -> pd.DataFrame:
        params, credit = split(x, self.free)
        paths = credit_paths(len(self.shocks["quarters"]), credit)
        with tempfile.TemporaryDirectory() as tmp:
            sh = Path(tmp) / "shocks.json"
            sh.write_text(json.dumps(with_credit(self.shocks, paths)), encoding="utf-8")
            cmd = ["node", str(TSX), "src/cli.ts", "--pack", str(PACK), "--shocks", str(sh),
                   "--params", json.dumps(params), "--fields", fields, "--json"]
            if policy:
                cmd += ["--policy", json.dumps(policy)]
            res = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, encoding="utf-8", timeout=600)
        if res.returncode != 0:
            raise RuntimeError(res.stderr.strip().splitlines()[-1] if res.stderr.strip() else f"exit {res.returncode}")
        return rent_in_force(model_frame(json.loads(res.stdout), self.codes))

    def evaluate(self, x) -> tuple[np.ndarray, dict]:
        key = tuple(round(float(v), 9) for v in x)
        if key in self.cache:
            return self.cache[key]
        t0 = time.time()
        for attempt in (1, 2):  # one retry: with eight engines at once a timeout or a memory error can be transient
            try:
                r, stats = residuals(self.frame(x), self.targets)
                if self.size is not None and len(r) != self.size:
                    raise RuntimeError(f"residual length {len(r)} != {self.size}")
                if not np.all(np.isfinite(r)):
                    raise RuntimeError("non-finite residuals")
                self.size = len(r)
                break
            except (RuntimeError, ValueError, KeyError, TypeError, subprocess.TimeoutExpired) as e:
                # A point where the engine fails (an invariant breaks) is a very bad fit, not a crash of the fit.
                LOG.warning("run failed (attempt %d) at %s: %s", attempt, dict(zip((t.name for t in self.free), key)), e)
                if self.size is None and attempt == 2:
                    raise
                r, stats = (np.full(self.size, 10.0) if self.size else np.array([])), {"failed": str(e)}
        with self.lock:
            if self.log_path:
                with open(self.log_path, "a", encoding="utf-8", newline="\n") as f:
                    f.write(json.dumps({"x": dict(zip((t.name for t in self.free), key)), "cost": float(r @ r) / 2,
                                        "seconds": round(time.time() - t0, 2), "stats": stats}) + "\n")
            self.cache[key] = (r, stats)
        return r, stats

    def fun(self, x) -> np.ndarray:
        return self.evaluate(x)[0]

    def jac(self, x) -> np.ndarray:
        """Forward differences, one engine run per parameter, in parallel. The step is 3 % of each range (the
        engine's calibration converges to a tolerance, so smaller steps would difference its noise)."""
        f0 = self.fun(x)
        pts = []
        for k, t in enumerate(self.free):
            h = 0.03 * (t.hi - t.lo)
            if x[k] + h > t.hi:
                h = -h
            xk = np.array(x, dtype=float)
            xk[k] += h
            pts.append((xk, h))
        with ThreadPoolExecutor(max_workers=self.workers) as pool:
            fs = list(pool.map(lambda p: self.fun(p[0]), pts))
        return np.column_stack([(fk - f0) / h for fk, (_, h) in zip(fs, pts)])


# ---------- optimiser helpers ----------

def near_bound(x, free: list[Free]) -> list[str]:
    """Free parameters within 1 % of their range from a bound: a sign of missing structure or a narrow range."""
    return [t.name for t, v in zip(free, x) if min(v - t.lo, t.hi - v) <= 0.01 * (t.hi - t.lo)]


def best_point(cache: dict) -> tuple:
    """The cheapest point evaluated (the optimiser can stop next to a cheaper probe of the jacobian)."""
    ok = {k: v for k, v in cache.items() if "failed" not in v[1]}
    return min(ok, key=lambda k: float(ok[k][0] @ ok[k][0]))


def build_more(model: Model, x, starts: float = 1.5) -> dict:
    """What multiplying the starts from 2008 does to the last price and rent of the country, as a share."""
    a, b = model.frame(x), model.frame(x, {"startsMultiplier": starts})

    def last(m: pd.DataFrame, ser: str, weights: dict) -> float:
        return float(_national(m[m.series == ser], weights).loc["2025Q4"])

    built = [m[m.series == "completions"].value.sum() for m in (a, b)]
    return {"starts": starts, "completions": round(float(built[1] / built[0] - 1), 4),
            **{f"{s}_2025Q4": round(last(b, s, w) / last(a, s, w) - 1, 4) for s, w in (("price", model.stock), ("rent", model.let))}}


# ---------- main ----------

def summary(stats: dict) -> str:
    return " | ".join(f"{k}: n={s['n']} rmse_log={s['rmse_log']:.3f} mape={s['mape']:.1%}" for k, s in stats.items())


def failed_checks(tol: dict) -> list[str]:
    return [k for k, c in tol.items() if not c["ok"]]


def fit(name: str, starts: int, max_evals: int, workers: int) -> dict:
    """Fits one variant from several starting points, writes its files and returns its mode."""
    from scipy.optimize import least_squares

    free = variant(name)
    out = OUT / name
    out.mkdir(parents=True, exist_ok=True)
    evals = out / "evals.jsonl"
    evals.unlink(missing_ok=True)
    model = Model(workers, evals, free)
    lo, hi = np.array([t.lo for t in free]), np.array([t.hi for t in free])
    t0 = time.time()
    ends = []
    for k, x0 in enumerate(starting_points(free, starts)):
        r0, _ = model.evaluate(x0)
        res = least_squares(model.fun, x0, jac=model.jac, bounds=(lo, hi), x_scale=hi - lo, max_nfev=max_evals,
                            method="trf")
        ends.append({"start": {t.name: round(float(v), 6) for t, v in zip(free, x0)}, "cost_start": float(r0 @ r0) / 2,
                     "cost_end": float(res.cost), "theta_end": {t.name: round(float(v), 6) for t, v in zip(free, res.x)},
                     "status": int(res.status), "message": res.message, "nfev": int(res.nfev)})
        LOG.info("%s start %d: cost %.4f -> %.4f (%s)", name, k, ends[-1]["cost_start"], ends[-1]["cost_end"], res.message)
    best = np.array(best_point(model.cache))
    r1, s1 = model.evaluate(best)
    frame = model.frame(best)
    frame.to_csv(out / "model_fit.csv", index=False, lineterminator="\n")
    tol = tolerance(frame, model.targets, model.stock, model.let)
    mode = {
        "variant": name,
        "theta": {t.name: round(float(v), 6) for t, v in zip(free, best)},
        "free": [{"name": t.name, "start": t.x0, "lo": t.lo, "hi": t.hi, "why": t.why} for t in free],
        "near_bound": near_bound(best, free),
        "cost_fit": float(r1 @ r1) / 2, "stats_fit": s1, "tolerance": tol, "build_more": build_more(model, best), "starts": ends,
        "runs": len(model.cache), "seconds": round(time.time() - t0),
    }
    (out / "mode.json").write_text(json.dumps(mode, indent=2, ensure_ascii=False, allow_nan=False) + "\n", encoding="utf-8", newline="\n")
    LOG.info("%s fit: cost %.4f | %s", name, mode["cost_fit"], summary(s1))
    LOG.info("%s theta %s; near a bound: %s; fails: %s", name, mode["theta"], mode["near_bound"] or "none", failed_checks(tol) or "none")
    return mode


def fit_all(names: list[str], starts: int, max_evals: int, workers: int) -> dict[str, dict]:
    """Fits the variants one after another; one that cannot run is logged and left out."""
    done = {}
    for name in names:
        try:
            done[name] = fit(name, starts, max_evals, workers)
        except (RuntimeError, ValueError, KeyError, TypeError, subprocess.TimeoutExpired) as e:
            LOG.error("%s could not be fitted: %s", name, e)
    return done


def comparison() -> pd.DataFrame:
    """One row per fitted variant, read from their mode.json."""
    rows = []
    for name in VARIANTS:
        f = OUT / name / "mode.json"
        if not f.exists():
            continue
        m = json.loads(f.read_text(encoding="utf-8"))
        if "build_more" not in m:
            LOG.warning("%s: fitted by an older version of this script, left out", name)
            continue
        rows.append({"variant": name, "parameters": len(m["theta"]), "cost": round(m["cost_fit"], 4),
                     **{f"rmse_{k}": round(s["rmse_log"], 4) for k, s in m["stats_fit"].items()},
                     "checks_passed": sum(c["ok"] for c in m["tolerance"].values()), "checks": len(m["tolerance"]), "price_if_building_50pct_more": m["build_more"]["price_2025Q4"],
                     "near_bound": " ".join(m["near_bound"])})
    return pd.DataFrame(rows)


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--apply", action="store_true", help="run the optimiser and write data/fit/es/ (default: one run per variant, nothing written)")
    ap.add_argument("--variant", choices=list(VARIANTS), action="append", help="variant to fit, repeatable (default: all of them)")
    ap.add_argument("--starts", type=int, default=3, help="starting points per variant")
    ap.add_argument("--max-evals", type=int, default=40, help="most optimiser iterations per start (each costs one run per parameter)")
    ap.add_argument("--workers", type=int, default=min(8, os.cpu_count() or 1))
    args = ap.parse_args()
    if args.starts < 1:
        ap.error("--starts must be at least 1")
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

    names = args.variant or list(VARIANTS)
    if not args.apply:
        LOG.info("DRY RUN: one run per variant at its starting point, nothing written")
        for name in names:
            model = Model(args.workers, free=variant(name))
            r, stats = model.evaluate([t.x0 for t in model.free])
            LOG.info("%s: cost %.4f | %s", name, float(r @ r) / 2, summary(stats))
        return 0
    done = fit_all(names, args.starts, args.max_evals, args.workers)
    table = comparison()
    if table.empty:
        return 1
    table.to_csv(OUT / "comparison.csv", index=False, lineterminator="\n")
    LOG.info("comparison:\n%s", table.to_string(index=False))
    series = OUT / REFERENCE / "model_fit.csv"
    if series.exists():
        shutil.copyfile(series, OUT / "model_fit.csv")
    else:
        LOG.warning("%s not fitted here: model_fit.csv left as it was", REFERENCE)
    return 0 if len(done) == len(names) else 1


if __name__ == "__main__":
    sys.exit(main())
