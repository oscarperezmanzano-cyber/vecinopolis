"""Which assumptions decide the Spain challenge, and which the data cannot pin down (spec F3, block B5).

1. Sobol indices, first order and total, of the challenge outputs over the uncertain parameters. Estimators of Saltelli
   et al. (2010) and Jansen (1999), as recommended in Saltelli et al. (2008), Global Sensitivity Analysis: The Primer.
2. Identification of the parameters of the 2008-2025 fit: at a bound, different from one start to another at the same cost,
   or with a wide local interval.

Run: .venv/Scripts/python.exe scripts/sensitivity_es.py [--apply] [--n 256] [--workers 10]
Needs packs/es.json and data/fit/es/ (build_es.py, fit_es.py). Dry run by default: it prints the plan."""
from __future__ import annotations

import argparse
import json
import logging
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.stats import qmc

sys.path.insert(0, str(Path(__file__).resolve().parent))
import fit_es as f  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
OUT = f.OUT / "sensitivity"
LOG = logging.getLogger("sensitivity")

# name: (low, high, why). Independent and uniform. Fitted parameters: half to twice the fitted value, inside the bounds of
# the fit; the rest, the range their source gives.
FITTED = ("kappaR", "kappaP", "lambda", "omega", "eps", "thetaL", "startsTheta", "anchor")
OTHER: dict[str, tuple[float, float, str]] = {
    "anchorStock": (0.0, 4.0, "Imposed at 2.3; the data do not identify it (B3d)."),
    "anchorRate": (2.0, 7.0, "Imposed at 4.5 (Banco de Espana WP 0307)."),
    "formRent": (0.0, 0.2, "0.08 for ages 20-34 in Spain (docs/review/2026-12-31-formrent-espana.md); older households are not measured."),
    "homelessRent": (0.5, 1.5, "Around 1."),
    "rhoYS": (0.3, 0.7, "Prior of the F3 spec."),
    "betaC": (2.0, 6.0, "Not fitted: households' sensitivity to cost."),
    "hR": (1 / 28, 1 / 14, "Contracts lasting 3.5 to 7 years."),
    "forSaleShare": (0.25, 0.75, "Not fitted: share of the empty homes that are for sale."),
    "reallocShare": (0.1, 0.4, "Not fitted: speed at which owners change use."),
    "ibiRate": (0.0015, 0.003, "Bills of Madrid and Barcelona over the prices of the pack: 0.18 and 0.22 %."),
    "vacancyReach": (0.05, 0.40, "Not measured: the law leaves out most owners (build_es.py, vacancy_surcharge_reach)."),
    "rate": (0.02, 0.045, "Mortgage rate of the whole run."),
    "pace": (0.5, 1.5, "Household growth over the 2022-2025 pace."),
}


def factors(theta: dict[str, float]) -> dict[str, tuple[float, float, str]]:
    bounds = {t.name: (t.lo, t.hi) for t in f.THETA}
    out = {}
    for k in FITTED:
        lo, hi = bounds[k]
        a, b = max(lo, theta[k] / 2), min(hi, theta[k] * 2)
        if b - a < 0.1 * (hi - lo):  # a value at or near a bound: at least a tenth of the range
            a, b = (a, min(hi, a + 0.1 * (hi - lo))) if a - lo < hi - b else (max(lo, b - 0.1 * (hi - lo)), b)
        out[k] = (a, b, "Fitted: half to twice its value.")
    return out | OTHER


def saltelli_sample(k: int, n: int, seed: int = 2026) -> np.ndarray:
    """n * (k + 2) points of the unit cube: the blocks A, B and, for each factor, A with that column of B."""
    ab = qmc.Sobol(2 * k, rng=seed).random(n)
    a, b = ab[:, :k], ab[:, k:]
    blocks = [a, b]
    for i in range(k):
        m = a.copy()
        m[:, i] = b[:, i]
        blocks.append(m)
    return np.concatenate(blocks)


def sobol_indices(y: np.ndarray, k: int, boot: int = 500, seed: int = 1) -> pd.DataFrame:
    """First order and total indices with 95 % bootstrap intervals. `y` follows saltelli_sample; a row of the design with a
    failed run (NaN) is dropped whole."""
    blocks = y.reshape(k + 2, -1)
    blocks = blocks[:, ~np.isnan(blocks).any(axis=0)]
    n = blocks.shape[1]
    if n < 8:
        raise ValueError("too few complete rows")

    def both(idx):
        a, b, mixed = blocks[0, idx], blocks[1, idx], blocks[2:, idx]
        var = np.concatenate([a, b]).var()
        if var == 0:
            return np.zeros(k), np.zeros(k)
        return (b * (mixed - a)).mean(axis=1) / var, ((a - mixed) ** 2).mean(axis=1) / (2 * var)

    centre = blocks[:2].mean()
    blocks = blocks - centre  # the first-order estimator loses precision when the mean is large against the spread
    s1, st = both(np.arange(n))
    rng = np.random.default_rng(seed)
    draws = [both(rng.integers(0, n, n)) for _ in range(boot)]
    lo, hi = (np.percentile([[d[0], d[1]] for d in draws], q, axis=0) for q in (2.5, 97.5))
    return pd.DataFrame({"first": s1, "first_lo": lo[0], "first_hi": hi[0], "total": st, "total_lo": lo[1], "total_hi": hi[1], "rows": n})


def run_engine(samples: list[dict], workers: int) -> tuple[pd.DataFrame, list[str]]:
    """Outputs of every sample (a row of NaN if the run failed) and the messages of the failures."""
    size = max(1, min(64, -(-len(samples) // workers)))
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "samples.json"
        path.write_text(json.dumps(samples), encoding="utf-8")

        def shard(a: int) -> str:
            r = subprocess.run(["node", "--import", "tsx", "scripts/sensitivity.ts", str(path), str(a), str(min(len(samples), a + size))],
                               cwd=ROOT, capture_output=True, text=True, encoding="utf-8", timeout=3600)
            if r.returncode:
                raise RuntimeError(r.stderr[-800:])
            return r.stdout

        rows, errors = {}, []
        starts = list(range(0, len(samples), size))
        with ThreadPoolExecutor(workers) as ex:
            for done, text in enumerate(ex.map(shard, starts), 1):
                for line in text.splitlines():
                    d = json.loads(line)
                    if "error" in d:
                        errors.append(f"{d['i']}: {d['error']}")
                    rows[d["i"]] = d.get("y", {})
                if done % 10 == 0:
                    LOG.info("%d of %d runs", min(len(samples), done * size), len(samples))
    if len(rows) != len(samples):
        raise RuntimeError(f"{len(samples) - len(rows)} samples without an answer")
    return pd.DataFrame([rows[i] for i in range(len(samples))]), errors


def building_wins(y: pd.DataFrame) -> float:
    """Share of the tests in which building more lowers the effort of the young further than the quota, surcharge and
    public housing do, with the same assumptions in both. The two ranges apart cannot tell."""
    d = (y["supply_effort"] - y["publicAction_effort"]).dropna()
    return round(float((d < 0).mean()), 3)


def half_widths(jac: np.ndarray, sigma2: float) -> np.ndarray:
    """95 % half-widths from a Jacobian of parameters scaled to their range, 1 at most: the whole range. A direction the
    residuals do not feel gives 1 to every parameter in it (a pseudo-inverse alone would call it exact)."""
    _, sing, v = np.linalg.svd(jac, full_matrices=False)
    flat = sing <= 1e-6 * sing.max()
    var = (v**2 * np.where(flat, 0, sigma2 / np.where(flat, 1, sing) ** 2)[:, None]).sum(axis=0)
    blind = (v[flat] ** 2).sum(axis=0) > 1e-6
    return np.where(blind, 1.0, np.minimum(1.0, 1.96 * np.sqrt(var)))


def local_interval(mode: dict, workers: int) -> dict[str, float]:
    """95 % half-width of each parameter from the curvature of the cost at the mode, as a share of its range. The residuals of
    a province are correlated over time, so it is a floor, not a confidence interval."""
    free = f.variant(mode["variant"])
    model = f.Model(workers, free=free)
    lo, hi = np.array([t.lo for t in free]), np.array([t.hi for t in free])
    u0 = (np.array([mode["theta"][t.name] for t in free]) - lo) / (hi - lo)
    step = np.where(u0 > 0.5, -0.02, 0.02)
    points = [u0] + [u0 + step * (np.arange(len(u0)) == i) for i in range(len(u0))]
    with ThreadPoolExecutor(workers) as ex:
        res = list(ex.map(lambda u: model.evaluate(list(lo + u * (hi - lo)))[0], points))
    jac = np.array([(r - res[0]) / s for r, s in zip(res[1:], step)]).T
    sigma2 = float(res[0] @ res[0]) / len(f.PAIRS)  # each series weighs as one observation set
    return {t.name: float(w) for t, w in zip(free, half_widths(jac, sigma2 / (len(res[0]) / len(f.PAIRS))))}


def identification(mode: dict, interval: dict[str, float], tol: float = 0.05) -> pd.DataFrame:
    """What the fit says about each parameter. `spread`: range of the values at which starts with a cost within `tol` of the
    best one ended, over the range allowed. Not identified: at a bound, spread above a quarter, or interval above a quarter."""
    best = min(s["cost_end"] for s in mode["starts"])
    good = [s["theta_end"] for s in mode["starts"] if s["cost_end"] <= (1 + tol) * best]
    rows = []
    for t in mode["free"]:
        vals = [g[t["name"]] for g in good]
        spread = (max(vals) - min(vals)) / (t["hi"] - t["lo"])
        bound = t["name"] in mode["near_bound"]
        why = [w for w, yes in (("at a bound", bound), ("starts disagree", spread > 0.25), ("flat cost", interval[t["name"]] > 0.25)) if yes]
        rows.append({"parameter": t["name"], "value": mode["theta"][t["name"]], "lo": t["lo"], "hi": t["hi"], "good_starts": len(good),
                     "spread": round(spread, 3), "half_width": round(interval[t["name"]], 3), "identified": not why, "why_not": "; ".join(why)})
    return pd.DataFrame(rows)


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--apply", action="store_true", help="run and write data/fit/es/sensitivity/ (default: print the plan)")
    ap.add_argument("--n", type=int, default=256, help="rows of the design, a power of two; runs = n x (factors + 2), each with five simulations")
    ap.add_argument("--workers", type=int, default=10)
    a = ap.parse_args()
    if a.n < 8 or a.n & (a.n - 1):
        ap.error("--n must be a power of two, 8 or more")
    mode = json.loads((f.OUT / f.REFERENCE / "mode.json").read_text(encoding="utf-8"))
    fac = factors(mode["theta"])
    k = len(fac)
    LOG.info("%d factors, %d parameter sets", k, a.n * (k + 2))
    if not a.apply:
        for name, (lo, hi, why) in fac.items():
            print(f"{name:14s} {lo:8.4g} {hi:8.4g}  {why}")
        LOG.info("DRY RUN: nothing written")
        return 0
    lo, hi = np.array([v[0] for v in fac.values()]), np.array([v[1] for v in fac.values()])
    x = lo + saltelli_sample(k, a.n) * (hi - lo)
    y, errors = run_engine([dict(zip(fac, map(float, row))) for row in x], a.workers)
    if len(errors) > 0.02 * len(x):
        LOG.error("%d of %d runs failed, for example %s", len(errors), len(x), errors[0])
        return 1
    OUT.mkdir(parents=True, exist_ok=True)
    parts = []
    for out in y.columns:
        t = sobol_indices(y[out].to_numpy(dtype=float), k)
        t.insert(0, "factor", list(fac))
        t.insert(0, "output", out)
        parts.append(t)
    indices = pd.concat(parts).round(4)
    indices.to_csv(OUT / "indices.csv", index=False, lineterminator="\n")
    free = y.iloc[: 2 * a.n]  # the A and B blocks are plain draws of the ranges
    spread = free.quantile([0.05, 0.25, 0.5, 0.75, 0.95]).T.round(4).rename_axis("output")
    spread.to_csv(OUT / "spread.csv", lineterminator="\n")
    ident = identification(mode, local_interval(mode, a.workers))
    ident.round(5).to_csv(OUT / "identification.csv", index=False, lineterminator="\n")
    meta = {"n": a.n, "runs": len(x), "failed": len(errors), "reference": f.REFERENCE,
            "factors": {n: {"lo": round(v[0], 5), "hi": round(v[1], 5), "why": v[2]} for n, v in fac.items()}}
    # What the technical sheet of the page reads (web/sheet.ts)
    page = meta | {"building_wins": building_wins(free), "indices": indices.to_dict("records"), "spread": {k: list(v.values()) for k, v in spread.to_dict("index").items()},
                   "identification": json.loads(ident.round(5).to_json(orient="records"))}
    (OUT / "report.json").write_text(json.dumps(page, indent=1) + "\n", encoding="utf-8", newline="\n")
    LOG.info("wrote %s; not identified: %s", OUT.relative_to(ROOT), ", ".join(ident[~ident.identified].parameter) or "none")
    return 0


if __name__ == "__main__":
    sys.exit(main())
