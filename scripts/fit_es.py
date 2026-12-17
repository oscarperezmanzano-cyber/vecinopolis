"""F3 B3: fit the free parameters of the 2008 pack to the 2008-2025 targets (mode by weighted least squares).

The engine runs through the CLI (`src/cli.ts`): one run is the es-2008 pack through the 2008-2025 shock path with the
parameters and the credit path of a trial point. The residuals compare model and data in logs:

- price (appraisal), sales and rent: each against its own start, because the model's levels are not the data's
  (a dwelling price, not EUR/m2; only the purchases that change tenure, not every sale);
- completions: in levels, because the pack is built to the observed building rate.

Each series weighs the same: its squared residuals are divided by its number of observations and by the variance
of the data it is fitted to (spec F3, B3).

Dry run by default: one run at the starting point and its fit, nothing written. --apply runs the optimiser and
writes data/fit/es/ (mode.json, evals.jsonl, model_fit.csv).
"""
from __future__ import annotations

import argparse
import copy
import json
import logging
import math
import os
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
]


# ---------- trial point -> engine inputs ----------

def split(x) -> tuple[dict, dict]:
    """Engine parameter overrides and credit-path settings of a trial point."""
    params, credit = {}, {}
    for t, v in zip(THETA, x):
        (params if t.group == "params" else credit)[t.name] = float(v)
    return params, credit


def dsti_path(n: int, dsti0: float, years: float, base: float = BASE_DSTI) -> list[float]:
    """Payment cap per quarter: dsti0 at the start, falling linearly to `base` over `years`, then flat."""
    if not years > 0:
        raise ValueError("dstiYears must be positive")
    span = 4 * years
    return [dsti0 + (base - dsti0) * min(1.0, t / span) for t in range(n)]


def with_credit(shocks: dict, path: list[float]) -> dict:
    """A copy of the shock file whose quarters carry the payment cap of `path`."""
    out = copy.deepcopy(shocks)
    for q, d in zip(out["quarters"], path):
        q["dsti"] = round(d, 6)
    return out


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


# ---------- residuals ----------

# model series, target file, target series, how: "index" (log change from the first common period) or "level"
PAIRS = [
    ("price", "price_appraisal", "price_appraisal", "quarter", "index"),
    ("transactions", "sales", "sales", "quarter", "index"),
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
        if how == "index":
            first = ~both.zone.duplicated().to_numpy()
            base_m = pd.Series(lm).groupby(both.zone.to_numpy()).transform("first").to_numpy()
            base_d = pd.Series(ld).groupby(both.zone.to_numpy()).transform("first").to_numpy()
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


# ---------- running the engine ----------

class Model:
    """Runs the CLI for trial points, remembers what it ran, and logs every evaluation."""

    def __init__(self, workers: int = 8, log_path: Path | None = None):
        self.pack = json.loads(PACK.read_text(encoding="utf-8"))
        self.codes = {z["id"]: z["code"] for z in self.pack["zones"]}
        self.shocks = json.loads(SHOCKS.read_text(encoding="utf-8"))
        self.targets = {f: pd.read_csv(TARGETS / f"{f}.csv", dtype={"zone": str, "period": str})
                        for f in {p[1] for p in PAIRS}}
        self.workers = workers
        self.log_path = log_path
        self.cache: dict[tuple, tuple[np.ndarray, dict]] = {}
        self.size: int | None = None
        self.lock = threading.Lock()  # the jacobian evaluates in threads; the log and the cache are shared

    def frame(self, x) -> pd.DataFrame:
        params, credit = split(x)
        path = dsti_path(len(self.shocks["quarters"]), credit["dsti0"], credit["dstiYears"], credit["dstiEnd"])
        with tempfile.TemporaryDirectory() as tmp:
            sh = Path(tmp) / "shocks.json"
            sh.write_text(json.dumps(with_credit(self.shocks, path)), encoding="utf-8")
            cmd = ["node", str(TSX), "src/cli.ts", "--pack", str(PACK), "--shocks", str(sh),
                   "--params", json.dumps(params), "--fields", FIELDS, "--json"]
            res = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, encoding="utf-8", timeout=600)
        if res.returncode != 0:
            raise RuntimeError(res.stderr.strip().splitlines()[-1] if res.stderr.strip() else f"exit {res.returncode}")
        return model_frame(json.loads(res.stdout), self.codes)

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
                LOG.warning("run failed (attempt %d) at %s: %s", attempt, dict(zip((t.name for t in THETA), key)), e)
                if self.size is None and attempt == 2:
                    raise
                r, stats = (np.full(self.size, 10.0) if self.size else np.array([])), {"failed": str(e)}
        with self.lock:
            if self.log_path:
                with open(self.log_path, "a", encoding="utf-8", newline="\n") as f:
                    f.write(json.dumps({"x": dict(zip((t.name for t in THETA), key)), "cost": float(r @ r) / 2,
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
        for k, t in enumerate(THETA):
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

def near_bound(x) -> list[str]:
    """Free parameters within 1 % of their range from a bound: a sign of missing structure or a narrow range."""
    return [t.name for t, v in zip(THETA, x) if min(v - t.lo, t.hi - v) <= 0.01 * (t.hi - t.lo)]


def best_point(cache: dict) -> tuple:
    """The cheapest point evaluated (the optimiser can stop next to a cheaper probe of the jacobian)."""
    ok = {k: v for k, v in cache.items() if "failed" not in v[1]}
    return min(ok, key=lambda k: float(ok[k][0] @ ok[k][0]))


# ---------- main ----------

def summary(stats: dict) -> str:
    return " | ".join(f"{k}: n={s['n']} rmse_log={s['rmse_log']:.3f} mape={s['mape']:.1%}" for k, s in stats.items())


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--apply", action="store_true", help="run the optimiser and write data/fit/es/ (default: one run, nothing written)")
    ap.add_argument("--max-evals", type=int, default=40, help="most optimiser iterations (each costs one run per parameter)")
    ap.add_argument("--workers", type=int, default=min(8, os.cpu_count() or 1))
    args = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

    x0 = np.array([t.x0 for t in THETA])
    if not args.apply:
        r, stats = Model(args.workers).evaluate(x0)
        LOG.info("DRY RUN: one run at the starting point, nothing written")
        LOG.info("cost %.4f | %s", float(r @ r) / 2, summary(stats))
        return 0

    from scipy.optimize import least_squares

    OUT.mkdir(parents=True, exist_ok=True)
    evals = OUT / "evals.jsonl"
    evals.unlink(missing_ok=True)
    model = Model(args.workers, evals)
    t0 = time.time()
    r0, s0 = model.evaluate(x0)
    lo, hi = np.array([t.lo for t in THETA]), np.array([t.hi for t in THETA])
    res = least_squares(model.fun, x0, jac=model.jac, bounds=(lo, hi), x_scale=hi - lo, max_nfev=args.max_evals,
                        method="trf")
    best = np.array(best_point(model.cache))
    r1, s1 = model.evaluate(best)
    model.frame(best).to_csv(OUT / "model_fit.csv", index=False, lineterminator="\n")
    mode = {
        "theta": {t.name: round(float(v), 6) for t, v in zip(THETA, best)},
        "free": [{"name": t.name, "start": t.x0, "lo": t.lo, "hi": t.hi, "why": t.why} for t in THETA],
        "near_bound": near_bound(best),
        "theta_optimiser": {t.name: round(float(v), 6) for t, v in zip(THETA, res.x)},
        "cost_start": float(r0 @ r0) / 2, "cost_fit": float(r1 @ r1) / 2,
        "stats_start": s0, "stats_fit": s1,
        "optimiser": {"method": "scipy least_squares trf", "status": int(res.status), "message": res.message,
                      "nfev": int(res.nfev), "njev": int(res.njev or 0), "runs": len(model.cache),
                      "seconds": round(time.time() - t0)},
    }
    (OUT / "mode.json").write_text(json.dumps(mode, indent=2, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")
    LOG.info("start: cost %.4f | %s", mode["cost_start"], summary(s0))
    LOG.info("fit:   cost %.4f | %s", mode["cost_fit"], summary(s1))
    LOG.info("theta %s; near a bound: %s", mode["theta"], mode["near_bound"] or "none")
    return 0


if __name__ == "__main__":
    sys.exit(main())
