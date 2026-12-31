"""Build the Spain pack (packs/es.json) from the open data downloaded into data/raw/es/.

Dry run by default: prints the zone table and the national checks. --apply writes packs/es.json.
Run scripts/fetch_es.py --apply first. Needs pandas, xlrd and openpyxl (scripts/requirements.txt).

Every number that does not come from a source is a named entry in ASSUMPTIONS. The pack carries them in its
meta block, with the sources, so anyone can see which part of the baseline is data and which is a guess.
"""
from __future__ import annotations

import argparse
import json
import logging
import math
import re
import sys
import unicodedata
from dataclasses import dataclass, field
from pathlib import Path

import pandas as pd

LOG = logging.getLogger("build_es")
ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw" / "es"
PROVINCES = ROOT / "data" / "catalog" / "es_provinces.json"
OUT = ROOT / "packs" / "es.json"
SHOCKS = ROOT / "packs" / "es-shocks-2008.json"  # built by build_history_es.py

AGE_BANDS = [(18, 34), (35, 49), (50, 64), (65, 200)]
RHO = 2.5  # slots per seasonal/room dwelling; must match DEFAULT_PARAMS.rho in src/params.ts

ASSUMPTIONS: dict[str, dict] = {
    "dwelling_m2": {"value": 90, "why": "Typical built area to turn appraised EUR/m2 into a dwelling price."},
    "new_contract_premium": {"value": 1.25, "why": "SERPAVI is the median of all declared contracts (the stock); a new contract costs more. To calibrate in F3 against new-contract series."},
    "rt_over_r": {"value": 0.42, "why": "Seasonal or room rent per slot as a share of a long-contract rent."},
    "temp_share_of_market_renters": {"value": 0.10, "why": "Share of market renters on seasonal or room contracts; no official series."},
    "rent_frictional_vacancy": {"value": 0.05, "why": "Long-rental dwellings between tenants, taken from the census empty stock."},
    "temp_occupancy": {"value": 0.88, "why": "Occupied share of seasonal/room slots."},
    "soc_occupancy": {"value": 0.98, "why": "Occupied share of below-market rental dwellings."},
    "nohh_share_of_youth": {"value": 0.25, "why": "People aged 18-34 living in someone else's home who would form a household if they could. To calibrate against CJE emancipation data."},
    "homeless_total": {"value": 28552, "why": "People using homeless services (INE, Encuesta a las personas sin hogar 2022), spread by households."},
    "persons_per_migrant_household": {"value": 2.5, "why": "Turns the net international migration of persons into households."},
    "quintile_income_ratios": {"value": [0.38, 0.66, 0.93, 1.23, 1.80], "why": "Mean income of each household quintile over the mean (S80/S20 about 4.7). Same in every region until microdata are used."},
    "income_age": {"value": [0.75, 1.1, 1.15, 0.8], "why": "Income of each age band of the reference person over the mean."},
    "head_age_share": {"value": [0.11, 0.27, 0.30, 0.32], "why": "Households by age of the reference person (18-34, 35-49, 50-64, 65+)."},
    "str_revenue_over_annual_rent": {"value": 1.4, "why": "Gross yearly revenue of a tourist flat over a yearly long-contract rent."},
    "km_per_distance_unit": {"value": 400, "why": "Distance unit of the migration cost."},
    "sea_crossing": {"value": 1.0, "why": "Extra migration cost to or from the islands, Ceuta and Melilla."},
    "eg_bounds": {"value": [0.0, 0.02], "why": "Clamp of the expected quarterly price growth taken from the last year of appraisals."},
    "min_vacancy_share": {"value": 0.01, "why": "Floor of the empty stock when rolling the census forward leaves too few empty dwellings."},
    "mortgage_rate": {"value": 0.03, "why": "Annual mortgage rate of the base scenario."},
    "completion_years": {"value": 4, "why": "Years of MIVAU completions (free plus protected) whose median sets each province's building rate: starts at t0 equal recent completions, so the pipeline is in steady state."},
    "property_tax_rate": {"value": 0.002, "why": "Property tax (IBI) bill over the market price; the surcharge on empty homes multiplies it. Average bills of 2024: 646 EUR in the city of Madrid and 640 in Barcelona (Catastro, quoted by the OCU), 0.18 % and 0.22 % of the prices of this pack. The legal rates (0.4-1.1 %) apply to the cadastral value, well below the market's. Range to test 0.0015-0.003."},
    "vacancy_surcharge_reach": {"value": 0.15, "why": "Empty homes that pay the surcharge at the rate of the lever, as a share of all; homes on a lower rate count in part. Law (TRLRHL art. 72.4 bis as of RDL 29/2026): the 150 % is for owners of four or more homes, empty for over three years without a justified cause; owners of fewer pay 50 % at most, and only in stressed areas. Arithmetic: 0.30 of the empty homes with such owners x 0.42 empty for over two years without a cause, plus 0.70 x 0.42 x 0.20 of the population in stressed areas x a third of the maximum = 0.15. Fotocasa Research 2022: 42 % of owners of an empty home have had it so for over two years without a cause, and those of three or more homes are 27 % of them (from 79, 17 and 4 % of owners with one, two and three or more homes, of whom 1, 10 and 23 % have an empty one). Basque survey EUV 2023: about 31 % of the empty homes unused for over two years. It assumes every town hall applies it and proves the home is empty: a maximum in that. No direct figure was found; range to test 0.05-0.40."},
    "upkeep_rate": {"value": 0.012, "why": "Maintenance, community fees and insurance of an owned home over its price, per year. With the property tax, 1.4 %."},
    "savings_years_profile": {"value": {"age": [0.3, 1.2, 2.5, 3.5], "q": [0.2, 0.5, 1, 1.6, 2.8]}, "why": "Median savings of each age band and income quintile, in years of income, before the scale below."},
    "savings_scale": {"value": 2.5, "why": "Scales savings_years_profile into the money a household can put down, family help included. Smallest value (steps of 0.5) with which the tenure calibration fits every province at income_savings_correlation; Malaga binds (own demand at 97% of what its households can pay) and Madrid, Gipuzkoa follow. Above the financial assets of the EFF (Banco de Espana), which is the point: Spanish first purchases lean on family money. F3 refits it against the 2008-2025 sales (spec F3, B3)."},
    "income_savings_correlation": {"value": 0.5, "why": "Within-cohort correlation of log income and log savings (engine rhoYS), centre of the 0.3-0.7 prior of the F3 spec; to read from the EFF microdata."},
    "supply_elasticity": {"value": "fitted", "why": "Price elasticity of starts, one value for every province, from the fit named in `behaviour`. No provincial estimate yet."},
    "behaviour": {"value": "anchor-starts-loans", "why": "Prices, rents, building and landlords respond as in this variant of the 2008-2025 fit (data/fit/es/), so what is played is what the backtest checks. Credit is not taken from it: the payment cap stays at the 35 % banks use and lending is not rationed."},
    "formation_rent_elasticity": {"value": 0.1, "why": "Households there would be fall 1 % when the rent of the young rises 10 % against their income (engine formRent). From the causal effect of housing costs on living with a parent at ages 20-34 across Spanish municipalities, 2016-2022 (Chiocchio, Guner and Sanchez-Marcos, HCEO WP 2026-017), turned into households with the EPA microdata (scripts/form_rent_es.py): 0.08, 90 % interval 0.01-0.15, rounded to 0.05. How older households respond is not measured; range to test 0-0.2."},
    "homelessness_rent_elasticity": {"value": 1, "why": "Households losing their home to the street rise 10 % when the rent of the young rises 10 % against their income (engine homelessRent). Same order as GAO-20-433 (US: 9 % more homelessness per 100 dollars of median rent)."},
    "household_pace": {"value": 16, "why": "Quarters averaged (2022-2025) to set how many households each province would gain per quarter at today's rents, for the whole run: a continuation, not a forecast. Rents change how many form (formation_rent_elasticity); nobody moves to another province because of a policy."},
}


def A(key: str):
    return ASSUMPTIONS[key]["value"]


class BuildError(Exception):
    """Raised when a source does not have the shape this builder expects."""


# ---------- names and numbers ----------

def norm_keys(name: str) -> list[str]:
    """Comparable keys of a place name: no accents, lowercase, cut at '(' or ',', split on '/'."""
    s = unicodedata.normalize("NFKD", str(name))
    s = "".join(ch for ch in s if not unicodedata.combining(ch)).lower()
    s = re.split(r"[(,]", s, maxsplit=1)[0]
    s = re.sub(r"^\d{2,5}\s+", "", s.strip())  # leading INE code, as in "04 Almeria"
    return [re.sub(r"\s+", " ", p).strip(" .") for p in s.split("/") if p.strip(" .")]


def es_number(text) -> float:
    """Spanish-formatted number ('26.623.708', '1.234,5') to float; blanks and '..' to NaN."""
    if text is None or (isinstance(text, float) and math.isnan(text)):
        return math.nan
    if isinstance(text, (int, float)):
        return float(text)
    s = str(text).strip()
    if not s or s in {"..", "-", "n.r", "n.d"}:
        return math.nan
    s = s.replace(".", "").replace(",", ".")
    try:
        return float(s)
    except ValueError:
        return math.nan


@dataclass(frozen=True)
class Province:
    code: str
    name: str
    ccaa: str
    lat: float
    lon: float
    insular: str | None
    keys: frozenset[str]


class Geo:
    def __init__(self, path: Path = PROVINCES):
        doc = json.loads(path.read_text(encoding="utf-8"))
        self.provinces = [
            Province(p["code"], p["name"], p["ccaa"], p["lat"], p["lon"], p.get("insular"),
                     frozenset(norm_keys(p["name"]) + p["aliases"]))
            for p in doc["provinces"]
        ]
        self.regions = {r["code"]: (r["name"], frozenset(norm_keys(r["name"]) + r["aliases"])) for r in doc["regions"]}
        if len(self.provinces) != 52:
            raise BuildError("expected 52 provinces")

    def province(self, name: str) -> str | None:
        keys = set(norm_keys(name))
        hits = {p.code for p in self.provinces if keys & p.keys}
        return hits.pop() if len(hits) == 1 else None

    def region(self, name: str) -> str | None:
        keys = set(norm_keys(name))
        hits = {c for c, (_, k) in self.regions.items() if keys & k}
        return hits.pop() if len(hits) == 1 else None


# ---------- sources ----------

def _tempus(raw: Path, key: str) -> list[dict]:
    doc = json.loads((raw / f"{key}.json").read_text(encoding="utf-8"))
    if type(doc) is not list:
        raise BuildError(f"{key}: not a Tempus table")
    return doc


def latest_value(series: dict) -> float:
    pts = [d for d in series.get("Data", []) if isinstance(d.get("Valor"), (int, float))]
    if not pts:
        return math.nan
    return float(max(pts, key=lambda d: (d.get("Fecha") or 0, d.get("Anyo") or 0))["Valor"])


def tempus_by_place(raw: Path, key: str, pattern: str, match, part: int = 0) -> dict[str, float]:
    """Latest value of the series whose name matches `pattern`, keyed by the place in name part `part`."""
    out: dict[str, float] = {}
    rx = re.compile(pattern)
    for s in _tempus(raw, key):
        name = s.get("Nombre", "")
        if not rx.search(name):
            continue
        code = match(name.split(". ")[part])
        if code and code not in out:
            out[code] = latest_value(s)
    return out


HOUSEHOLD_CROSSCHECK = 0.10  # ADRH households (population / mean size) against the ECP count, relative
INCOME_RATIO_BOUNDS = (0.5, 2.0)  # province over region net income per household; measured 0.86-1.15 in 2024


def unique_by_place(doc: list, pattern: str, match, key: str) -> dict[str, float]:
    """Like tempus_by_place, but two matching series of one place must agree: the ADRH summary repeats names
    (a province and its capital, a region and its only province), and taking whichever comes first is safe only
    while they carry the same value."""
    out: dict[str, float] = {}
    rx = re.compile(pattern)
    for s in doc:
        name = s.get("Nombre", "")
        if not isinstance(name, str) or not rx.search(name):
            continue
        code = match(name.split(". ")[0])
        if not code:
            continue
        v = latest_value(s)
        if code in out and not (out[code] == v or (math.isnan(out[code]) and math.isnan(v))):
            raise BuildError(f"{key}: two different values for {name.split('. ')[0]!r} ({out[code]} and {v})")
        out.setdefault(code, v)
    return out


def province_income_ratio(inc_p: dict, inc_r: dict, pop: dict, size: dict, households, provinces) -> dict[str, float]:
    """Net income per household of each province over its region's (ADRH). The province rows of the ADRH summary
    share their name with the capital's row: households rebuilt from its population must match the ECP count,
    or a city was read as the province."""
    out = {}
    for p in provinces:
        c = p.code
        vals = [inc_p.get(c), inc_r.get(p.ccaa), pop.get(c), size.get(c)]
        if any(v is None or not math.isfinite(v) or v <= 0 for v in vals):
            raise BuildError(f"ADRH: missing or invalid income/population for {p.name}")
        hh = households.get(c) if hasattr(households, "get") else None
        if hh is None or not math.isfinite(float(hh)) or float(hh) <= 0:
            raise BuildError(f"ADRH: no valid ECP household count for {p.name}")
        hh = float(hh)
        if abs(pop[c] / size[c] / hh - 1) > HOUSEHOLD_CROSSCHECK:
            raise BuildError(f"ADRH: {p.name} has {pop[c] / size[c]:.0f} households against {hh:.0f} in the ECP: "
                             "a city row was probably read as the province")
        ratio = inc_p[c] / inc_r[p.ccaa]
        lo, hi = INCOME_RATIO_BOUNDS
        if not (math.isfinite(ratio) and lo <= ratio <= hi):
            raise BuildError(f"ADRH: {p.name} income is {ratio:.3g} times its region's, outside {lo}-{hi}")
        out[c] = ratio
    return out


def _census_frame(raw: Path, key: str) -> pd.DataFrame:
    df = pd.read_csv(raw / f"{key}.csv", sep=";", dtype=str, encoding="utf-8-sig")
    df["value"] = df.iloc[:, -1].map(es_number)
    return df


def _province_rows(df: pd.DataFrame, col: str, geo: Geo) -> pd.Series:
    """Province code of each row whose place column is a province (code prefix agrees with the name)."""
    def code(v):
        if not isinstance(v, str) or not re.match(r"^\d{2} ", v):
            return None
        c = geo.province(v)
        return c if c == v[:2] else None
    return df[col].map(code)


def load_census(raw: Path, geo: Geo) -> pd.DataFrame:
    use = _census_frame(raw, "census_use_intensity")
    use = use[use.iloc[:, 3].isna()].copy()  # province totals, not municipalities
    use["code"] = _province_rows(use, use.columns[2], geo)
    cat = use.columns[4]
    pick = {"total": "Viviendas totales", "vacant": "Viviendas vacías", "sporadic": "Viviendas de uso esporádico"}
    out = pd.DataFrame({k: use[use[cat] == v].dropna(subset=["code"]).set_index("code")["value"] for k, v in pick.items()})

    typ = _census_frame(raw, "census_dwelling_type")
    typ = typ[typ.iloc[:, 2].str.startswith("Total", na=False)].copy()
    typ["code"] = _province_rows(typ, typ.columns[1], geo)
    typ = typ.dropna(subset=["code"])
    for k, v in {"main": "Vivienda principal", "nonmain": "Vivienda no principal"}.items():
        out[k] = typ[typ.iloc[:, 0] == v].set_index("code")["value"]

    ten = _census_frame(raw, "census_tenure")
    ten = ten[ten.iloc[:, 2].str.startswith("Total", na=False)].copy()
    ten["code"] = _province_rows(ten, ten.columns[0], geo)
    ten = ten.dropna(subset=["code"])
    for k, v in {"own": "En propiedad", "rent": "En alquiler", "other": "Otro régimen de tenencia"}.items():
        out[k] = ten[ten.iloc[:, 1] == v].set_index("code")["value"]
    out = out.sort_index()
    if len(out) != 52 or out.isna().any().any():
        raise BuildError(f"census: incomplete province table ({len(out)} rows, {int(out.isna().sum().sum())} gaps)")
    return out


def load_appraisals(raw: Path, geo: Geo) -> pd.DataFrame:
    """Latest appraised EUR/m2 per province and the value four quarters earlier (MIVAU, last sheet)."""
    sheets = pd.read_excel(raw / "valor_tasado.xls", header=None, sheet_name=None, engine="xlrd")
    frame = sheets[list(sheets)[-1]].iloc[:, 1:].reset_index(drop=True)  # last sheet: the four latest years
    frame.columns = range(frame.shape[1])
    names = frame.iloc[:, 0]
    top = next((i for i, n in names.items() if isinstance(n, str) and n.strip().upper() == "TOTAL NACIONAL"), None)
    if top is None or top == 0:
        raise BuildError("valor tasado: TOTAL NACIONAL row not found")
    quarter_cols = [j for j in frame.columns[1:] if re.match(r"^\s*[1-4]\D", str(frame.iloc[top - 1, j]))]
    if len(quarter_cols) < 5:
        raise BuildError("valor tasado: fewer than five quarter columns")
    rows = {}
    for i, n in names.items():
        if not isinstance(n, str):
            continue
        code = geo.province(n)
        if code and code not in rows:
            vals = [v for v in (es_number(frame.iloc[i, j]) for j in quarter_cols) if not math.isnan(v)]
            if len(vals) >= 5:
                rows[code] = {"eur_m2": vals[-1], "eur_m2_year_before": vals[-5]}
    out = pd.DataFrame.from_dict(rows, orient="index").sort_index()
    if len(out) != 52:
        raise BuildError(f"valor tasado: {len(out)} provinces matched, expected 52")
    return out


def completions_from_frame(frame: pd.DataFrame, geo: Geo, years: int) -> dict[str, float]:
    """Median of the last `years` yearly values per province of a MIVAU table (regions and totals are skipped).
    The header is the row above TOTAL NACIONAL; 'ND' (not provided) and blanks are skipped, not read as zero."""
    frame = frame.reset_index(drop=True)
    frame.columns = range(frame.shape[1])
    names = frame.iloc[:, 1] if frame.shape[1] > 1 else pd.Series(dtype=object)
    top = next((i for i, n in names.items() if isinstance(n, str) and n.strip().upper() == "TOTAL NACIONAL"), None)
    if top is None or top == 0:
        raise BuildError("completions: TOTAL NACIONAL row not found")
    head = frame.iloc[top - 1]
    year_cols = [j for j in frame.columns[2:]
                 if isinstance(head[j], (int, float)) and not isinstance(head[j], bool) and 1990 < head[j] < 2100]
    if len(year_cols) < years:
        raise BuildError(f"completions: {len(year_cols)} year columns, expected at least {years}")
    if len({head[j] for j in year_cols}) != len(year_cols):
        raise BuildError("completions: a year appears twice in the header")
    cols = sorted(year_cols, key=lambda j: head[j])[-years:]  # the latest years by value, not by position
    out: dict[str, float] = {}
    for i, n in names.items():
        if i <= top or not isinstance(n, str):
            continue
        code = geo.province(n)
        if code is None or code in out:
            continue
        vals = [v for v in (es_number(frame.iloc[i, j]) for j in cols) if math.isfinite(v) and v >= 0]
        if len(vals) * 2 < years:
            raise BuildError(f"completions: {n.strip()} has {len(vals)} of {years} years")
        if len(vals) < years:
            LOG.warning("completions: %s has %d of %d years; median of those", n.strip(), len(vals), years)
        out[code] = float(pd.Series(vals).median())
    return out


def load_completions(raw: Path, geo: Geo) -> pd.Series:
    """Dwellings completed per year by province: free market (end-of-works certificates) plus protected (final
    qualifications), median of the last years (MIVAU)."""
    total = None
    for key in ("completions_free", "completions_protected"):
        frame = pd.read_excel(raw / f"{key}.xls", header=None, engine="xlrd")
        s = pd.Series(completions_from_frame(frame, geo, A("completion_years")))
        if len(s) != 52:
            raise BuildError(f"{key}: {len(s)} provinces matched, expected 52")
        total = s if total is None else total + s
    return total.sort_index()


def load_serpavi(raw: Path, year: int = 24) -> pd.DataFrame:
    import openpyxl
    wb = openpyxl.load_workbook(raw / "serpavi.xlsx", read_only=True)
    try:
        rows = list(wb["Provincias"].iter_rows(values_only=True))
    finally:
        wb.close()
    head = list(rows[0])
    col = {h: i for i, h in enumerate(head)}
    need = [f"BI_ALVHEPCO_TVC_{year}", f"BI_ALVHEPCO_TVU_{year}", f"ALQTBID12_M_VC_{year}", f"ALQTBID12_M_VU_{year}"]
    if "CPRO" not in col or any(n not in col for n in need):
        raise BuildError("SERPAVI: expected columns not found")
    out = {}
    for r in rows[1:]:
        code = r[col["CPRO"]]
        if not isinstance(code, str) or not re.fullmatch(r"\d{2}", code):
            continue
        nc, nu, mc, mu = (r[col[n]] for n in need)
        parts = [(n, m) for n, m in ((nc, mc), (nu, mu)) if isinstance(n, (int, float)) and isinstance(m, (int, float)) and n > 0]
        if parts:
            out[code] = sum(n * m for n, m in parts) / sum(n for n, _ in parts)
    return pd.Series(out, name="rent").sort_index()


def youth_per_household(raw: Path, geo: Geo, households: pd.Series) -> dict[str, float]:
    """Residents aged 18-34 per household, by region (ECP by single age is regional only)."""
    young: dict[str, float] = {}
    for s in _tempus(raw, "population_age"):
        parts = s.get("Nombre", "").split(". ")
        if len(parts) < 3 or parts[0] != "Total":
            continue
        m = re.match(r"(\d+) años?$", parts[1])
        if not m or not 18 <= int(m.group(1)) <= 34:
            continue
        code = geo.region(parts[2])
        if code:
            young[code] = young.get(code, 0.0) + latest_value(s)
    hh_region: dict[str, float] = {}
    for p in geo.provinces:
        hh_region[p.ccaa] = hh_region.get(p.ccaa, 0.0) + households[p.code]
    if set(young) != set(hh_region):
        raise BuildError(f"population: regions missing {sorted(set(hh_region) - set(young))}")
    return {c: young[c] / hh_region[c] for c in hh_region}


def ecv_profiles(raw: Path) -> dict:
    """Tenure spread over age bands and income quintiles (national ECV, latest year)."""
    tenure_names = {"own": ["Propiedad", "Cesión"], "rent": ["Alquiler a precio de mercado"], "soc": ["Alquiler inferior al precio de mercado"]}
    ages = ["De 16 a 29 años", "De 30 a 44 años", "De 45 a 64 años", "65 y más años"]
    by_age = {}
    series = {s["Nombre"]: latest_value(s) for s in _tempus(raw, "ecv_tenure_age")}
    for t, names in tenure_names.items():
        by_age[t] = [A("head_age_share")[i] * sum(series[f"Ambos sexos. {a}. Total Nacional. {n}. Hogar. "] for n in names) / 100
                     for i, a in enumerate(ages)]
    deciles = ["Primer", "Segundo", "Tercer", "Cuarto", "Quinto", "Sexto", "Septimo", "Octavo", "Noveno", "Décimo"]
    series = {s["Nombre"]: latest_value(s) for s in _tempus(raw, "ecv_tenure_decile")}
    by_q = {}
    for t, names in tenure_names.items():
        if t == "own":
            names = ["Propiedad"]  # the decile table has no 'Cesión' row of its own
        d = [sum(series[f"Total Nacional. {n}. {x} decil. Total. Base 2013. Personas. "] for n in names) for x in deciles]
        by_q[t] = [round((d[2 * i] + d[2 * i + 1]) / 100, 4) for i in range(5)]
    return {t: {"age": [round(x, 4) for x in by_age[t]], "q": by_q[t]} for t in tenure_names}


# ---------- assembly ----------

def slug(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", norm_keys(name.split("/")[0])[0]).strip("-")


def haversine_km(a: Province, b: Province) -> float:
    la1, lo1, la2, lo2 = map(math.radians, (a.lat, a.lon, b.lat, b.lon))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 2 * 6371 * math.asin(math.sqrt(h))


def distance_matrix(provs: list[Province]) -> list[list[float]]:
    unit, sea = A("km_per_distance_unit"), A("sea_crossing")
    return [[0.0 if a is b else round(haversine_km(a, b) / unit + (sea if a.insular != b.insular else 0.0), 3)
             for b in provs] for a in provs]


LATEST_VINTAGE = "Stock and tenure: Census 2021 rolled forward to the latest household count (ECP). Rents: SERPAVI 2024 (declared contracts) times a new-contract premium. Prices: MIVAU appraisals, latest quarter. Income: ECV by region, scaled to each province by the ADRH net income per household. Rental split: ECV, latest year, by region. Building rate: MIVAU completions (free and protected), median of the last years."


@dataclass
class PackInputs:
    """Everything the assembly reads, so another vintage (the 2008 pack of the F3 backtest) reuses it unchanged."""
    census: pd.DataFrame  # by province: total, main, nonmain, vacant, own, rent, other (dwellings or households)
    households: pd.Series
    tourist: pd.Series
    appraisal: pd.DataFrame  # by province: eur_m2 and eur_m2_year_before
    rents: pd.Series  # median long-contract rent in force, EUR/month, before the new-contract premium
    completions: pd.Series  # dwellings completed per year
    income: dict  # mean net income per household per year, by region
    income_ratio: dict  # province over region income
    market: dict  # households renting at market price, by region (any unit)
    below: dict  # households renting below market price, by region (same unit)
    youth: dict  # residents aged 18-34 per household, by region
    net_abroad: float  # net migration with abroad, persons per year
    mortgage_rate: float
    mortgage_years: float | None = None  # credit shock `years`; None keeps the engine's parameter
    pipeline: dict | None = None  # province code -> dwellings finishing per quarter at the start; None = steady state
    pack_id: str = "es"
    pack_name: str = "España (provincias)"
    vintage: str = LATEST_VINTAGE
    extra_assumptions: dict = field(default_factory=dict)
    pace: dict | None = None  # natural: growth per quarter; arrivals: province code -> net households per quarter
    behaviour: dict = field(default_factory=dict)  # fitted engine parameters


FITTED_PARAMS = ("kappaR", "kappaP", "lambda", "omega", "eps", "thetaL", "startsTheta", "anchor")


def household_pace(shocks: dict, codes: list[str], quarters: int) -> dict:
    """Mean of the last quarters of the 2008-2025 path: growth of the households already there and net arrivals by province."""
    last = shocks["quarters"][-quarters:]
    if quarters < 1 or len(last) < quarters or any(len(q["arrivals"]) != len(codes) for q in last):
        raise BuildError("household pace: the shock path is too short or has other provinces")
    mean = lambda v: sum(v) / quarters
    return {"natural": mean([q["natural"] for q in last]),
            "arrivals": {c: mean([q["arrivals"][k] for q in last]) for k, c in enumerate(codes)}}


def fitted_params(variant: str) -> dict[str, float]:
    theta = json.loads((ROOT / "data" / "fit" / "es" / variant / "mode.json").read_text(encoding="utf-8"))["theta"]
    return {k: round(theta[k], 5) for k in FITTED_PARAMS} | {"formRent": A("formation_rent_elasticity"), "homelessRent": A("homelessness_rent_elasticity")}


def load_inputs(raw: Path = RAW, geo: Geo | None = None, forward: bool = True) -> PackInputs:
    """The latest vintage of every source. `forward` adds what comes out of the 2008-2025 work: the pace of households and
    the fitted behaviour (build_history_es.py and fit_es.py go first)."""
    geo = geo or Geo()
    match_p = geo.province
    census = load_census(raw, geo)
    households = pd.Series(tempus_by_place(raw, "households_size", r"\. Total\. Hogares en viviendas familiares", match_p)).sort_index()
    tourist = pd.Series(tempus_by_place(raw, "tourist_dwellings", r"\. Viviendas turísticas\. Dato base", match_p)).sort_index()
    for name, s in [("households", households), ("tourist dwellings", tourist)]:
        if len(s) != 52 or s.isna().any():
            raise BuildError(f"{name}: {len(s)} provinces")
    rx_inc = r"\. Renta neta media por hogar"
    adrh_inc, adrh_demo = _tempus(raw, "adrh_income"), _tempus(raw, "adrh_demography")
    return PackInputs(
        census=census, households=households, tourist=tourist,
        appraisal=load_appraisals(raw, geo), rents=load_serpavi(raw), completions=load_completions(raw, geo),
        income=tempus_by_place(raw, "ecv_income_ccaa", r"Renta neta media por hogar", geo.region),
        income_ratio=province_income_ratio(
            inc_p=unique_by_place(adrh_inc, rx_inc, match_p, "adrh_income"),
            inc_r=unique_by_place(adrh_inc, rx_inc, geo.region, "adrh_income"),
            pop=unique_by_place(adrh_demo, r"\. Población\. ", match_p, "adrh_demography"),
            size=unique_by_place(adrh_demo, r"\. Tamaño medio del hogar\. ", match_p, "adrh_demography"),
            households=households, provinces=geo.provinces),
        market=tempus_by_place(raw, "ecv_tenure_ccaa", r"\. Alquiler a precio de mercado\. Hogar", geo.region),
        below=tempus_by_place(raw, "ecv_tenure_ccaa", r"\. Alquiler inferior al precio de mercado\. Hogar", geo.region),
        youth=youth_per_household(raw, geo, households),
        net_abroad=next(latest_value(s) for s in _tempus(raw, "migration_balance")
                        if s["Nombre"].startswith("Total Nacional. Total. Total. Ambos sexos. Saldo exterior.")),
        mortgage_rate=A("mortgage_rate"),
        pace=household_pace(json.loads(SHOCKS.read_text(encoding="utf-8")), [p.code for p in geo.provinces], A("household_pace")) if forward else None,
        behaviour=fitted_params(A("behaviour")) if forward else {},
    )


def build_pack(raw: Path = RAW, geo: Geo | None = None, inputs: PackInputs | None = None) -> dict:
    geo = geo or Geo()
    inp = inputs or load_inputs(raw, geo)
    census, households, tourist, appraisal = inp.census, inp.households, inp.tourist, inp.appraisal
    rents, completions, income, income_ratio = inp.rents, inp.completions, inp.income, inp.income_ratio
    market, below, youth, net_abroad = inp.market, inp.below, inp.youth, inp.net_abroad

    price = appraisal["eur_m2"] * A("dwelling_m2")
    with_rent = [c for c in rents.index if c in price.index]
    gross_yield = float((12 * rents[with_rent] / price[with_rent]).median())
    hh_total = float(households.sum())
    zones, filled = [], []
    for p in geo.provinces:
        c, cz = p.code, census.loc[p.code]
        hh = float(households[c])
        tenure_total = cz["own"] + cz["rent"] + cz["other"]
        owners = hh * (cz["own"] + cz["other"]) / tenure_total
        renters = hh * cz["rent"] / tenure_total
        bm = below[p.ccaa] / (market[p.ccaa] + below[p.ccaa])
        soc_hh = renters * bm
        temp_hh = (renters - soc_hh) * A("temp_share_of_market_renters")
        rent_hh = renters - soc_hh - temp_hh
        d = {
            "ownocc": owners,
            "rent": rent_hh / (1 - A("rent_frictional_vacancy")),
            "temp": temp_hh / (RHO * A("temp_occupancy")),
            "soc": soc_hh / A("soc_occupancy"),
            "str": float(tourist[c]),
            "second": max(cz["nonmain"] - cz["vacant"] - float(tourist[c]), 0.0),
        }
        total = cz["total"] + (hh - cz["main"])
        floor = A("min_vacancy_share") * total
        vacant = total - sum(d.values())
        if vacant < floor:
            d["second"] = max(d["second"] - (floor - vacant), 0.0)
            vacant = floor
        d["vacant"] = vacant
        if c in rents.index:
            r = float(rents[c]) * A("new_contract_premium")
        else:
            r = gross_yield * float(price[c]) / 12 * A("new_contract_premium")
            filled.append(p.name)
        lo, hi = A("eg_bounds")
        eg = min(max((appraisal.loc[c, "eur_m2"] / appraisal.loc[c, "eur_m2_year_before"]) ** 0.25 - 1, lo), hi)
        y = income[p.ccaa] / 12 * income_ratio[c]
        zones.append({
            "id": slug(p.name), "name": p.name, "code": c,
            "D": {k: round(d[k]) for k in ["ownocc", "rent", "temp", "soc", "str", "second", "vacant"]},
            "occupied": {"rent": round(rent_hh), "temp": round(temp_hh), "soc": round(soc_hh)},
            "nohh": round(youth[p.ccaa] * hh * A("nohh_share_of_youth")),
            "homeless": round(A("homeless_total") * hh / hh_total),
            "R": round(r), "RT": round(r * A("rt_over_r")), "P": round(float(price[c]), -2), "Eg": round(float(eg), 5),
            "incomeByQ": [round(y * k) for k in A("quintile_income_ratios")],
            "incomeAge": A("income_age"),
        })
    # rounding can push occupied above capacity by one unit; the engine validates strictly
    for z in zones:
        z["D"]["rent"] = max(z["D"]["rent"], z["occupied"]["rent"])
        z["D"]["soc"] = max(z["D"]["soc"], z["occupied"]["soc"])
        z["D"]["temp"] = max(z["D"]["temp"], math.ceil(z["occupied"]["temp"] / RHO))
        # quarterly starts over the t0 stock; a province with no recent completions still gets a trickle
        z["starts0"] = round(max(float(completions[z["code"]]), 1.0) / 4 / sum(z["D"].values()), 7)
        if not 0 < z["starts0"] <= 0.01:  # the engine caps it at 0.02; 1 % a quarter would already be a record boom
            raise BuildError(f"{z['id']}: implausible building rate {z['starts0']}")
        if inp.pipeline is not None:
            z["pipe0"] = [round(v, 1) for v in inp.pipeline[z["code"]]]

    arrivals = [] if inp.pace is None else [round(inp.pace["arrivals"][z["code"]], 1) for z in zones]
    prof = ecv_profiles(raw)
    lab_like = {"temp": {"age": [0.75, 0.15, 0.06, 0.04], "q": [1.3, 1.2, 1, 0.8, 0.6]},
                "nohh": {"age": [0.85, 0.1, 0.04, 0.01], "q": [1.2, 1.1, 1, 0.9, 0.8]}}
    intl_q, intl_a = [0.3, 0.27, 0.2, 0.13, 0.1], [0.55, 0.3, 0.1, 0.05]
    intl = [intl_q[q] * intl_a[a] for q in range(5) for a in range(4)]
    return {
        "id": inp.pack_id, "name": inp.pack_name, "synthetic": False,
        "meta": {
            "vintage": inp.vintage,
            "sources": "data/catalog/es.json",
            "rentImputed": filled,
            "grossYieldUsedForImputation": round(gross_yield, 4),
            "assumptions": {**ASSUMPTIONS, **inp.extra_assumptions},
        },
        "zones": zones,
        "dist": distance_matrix(geo.provinces),
        "intlProfile": [x / sum(intl) for x in intl],
        "profiles": {
            "tenure": {"own": prof["own"], "rent": prof["rent"], "temp": lab_like["temp"], "soc": prof["soc"], "nohh": lab_like["nohh"]},
            "savingsYears": {
                "age": A("savings_years_profile")["age"],
                "q": [round(x * A("savings_scale"), 4) for x in A("savings_years_profile")["q"]],
            },
        },
        "params": {"rhoYS": A("income_savings_correlation"), "ibiRate": A("property_tax_rate"), "vacancyReach": A("vacancy_surcharge_reach"), "maintRate": A("upkeep_rate"), **inp.behaviour},
        "baseShock": {
            "gY": 0, "i": inp.mortgage_rate,
            "str": [round(12 * z["R"] * A("str_revenue_over_annual_rent")) for z in zones],
            "intl": round(net_abroad / A("persons_per_migrant_household") / 4) if inp.pace is None else round(sum(arrivals)), "cc": 1,
            **({} if inp.pace is None else {"natural": round(inp.pace["natural"], 6), "arrivals": arrivals}),
            **({} if inp.mortgage_years is None else {"years": inp.mortgage_years}),
        },
    }


def summary(pack: dict) -> str:
    zs = pack["zones"]
    tot = {k: sum(z["D"][k] for z in zs) for k in zs[0]["D"]}
    hh = sum(z["D"]["ownocc"] + z["occupied"]["rent"] + z["occupied"]["temp"] + z["occupied"]["soc"] for z in zs)
    lines = [f"{'zone':<24}{'stock':>10}{'hh':>10}{'rent%':>7}{'vac%':>6}{'R':>6}{'P':>9}{'Eg':>7}"]
    for z in sorted(zs, key=lambda z: -sum(z["D"].values()))[:12]:
        s = sum(z["D"].values())
        h = z["D"]["ownocc"] + z["occupied"]["rent"] + z["occupied"]["temp"] + z["occupied"]["soc"]
        lines.append(f"{z['name'][:23]:<24}{s:>10,}{round(h):>10,}{100 * z['occupied']['rent'] / h:>7.1f}"
                     f"{100 * z['D']['vacant'] / s:>6.1f}{z['R']:>6}{z['P']:>9,.0f}{z['Eg']:>7.3f}")
    lines.append(f"Spain: stock {sum(tot.values()):,.0f} | households {hh:,.0f} | " + ", ".join(f"{k} {v:,.0f}" for k, v in tot.items()))
    lines.append(f"Imputed rents (foral tax regimes): {', '.join(pack['meta']['rentImputed']) or 'none'}; intl households/quarter {pack['baseShock']['intl']:,}")
    return "\n".join(lines)


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--apply", action="store_true", help="write packs/es.json (default: dry run)")
    a = ap.parse_args()
    try:
        pack = build_pack()
    except (BuildError, FileNotFoundError, KeyError) as e:
        LOG.error("build failed: %s", e)
        return 1
    print(summary(pack))
    if a.apply:
        OUT.write_text(json.dumps(pack, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n", encoding="utf-8", newline="\n")
        LOG.info("wrote %s (%d bytes)", OUT.relative_to(ROOT), OUT.stat().st_size)
    else:
        LOG.info("[dry-run] would write %s", OUT.relative_to(ROOT))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
