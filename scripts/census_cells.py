"""Count households by the age of the people who keep them, by municipality, from the 10 % samples of the Spanish censuses
of 2011 and 2021 (INE). Writes data/formation/es/census_{cells,towns}.csv, which scripts/form_rent_census.py reads.

Dry run by default. Use --apply to download (1.5 GB) and write.

Each household is worth 1, shared in equal parts by its adults (18+) who do not live with their own father or mother; if
there is none, by everyone in it. Whoever lives with a parent counts 0 at any age, so a son who stays does not change what
his parents count.

The bytes come from outside. Each ZIP must hold one exact text file of fixed-width rows; it is read in blocks, never
extracted to disk, and any row of another length or any code outside the record layout raises CensusError.
"""
from __future__ import annotations

import argparse
import io
import logging
import sys
import zipfile
import zlib
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch_es import FetchError, fetch, write_atomic  # noqa: E402

LOG = logging.getLogger("census_cells")
ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw" / "es" / "census"
OUT = ROOT / "data" / "formation" / "es"
BASE = "https://www.ine.es/ftp/microdatos/censopv/"
SPAIN = (108, 966)  # Spain and its former territories
NO_CODE = 990  # from here on, a size class instead of a municipality
BLOCK = 200_000
BANDS = ((20, 34, "20-34"), (35, 49, "35-49"), (50, 64, "50-64"), (65, 200, "65+"))


class CensusError(Exception):
    """The only error type this module raises for a file that is not what it should be."""


@dataclass(frozen=True)
class Layout:
    year: int
    path: str
    member: str
    length: int
    people: tuple[int, int]  # fewest and most people the sample can hold
    fields: dict[str, tuple[int, int]]  # first and last column, from 1, as in the record layout


CENSUS = {
    2011: Layout(2011, "cen11/Microdatos_personas_nacional.zip", "MicrodatosCP_NV_per_nacional_3VAR.txt", 280,
                 (3_500_000, 5_000_000),
                 {"province": (1, 2), "town": (3, 5), "home": (6, 15), "order": (16, 19), "units": (20, 22),
                  "decimals": (24, 33), "age": (40, 42), "born": (47, 49), "activity": (123, 123), "father": (186, 187),
                  "mother": (188, 189), "size": (197, 198)}),
    2021: Layout(2021, "cen21/CensoPersonas_2021.zip", "md_CensoPersonas_2021.txt", 224, (4_200_000, 5_500_000),
                 {"province": (1, 2), "town": (3, 5), "home": (6, 12), "order": (13, 14), "age": (21, 23),
                  "born": (28, 30), "province_before": (86, 87), "town_before": (88, 90), "activity": (101, 101),
                  "father": (130, 131), "mother": (132, 133), "size": (179, 179)}),
}


def number(block: np.ndarray, name: str) -> np.ndarray:
    """A column of digits as integers; -1 where it is blank."""
    digits = block.astype(np.int64) - 48
    blank = block == 32
    if not (((digits >= 0) & (digits <= 9)) | blank).all():
        raise CensusError(f"{name}: characters that are not digits")
    if (blank[:, 1:] & ~blank[:, :-1]).any():
        raise CensusError(f"{name}: numbers with blanks inside")
    value = np.zeros(len(block), dtype=np.int64)
    for i in range(block.shape[1]):
        value = np.where(blank[:, i], value, value * 10 + digits[:, i])
    return np.where(blank.all(axis=1), -1, value)


def read(stream, layout: Layout) -> pd.DataFrame:
    width = layout.length + 2
    parts: dict[str, list[np.ndarray]] = {k: [] for k in layout.fields}
    rows = 0
    while chunk := stream.read(width * BLOCK):
        if len(chunk) % width:
            raise CensusError(f"{layout.year}: rows of another length")
        block = np.frombuffer(chunk, dtype=np.uint8).reshape(-1, width)
        if not (block[:, -2] == 13).all() or not (block[:, -1] == 10).all():
            raise CensusError(f"{layout.year}: rows of another length")
        rows += len(block)
        if rows > layout.people[1]:
            raise CensusError(f"{layout.year}: more than {layout.people[1]} people")
        for k, (a, b) in layout.fields.items():
            parts[k].append(number(block[:, a - 1:b], f"{layout.year} {k}"))
    if rows < layout.people[0]:
        raise CensusError(f"{layout.year}: only {rows} people")
    return pd.DataFrame({k: np.concatenate(v) for k, v in parts.items()})


def homes_kept(home: pd.Series, adult: pd.Series, parent: pd.Series) -> pd.Series:
    """The part of a household each person keeps: they add up to 1 in every household."""
    keeps = (adult & ~parent).astype(float)
    total = keeps.groupby(home).transform("sum")
    members = keeps.groupby(home).transform("size")
    return pd.Series(np.where(total > 0, keeps / total.clip(lower=1), 1 / members), index=home.index)


def people(raw: pd.DataFrame, year: int) -> pd.DataFrame:
    if not raw["province"].between(1, 52).all() or (raw["town"] < 1).any() or (raw["home"] < 0).any():
        raise CensusError(f"{year}: people without province, municipality or household")
    if not raw["age"].between(0, 120).all() or (raw["born"] < 1).any() or not raw["activity"].between(-1, 7).all():
        raise CensusError(f"{year}: ages, countries or activities out of range")
    home = raw.groupby(["province", "town", "home"]).ngroup()
    size = home.map(home.value_counts())
    told = raw["size"] if year == 2011 else raw["size"].where(raw["size"] < 5, size.clip(lower=5))
    if (size != told).mean() > 0.001:
        raise CensusError(f"{year}: {100 * (size != told).mean():.2f} % of people in households of another size")
    weight = raw["units"] + raw["decimals"] / 1e10 if year == 2011 else pd.Series(10.0, index=raw.index)
    if not weight.between(0, 1000, inclusive="neither").all():
        raise CensusError(f"{year}: weights out of range")
    parent = (raw["father"] > 0) | (raw["mother"] > 0)
    band = pd.Series("other", index=raw.index)
    for lo, hi, name in BANDS:
        band[raw["age"].between(lo, hi)] = name
    out = pd.DataFrame({"now": code(raw["province"], raw["town"]), "band": band, "weight": weight,
                        "spain": raw["born"].isin(SPAIN).astype(int), "parent": parent.astype(int),
                        "homes": homes_kept(home, raw["age"] >= 18, parent), "age": raw["age"], "activity": raw["activity"]})
    if year == 2021:
        out["before"] = code(raw["province_before"], raw["town_before"])
    return out


def code(province: pd.Series, town: pd.Series) -> pd.Series:
    """Five digits, or 0 when the file only gives the size of the municipality, or it was abroad."""
    known = province.between(1, 52) & town.between(1, NO_CODE - 1)
    return (province * 1000 + town).where(known, 0)


def count(p: pd.DataFrame, where: str) -> pd.DataFrame:
    q = pd.DataFrame({"town": p[where], "band": p["band"], "spain": p["spain"], "n": 1, "people": p["weight"],
                      "homes": p["weight"] * p["homes"], "with_parent": p["weight"] * p["parent"]})
    return q.groupby(["town", "band", "spain"], as_index=False).sum()


def towns(p: pd.DataFrame) -> pd.DataFrame:
    """What the equation controls for, all of 2011."""
    w, working = p["weight"], p["age"].between(16, 64)
    active = working & p["activity"].isin((1, 2, 3))
    q = pd.DataFrame({"town": p["now"], "people": w, "abroad": w * (1 - p["spain"]), "active": w * active,
                      "unemployed": w * (active & (p["activity"] != 1))})
    return q.groupby("town", as_index=False).sum()


def load(layout: Layout, download: bool) -> pd.DataFrame:
    """The people of one census, from disk or from INE. What does not read well is not kept."""
    path = RAW / Path(layout.path).name
    if path.exists():
        return unpack(path, layout)
    if not download:
        raise CensusError(f"{path.name} is not on disk: run with --apply")
    data = fetch(BASE + layout.path, limit=1_500 * 1024 * 1024)
    out = unpack(io.BytesIO(data), layout)
    write_atomic(path, data)
    return out


def unpack(source: Path | io.BytesIO, layout: Layout) -> pd.DataFrame:
    try:
        with zipfile.ZipFile(source) as z:
            if z.getinfo(layout.member).compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED):
                raise CensusError(f"{layout.year}: a compression INE does not use")
            with z.open(layout.member) as f:
                return read(f, layout)
    except (KeyError, zipfile.BadZipFile, zlib.error, NotImplementedError, RuntimeError, ValueError, OSError, EOFError) as e:
        raise CensusError(f"{layout.year}: unreadable ZIP: {e}") from e


def run(apply: bool) -> int:
    if not apply:
        have = sum((RAW / Path(c.path).name).exists() for c in CENSUS.values())
        LOG.info("[dry-run] 2 censuses, %d on disk; would write census_cells.csv and census_towns.csv", have)
        return 0
    cells = []
    for year, layout in CENSUS.items():
        p = people(load(layout, True), year)
        LOG.info("%d: %d people, %.2f M households", year, len(p), (p["weight"] * p["homes"]).sum() / 1e6)
        cells.append(count(p, "now").assign(year=year, basis="now"))
        if year == 2021:
            cells.append(count(p, "before").assign(year=year, basis="before"))
        else:
            write_atomic(OUT / "census_towns.csv", towns(p).round(0).astype("int64").to_csv(index=False, lineterminator="\n").encode("utf-8"))
    table = pd.concat(cells, ignore_index=True)[["year", "basis", "town", "band", "spain", "n", "people", "homes", "with_parent"]]
    table[["people", "homes", "with_parent"]] = table[["people", "homes", "with_parent"]].round(1)
    write_atomic(OUT / "census_cells.csv", table.to_csv(index=False, lineterminator="\n").encode("utf-8"))
    LOG.info("census_cells.csv: %d rows", len(table))
    return 0


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--apply", action="store_true", help="download and write (default: dry run)")
    try:
        return run(ap.parse_args().apply)
    except (CensusError, FetchError) as e:
        LOG.error("%s", e)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
