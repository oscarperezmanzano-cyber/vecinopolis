"""F3 B4: backtest report. The reference fit against the data, by province, series and span of years.

Reads the series of the reference variant (data/fit/es/model_fit.csv, written by fit_es.py) and the observed targets
(data/backtest/es/), and measures three things:

- the error of every province in every series, for the whole period and for the bust (2008-2013), the recovery
  (2014-2019) and the last years (2020-2025). Each series is compared as the tolerance of the spec compares it:
  an index against its own start, except completions, which are dwellings;
- the same error for two rules that know nothing about housing: FLAT, the province stays as in its first period, and
  NATION, the province does what the observed country does. A model that loses to them adds nothing there. NATION
  looks at the data, so it is a hard rule to beat: it already knows the national cycle;
- whether the model tells provinces apart: the change of each province between two dates, model against data, for prices,
  rents, sales and people (households of the model against the population of the INE, which the fit never sees).

It also runs the engine to say what building more does to prices under several values of `anchorStock`, which is imposed
and not measured by these data (review of B3d), so that no price figure travels without its range.

Dry run by default: prints the summary and writes nothing. --apply writes data/backtest/es/report/errors.csv (one row
per province, series and span), provinces.csv (changes) and report.json (what the page web/backtest.html reads).
"""
from __future__ import annotations

import argparse
import json
import logging
import math
import sys
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
import fit_es as f  # noqa: E402

OUT = f.TARGETS / "report"
SPANS = {"all": ("2008", "2025"), "bust": ("2008", "2013"), "recovery": ("2014", "2019"), "last": ("2020", "2025")}
SERIES = ["price", "rent", "sales", "completions"]
ANCHOR_STOCK = [0.0, 1.15, 2.3, 4.0]
STALE = 1e-3  # most relative distance between the stored series and a fresh run of the same parameters
LOG = logging.getLogger("report_es")


# ---------- model and data side by side ----------

def _base(periods: pd.Series, how: str) -> np.ndarray:
    """Which periods of one zone are the base of its index: none for levels."""
    if how == "level":
        return np.zeros(len(periods), bool)
    year = periods.str[:4]
    return (year == year.iloc[0]).to_numpy() if how == "index_year" else np.arange(len(periods)) == 0


def _side(m: pd.Series, d: pd.Series, how: str) -> pd.DataFrame:
    """One zone and series: model and data on the periods both have, each divided by the mean of its base."""
    both = pd.concat([m, d], axis=1, keys=["model", "data"]).dropna().sort_index()
    both = both[both.data > 0]  # a data zero has no relative error
    if both.empty:
        return both.assign(base=[])
    base = _base(both.index.to_series(), how)
    if base.any():
        both = both / both[base].mean()
    return both.assign(base=base)


def pairs(model: pd.DataFrame, targets: dict[str, pd.DataFrame], stock: dict[str, float], let: dict[str, float]) -> pd.DataFrame:
    """(series, zone, period, model, data, base) for the 52 provinces and the country ("es"), aggregated as the
    tolerance does: prices weigh by stock, rents by let dwellings, sales and completions add up."""
    out = []
    for mser, tfile, tser, freq, how in f.PAIRS:
        name = f.NAMES[mser]
        m = model[model.series == mser][["zone", "period", "value"]]
        if freq == "year":
            m = f._yearly(m, "sum" if how == "level" else "mean")
        d = targets[tfile]
        d = d[d.series == tser][["zone", "period", "value"]].astype({"period": str})
        for z in sorted(set(m.zone) & set(d.zone)):
            s = _side(*(x[x.zone == z].set_index("period").value for x in (m, d)), how)
            out.append(s.rename_axis("period").reset_index().assign(series=name, zone=z))
        prov = d[d.zone != "es"]
        if name == "price":
            nat = f._national(m, stock), d[d.zone == "es"].set_index("period").value
        elif name == "rent":
            whole = prov.groupby("zone").period.transform("count") == prov.period.nunique()
            zones = set(prov[whole].zone) & set(m.zone)
            nat = tuple(f._national(x[x.zone.isin(zones)], let) for x in (m, prov))
        elif name == "sales":
            nat = m.groupby("period").value.sum(), d[d.zone == "es"].set_index("period").value
        else:
            nat = tuple(x.groupby("period").value.sum() for x in (m, prov))
        out.append(_side(*nat, how).rename_axis("period").reset_index().assign(series=name, zone="es"))
    return pd.concat(out, ignore_index=True)[["series", "zone", "period", "model", "data", "base"]]


# ---------- errors ----------

def errors(p: pd.DataFrame) -> pd.DataFrame:
    """Mean absolute and mean signed error per zone, series and span, with the same for the two naive rules."""
    nation = p[p.zone == "es"].set_index(["series", "period"]).data
    rows = []
    for (ser, zone), g in p.groupby(["series", "zone"], sort=True):
        g = g.sort_values("period")
        level = not g.base.any()
        if level:
            flat = np.full(len(g), g.data.iloc[0])
            nat = nation[ser].reindex(g.period).to_numpy()
            nat = nat / nat[0] * g.data.iloc[0]
            use = np.arange(len(g)) > 0  # the rules take their start from the first year, so nobody is judged on it
        else:
            flat = np.ones(len(g))
            nat = nation[ser].reindex(g.period).to_numpy()
            nat = nat / nat[g.base.to_numpy()].mean()
            use = ~g.base.to_numpy()
        year = g.period.str[:4]
        for span, (a, b) in SPANS.items():
            k = use & ((year >= a) & (year <= b)).to_numpy()
            if not k.any():
                continue
            e = {name: x[k] / g.data.to_numpy()[k] - 1 for name, x in (("model", g.model.to_numpy()), ("flat", flat), ("nation", nat))}
            rows.append({"series": ser, "zone": zone, "span": span, "n": int(k.sum()),
                         "mape": np.abs(e["model"]).mean(), "bias": e["model"].mean(),
                         "mape_flat": np.abs(e["flat"]).mean(),
                         "mape_nation": np.abs(e["nation"]).mean() if zone != "es" else math.nan})
    return pd.DataFrame(rows)


def changes(p: pd.DataFrame) -> pd.DataFrame:
    """Change of every province, model and data, in the bust and after it. Years are compared with years: one quarter
    of appraisals in a small province is noise."""
    rows = []
    for ser, spans in (("price", (("2008", "2013"), ("2013", "2025"))), ("rent", (("2011", "2024"),)),
                       ("sales", (("2008", "2013"), ("2013", "2025")))):
        g = p[(p.series == ser) & (p.zone != "es")]
        y = g.assign(year=g.period.str[:4]).groupby(["zone", "year"])[["model", "data"]].mean()
        for a, b in spans:
            t = (y.xs(b, level="year") / y.xs(a, level="year") - 1).dropna()
            rows += [{"series": ser, "from": a, "to": b, "zone": z, "model": r.model, "data": r.data} for z, r in t.iterrows()]
    return pd.DataFrame(rows)


def people(households: pd.DataFrame, population: pd.DataFrame) -> pd.DataFrame:
    """Growth of the households of the model against growth of the population of each province. The population is that of
    1 January, so it goes with the fourth quarter before."""
    h = households.pivot(index="period", columns="zone", values="value")
    d = population.pivot(index="period", columns="zone", values="value")
    rows = []
    for a, b in (("2009", "2014"), ("2014", "2021")):
        qa, qb = (f"{int(y) - 1}Q4" for y in (a, b))
        t = pd.DataFrame({"model": h.loc[qb] / h.loc[qa] - 1, "data": d.loc[b] / d.loc[a] - 1}).dropna()
        rows += [{"series": "people", "from": a, "to": b, "zone": z, "model": r.model, "data": r.data} for z, r in t.iterrows()]
    return pd.DataFrame(rows)


def price_follows_people(c: pd.DataFrame) -> dict[str, float]:
    """Correlation between provinces of the price change since 2013 with the growth of their population, in the data and
    in the model: the link the model would need to tell provinces apart."""
    price = c[(c.series == "price") & (c["from"] == "2013")].set_index("zone")
    pop = c[(c.series == "people") & (c["from"] == "2014")].set_index("zone").data
    return {k: float(price[k].reindex(pop.index).corr(pop)) for k in ("data", "model")}


def apart(c: pd.DataFrame) -> pd.DataFrame:
    """Does the model tell provinces apart: correlation (Pearson and by rank) and spread of the changes."""
    rows = []
    for (ser, a, b), g in c.groupby(["series", "from", "to"], sort=False):
        rows.append({"series": ser, "from": a, "to": b, "n": len(g), "r": g.model.corr(g.data),
                     "rank_r": g.model.rank().corr(g.data.rank()), "sd_model": g.model.std(), "sd_data": g.data.std()})
    return pd.DataFrame(rows)


# ---------- the engine ----------

def reference() -> dict:
    return json.loads((f.OUT / f.REFERENCE / "mode.json").read_text(encoding="utf-8"))


def engine(theta: dict[str, float]) -> tuple[f.Model, list[float]]:
    known = {t.name: t for t in f.THETA}
    return f.Model(1, free=[known[k] for k in theta]), list(theta.values())


def check_fresh(stored: pd.DataFrame, run: pd.DataFrame) -> float:
    """The stored series must be what the engine gives today with the stored parameters, or the report is about an
    engine that no longer exists."""
    key = ["series", "zone", "period"]
    both = stored.merge(run, on=key, how="outer", suffixes=("_a", "_b"), indicator=True)
    if not (both._merge == "both").all():
        raise ValueError("model_fit.csv and a fresh run do not cover the same series, zones and quarters: run fit_es.py --apply")
    gap = float((both.value_a - both.value_b).abs().div(both.value_b.abs().clip(lower=1.0)).max())
    if not gap <= STALE:
        raise ValueError(f"model_fit.csv is stale (a fresh run differs by up to {gap:.2%}): run fit_es.py --apply")
    return gap


def build_range(theta: dict[str, float]) -> list[dict]:
    """What 50 % more starts since 2008 does to the last price and rent, for each imposed stock elasticity."""
    out = []
    for a in ANCHOR_STOCK:
        m, x = engine({**theta, "anchorStock": a})
        out.append({"anchorStock": a, **f.build_more(m, x)})
    return out


# ---------- output ----------

def compact(p: pd.DataFrame) -> dict:
    """{zone: {series: {periods, model, data}}} for the page, rounded to what a chart can show."""
    out: dict[str, dict] = {}
    for (zone, ser), g in p.sort_values("period").groupby(["zone", "series"]):
        digits = 0 if ser == "completions" else 3
        out.setdefault(zone, {})[ser] = {"periods": g.period.tolist(), **{
            k: [round(float(v), digits) for v in g[k]] for k in ("model", "data")}}
    return out


def report(p: pd.DataFrame, e: pd.DataFrame, c: pd.DataFrame, mode: dict, build: list[dict], zones: list[dict]) -> dict:
    err: dict[str, dict] = {}
    for r in e.itertuples():
        err.setdefault(r.zone, {}).setdefault(r.series, {})[r.span] = {
            "mape": round(r.mape, 4), "bias": round(r.bias, 4), "flat": round(r.mape_flat, 4),
            "nation": None if math.isnan(r.mape_nation) else round(r.mape_nation, 4)}
    return {"variant": mode["variant"], "tolerance": mode["tolerance"],
            "names": {z["code"]: z["name"] for z in zones}, "ids": {z["code"]: z["id"] for z in zones},
            "zones": compact(p), "errors": err,
            "apart": [{k: (round(v, 3) if isinstance(v, float) else v) for k, v in r.items()} for r in apart(c).to_dict("records")],
            "price_follows_people": {k: round(v, 3) for k, v in price_follows_people(c).items()},
            "build": build}


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--apply", action="store_true", help="write data/backtest/es/report/ (default: print the summary only)")
    args = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

    mode = reference()
    m, x = engine(mode["theta"])
    model = pd.read_csv(f.OUT / "model_fit.csv", dtype={"zone": str, "period": str})
    LOG.info("stored series against a fresh run: largest gap %.1e", check_fresh(model, m.frame(x)))
    p = pairs(model, m.targets, m.stock, m.let)
    households = m.frame(x, fields="households,rent")
    population = pd.read_csv(f.TARGETS / "population.csv", dtype={"zone": str, "period": str})
    e, c = errors(p), pd.concat([changes(p), people(households[households.series == "households"], population)], ignore_index=True)
    build = build_range(mode["theta"])

    prov = e[e.zone != "es"]
    med = prov.groupby(["series", "span"])[["mape", "bias", "mape_flat", "mape_nation"]].median()
    med["beats_flat"] = prov.assign(w=prov.mape < prov.mape_flat).groupby(["series", "span"]).w.mean()
    med["beats_nation"] = prov.assign(w=prov.mape < prov.mape_nation).groupby(["series", "span"]).w.mean()
    LOG.info("country:\n%s", e[e.zone == "es"].drop(columns=["zone", "mape_nation"]).round(3).to_string(index=False))
    LOG.info("provinces, median:\n%s", med.round(3).to_string())
    LOG.info("changes between provinces:\n%s", apart(c).round(3).to_string(index=False))
    LOG.info("price since 2013 against population, correlation between provinces: %s", {k: round(v, 2) for k, v in price_follows_people(c).items()})
    LOG.info("50 %% more starts:\n%s", pd.DataFrame(build).to_string(index=False))
    if not args.apply:
        LOG.info("DRY RUN: nothing written")
        return 0
    OUT.mkdir(parents=True, exist_ok=True)
    e.round(4).to_csv(OUT / "errors.csv", index=False, lineterminator="\n")
    c.round(4).to_csv(OUT / "provinces.csv", index=False, lineterminator="\n")
    text = json.dumps(report(p, e, c, mode, build, m.pack["zones"]), ensure_ascii=False, allow_nan=False, separators=(",", ":"))
    (OUT / "report.json").write_text(text + "\n", encoding="utf-8", newline="\n")
    LOG.info("written: %s", OUT)
    return 0


if __name__ == "__main__":
    sys.exit(main())
