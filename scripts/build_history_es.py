"""Build the F3 history of Spain from data/raw/es: the quarterly shock path and the backtest targets.

Writes (with --apply; dry run by default):
- packs/es-shocks-2008.json: shock path 2008Q1-2025Q4 for `npm run sim -- --shocks` (spec F3, B2);
- data/backtest/es/*.csv: the observed series the fit compares with, tidy (series, zone, period, value, unit).
Every number is official open data; every step that is not data is in HIST_ASSUMPTIONS with its reason.
Run fetch_es.py first. Spec: docs/specs/2026-12-14-f3-calibracion.md.
"""
from __future__ import annotations

import argparse
import csv
import json
import logging
import math
import numbers
import re
import sys
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_es import (  # noqa: E402
    RAW, ROOT, A, BuildError, Geo, PackInputs, _tempus, build_pack, es_number, load_inputs, load_serpavi, summary as pack_summary,
)

LOG = logging.getLogger("build_history_es")
SHOCKS_OUT = ROOT / "packs" / "es-shocks-2008.json"
PACK_OUT = ROOT / "packs" / "es-2008.json"
TARGETS_OUT = ROOT / "data" / "backtest" / "es"
FIRST, LAST = (2008, 1), (2025, 4)
SERPAVI_FORAL = {"01", "20", "31", "48"}  # Araba, Gipuzkoa, Navarra, Bizkaia: may lack tax-agency rent data

HIST_ASSUMPTIONS: dict[str, dict] = {
    "nominal_terms": {"value": True, "why": "The path is in current euros (income, rates, costs) and so are the price and rent targets: the engine has no inflation of its own, and comparing nominal with nominal avoids choosing a deflator."},
    "mortgage_rate_2008": {"value": "yearly mean", "why": "The monthly INE series starts in January 2009; the four quarters of 2008 take the 2008 yearly mean of the same statistic."},
    "mortgage_rate_lag": {"value": 0, "why": "INE records mortgages when registered, one or two months after signing. Not shifted: the lag is shorter than a quarter of the model."},
    "income_year": {"value": "survey year - 1", "why": "The ECV of year y reports the income of y - 1 (INE methodology)."},
    "income_growth_tail": {"value": "repeat last", "why": "Years whose income is not yet published (2025) repeat the last published yearly growth."},
    "migration_splice": {"value": "EM to 2021, EMCR from 2022", "why": "The Estadistica de Migraciones (half-yearly, 2008-2022S1) was replaced by the EMCR (yearly, from 2021). Half-years are split evenly into quarters, years into four."},
    "persons_per_migrant_household": {"value": A("persons_per_migrant_household"), "why": "Same conversion of persons into households as the t0 pack."},
    "natural_growth": {"value": "EPA household growth less foreign migration", "why": "Households formed less dissolved, as a share of all households: change of the EPA count over the four quarters around each one (removes the seasonal pattern and half of the sampling noise) less the migration of the path. One national rate for every province. The EPA counts households that live on their own, so in the bust, when fewer young people left home, the growth of potential households is understated."},
    "arrivals": {"value": "province growth less the national natural rate", "why": "Households of each province: 2011 census moved with the Padron to 2021 and with the ECP count after. What its growth exceeds the national natural rate counts as net arrivals, so a province that ages shows as departures. Household size is taken to change at the same pace everywhere until 2021; the 2021 count checks it (median gap 2.6 %)."},
    "foreclosures_lag": {"value": 4, "why": "Quarters from the court filing to the home being empty. Spanish foreclosures took one to three years in the crisis; the shortest is used so that the path can start in 2008 with the filings of 2007."},
    "foreclosures_home_share": {"value": "INE / CGPJ by year, 2014 before 2014", "why": "Court filings (CGPJ) count every mortgage foreclosure; the INE counts, from 2014, those started on the main home of a person (43 % that year). Years before 2014 take the share of 2014. How many end in repossession is not data: params.forcedShare."},
    "labour_share_of_cost": {"value": 0.4, "why": "Weight of labour in the residential construction cost index; the rest is materials. The ministry's own index (ICCE) could not be found on its CDN; 0.35-0.45 is the usual range for building work. B5 tests the sensitivity."},
    "materials_proxy": {"value": "IPRI intermediate goods", "why": "Industrial producer prices of intermediate goods (INE) stand in for building materials: they include cement, ceramics, steel and timber, but also chemicals and paper."},
    "labour_cost_smoothing": {"value": "centred 2x4 moving average", "why": "Labour cost per hour has a strong quarterly pattern (extra pay months); the moving average removes it. The two quarters at each end take the nearest average."},
    "tourist_revenue": {"value": "not in the path", "why": "No tourist-dwelling series by province before 2020 (INE experimental statistics). The path leaves str to the pack, which declares it."},
}


# ---------- periods ----------

def period_of(point: dict) -> tuple[str, int, int]:
    """Tempus period codes: 1-12 months, 19-22 quarters, 26-27 half-years, 28 the year."""
    y, fk = point.get("Anyo"), point.get("FK_Periodo")
    if type(y) is not int or type(fk) is not int:
        raise BuildError(f"bad Tempus period {point!r}")
    if 1 <= fk <= 12:
        return ("M", y, fk)
    if 19 <= fk <= 22:
        return ("Q", y, fk - 18)
    if fk in (26, 27):
        return ("S", y, fk - 25)
    if fk == 28:
        return ("A", y, 0)
    raise BuildError(f"unknown Tempus period code {fk}")


def values(points: list[dict], freq: str) -> dict[tuple[int, int], float]:
    out = {}
    for p in points:
        f, y, s = period_of(p)
        v = p.get("Valor")
        if f == freq and isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v):
            if (y, s) in out and out[(y, s)] != float(v):
                raise BuildError(f"two different values for period {y}/{s}")
            out[(y, s)] = float(v)
    return out


def quarter_range(first: tuple[int, int], last: tuple[int, int]) -> list[tuple[int, int]]:
    out, (y, q) = [], first
    while (y, q) <= last:
        out.append((y, q))
        y, q = (y, q + 1) if q < 4 else (y + 1, 1)
    return out


def qlabel(q: tuple[int, int]) -> str:
    return f"{q[0]}Q{q[1]}"


def _by_quarter(points: list[dict], how) -> dict[tuple[int, int], float]:
    months = values(points, "M")
    out = {}
    for y, q in sorted({(y, (m - 1) // 3 + 1) for y, m in months}):
        vs = [months.get((y, 3 * (q - 1) + k)) for k in (1, 2, 3)]
        if all(v is not None for v in vs):
            out[(y, q)] = how(vs)
    return out


def quarterly_mean(points: list[dict]) -> dict[tuple[int, int], float]:
    """Mean of the three months of each quarter; a quarter with a month missing is left out."""
    return _by_quarter(points, lambda vs: sum(vs) / 3)


def quarterly_sum(points: list[dict]) -> dict[tuple[int, int], float]:
    return _by_quarter(points, sum)


def centered_ma4(vals: dict[tuple[int, int], float]) -> dict[tuple[int, int], float]:
    """2x4 centred moving average of a quarterly series; the first and last two quarters take the nearest one."""
    qs = sorted(vals)
    if len(qs) < 5 or quarter_range(qs[0], qs[-1]) != qs:
        raise BuildError("moving average: need five or more consecutive quarters")
    x = [vals[q] for q in qs]
    ma = {qs[t]: (0.5 * x[t - 2] + x[t - 1] + x[t] + x[t + 1] + 0.5 * x[t + 2]) / 4 for t in range(2, len(qs) - 2)}
    for t in (0, 1):
        ma[qs[t]] = ma[qs[2]]
    for t in (len(qs) - 2, len(qs) - 1):
        ma[qs[t]] = ma[qs[-3]]
    return ma


# ---------- series selection ----------

def one_series(doc: list, pattern: str) -> list[dict]:
    rx = re.compile(pattern)
    hits = [s for s in doc if rx.search(s.get("Nombre", ""))]
    if len(hits) != 1:
        raise BuildError(f"expected one series matching {pattern!r}, found {len(hits)}")
    return hits[0].get("Data", [])


def series_by_place(doc: list, pattern: str, match) -> dict[str, list[dict]]:
    """Data of each place whose series name matches; a uniprovincial region and its province may both match, which
    is accepted only when their data are identical."""
    rx = re.compile(pattern)
    out: dict[str, list[dict]] = {}
    for s in doc:
        name = s.get("Nombre", "")
        if not rx.search(name):
            continue
        code = match(name.split(". ")[0])
        if not code:
            continue
        data = s.get("Data", [])
        key = sorted((d.get("Anyo"), d.get("FK_Periodo"), d.get("Valor")) for d in data)
        if code in out:
            if sorted((d.get("Anyo"), d.get("FK_Periodo"), d.get("Valor")) for d in out[code]) != key:
                raise BuildError(f"two different series for place {code}: {name!r}")
            continue
        out[code] = data
    return out


# ---------- shocks ----------

def need(series: dict, qs: list, what: str) -> None:
    miss = [qlabel(q) for q in qs if q not in series]
    if miss:
        raise BuildError(f"{what}: missing {', '.join(miss[:4])}{'...' if len(miss) > 4 else ''}")


def rate_path(monthly: dict, yearly: dict, qs: list, scale: float = 0.01, what: str = "mortgage rate") -> dict:
    """A mortgage statistic per quarter (times `scale`): the quarterly mean of the monthly series; only 2008, before the
    monthly series starts, takes the yearly mean (HIST_ASSUMPTIONS mortgage_rate_2008). A later gap is an error."""
    out = {}
    for q in qs:
        if q in monthly:
            out[q] = monthly[q] * scale
        elif q[0] == 2008 and (2008, 0) in yearly:
            out[q] = yearly[(2008, 0)] * scale
    need(out, qs, what)
    return out


def mortgage_rate(raw: Path, qs: list) -> dict:
    pat = r"^Viviendas\. Tipo de inter.s medio\. Total Nacional\. Base nueva\. Mensual\. Total\."
    monthly = quarterly_mean(one_series(_tempus(raw, "hist_mortgage_rate"), pat))
    yearly = values(one_series(_tempus(raw, "hist_mortgage_rate_annual"), pat), "A")
    return rate_path(monthly, yearly, qs)


def mortgage_term(raw: Path, qs: list) -> dict:
    """Mean term in years of the mortgages on dwellings signed each quarter (same statistic and 2008 rule as the rate)."""
    pat = r"^Viviendas\. Plazo medio\. Total Nacional\. Base nueva\. Mensual\.\s*$"
    monthly = quarterly_mean(one_series(_tempus(raw, "hist_mortgage_term"), pat))
    yearly = values(one_series(_tempus(raw, "hist_mortgage_term_annual"), pat), "A")
    return rate_path(monthly, yearly, qs, scale=1.0, what="mortgage term")


def income_growth(by_survey: dict[int, float], qs: list) -> tuple[dict, int]:
    """Quarterly growth of mean household income. Returns the growth per quarter and the last income year published."""
    if any(not v > 0 for v in by_survey.values()):
        raise BuildError("income: non-positive mean income")
    income = {y - 1: v for y, v in by_survey.items()}
    years = sorted(income)
    growth = {y: income[y] / income[y - 1] for y in years if y - 1 in income}
    if not growth:
        raise BuildError("income: fewer than two years")
    last = max(growth)
    out = {}
    for y, q in qs:
        g = growth.get(y)
        if g is None:
            if y < last:
                raise BuildError(f"income: no growth for {y}")
            g = growth[last]
        out[(y, q)] = g ** 0.25 - 1
    return out, last


def migration_quarters(em: dict, emcr: dict, qs: list, em_last_year: int) -> dict:
    """Net arrivals from abroad per quarter (persons): EM half-years up to em_last_year, EMCR years after."""
    out = {}
    for y, q in qs:
        if y <= em_last_year:
            s = em.get((y, 1 if q <= 2 else 2))
            if s is not None:
                out[(y, q)] = s / 2
        elif y in emcr:
            out[(y, q)] = emcr[y] / 4
    need(out, qs, "migration")
    return out


def check_households(hh: dict) -> None:
    """Unit and typing errors in the household count: Spain has 10 to 30 million, moving less than 3 % in a quarter."""
    qs = sorted(hh)
    for q in qs:
        if not 10e6 < hh[q] < 30e6:
            raise BuildError(f"households: {hh[q]:,.0f} in {qlabel(q)} is not a count for Spain")
    for a, b in zip(qs, qs[1:]):
        if abs(hh[b] / hh[a] - 1) > 0.03:
            raise BuildError(f"households: jump of {hh[b] / hh[a] - 1:+.1%} from {qlabel(a)} to {qlabel(b)}")


def natural_growth(households: dict, intl: dict, qs: list) -> dict:
    """Quarterly growth of households without foreign migration: centred change over four quarters, less `intl`
    (households), as a share of the households of the quarter."""
    out = {}
    for y, q in qs:
        around = {k: ((4 * y + q - 1 + k) // 4, (q - 1 + k) % 4 + 1) for k in (-2, 0, 2)}
        need(households, list(around.values()), "households")
        out[(y, q)] = ((households[around[2]] - households[around[-2]]) / 4 - intl[(y, q)]) / households[(y, q)]
    return out


def epa_households(raw: Path) -> dict:
    """Households of the country, quarterly average of the EPA."""
    epa = values(one_series(_tempus(raw, "hist_households"), r"^Hogares\. Total Nacional\. Ambos sexos\. Total\. Total\.\s*$"), "Q")
    count = {q: 1000 * v for q, v in epa.items()}  # published in thousands
    check_households(count)
    return count


def provincial_households(raw: Path, geo: Geo) -> tuple[dict[str, float], dict[str, dict], dict[str, dict]]:
    """By province: main dwellings of the 2011 census, population by year and households of the ECP by quarter."""
    main = annual_by_place(raw, "hist_census_2011", r"^[^.]+\. Vivienda principal\. Total habitantes\. Vivienda\.", geo.province)
    pop = annual_by_place(raw, "hist_population", r"^[^.]+\. Total\. Total habitantes\. Personas\.", geo.province)
    counts = series_by_place(_tempus(raw, "hist_households_province"), r"\. Total\. Hogares en viviendas familiares", geo.province)
    return {p.code: main[p.code][2011] for p in geo.provinces}, pop, {c: values(d, "Q") for c, d in counts.items()}


HOUSEHOLD_JUMP = 0.03  # most a province's count may move in a quarter; the largest of 2021-2026 is 0.9 % (Almeria)
HOUSEHOLD_SPLICE = 0.05  # median gap allowed between the households of 2021 rolled forward and counted


def census_population(p: dict[int, float]) -> float:
    """Residents on 1 November 2011, the date of the census, between the two Januaries."""
    return p[2011] + 10 / 12 * (p[2012] - p[2011])


def household_shares(main: dict, pop: dict, counts: dict, qs: list) -> dict[str, dict]:
    """Share of the households of the country that live in each province, per quarter. Until 2021 the households of the
    2011 census move with the population of 1 January (the size of the household is taken to change at the same pace
    everywhere); from 2021Q1 they grow as the count of the ECP. The two meet in 2021Q1, where the count checks the
    roll-forward of ten years: it must agree, province by province, once the common level is taken out."""
    start, size = (2021, 1), {}
    for c in main:
        try:
            p, n = pop[c], counts[c]
            per_head = main[c] / census_population(p)
            size[c] = {}
            for y, q in qs:
                if (y, q) < start:
                    size[c][(y, q)] = per_head * (p[y] + (q - 1) / 4 * (p[y + 1] - p[y]))
                else:
                    size[c][(y, q)] = per_head * p[2021] * n[(y, q)] / n[start]
        except KeyError as e:
            raise BuildError(f"households of province {c}: no data for {e}") from e
        counted = sorted(q for q in n if q >= start)
        for a, z in zip(counted, counted[1:]):
            if not (n[a] > 0 and n[z] > 0 and abs(n[z] / n[a] - 1) <= HOUSEHOLD_JUMP):
                raise BuildError(f"households of province {c}: {n[a]:,.0f} in {qlabel(a)} and {n[z]:,.0f} in {qlabel(z)}")
    ratio = pd.Series({c: main[c] / census_population(pop[c]) * pop[c][2021] / counts[c][start] for c in main})
    gap = (ratio / ratio.median() - 1).abs()
    if gap.median() > HOUSEHOLD_SPLICE or gap.max() > 3 * HOUSEHOLD_SPLICE:
        raise BuildError(f"households of 2021: rolled forward and counted differ by {gap.median():.1%} (median), {gap.max():.1%} in {gap.idxmax()}")
    total = {q: sum(size[c][q] for c in size) for q in qs}
    return {c: {q: size[c][q] / total[q] for q in qs} for c in size}


def net_arrivals(households: dict, shares: dict[str, dict], natural: dict, qs: list) -> dict[str, dict]:
    """Households each province gains from the others and from abroad: its growth (centred over four quarters, like
    `natural_growth`) less the national natural rate. They add up to the foreign balance by construction."""
    out: dict[str, dict] = {c: {} for c in shares}
    for y, q in qs:
        lo, hi = (((4 * y + q - 1 + k) // 4, (q - 1 + k) % 4 + 1) for k in (-2, 2))
        for c, s in shares.items():
            out[c][(y, q)] = (households[hi] * s[hi] - households[lo] * s[lo]) / 4 - natural[(y, q)] * households[(y, q)] * s[(y, q)]
    return out


COURT_MAX_UNPACKED = 60 * 1024 * 1024  # the real file unpacks to 12 MB
COURT_MAX_FILINGS = 1e6  # per cell; the worst year of the whole country had 94,000


def court_quarters(rows: list[list], geo: Geo) -> dict[str, dict[tuple[int, int], float]]:
    """Foreclosures filed per province and quarter from the first block of the CGPJ sheet (names in the second column,
    '07-T1' headers, a TOTAL row). The block must be complete and add up to its TOTAL row and to its 'Total 2008' columns, so
    that a header shifted against the data is refused. Ceuta and Melilla have no row in the source: they get zero."""
    head = next((i for i, r in enumerate(rows) if any(re.fullmatch(r"\d\d-T[1-4]", str(x).strip()) for x in r)), None)
    if head is None:
        raise BuildError("foreclosures: header with quarters not found")
    cols: dict[int, tuple[int, int]] = {}
    for j, x in enumerate(rows[head]):
        if m := re.fullmatch(r"(\d\d)-T([1-4])", str(x).strip()):
            cols[j] = (2000 + int(m[1]), int(m[2]))
    if len(set(cols.values())) != len(cols):
        raise BuildError("foreclosures: a quarter appears twice in the header")
    years = {int(m[1]): j for j, x in enumerate(rows[head]) if (m := re.fullmatch(r"Total\s+(20\d\d)", str(x).strip()))}
    by_year = {y: [q for q in cols.values() if q[0] == y] for y in {q[0] for q in cols.values()}}
    if unchecked := [y for y, qs in by_year.items() if len(qs) == 4 and y not in years]:
        raise BuildError(f"foreclosures: no yearly total for {sorted(unchecked)}")

    def counts(row: list, name: str) -> dict[tuple[int, int], float]:
        def number(j: int, what: str) -> float:
            v = row[j] if j < len(row) else None
            if isinstance(v, bool) or not isinstance(v, numbers.Real) or not 0 <= v <= COURT_MAX_FILINGS:  # NaN fails too
                raise BuildError(f"foreclosures: {name} {what} is {str(v)[:40]!r}")
            return float(v)

        out = {q: number(j, qlabel(q)) for j, q in cols.items()}
        for y, j in years.items():
            if y in by_year and abs(sum(out[q] for q in by_year[y]) - number(j, f"total {y}")) > 0.5:
                raise BuildError(f"foreclosures: the quarters of {y} do not add up to the yearly total in {name}")
        return out

    out: dict[str, dict[tuple[int, int], float]] = {}
    for row in rows[head + 1:]:
        name = row[1] if len(row) > 1 else None
        if not isinstance(name, str):
            raise BuildError("foreclosures: the table ends before its TOTAL row")
        if name.strip().upper() == "TOTAL":
            total = counts(row, "TOTAL")
            break
        code = geo.province(name)
        if code is None or code in out:
            raise BuildError(f"foreclosures: province {name!r} unknown or repeated")
        out[code] = counts(row, name)
    else:
        raise BuildError("foreclosures: TOTAL row not found")
    missing = {p.code for p in geo.provinces} - set(out)
    if missing != {"51", "52"}:
        raise BuildError(f"foreclosures: provinces missing: {sorted(missing)}")
    for q, t in total.items():
        if abs(sum(d[q] for d in out.values()) - t) > 0.5:
            raise BuildError(f"foreclosures: {qlabel(q)} does not add up to its total")
    return out | {c: dict.fromkeys(total, 0.0) for c in missing}


def court_sheet(path: Path) -> list[list]:
    import zipfile

    import openpyxl
    with zipfile.ZipFile(path) as z:
        if (size := sum(i.file_size for i in z.infolist())) > COURT_MAX_UNPACKED:
            raise BuildError(f"foreclosures: the spreadsheet would unpack to {size} bytes")
    wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    try:
        names = [n for n in wb.sheetnames if n.strip() == "Ej.Hipot por provincias"]
        if len(names) != 1:
            raise BuildError("foreclosures: sheet 'Ej.Hipot por provincias' not found")
        return [list(r) for r in wb[names[0]].iter_rows(max_row=200, max_col=300, values_only=True)]
    finally:
        wb.close()


def forced_path(filings: dict[str, dict], home: dict, qs: list, lag: int) -> dict[str, dict]:
    """Foreclosures on main homes per zone, `lag` quarters after the filing: filings times the share that the INE counts
    on the main home of a person in the year of the filing (the first full year for the years before it)."""
    filed = {(y, q): ((4 * y + q - 1 - lag) // 4, (q - 1 - lag) % 4 + 1) for y, q in qs}
    total: dict[int, float] = {}
    for d in filings.values():
        need(d, sorted(set(filed.values())), "foreclosures")
        for (y, _), v in d.items():
            total[y] = total.get(y, 0.0) + v
    full = [y for y in sorted({y for y, _ in home}) if all((y, k) in home for k in (1, 2, 3, 4))]
    if not full:
        raise BuildError("foreclosures: no full year of foreclosures on main homes")
    share = {y: sum(home[(y, k)] for k in (1, 2, 3, 4)) / total[y] for y in full if total.get(y)}
    need(share, sorted({max(y, full[0]) for y, _ in filed.values()}), "share of main homes")
    if any(not 0 < v < 1 for v in share.values()):
        raise BuildError("foreclosures: more on main homes than filed in court")
    return {c: {q: d[f] * share[max(f[0], full[0])] for q, f in filed.items()} for c, d in filings.items()}


def cost_index(labour: dict, materials: dict, w_labour: float, qs: list) -> dict:
    need(labour, qs, "labour cost")
    need(materials, qs, "materials prices")
    l0, m0 = labour[qs[0]], materials[qs[0]]
    return {q: w_labour * labour[q] / l0 + (1 - w_labour) * materials[q] / m0 for q in qs}


def build_shocks(raw: Path = RAW, geo: Geo | None = None) -> dict:
    geo = geo or Geo()
    qs = quarter_range(FIRST, LAST)
    i = mortgage_rate(raw, qs)
    years = mortgage_term(raw, qs)

    inc = values(one_series(_tempus(raw, "hist_income"), r"^Total Nacional\. Renta neta media por hogar\."), "A")
    gY, inc_last = income_growth({y: v for (y, _), v in inc.items()}, qs)

    em = values(one_series(_tempus(raw, "hist_migration_em"), r"^Total Nacional\. Ambos sexos\. Saldo con el extranjero\. Total\.\s*$"), "S")
    emcr = {y: v for (y, _), v in values(one_series(_tempus(raw, "migration_balance"), r"^Total Nacional\. Total\. Total\. Ambos sexos\. Saldo exterior\."), "A").items()}
    em_last = 2021
    persons = migration_quarters(em, emcr, qs, em_last)
    em_2021 = em.get((2021, 1), math.nan) + em.get((2021, 2), math.nan)

    labour = centered_ma4(values(one_series(_tempus(raw, "hist_labour_cost"), r"^Coste laboral total por hora\. Total Nacional\. Construcci.n\. Costes laborales\. Euros\."), "Q"))
    materials = quarterly_mean(one_series(_tempus(raw, "hist_industrial_prices"), r"^Nacional\. Mercado interior\. Bienes intermedios\. .ndice\."))
    cc = cost_index(labour, materials, HIST_ASSUMPTIONS["labour_share_of_cost"]["value"], qs)

    hh = HIST_ASSUMPTIONS["persons_per_migrant_household"]["value"]
    count = epa_households(raw)
    natural = natural_growth(count, {q: persons[q] / hh for q in qs}, qs)
    shares = household_shares(*provincial_households(raw, geo), quarter_range((2007, 3), (2026, 2)))
    arrivals = net_arrivals(count, shares, natural, qs)
    home = values(one_series(_tempus(raw, "hist_foreclosures_home"), r"^Total Nacional\. N.mero\. Vivienda principal\."), "Q")
    forced = forced_path(court_quarters(court_sheet(raw / "hist_foreclosures_court.xlsx"), geo), home, qs,
                         HIST_ASSUMPTIONS["foreclosures_lag"]["value"])
    quarters = [{"i": round(i[q], 5), "gY": round(gY[q], 6), "intl": round(persons[q] / hh), "cc": round(cc[q], 5),
                  "natural": round(natural[q], 6),
                  "arrivals": [round(arrivals[p.code][q], 1) for p in geo.provinces],
                  "years": round(years[q], 2),
                  "forced": [round(forced[p.code][q], 1) for p in geo.provinces]} for q in qs]
    return {
        "start": qlabel(FIRST),
        "quarters": quarters,
        "meta": {
            "end": qlabel(LAST),
            "sources": "INE: Estadistica de Hipotecas (tables 24457, 24460; term 24458, 24461), ECV (49146), Estadistica de Migraciones (24403), EMCR (69764), ETCL (6062), IPRI (76655), EPA (65269), EH (24468), Padron (2852), Censo 2011 and ECP (60133) for arrivals. CGPJ: Efecto de la crisis en los organos judiciales (foreclosures filed).",
            "income_last_published_year": inc_last,
            "migration_splice_check_2021": {"em": em_2021, "emcr": emcr.get(2021, math.nan)},
            "assumptions": HIST_ASSUMPTIONS,
        },
    }


# ---------- targets ----------

def province_years(frame: pd.DataFrame, geo: Geo) -> dict[str, dict[int, float]]:
    """Every year of every province of a MIVAU yearly table; the header is the row above TOTAL NACIONAL and 'ND' or
    blanks are left out, not read as zero."""
    frame = frame.reset_index(drop=True)
    frame.columns = range(frame.shape[1])
    names = frame.iloc[:, 1] if frame.shape[1] > 1 else pd.Series(dtype=object)
    top = next((i for i, n in names.items() if isinstance(n, str) and n.strip().upper() == "TOTAL NACIONAL"), None)
    if top is None or top == 0:
        raise BuildError("yearly table: TOTAL NACIONAL row not found")
    head = frame.iloc[top - 1]
    cols = {j: int(head[j]) for j in frame.columns[2:]
            if isinstance(head[j], numbers.Real) and not isinstance(head[j], bool) and 1990 < head[j] < 2100}
    if len(set(cols.values())) != len(cols):
        raise BuildError("yearly table: a year appears twice in the header")
    out: dict[str, dict[int, float]] = {}
    for i, n in names.items():
        if i <= top or not isinstance(n, str):
            continue
        code = geo.province(n)
        if code is None or code in out:
            continue
        out[code] = {y: v for j, y in sorted(cols.items(), key=lambda c: c[1])
                     if math.isfinite(v := es_number(frame.iloc[i, j])) and v >= 0}
    return out


def add_years(tables: list[dict[str, dict[int, float]]]) -> tuple[dict[str, dict[int, float]], list[tuple[str, int]]]:
    """Sum of several province-year tables, and the (province, year) pairs some table has and another lacks (an
    unpublished 'ND' cell): those totals hold only the tables that have them."""
    total: dict[str, dict[int, float]] = {}
    for t in tables:
        for code, ys in t.items():
            for y, v in ys.items():
                total.setdefault(code, {})[y] = total.get(code, {}).get(y, 0.0) + v
    gaps = sorted((c, y) for c, ys in total.items() for y in ys if any(y not in t.get(c, {}) for t in tables))
    return total, gaps


def completions_by_year(raw: Path, geo: Geo) -> dict[str, dict[int, float]]:
    """Free plus protected completions per province and year (MIVAU); a year one table lacks is logged."""
    tables = [province_years(pd.read_excel(raw / f"{key}.xls", header=None, engine="xlrd"), geo)
              for key in ("completions_free", "completions_protected")]
    total, gaps = add_years(tables)
    if gaps:
        LOG.warning("completions: one of the two MIVAU tables lacks %s; totals hold the other only",
                    ", ".join(f"{c}/{y}" for c, y in gaps))
    return total


def appraisal_sheet(frame: pd.DataFrame, sheet: str, geo: Geo) -> dict[str, dict[tuple[int, int], float]]:
    """One sheet of MIVAU 35101: four years side by side, four quarter columns each; 'es' is TOTAL NACIONAL."""
    years = [int(y) for y in re.findall(r"\d{4}", sheet)]
    frame = frame.iloc[:, 1:].reset_index(drop=True)
    frame.columns = range(frame.shape[1])
    names = frame.iloc[:, 0]
    top = next((i for i, n in names.items() if isinstance(n, str) and n.strip().upper() == "TOTAL NACIONAL"), None)
    if top is None or top == 0:
        raise BuildError(f"valor tasado {sheet}: TOTAL NACIONAL row not found")
    qcols = [j for j in frame.columns[1:] if re.match(r"^\s*[1-4]\D", str(frame.iloc[top - 1, j]))]
    if not 4 * len(years) - 3 <= len(qcols) <= 4 * len(years):  # the last sheet holds the current year so far
        raise BuildError(f"valor tasado {sheet}: {len(qcols)} quarter columns for {len(years)} years")
    for k, j in enumerate(qcols):
        if int(str(frame.iloc[top - 1, j]).strip()[0]) != k % 4 + 1:
            raise BuildError(f"valor tasado {sheet}: quarter columns out of order")
    out: dict[str, dict[tuple[int, int], float]] = {}
    for i, n in names.items():
        if not isinstance(n, str) or i < top:
            continue
        code = "es" if i == top else geo.province(n)
        if code and code not in out:
            out[code] = {(years[k // 4], k % 4 + 1): v for k, j in enumerate(qcols)
                         if math.isfinite(v := es_number(frame.iloc[i, j]))}
    return out


def tidy(series: str, unit: str, rows: dict[str, dict], label) -> pd.DataFrame:
    recs = [(series, z, label(p), v, unit) for z, pts in rows.items() for p, v in pts.items()]
    return pd.DataFrame(recs, columns=["series", "zone", "period", "value", "unit"])


def keep(df: pd.DataFrame, lo: str, hi: str) -> pd.DataFrame:
    df = df[(df.period >= lo) & (df.period <= hi)]
    return df.sort_values(["series", "zone", "period"]).reset_index(drop=True)


def build_targets(raw: Path = RAW, geo: Geo | None = None) -> dict[str, pd.DataFrame]:
    geo = geo or Geo()
    ids = {p.code: p.code for p in geo.provinces}
    lo, hi = qlabel(FIRST), qlabel(LAST)
    out: dict[str, pd.DataFrame] = {}

    sheets = pd.read_excel(raw / "valor_tasado.xls", header=None, sheet_name=None, engine="xlrd")
    appr: dict[str, dict] = {}
    for name, frame in sheets.items():
        for code, pts in appraisal_sheet(frame, name, geo).items():
            appr.setdefault(code, {}).update(pts)
    out["price_appraisal"] = keep(tidy("price_appraisal", "EUR/m2", appr, qlabel), lo, hi)

    ipv = series_by_place(_tempus(raw, "price_index_ccaa"), r"\. General\. .ndice\.", lambda n: "es" if n == "Nacional" else geo.region(n))
    out["price_index_ipv"] = keep(tidy("price_index_ipv", "index 2015=100", {c: values(d, "Q") for c, d in ipv.items()}, qlabel), lo, hi)

    sales = {}
    for kind, pat in (("sales", r"\. General\. Compraventa\. N.mero"), ("sales_new", r"\. Vivienda nueva\. Compraventa\. N.mero"),
                      ("sales_used", r"\. Vivienda segunda mano\. Compraventa\. N.mero")):
        by = series_by_place(_tempus(raw, "hist_sales"), pat, lambda n: "es" if n == "Total Nacional" else geo.province(n))
        sales[kind] = keep(tidy(kind, "dwellings per quarter", {c: quarterly_sum(d) for c, d in by.items()}, qlabel), lo, hi)
    out["sales"] = pd.concat(sales.values(), ignore_index=True)

    comp = completions_by_year(raw, geo)
    years = set(range(FIRST[0], LAST[0] + 1))
    short = sorted(c for c, ys in comp.items() if not years <= set(ys))
    if short:
        raise BuildError(f"completions: provinces {short} lack years of {FIRST[0]}-{LAST[0]}")
    out["completions"] = keep(tidy("completions", "dwellings per year", comp, str), str(FIRST[0]), str(LAST[0]))

    rent: dict[str, dict[int, float]] = {}
    for yy in range(11, 25):
        for code, v in load_serpavi(raw, yy).items():
            rent.setdefault(code, {})[2000 + yy] = float(v)
    out["rent_serpavi"] = keep(tidy("rent_serpavi", "EUR/month, median of contracts in force", rent, str), "2011", "2024")

    cpi = quarterly_mean(one_series(_tempus(raw, "hist_rent_cpi"), r"^Nacional\. Vivienda en alquiler\. .ndice\."))
    out["rent_cpi"] = keep(tidy("rent_cpi", "index 2021=100", {"es": cpi}, qlabel), lo, hi)

    # Not fitted: B4 uses it to see whether the households of the model go where people went. The series ends in 2021.
    people = annual_by_place(raw, "hist_population", r"^[^.]+\. Total\. Total habitantes\. Personas\.", geo.province)
    out["population"] = tidy("population", "persons on 1 January", {c: {y: s[y] for y in sorted(s) if 2008 <= y <= 2025} for c, s in sorted(people.items())}, str)

    count, (main, pop, counts) = epa_households(raw), provincial_households(raw, geo)
    level = sum(main.values()) / count[(2011, 4)]  # the EPA counts 0.5 % fewer than the census of November 2011
    qs = quarter_range(FIRST, LAST)
    homes: dict[str, dict] = {c: {q: level * count[q] * s[q] for q in qs} for c, s in household_shares(main, pop, counts, qs).items()}
    homes["es"] = {q: level * count[q] for q in qs}
    out["households"] = tidy("households", "households, census 2011 level", homes, qlabel)

    for name in ("price_appraisal", "sales", "completions", "population", "households"):
        zones = set(out[name].zone) - {"es"}
        if zones != set(ids):
            raise BuildError(f"{name}: provinces {sorted(set(ids) - zones)} missing")
    # SERPAVI comes from the state tax agency: Navarra and the Basque provinces file their own taxes (foral regime).
    gap = sorted(set(ids) - set(out["rent_serpavi"].zone))
    if len(gap) > len(SERPAVI_FORAL) or not set(gap) <= SERPAVI_FORAL:
        raise BuildError(f"rent_serpavi: provinces {gap} missing")
    LOG.info("rent_serpavi: no data for %s (foral tax regime)", ", ".join(gap) or "none")
    return out


# ---------- the 2008 pack ----------

ASSUMPTIONS_2008: dict[str, dict] = {
    "t0": {"value": "2008Q1", "why": "Start of the backtest: the top of the price cycle (MIVAU appraisals peak in 2008Q1)."},
    "stock_rollback": {"value": "Census 2011 minus completions", "why": "Dwellings on 1 January 2008 = Census of 1 November 2011 minus the free and protected completions of 2008, 2009, 2010 and ten twelfths of 2011 (MIVAU). Demolitions are ignored: no series by province."},
    "households_2008": {"value": "main dwellings 2011 x population ratio x household size", "why": "Households on 1 January 2008 = Census 2011 main dwellings times the province population of 2008 over that of the census date (Padron, 1 January, interpolated to November 2011), times one national factor that makes the total move as the EPA count did (-6 % from the census back to 2008). The size of the household is taken to change at the same pace in every province."},
    "second_homes_2008": {"value": "Census 2011", "why": "Second homes kept at their 2011 number; the dwellings removed by the rollback come out of the empty stock (most completions of 2008-2011 were unsold or empty in 2011)."},
    "tenure_2008": {"value": "ECV 2008 by region", "why": "Owner, renter and other shares of each region (ECV 2008) applied to every province of the region; the 2021 census split by province is too far in time."},
    "rent_2008": {"value": "SERPAVI 2011 x CPI rent 2008Q1 / CPI rent 2011", "why": "SERPAVI starts in 2011. Rolled back with the CPI rent index, which follows rents in force, as SERPAVI does."},
    "income_2008": {"value": "ECV 2009 (income of 2008) by region", "why": "Same statistic as the latest pack, eighteen years earlier."},
    "income_ratio_2008": {"value": "latest ADRH ratio", "why": "The ADRH starts in 2015: province over region income held at the latest ratio."},
    "youth_2008": {"value": "latest ratio", "why": "Young residents per household held at the latest value; the cohorts aged 18-34 were larger in 2008, so potential households are understated."},
    "tourist_2008": {"value": 0.25, "why": "Tourist dwellings of 2008 as a share of the latest count. No series before 2020 (INE experimental statistics); a guess flagged for the sensitivity analysis (B5)."},
    "starts_2008": {"value": "mean completions of 2010-2011", "why": "Building rate at t0 = starts of 2008. The engine delivers a start ten quarters later (param L), so starts of 2008 are the completions of 2010Q3-2011Q2, read as the mean of the 2010 and 2011 yearly figures."},
    "pipeline_2008": {"value": "completions 2008Q1-2010Q2", "why": "The boom still under way in 2008: the first ten quarters (param L) deliver what MIVAU recorded, each year split evenly into quarters. Without it the engine starts in steady state and completions of 2008-2009 come out at half the real ones."},
}


def stock_rollback(total11: float, main11: float, second11: float, pop08: float, pop_census: float,
                   completed: float, tourist08: float, size: float = 1.0) -> dict[str, float]:
    """Census 2011 quantities of one province rolled back to 1 January 2008 (see ASSUMPTIONS_2008). `size`: households per
    person of 2008 over those of 2011."""
    if not all(math.isfinite(x) and x >= 0 for x in (total11, main11, second11, pop08, pop_census, completed, tourist08, size)):
        raise BuildError("stock rollback: non-finite or negative input")
    if pop_census <= 0 or completed >= total11:
        raise BuildError("stock rollback: implausible input")
    total = total11 - completed
    hh = main11 * pop08 / pop_census * size
    nonmain = total - hh
    if nonmain <= 0:
        raise BuildError("stock rollback: more households than dwellings")
    return {"total": total, "main": hh, "nonmain": nonmain, "vacant": max(nonmain - second11 - tourist08, 0.0)}


def household_size_factor(count: dict, main: dict[str, float], ratio: dict[str, float]) -> float:
    """National factor that, on top of the population `ratio` of each province, takes the households of the census (2011Q4)
    to the EPA count around 1 January 2008."""
    need(count, [(2007, 4), (2008, 1), (2011, 4)], "households")
    epa = (count[(2007, 4)] + count[(2008, 1)]) / 2 / count[(2011, 4)]
    return epa * sum(main.values()) / sum(main[c] * ratio[c] for c in main)


def annual_by_place(raw: Path, key: str, pattern: str, match) -> dict[str, dict[int, float]]:
    return {c: {y: v for (y, _), v in values(d, "A").items()} for c, d in series_by_place(_tempus(raw, key), pattern, match).items()}


def load_inputs_2008(raw: Path = RAW, geo: Geo | None = None, shocks: dict | None = None) -> PackInputs:
    geo = geo or Geo()
    shocks = shocks or build_shocks(raw)
    latest = load_inputs(raw, geo, forward=False)
    codes = [p.code for p in geo.provinces]

    census = {k: annual_by_place(raw, "hist_census_2011", rf"^[^.]+\. {v}\. Total habitantes\. Vivienda\.", geo.province)
              for k, v in (("total", "Total viviendas"), ("main", "Vivienda principal"), ("second", "Vivienda secundaria"))}
    pop = annual_by_place(raw, "hist_population", r"^[^.]+\. Total\. Total habitantes\. Personas\.", geo.province)
    comp = completions_by_year(raw, geo)

    share = ASSUMPTIONS_2008["tourist_2008"]["value"]
    rows, completions, pipeline = {}, {}, {}
    try:
        size = household_size_factor(epa_households(raw), {c: census["main"][c][2011] for c in codes},
                                     {c: pop[c][2008] / census_population(pop[c]) for c in codes})
    except KeyError as e:
        raise BuildError(f"2008 pack: households lack {e}") from e
    for c in codes:
        try:
            p = pop[c]
            pop_census = census_population(p)
            done = sum(comp[c][y] for y in (2008, 2009, 2010)) + 10 / 12 * comp[c][2011]
            rows[c] = stock_rollback(census["total"][c][2011], census["main"][c][2011], census["second"][c][2011],
                                     p[2008], pop_census, done, float(latest.tourist[c]) * share, size)
            completions[c] = (comp[c][2010] + comp[c][2011]) / 2
            pipeline[c] = [comp[c][2008] / 4] * 4 + [comp[c][2009] / 4] * 4 + [comp[c][2010] / 4] * 2
        except KeyError as e:
            raise BuildError(f"2008 pack: province {c} lacks {e}") from e

    def ccaa(pattern: str) -> dict[str, float]:
        return {c: d[2008] for c, d in annual_by_place(raw, "hist_ecv_tenure_ccaa", pattern, geo.region).items() if 2008 in d}
    own, market = ccaa(r"^[^.]+\. Propiedad\. Hogar"), ccaa(r"^[^.]+\. Alquiler a precio de mercado\. Hogar")
    below, other = ccaa(r"^[^.]+\. Alquiler inferior al precio de mercado\. Hogar"), ccaa(r"^[^.]+\. Cesi.n\. Hogar")
    regions = {p.ccaa for p in geo.provinces}
    for name, d in (("owners", own), ("market renters", market), ("below-market renters", below), ("other", other)):
        if not regions <= set(d):
            raise BuildError(f"ECV 2008 {name}: regions {sorted(regions - set(d))} missing")
    frame = pd.DataFrame.from_dict(rows, orient="index").sort_index()
    for p in geo.provinces:
        frame.loc[p.code, "own"] = own[p.ccaa]
        frame.loc[p.code, "rent"] = market[p.ccaa] + below[p.ccaa]
        frame.loc[p.code, "other"] = other[p.ccaa]

    appr: dict[str, dict] = {}
    for name, f in pd.read_excel(raw / "valor_tasado.xls", header=None, sheet_name=None, engine="xlrd").items():
        if re.search(r"200[78]", name):
            for code, pts in appraisal_sheet(f, name, geo).items():
                appr.setdefault(code, {}).update(pts)
    try:
        appraisal = pd.DataFrame({c: {"eur_m2": appr[c][(2008, 1)], "eur_m2_year_before": appr[c][(2007, 1)]} for c in codes}).T.sort_index()
    except KeyError as e:
        raise BuildError(f"2008 pack: appraisal missing {e}") from e

    cpi = quarterly_mean(one_series(_tempus(raw, "hist_rent_cpi"), r"^Nacional\. Vivienda en alquiler\. .ndice\."))
    need(cpi, quarter_range((2008, 1), (2011, 4)), "rent CPI")
    back = cpi[(2008, 1)] / (sum(cpi[(2011, q)] for q in range(1, 5)) / 4)
    rents = load_serpavi(raw, 11) * back

    inc = series_by_place(_tempus(raw, "hist_income"), r"\. Renta neta media por hogar\.", geo.region)
    income = {c: values(d, "A")[(2009, 0)] for c, d in inc.items() if (2009, 0) in values(d, "A")}
    if not regions <= set(income):
        raise BuildError(f"ECV 2009 income: regions {sorted(regions - set(income))} missing")

    q0 = shocks["quarters"][0]
    return PackInputs(
        census=frame, households=frame["main"], tourist=latest.tourist * share, appraisal=appraisal, rents=rents,
        completions=pd.Series(completions).sort_index(), income=income, income_ratio=latest.income_ratio,
        market=market, below=below, youth=latest.youth,
        net_abroad=q0["intl"] * 4 * HIST_ASSUMPTIONS["persons_per_migrant_household"]["value"], mortgage_rate=q0["i"], mortgage_years=q0["years"], pipeline=pipeline,
        pack_id="es-2008", pack_name="España 2008 (provincias)",
        vintage="State on 1 January 2008 for the F3 backtest: Census 2011 rolled back with MIVAU completions and the Padron; tenure and income from the ECV of 2008-2009 by region; prices from MIVAU appraisals of 2008Q1; rents from SERPAVI 2011 rolled back with the CPI rent index. See assumptions (ASSUMPTIONS_2008 keys) for every step that is not data.",
        extra_assumptions=ASSUMPTIONS_2008,
    )


# ---------- output ----------

def write_csv(df: pd.DataFrame, path: Path) -> None:
    with path.open("w", encoding="utf-8", newline="\n") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(df.columns)
        for r in df.itertuples(index=False):
            digits = 6 if r.unit.startswith("share") else 4  # quarterly rates of a few per thousand
            w.writerow([r.series, r.zone, r.period, repr(round(float(r.value), digits)), r.unit])


def summary(shocks: dict, targets: dict) -> str:
    q = shocks["quarters"]
    yr = lambda k, f: " ".join(f"{2008 + t // 4}:{f(q[t][k])}" for t in range(0, len(q), 8))
    lines = [
        f"shock path {shocks['start']}..{shocks['meta']['end']} ({len(q)} quarters)",
        "  i   " + yr("i", lambda v: f"{100 * v:.2f}%"),
        "  gY  " + yr("gY", lambda v: f"{100 * ((1 + v) ** 4 - 1):+.1f}%/y"),
        "  intl" + yr("intl", lambda v: f"{v:+,}"),
        "  cc  " + yr("cc", lambda v: f"{v:.3f}"),
        "  forced " + yr("forced", lambda v: f"{sum(v):,.0f}"),
        f"  migration splice 2021: {shocks['meta']['migration_splice_check_2021']}",
    ]
    for name, df in targets.items():
        lines.append(f"target {name}: {len(df)} rows, {df.zone.nunique()} zones, {df.period.min()}..{df.period.max()}")
    return "\n".join(lines)


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--apply", action="store_true", help="write the shock path and the targets (default: dry run)")
    a = ap.parse_args()
    try:
        shocks, targets = build_shocks(), build_targets()
        pack = build_pack(inputs=load_inputs_2008(shocks=shocks))
    except (BuildError, FileNotFoundError, KeyError, ValueError, ZeroDivisionError) as e:
        LOG.error("build failed: %s", e)
        return 1
    print(summary(shocks, targets))
    print(pack_summary(pack))
    if not a.apply:
        LOG.info("[dry-run] would write %s, %s and %d files in %s", PACK_OUT.relative_to(ROOT), SHOCKS_OUT.relative_to(ROOT),
                 len(targets) + 1, TARGETS_OUT.relative_to(ROOT))
        return 0
    PACK_OUT.write_text(json.dumps(pack, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n", encoding="utf-8", newline="\n")
    SHOCKS_OUT.write_text(json.dumps(shocks, ensure_ascii=False, indent=1, allow_nan=False) + "\n", encoding="utf-8", newline="\n")
    TARGETS_OUT.mkdir(parents=True, exist_ok=True)
    for name, df in targets.items():
        write_csv(df, TARGETS_OUT / f"{name}.csv")
    rows = [{"series": "shock_" + k, "zone": "es", "period": qlabel(qq), "value": s[k], "unit": u}
            for qq, s in zip(quarter_range(FIRST, LAST), shocks["quarters"])
            for k, u in (("i", "annual rate"), ("gY", "quarterly growth"), ("intl", "households per quarter"), ("cc", "index 2008Q1=1"), ("natural", "share of households per quarter"), ("years", "years"))]
    rows += [{"series": "shock_forced", "zone": "es", "period": qlabel(qq), "value": sum(s["forced"]), "unit": "main homes per quarter"}
             for qq, s in zip(quarter_range(FIRST, LAST), shocks["quarters"])]
    write_csv(pd.DataFrame(rows, columns=["series", "zone", "period", "value", "unit"]), TARGETS_OUT / "shocks.csv")
    LOG.info("wrote %s and %s", SHOCKS_OUT.relative_to(ROOT), TARGETS_OUT.relative_to(ROOT))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
