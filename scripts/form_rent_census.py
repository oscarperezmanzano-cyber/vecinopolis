"""How many households kept by people over 35 are not formed when rents rise in Spain (engine parameter formRent).

Municipalities of over 20,000 people, change from 2011 to 2021. Outcome: households per person of each age group, from the
census samples (scripts/census_cells.py), for people born in Spain and placed where they lived in 2011. Rents: median of
the flats let, per square metre (SERPAVI). Instrument: the share of land that could be urban and was still free in 2000
(scripts/land_es.py), because the same demand raises rents more where little land is left.

Each group is measured in the units of formRent: how much the households of the whole country fall, in per cent, for every
1 % that rents rise. So the groups add up.

Dry run by default: prints the estimates. Use --apply to write data/formation/es/census_{panel,estimates}.csv.
The reading, with the rule fixed and published before seeing any result, is in docs/review/2027-01-01-formrent-mayores-35.md.
"""
from __future__ import annotations

import argparse
import logging
import sys
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch_es import write_atomic  # noqa: E402
from form_rent_es import Estimate, estimate  # noqa: E402

LOG = logging.getLogger("form_rent_census")
ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data" / "formation" / "es"
SERPAVI = ROOT / "data" / "raw" / "es" / "serpavi.xlsx"

GROUPS = ("20-34", "35-49", "50-64", "65+")
OVER_35 = ("35-49", "50-64")
MIN_LEASES = 100
CONTROLS = ("log_people", "abroad", "unemployment")
PUBLISHED_YOUNG = (0.011588, 0.08086, 0.150132)  # lowest, value, highest: data/formation/es/converted.csv, all through rents
MAX_HALF_WIDTH = 0.10
MADRID, BARCELONA = 28079, 8019
# Autonomous community of each province, by INE codes.
REGION = {p: r for r, ps in {
    1: (4, 11, 14, 18, 21, 23, 29, 41), 2: (22, 44, 50), 3: (33,), 4: (7,), 5: (35, 38), 6: (39,), 7: (5, 9, 24, 34, 37, 40, 42, 47, 49),
    8: (2, 13, 16, 19, 45), 9: (8, 17, 25, 43), 10: (3, 12, 46), 11: (6, 10), 12: (15, 27, 32, 36), 13: (28,), 14: (30,), 15: (31,),
    16: (1, 20, 48), 17: (26,), 18: (51,), 19: (52,)}.items() for p in ps}


@dataclass(frozen=True)
class Verdict:
    first_stage: bool
    control_65: bool
    young: bool
    precise: bool

    @property
    def holds(self) -> bool:
        return self.first_stage and self.control_65 and self.young and self.precise


def rates(cells: pd.DataFrame, year: int, basis: str, only_spain: bool) -> pd.DataFrame:
    """Households per person, by municipality (rows) and age group (columns)."""
    c = cells[(cells["year"] == year) & (cells["basis"] == basis) & (cells["town"] > 0) & cells["band"].isin(GROUPS)]
    if only_spain:
        c = c[c["spain"] == 1]
    t = c.groupby(["town", "band"])[["people", "homes"]].sum()
    return (t["homes"] / t["people"]).unstack("band")


def national_shares(cells: pd.DataFrame) -> pd.Series:
    """People of each group over all the households of the country in 2021: turns an effect per person into formRent."""
    c = cells[(cells["year"] == 2021) & (cells["basis"] == "now")]
    return c.groupby("band")["people"].sum().reindex(GROUPS) / c["homes"].sum()


def rents(raw: pd.DataFrame) -> pd.Series:
    """Change of the log median rent per square metre of flats, where both years have enough leases."""
    t = raw.set_index(raw["CUMUN"].astype(int)).apply(pd.to_numeric, errors="coerce")
    enough = (t["BI_ALVHEPCO_TVC_11"] >= MIN_LEASES) & (t["BI_ALVHEPCO_TVC_21"] >= MIN_LEASES)
    t = t[enough]
    return np.log(t["ALQM2_LV_M_VC_21"]) - np.log(t["ALQM2_LV_M_VC_11"])


def build(cells: pd.DataFrame, towns: pd.DataFrame, land: pd.DataFrame, rent: pd.Series, basis: str = "before",
          only_spain: bool = True) -> pd.DataFrame:
    change = rates(cells, 2021, basis, only_spain) - rates(cells, 2011, "now", only_spain)
    d = (change * national_shares(cells))[list(GROUPS)]
    d["35-64"] = d[list(OVER_35)].sum(axis=1, skipna=False)
    d["all"] = d[list(GROUPS)].sum(axis=1, skipna=False)
    t = towns.set_index("town")
    d = d.join(pd.DataFrame({"weight": t["people"], "log_people": np.log(t["people"]), "abroad": t["abroad"] / t["people"],
                             "unemployment": t["unemployed"] / t["active"]}), how="inner")
    d = d.join(land.set_index("town")["share_free"], how="inner").join(rent.rename("rent"), how="inner").dropna().reset_index(names="town")
    d["zone"] = d["town"] // 1000
    d["region"] = d["zone"].map(REGION)
    d["one"] = 1
    return d


def specifications(cells: pd.DataFrame, towns: pd.DataFrame, land: pd.DataFrame, rent: pd.Series) -> list[Estimate]:
    """Everything the rule lists, and nothing else."""
    main = build(cells, towns, land, rent)
    data = {
        "main": main,
        "where they live in 2021": build(cells, towns, land, rent, basis="now"),
        "without regions": main,
        "without Madrid and Barcelona": main[~main["town"].isin((MADRID, BARCELONA))],
        "everyone, born anywhere": build(cells, towns, land, rent, only_spain=False),
        "unweighted": main,
        "without instrument": main,
    }
    out = []
    for name, d in data.items():
        for g in (*GROUPS, "35-64", "all"):
            out.append(estimate(d, g, "rent", () if name == "without instrument" else ("share_free",), CONTROLS, name,
                                weighted=name != "unweighted", fixed=("one",) if name == "without regions" else ("region",)))
    return out


def verdict(table: list[Estimate]) -> Verdict:
    """The rule, with formRent as minus the coefficient."""
    e = {x.outcome: x for x in table if x.spec == "main"}
    old, young, mid = e["65+"], e["20-34"], e["35-64"]
    return Verdict(first_stage=mid.first_f >= 10, control_65=old.lo90 <= 0 <= old.hi90,
                   young=-young.hi90 <= PUBLISHED_YOUNG[2] and -young.lo90 >= PUBLISHED_YOUNG[0],
                   precise=(mid.hi90 - mid.lo90) / 2 <= MAX_HALF_WIDTH)


def load() -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame, pd.Series]:
    columns = ["CUMUN", *(f"{c}_{y}" for c in ("BI_ALVHEPCO_TVC", "ALQM2_LV_M_VC") for y in (11, 21))]
    return (pd.read_csv(DATA / "census_cells.csv"), pd.read_csv(DATA / "census_towns.csv"), pd.read_csv(DATA / "land.csv"),
            rents(pd.read_excel(SERPAVI, sheet_name="Municipios", usecols=columns)))


def run(apply: bool) -> int:
    cells, towns, land, rent = load()
    table = specifications(cells, towns, land, rent)
    for e in table:
        LOG.info("%-30s %-6s formRent %+.3f (%+.3f to %+.3f)  F %5.1f  %d towns", e.spec, e.outcome, -e.b, -e.hi90, -e.lo90, e.first_f, e.n)
    v = verdict(table)
    LOG.info("%s -> %s", v, "holds" if v.holds else "does not hold")
    if apply:
        main = build(cells, towns, land, rent)
        write_atomic(DATA / "census_panel.csv", main.drop(columns="one").round(6).to_csv(index=False, lineterminator="\n").encode("utf-8"))
        rows = pd.DataFrame([{"spec": e.spec, "group": e.outcome, "method": e.method, "formRent": -e.b, "se": e.se, "lo90": -e.hi90,
                              "hi90": -e.lo90, "first_f": e.first_f, "towns": e.n, "provinces": e.zones} for e in table])
        write_atomic(DATA / "census_estimates.csv", rows.round(4).to_csv(index=False, lineterminator="\n").encode("utf-8"))
    return 0


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--apply", action="store_true", help="write the tables (default: dry run)")
    return run(ap.parse_args().apply)


if __name__ == "__main__":
    raise SystemExit(main())
