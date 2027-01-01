"""Estimate for Spain how many households are not formed when rents rise (engine parameter formRent).

Panel of provinces and years. Outcome: households per person at a fixed age structure, from the microdata of the Labour
Force Survey (scripts/epa_cells.py), each household spread among its adults. Rents: quality-constant rental index of INE
(IPVA, tax data), 2011-2024. Province and year fixed effects, and two instruments, because rents also rise where more
people come to live:
- enclave: foreign-born people each province would hold if every origin had grown there as in the rest of Spain, from
  where it lived in 2008-2010;
- tourism: weight of tourist flats in the housing stock (2021, the first year published) times the national rent index.

The panel fails its own controls (people over 65 and rents of later years "respond" too), so formRent does not come from
it but from `converted`: the causal effects published for Spain, turned into households.

Dry run by default: prints the estimates. Use --apply to write data/formation/es/{panel,estimates,converted}.csv.
The reading, with the rule fixed before seeing the results, is in docs/review/2026-12-31-formrent-espana.md.
"""
from __future__ import annotations

import argparse
import logging
import math
import re
import sys
from dataclasses import asdict, dataclass
from pathlib import Path

import numpy as np
import pandas as pd
from scipy import stats

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_es import Geo, _tempus  # noqa: E402
from fetch_es import write_atomic  # noqa: E402

LOG = logging.getLogger("form_rent_es")
ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw" / "es"
DATA = ROOT / "data" / "formation" / "es"
SERPAVI = ROOT / "data" / "backtest" / "es" / "rent_serpavi.csv"

ADULTS = ("16-24", "25-34", "35-44", "45-64", "65+")
FIRST, LAST = 2011, 2024
BASE = (2008, 2009, 2010)  # where each origin lived before the rents we use


class PanelError(Exception):
    """Raised when a source does not have the shape this estimate expects."""


# Published effects for Spain. Chiocchio, Guner and Sanchez-Marcos (2026), "Priced Out of Parenthood", HCEO WP 2026-017:
# table 5 (ages 20-34 living with a parent, share per log point of the purchase price, instrumented, 2016-2022) and table
# B.6 (birth rates of ages 20-34 against total rent and purchase price with the same instrument and sample: their ratio
# says how much less rents move than prices).
COHAB, COHAB_SE, COHAB_YEARS = 0.096, 0.050, (2016, 2017, 2018, 2019, 2021, 2022)
PRICE_PER_RENT = 1.22 / 0.33
# Aparicio-Fenoll and Oppedisano (2012), IZA DP 6651: 210 EUR a month from January 2008 for tenants aged 22-29; average
# rent 626 EUR; 0.9 to 2.3 points more of those aged 22 living on their own, from 15.6 %.
SUBSIDY, SUBSIDY_RENT, SUBSIDY_BASE = 210, 626, 0.156
SUBSIDY_EFFECT = {"lowest": 0.009, "highest": 0.023}


# ---------- sources ----------

def yearly_by_place(doc: list[dict], pattern: str, geo: Geo) -> dict[str, dict[int, float]]:
    """Every year of the series whose name matches, keyed by province code ('es' for the country). Two series of one
    place must agree, as in build_es.unique_by_place."""
    rx, out = re.compile(pattern), {}
    for s in doc:
        name = s.get("Nombre", "")
        if not isinstance(name, str) or not rx.search(name):
            continue
        place = name.split(". ")[0]
        code = "es" if place == "Total Nacional" else geo.province(place)
        if code is None:
            continue
        values = {int(d["Anyo"]): float(d["Valor"]) for d in s.get("Data", []) if isinstance(d.get("Valor"), (int, float))}
        if code in out and out[code] != values:
            raise PanelError(f"two different series for {place!r}")
        out[code] = values
    return out


def long(table: dict[str, dict[int, float]], name: str) -> pd.DataFrame:
    return pd.DataFrame([(z, y, v) for z, ys in table.items() for y, v in ys.items()], columns=["zone", "year", name])


# ---------- panel ----------

def yearly(cells: pd.DataFrame) -> pd.DataFrame:
    """Mean of the quarters of each year."""
    cols = ["people", "households", "shared", "with_parent", "employed", "unemployed"]
    out = cells.groupby(["year", "zone", "band", "abroad"], as_index=False)[[*cols, "n"]].sum()
    quarters = cells.groupby("year")["quarter"].nunique()
    out[cols] = out[cols].div(out["year"].map(quarters), axis=0)
    return out


def standardised(y: pd.DataFrame, name: str, measure: str = "shared") -> pd.DataFrame:
    """Log of households per adult with the age structure of the whole country and period, so that an older or younger
    province does not count as one that forms more or fewer households."""
    a = y[y["band"].isin(ADULTS)].groupby(["zone", "year", "band"], as_index=False)[["people", measure]].sum()
    weight = a[a["year"] >= FIRST].groupby("band")["people"].sum()
    weight = weight / weight.sum()
    a["part"] = a[measure] / a["people"] * a["band"].map(weight)
    return a.groupby(["zone", "year"])["part"].sum().map(math.log).rename(name).reset_index()


# Europe goes as one origin: its codes change over the years (see REGIONS in epa_cells.py) and nothing finer is free of breaks.
EUROPE = ("100", "115", "125", "127", "128")


def enclave(origins: pd.DataFrame, people: pd.DataFrame) -> pd.DataFrame:
    """Foreign-born people predicted by where each origin lived in BASE and how it grew in the rest of Spain, per
    resident of BASE. Leaves the own province out of the growth, so local jobs do not drive it."""
    q = origins.groupby("year")["quarter"].nunique()
    o = origins.assign(region=origins["region"].where(~origins["region"].isin(EUROPE), "Europe"))
    o = o.groupby(["year", "zone", "region"], as_index=False)["people"].sum()
    o["people"] /= o["year"].map(q)
    base = o[o["year"].isin(BASE)].groupby(["zone", "region"])["people"].sum() / len(BASE)
    base = base.unstack("region", fill_value=0.0)
    residents = people[people["year"].isin(BASE)].groupby("zone")["people"].sum() / len(BASE)
    rows = []
    for year, t in o.groupby("year"):
        now = t.set_index(["zone", "region"])["people"].unstack("region", fill_value=0.0).reindex(index=base.index, columns=base.columns, fill_value=0.0)
        rest_now, rest_base = now.sum() - now, base.sum() - base
        growth = (rest_now / rest_base.where(rest_base > 0)).fillna(1.0)
        rows.append(((base * growth).sum(axis=1) / residents.reindex(base.index)).rename("enclave").reset_index().assign(year=year))
    return pd.concat(rows, ignore_index=True)


def build_panel(cells: pd.DataFrame, origins: pd.DataFrame, raw: Path = RAW, geo: Geo | None = None) -> pd.DataFrame:
    geo = geo or Geo()
    y = yearly(cells)
    natives = y[y["abroad"] == 0]
    p = y.groupby(["zone", "year"], as_index=False)["people"].sum()
    p = p.merge(standardised(y, "ln_all")).merge(standardised(natives, "ln_native")).merge(standardised(natives, "ln_native_ref", "households"))
    for band in ADULTS:
        b = natives[natives["band"] == band].set_index(["zone", "year"])
        key = band.replace("-", "_").replace("+", "p")
        extra = pd.DataFrame({f"head_{key}": b["shared"] / b["people"], f"home_{key}": b["with_parent"] / b["people"],
                              f"job_{key}": b["employed"] / b["people"], f"n_{key}": b["n"]}).reset_index()
        p = p.merge(extra, how="left")
    index = yearly_by_place(_tempus(raw, "rent_index_province"), r"\. Total\. Índice\. $", geo)
    nation = index.pop("es")
    p = p.merge(long(index, "ipva"), how="left")
    serpavi = pd.read_csv(SERPAVI, dtype={"zone": str}).rename(columns={"period": "year", "value": "serpavi"})
    p = p.merge(serpavi[["zone", "year", "serpavi"]], how="left")
    income = yearly_by_place(_tempus(raw, "hist_income_province"), r"\. Dato base\. Renta neta media por persona\. $", geo)
    income.pop("es", None)
    p = p.merge(long(income, "income"), how="left")
    tourist = yearly_by_place(_tempus(raw, "tourist_share"), r"[Pp]orcentaje", geo)
    tourist.pop("es", None)
    first = {z: ys[min(ys)] for z, ys in tourist.items() if ys}
    p["tourist"] = p["zone"].map(first)
    p["tourism"] = p["tourist"] / 100 * p["year"].map({k: math.log(v) for k, v in nation.items()})
    p = p.merge(enclave(origins, y), how="left")
    foreign = y[y["abroad"] == 1].groupby(["zone", "year"])["people"].sum()
    p["foreign"] = p.set_index(["zone", "year"]).index.map(foreign).to_numpy(dtype=float) / p["people"]
    for c in ("ipva", "serpavi", "income"):
        p[f"ln_{c}"] = np.log(p[c])
    p["weight"] = p["zone"].map(p.groupby("zone")["people"].mean())
    return p.sort_values(["zone", "year"], ignore_index=True)


# ---------- estimation ----------

@dataclass(frozen=True)
class Estimate:
    spec: str
    outcome: str
    rent: str
    method: str
    b: float
    se: float
    lo90: float
    hi90: float
    first_f: float
    n: int
    zones: int
    ar90: str = ""


def _residuals(m: np.ndarray, on: np.ndarray) -> np.ndarray:
    return m - on @ np.linalg.lstsq(on, m, rcond=None)[0]


def _cluster_wald(z: np.ndarray, y: np.ndarray, g: np.ndarray, k: int) -> float:
    """Cluster-robust Wald test, over the number of instruments, that y does not depend on z."""
    b = np.linalg.lstsq(z, y, rcond=None)[0]
    bread = np.linalg.inv(z.T @ z)
    v = _sandwich(z, y - z @ b, g, bread, k)
    return float(b @ np.linalg.solve(v, b) / len(b))


def spans(points: list[float], step: float = 0.01) -> str:
    """Stretches of a grid: the set can have gaps, and its two ends alone would hide them."""
    parts: list[list[float]] = []
    for p in points:
        if parts and p - parts[-1][1] < 1.5 * step:
            parts[-1][1] = p
        else:
            parts.append([p, p])
    return " | ".join(f"{a + 0:.2f}..{b + 0:.2f}" for a, b in parts) or "empty"


def _anderson_rubin(z: np.ndarray, y: np.ndarray, x: np.ndarray, g: np.ndarray, k: int) -> str:
    """90 % set of effects that the instruments do not reject, valid however weak they are. Same test as _cluster_wald on
    y - b0 x, with the sums of each province taken once."""
    groups = np.unique(g)
    n, m = len(y), len(groups)
    zy, zx = (np.stack([z[g == c].T @ v[g == c] for c in groups]) for v in (y, x))
    zz = np.stack([z[g == c].T @ z[g == c] for c in groups])
    bread = np.linalg.inv(zz.sum(axis=0))
    limit = stats.f.ppf(0.90, z.shape[1], m - 1)
    inside = []
    for b0 in np.arange(-300, 301) / 100:
        part = zy - b0 * zx
        b = bread @ part.sum(axis=0)
        s = part - zz @ b
        v = bread @ (s.T @ s) @ bread * m / (m - 1) * (n - 1) / (n - k)
        if b @ np.linalg.solve(v, b) / len(b) <= limit:
            inside.append(b0)
    return spans(inside)


def _sandwich(x: np.ndarray, u: np.ndarray, g: np.ndarray, bread: np.ndarray, k: int) -> np.ndarray:
    groups = np.unique(g)
    s = np.stack([x[g == c].T @ u[g == c] for c in groups])
    n, m = len(u), len(groups)
    return bread @ (s.T @ s) @ bread * m / (m - 1) * (n - 1) / (n - k)


def estimate(d: pd.DataFrame, outcome: str, rent: str, instruments: tuple[str, ...] = (), controls: tuple[str, ...] = (),
             spec: str = "", weighted: bool = True, fixed: tuple[str, ...] = ("zone", "year")) -> Estimate:
    """Least squares, or two stages with instruments, with fixed effects and errors grouped by province. The sign is kept
    as estimated: formRent is minus the coefficient of the log rent."""
    use = d.dropna(subset=[outcome, rent, *instruments, *controls])
    use = use[np.isfinite(use[outcome])]
    w = np.sqrt(use["weight"].to_numpy() if weighted else np.ones(len(use)))
    dummies = pd.concat([pd.get_dummies(use[f], drop_first=i > 0, dtype=float) for i, f in enumerate(fixed)], axis=1).to_numpy()
    on = np.column_stack([dummies, *[use[c].to_numpy(dtype=float) for c in controls]]) * w[:, None]
    k = np.linalg.matrix_rank(on) + 1
    y, x = (_residuals(use[c].to_numpy(dtype=float) * w, on) for c in (outcome, rent))
    g = use["zone"].to_numpy()
    f, hat, ar = math.nan, x, ""
    if instruments:
        z = _residuals(use[list(instruments)].to_numpy(dtype=float) * w[:, None], on)
        z = z / np.sqrt((z**2).mean(axis=0))
        hat = z @ np.linalg.lstsq(z, x, rcond=None)[0]
        f = _cluster_wald(z, x, g, k + len(instruments) - 1)
        ar = _anderson_rubin(z, y, x, g, k)
    b = float(hat @ y / (hat @ x))
    v = _sandwich(hat[:, None], y - b * x, g, np.array([[1 / (hat @ x)]]), k)
    se = math.sqrt(v[0, 0])
    t = stats.t.ppf(0.95, len(np.unique(g)) - 1)
    return Estimate(spec, outcome, rent, "IV " + "+".join(instruments) if instruments else "OLS", b, se, b - t * se, b + t * se, f, len(use), len(np.unique(g)), ar)


def differences(d: pd.DataFrame, columns: list[str], first: tuple[int, ...], last: tuple[int, ...]) -> pd.DataFrame:
    """Change of each province between the mean of two groups of years."""
    a = d[d["year"].isin(first)].groupby("zone")[columns].mean()
    b = d[d["year"].isin(last)].groupby("zone")[columns].mean()
    out = (b - a).reset_index()
    out["weight"] = out["zone"].map(d.groupby("zone")["weight"].first())
    out["one"] = 1
    return out


def converted(young: pd.DataFrame) -> pd.DataFrame:
    """Published effects as the fall of the number of households, in logs, per log point of rent. Who stays with a parent
    does not form a household; who leaves forms the share of one that people of that age who left have today. Only ages
    20-34 respond: what happens at other ages is not measured."""
    y = young[young["year"].isin(COHAB_YEARS)].drop(columns=["year", "quarter"]).mean()
    each = y["homes_of_left"] / y["left_home"]
    per_share = y["people"] * each / y["households"]
    t = stats.norm.ppf(0.95)
    rows = [(f"CEMFI 2026, {name}", b * per_share, (b - t * se) * per_share, (b + t * se) * per_share)
            for name, b, se in (("purchase price", COHAB, COHAB_SE), ("all through rents", COHAB * PRICE_PER_RENT, COHAB_SE * PRICE_PER_RENT))]
    fall = -math.log(1 - SUBSIDY / SUBSIDY_RENT)
    rows += [(f"Rental subsidy 2008, {name}", b / fall / SUBSIDY_BASE * y["homes_of_left"] / y["households"], math.nan, math.nan)
             for name, b in SUBSIDY_EFFECT.items()]
    return pd.DataFrame(rows, columns=["source", "elasticity", "lo90", "hi90"])


IV = ("enclave", "tourism")


def specifications(p: pd.DataFrame) -> list[Estimate]:
    d = p[p["year"].between(FIRST, LAST)].copy()
    d["lead2"] = d.groupby("zone")["ln_ipva"].shift(-2)
    d["lag1"] = d.groupby("zone")["ln_ipva"].shift(1)
    trends = {f"trend_{z}": (d["zone"] == z) * (d["year"] - (FIRST + LAST) / 2) for z in sorted(d["zone"].unique())}
    d = pd.concat([d, pd.DataFrame(trends)], axis=1)
    out = [
        estimate(d, "ln_native", "ln_ipva", spec="fixed effects"),
        estimate(d, "ln_native", "ln_ipva", IV, spec="MAIN"),
        estimate(d, "ln_native", "ln_ipva", ("enclave",), spec="one instrument"),
        estimate(d, "ln_native", "ln_ipva", ("tourism",), spec="one instrument"),
        estimate(d, "ln_native", "ln_ipva", IV, spec="unweighted", weighted=False),
        estimate(d, "ln_native", "ln_serpavi", IV, spec="median rent (SERPAVI)"),
        estimate(d, "ln_native", "lag1", IV, spec="rent of the year before"),
        estimate(d, "ln_native", "ln_ipva", IV, ("job_25_34", "job_35_44"), spec="with jobs of ages 25-44"),
        estimate(d, "ln_native", "ln_ipva", IV, ("ln_income",), spec="with income, 2015-2024"),
        estimate(d[d["year"] != 2020], "ln_native", "ln_ipva", IV, spec="without 2020"),
        estimate(d[~d["zone"].isin(["28", "08"])], "ln_native", "ln_ipva", IV, spec="without Madrid and Barcelona"),
        estimate(d, "ln_native", "ln_ipva", controls=tuple(trends), spec="a trend for each province"),
        estimate(d, "ln_native", "ln_ipva", IV, tuple(trends), spec="a trend for each province"),
        estimate(d, "ln_all", "ln_ipva", spec="everyone, fixed effects"),
        estimate(d, "ln_all", "ln_ipva", IV, spec="everyone"),
        estimate(d, "ln_native", "lead2", controls=("ln_ipva",), spec="PLACEBO rent two years later, given this year's"),
        estimate(d, "ln_native_ref", "ln_ipva", IV, spec="by reference person, all years (breaks in 2020-21)"),
        estimate(d[d["year"] <= 2019], "ln_native_ref", "ln_ipva", IV, spec="by reference person, 2011-2019"),
        estimate(d[d["year"] <= 2019], "ln_native", "ln_ipva", spec="fixed effects, 2011-2019"),
        estimate(d[d["year"] <= 2019], "ln_native", "ln_ipva", IV, spec="2011-2019"),
    ]
    for band in ADULTS:
        key = band.replace("-", "_").replace("+", "p")
        d[f"lnh_{key}"] = np.log(d[f"head_{key}"].where(d[f"head_{key}"] > 0))
        name = f"households of ages {band}" if band != "65+" else "PLACEBO households of ages 65+"
        out += [estimate(d, f"lnh_{key}", "ln_ipva", spec=name), estimate(d, f"lnh_{key}", "ln_ipva", IV, spec=name)]
    for key in ("16_24", "25_34", "35_44"):
        out += [estimate(d, f"home_{key}", "ln_ipva", spec=f"living with a parent, {key} (points)"),
                estimate(d, f"home_{key}", "ln_ipva", IV, spec=f"living with a parent, {key} (points)")]
    cols = ["ln_native", "ln_all", "ln_ipva", "enclave", "tourism"]
    for a, b in (((2011, 2012, 2013), (2022, 2023, 2024)), ((2014, 2015, 2016), (2022, 2023, 2024))):
        diff = differences(d, cols, a, b)
        label = f"long difference {a[0]}-{a[-1]} to {b[0]}-{b[-1]}"
        out += [estimate(diff, "ln_native", "ln_ipva", spec=label, fixed=("one",)),
                estimate(diff, "ln_native", "ln_ipva", IV, spec=label, fixed=("one",))]
    return out


def run(apply: bool) -> int:
    cells = pd.read_csv(DATA / "cells.csv", dtype={"zone": str})
    origins = pd.read_csv(DATA / "origins.csv", dtype={"zone": str, "region": str})
    panel = build_panel(cells, origins)
    table = pd.DataFrame([asdict(e) for e in specifications(panel)])
    LOG.info("%s", table.drop(columns=["rent"]).round(3).to_string(index=False))
    published = converted(pd.read_csv(DATA / "young.csv"))
    LOG.info("\n%s", published.round(3).to_string(index=False))
    if apply:
        for name, t in (("panel.csv", panel), ("estimates.csv", table), ("converted.csv", published)):
            write_atomic(DATA / name, t.round(6).to_csv(index=False, lineterminator="\n").encode("utf-8"))
            LOG.info("written %s", (DATA / name).relative_to(ROOT))
    return 0


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    logging.basicConfig(level=logging.INFO, format="%(message)s", stream=sys.stdout)
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--apply", action="store_true", help="write the panel and the estimates (default: dry run)")
    a = ap.parse_args()
    return run(a.apply)


if __name__ == "__main__":
    raise SystemExit(main())
