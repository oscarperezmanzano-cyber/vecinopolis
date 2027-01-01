"""Size of the households of each municipality, every year from 2015, from the Income Atlas of INE (ADRH, registers). Writes
data/formation/es/atlas.csv, which scripts/form_rent_census.py reads for its outside check.

Dry run by default. Use --apply to download the table (450 MB: it also brings every census section) and write. Only the
rows of whole municipalities are kept; any indicator, year or number that is not expected raises AtlasError.
"""
from __future__ import annotations

import argparse
import io
import logging
import re
import sys
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch_es import FetchError, fetch, write_atomic  # noqa: E402

LOG = logging.getLogger("atlas_towns")
ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw" / "es" / "atlas_municipalities.csv"
OUT = ROOT / "data" / "formation" / "es" / "atlas.csv"
URL = "https://www.ine.es/jaxiT3/files/t/csv_bdsc/30832.csv"  # the whole country, in spite of its place among the provinces
YEARS = range(2015, 2025)
MAX_TABLE = 700 * 1024 * 1024
MIN_TOWNS = 8_000  # there are 8,132
NAMES = {"Edad media de la población": "age", "Porcentaje de población menor de 18 años": "under18",
         "Porcentaje de población de 65 y más años": "over65", "Tamaño medio del hogar": "size",
         "Porcentaje de hogares unipersonales": "alone", "Porcentaje de población española": "spanish", "Población": "people"}
LIMITS = {"age": (15, 90), "under18": (0, 60), "over65": (0, 100), "size": (1, 10), "alone": (0, 100), "spanish": (0, 100), "people": (1, 5_000_000)}


WHOLE = re.compile(rb"^[0-9]{5} [^;\r\n]*;;;[^\r\n]*", re.MULTILINE)


class AtlasError(Exception):
    """The only error type this module raises for a table that is not what it should be."""


def whole_municipalities(data: bytes) -> bytes:
    """The header and the rows without district nor section."""
    return b"\n".join([data.split(b"\n", 1)[0].strip(), *WHOLE.findall(data)]) + b"\n"


def parse(data: bytes, where: str) -> pd.DataFrame:
    """One row per municipality and year."""
    try:
        t = pd.read_csv(io.BytesIO(data), sep=";", dtype=str, keep_default_na=False, encoding="utf-8-sig")
    except (UnicodeDecodeError, ValueError, pd.errors.ParserError) as e:
        raise AtlasError(f"{where}: unreadable table: {e}") from e
    if list(t.columns[:3]) != ["Municipios", "Distritos", "Secciones"] or list(t.columns[4:]) != ["Periodo", "Total"]:
        raise AtlasError(f"{where}: other columns: {list(t.columns)}")
    t = t[(t["Distritos"] == "") & (t["Secciones"] == "")]
    kind = t.iloc[:, 3].map(NAMES)
    if t.empty or kind.isna().any() or set(kind) != set(LIMITS):
        raise AtlasError(f"{where}: other figures: {sorted(t.iloc[:, 3].unique())[:10]}")
    t = t.assign(kind=kind)
    town, year = t["Municipios"].str.extract(r"^([0-9]{5}) ")[0], pd.to_numeric(t["Periodo"], errors="coerce")
    if town.isna().any() or not year.isin(YEARS).all():
        raise AtlasError(f"{where}: municipalities or years out of place")
    text = t["Total"].str.replace(".", "", regex=False).str.replace(",", ".", regex=False)
    value = pd.to_numeric(text, errors="coerce")
    if (value.isna() & ~t["Total"].isin(("", "."))).any():
        raise AtlasError(f"{where}: values that are not numbers")
    t = pd.DataFrame({"town": town.astype(int), "year": year.astype(int), "kind": t["kind"], "value": value}).dropna()
    for k, (lo, hi) in LIMITS.items():
        if not t.loc[t["kind"] == k, "value"].between(lo, hi).all():
            raise AtlasError(f"{where}: {k} out of range")
    if t.duplicated(["town", "year", "kind"]).any():
        raise AtlasError(f"{where}: the same figure twice")
    return t.pivot(index=["town", "year"], columns="kind", values="value").reset_index()


def run(apply: bool) -> int:
    if not apply:
        LOG.info("[dry-run] table %s on disk; would write %s", "is" if RAW.exists() else "is not", OUT.name)
        return 0
    data = RAW.read_bytes() if RAW.exists() else whole_municipalities(fetch(URL, limit=MAX_TABLE))
    out = parse(data, RAW.name).sort_values(["town", "year"])
    if out["town"].nunique() < MIN_TOWNS:
        raise AtlasError(f"only {out['town'].nunique()} municipalities")
    if not RAW.exists():
        write_atomic(RAW, data)
    out = out[out["town"].isin(pd.read_csv(OUT.parent / "land.csv")["town"])]  # the ones the check can use
    write_atomic(OUT, out[["town", "year", *NAMES.values()]].to_csv(index=False, lineterminator="\n").encode("utf-8"))
    LOG.info("%s: %d municipalities, %d rows", OUT.name, out["town"].nunique(), len(out))
    return 0


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--apply", action="store_true", help="download and write (default: dry run)")
    try:
        return run(ap.parse_args().apply)
    except (AtlasError, FetchError) as e:
        LOG.error("%s", e)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
