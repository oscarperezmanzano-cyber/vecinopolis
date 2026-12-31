"""Count people, households and young people living with a parent, by province, from the microdata of the Spanish
Labour Force Survey (INE, EPA). Writes data/formation/es/{cells,origins,young}.csv, which scripts/form_rent_es.py reads.

Dry run by default: prints which quarters it would download. Use --apply to download and write.

Households are counted in two ways, with the same total up to the weights:
- `households`: by their reference person, as INE publishes them. Between 2020Q3 and 2021Q4, as the sample rotated, the
  survey began to name younger reference persons (65+: from 0.62 to 0.54 per person; 35-44: from 0.49 to 0.61), so the
  split by age breaks there;
- `shared`: spread in equal parts among the adults (16+) of the home, whoever is the reference person. No break.
The survey has no rents and no income; those come from other sources.

The bytes come from outside. The client is that of fetch_es.py (https, allowlisted host, no redirects, size cap). From
each ZIP a single member is read, by an exact name, with its own cap, and never extracted to disk. Every code is checked
against the record layout: a file that does not fit it raises EpaError instead of being counted wrong.
"""
from __future__ import annotations

import argparse
import io
import logging
import re
import sys
import zipfile
import zlib
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch_es import FetchError, fetch, write_atomic  # noqa: E402

LOG = logging.getLogger("epa_cells")
ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw" / "es" / "epa"
OUT = ROOT / "data" / "formation" / "es"
URL = "https://www.ine.es/ftp/microdatos/epa/datos_{quarter}t{yy:02d}.zip"
MAX_ZIP = 60 * 1024 * 1024
MAX_MEMBER = 200 * 1024 * 1024  # the largest quarter unpacks to 75 MB
MIN_PEOPLE = 60_000  # every quarter interviews over 100,000

FIRST, LAST = 2008, 2024  # rents by province run from 2011 to 2024; 2008-2010 only give where the foreign-born lived before

AGE_CODES = ("00", "05", "10", "16", "20", "25", "30", "35", "40", "45", "50", "55", "60", "65")
BANDS = {"16": "16-24", "20": "16-24", "25": "25-34", "30": "25-34", "35": "35-44", "40": "35-44", "45": "45-64",
         "50": "45-64", "55": "45-64", "60": "45-64", "65": "65+"}
YOUNG = ("20", "25", "30")  # ages 20-34, those of the published effects
PROVINCES = frozenset(f"{i:02d}" for i in range(1, 53))
EMPLOYED, UNEMPLOYED = ("03", "04"), ("05", "06")  # AOI: underemployed and other employed; first job and other unemployed
AOI_CODES = frozenset(f"{i:02d}" for i in range(3, 10))


class EpaError(Exception):
    """The only error type this module raises for a file that is not what it should be."""


def quarters(first: int, last: int) -> list[tuple[int, int]]:
    return [(y, q) for y in range(first, last + 1) for q in range(1, 5)]


def member_name(names: list[str], year: int, quarter: int) -> str:
    """The delimited file of that very quarter, whatever the letter case and the extension INE used that year."""
    pattern = re.compile(rf"(?:CSV/)?EPA_{year}T{quarter}\.(?:csv|tab)", re.IGNORECASE)
    hits = [n for n in names if pattern.fullmatch(n)]
    if len(hits) != 1:
        raise EpaError(f"{year}T{quarter}: expected one delimited file in the ZIP, found {hits!r}")
    return hits[0]


def read_member(data: bytes, year: int, quarter: int, limit: int = MAX_MEMBER) -> bytes:
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            with z.open(member_name(z.namelist(), year, quarter)) as f:
                out = f.read(limit + 1)
    except (zipfile.BadZipFile, zlib.error, NotImplementedError, RuntimeError, ValueError, OSError, EOFError) as e:
        raise EpaError(f"{year}T{quarter}: unreadable ZIP: {e}") from e
    if len(out) > limit:
        raise EpaError(f"{year}T{quarter}: the file unpacks to more than {limit} bytes")
    return out


def _codes(s: pd.Series, allowed: frozenset[str] | tuple[str, ...], name: str) -> pd.Series:
    bad = sorted(set(s.unique()) - set(allowed))
    if bad:
        raise EpaError(f"{name}: unknown codes {bad[:5]!r}")
    return s


def parse_quarter(raw: bytes, year: int, quarter: int) -> pd.DataFrame:
    """One row per person: province, age, born abroad, weight and the flags this estimate needs."""
    want = {"PROV", "NVIVI", "EDAD1", "EDAD5", "RELPP1", "NPADRE", "NMADRE", "REGNA1", "AOI", "FACTOREL"}
    try:
        df = pd.read_csv(io.BytesIO(raw), sep="\t", dtype=str, keep_default_na=False, encoding="latin-1",
                         usecols=lambda c: c in want)
    except (ValueError, pd.errors.ParserError, pd.errors.EmptyDataError) as e:
        raise EpaError(f"{year}T{quarter}: unreadable table: {e}") from e
    df = df.rename(columns={"EDAD5": "EDAD1"})
    missing = (want - {"EDAD5"}) - set(df.columns)
    if missing or df.columns.duplicated().any():
        raise EpaError(f"{year}T{quarter}: wrong columns, missing {sorted(missing)}")
    if len(df) < MIN_PEOPLE:
        raise EpaError(f"{year}T{quarter}: only {len(df)} people")
    df = df.apply(lambda s: s.str.strip())
    age = _codes(df["EDAD1"], AGE_CODES, "EDAD1")
    adult = age.isin(list(BANDS))
    _codes(df.loc[adult, "AOI"], AOI_CODES, "AOI")
    weight = pd.to_numeric(df["FACTOREL"], errors="coerce")
    if not np.isfinite(weight).all() or (weight < 0).any():
        raise EpaError(f"{year}T{quarter}: weights that are not positive numbers")
    rel = _codes(df["RELPP1"], tuple("123456789"), "RELPP1")
    out = pd.DataFrame({
        "year": year, "quarter": quarter,
        "zone": _codes(df["PROV"], PROVINCES, "PROV"),
        "home": df["NVIVI"],
        "age": age,
        "band": age.map(BANDS).fillna("0-15"),
        "abroad": (df["REGNA1"] != "").astype(int),
        "region": df["REGNA1"],
        "weight": weight,
        "head": (rel == "1").astype(int),
        "parent": ((df["NPADRE"] != "00") | (df["NMADRE"] != "00")).astype(int),
        "employed": df["AOI"].isin(EMPLOYED).astype(int),
        "unemployed": df["AOI"].isin(UNEMPLOYED).astype(int),
    })
    homes = out.groupby(["zone", "home"])
    if (homes["head"].transform("sum") != 1).any():
        raise EpaError(f"{year}T{quarter}: a home without exactly one reference person")
    out["shared"] = adult / adult.groupby([out["zone"], out["home"]]).transform("sum").clip(lower=1)
    return out


def count(people: pd.DataFrame) -> pd.DataFrame:
    """People, households, people living with a parent and jobs, by province, age band and place of birth."""
    p = people.assign(**{k: people[k] * people["weight"] for k in ("head", "shared", "parent", "employed", "unemployed")}, n=1)
    keys = ["year", "quarter", "zone", "band", "abroad"]
    out = p.groupby(keys, as_index=False)[["n", "weight", "head", "shared", "parent", "employed", "unemployed"]].sum()
    return out.rename(columns={"weight": "people", "head": "households", "parent": "with_parent"})


def young(people: pd.DataFrame) -> pd.DataFrame:
    """People aged 20-34 of the whole country, how many live with a parent and how many homes the others make up."""
    w, y = people["weight"], people["age"].isin(YOUNG)
    left = y & (people["parent"] == 0)
    return pd.DataFrame([{"year": people["year"].iloc[0], "quarter": people["quarter"].iloc[0], "people": w[y].sum(),
                          "with_parent": w[y & ~left].sum(), "left_home": w[left].sum(),
                          "homes_of_left": (w * people["shared"])[left].sum(), "households": (w * people["head"]).sum()}])


def origins(people: pd.DataFrame) -> pd.DataFrame:
    """People by region of birth abroad: where each origin lives, for the immigration instrument."""
    born = people[people["abroad"] == 1]
    return born.groupby(["year", "quarter", "zone", "region"], as_index=False)["weight"].sum().rename(columns={"weight": "people"})


def load(year: int, quarter: int, download: bool) -> bytes:
    path = RAW / f"datos_{quarter}t{year % 100:02d}.zip"
    if path.exists():
        return path.read_bytes()
    if not download:
        raise EpaError(f"{path.name} is not on disk: run with --apply")
    data = fetch(URL.format(quarter=quarter, yy=year % 100), limit=MAX_ZIP)
    write_atomic(path, data)
    return data


def run(apply: bool, first: int, last: int) -> int:
    todo = quarters(first, last)
    if not apply:
        have = sum((RAW / f"datos_{q}t{y % 100:02d}.zip").exists() for y, q in todo)
        LOG.info("[dry-run] %d quarters, %d on disk; would write %s", len(todo), have, OUT.relative_to(ROOT))
        return 0
    cells, born, youth = [], [], []
    for y, q in todo:
        people = parse_quarter(read_member(load(y, q, True), y, q), y, q)
        cells.append(count(people))
        born.append(origins(people))
        youth.append(young(people))
        LOG.info("%dT%d: %d people, %.2f M households", y, q, len(people), cells[-1]["households"].sum() / 1e6)
    for name, frames in (("cells.csv", cells), ("origins.csv", born), ("young.csv", youth)):
        table = pd.concat(frames, ignore_index=True)
        num = [c for c in table.columns if table[c].dtype.kind == "f"]
        table[num] = table[num].round(0).astype("int64")
        write_atomic(OUT / name, table.to_csv(index=False, lineterminator="\n").encode("utf-8"))
        LOG.info("%s: %d rows", name, len(table))
    return 0


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--apply", action="store_true", help="download and write (default: dry run)")
    ap.add_argument("--first", type=int, default=FIRST)
    ap.add_argument("--last", type=int, default=LAST)
    a = ap.parse_args()
    try:
        return run(a.apply, a.first, a.last)
    except (EpaError, FetchError) as e:
        LOG.error("%s", e)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
