"""Tests for build_history_es. Helpers always run; the full build runs only when data/raw/es/ has the history.
Run: .venv/Scripts/python.exe -m unittest scripts/test_build_history_es.py"""
from __future__ import annotations

import math
import sys
import tempfile
import unittest
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_es as b  # noqa: E402
import build_history_es as h  # noqa: E402


def pt(year, fk, v):
    return {"Anyo": year, "FK_Periodo": fk, "Valor": v}


class Periods(unittest.TestCase):
    def test_tempus_period_codes(self):
        self.assertEqual(h.period_of(pt(2009, 1, 0)), ("M", 2009, 1))
        self.assertEqual(h.period_of(pt(2009, 12, 0)), ("M", 2009, 12))
        self.assertEqual(h.period_of(pt(2008, 19, 0)), ("Q", 2008, 1))
        self.assertEqual(h.period_of(pt(2008, 22, 0)), ("Q", 2008, 4))
        self.assertEqual(h.period_of(pt(2008, 26, 0)), ("S", 2008, 1))
        self.assertEqual(h.period_of(pt(2008, 27, 0)), ("S", 2008, 2))
        self.assertEqual(h.period_of(pt(2008, 28, 0)), ("A", 2008, 0))
        with self.assertRaises(b.BuildError):
            h.period_of(pt(2008, 40, 0))

    def test_duplicate_points_with_different_values_are_refused(self):
        self.assertEqual(h.values([pt(2010, 28, 1.0), pt(2010, 28, 1.0)], "A"), {(2010, 0): 1.0})
        with self.assertRaises(b.BuildError):
            h.values([pt(2010, 28, 1.0), pt(2010, 28, 999.0)], "A")

    def test_quarterly_mean_needs_the_three_months(self):
        pts = [pt(2010, m, float(m)) for m in range(1, 6)]  # Q2 has only April and May
        self.assertEqual(h.quarterly_mean(pts), {(2010, 1): 2.0})

    def test_quarterly_sum(self):
        pts = [pt(2010, m, 10.0) for m in range(1, 7)]
        self.assertEqual(h.quarterly_sum(pts), {(2010, 1): 30.0, (2010, 2): 30.0})

    def test_quarters_span(self):
        qs = h.quarter_range((2008, 1), (2025, 4))
        self.assertEqual(len(qs), 72)
        self.assertEqual((qs[0], qs[-1]), ((2008, 1), (2025, 4)))
        self.assertEqual(h.qlabel((2008, 1)), "2008Q1")


class Smoothing(unittest.TestCase):
    def test_centered_ma_removes_a_fixed_seasonal_pattern(self):
        seas = [1.0, -1.0, 2.0, -2.0]
        vals = {q: 100 + seas[q[1] - 1] for q in h.quarter_range((2008, 1), (2010, 4))}
        ma = h.centered_ma4(vals)
        for q, v in ma.items():
            self.assertAlmostEqual(v, 100.0, msg=str(q))
        self.assertEqual(set(ma), set(vals))  # ends are filled, not dropped

    def test_centered_ma_keeps_a_linear_trend(self):
        qs = h.quarter_range((2008, 1), (2010, 4))
        vals = {q: float(i) for i, q in enumerate(qs)}
        ma = h.centered_ma4(vals)
        self.assertAlmostEqual(ma[(2009, 2)], vals[(2009, 2)])


class Shocks(unittest.TestCase):
    def test_income_growth_uses_the_income_year_and_repeats_the_last_growth(self):
        # survey year y reports the income of y - 1
        by_survey = {2008: 100.0, 2009: 104.0, 2010: 104.0}
        g, last = h.income_growth(by_survey, h.quarter_range((2008, 1), (2010, 4)))
        self.assertAlmostEqual((1 + g[(2008, 3)]) ** 4, 1.04)
        self.assertAlmostEqual(g[(2009, 1)], 0.0)
        self.assertEqual(last, 2009)
        self.assertAlmostEqual(g[(2010, 2)], g[(2009, 2)])  # 2010 income not published: repeats 2009

    def test_income_must_be_positive(self):
        for bad in (0.0, -5.0):
            with self.subTest(bad=bad), self.assertRaises(b.BuildError):
                h.income_growth({2008: bad, 2009: 100.0}, h.quarter_range((2008, 1), (2008, 4)))

    def test_mortgage_rate_falls_back_to_the_year_only_in_2008(self):
        qs = h.quarter_range((2008, 1), (2009, 2))
        monthly = {(2009, 1): 0.05}  # 2009Q2 lacks a month
        with self.assertRaises(b.BuildError):
            h.rate_path(monthly, {(2008, 0): 5.0, (2009, 0): 4.0}, qs)
        out = h.rate_path({(2009, 1): 5.0, (2009, 2): 4.5}, {(2008, 0): 6.0}, qs)
        self.assertEqual((out[(2008, 3)], out[(2009, 2)]), (0.06, 0.045))

    def test_mortgage_term_takes_the_same_path_in_years(self):
        qs = h.quarter_range((2008, 1), (2009, 1))
        out = h.rate_path({(2009, 1): 24.0}, {(2008, 0): 27.0}, qs, scale=1.0, what="mortgage term")
        self.assertEqual((out[(2008, 1)], out[(2009, 1)]), (27.0, 24.0))
        with self.assertRaisesRegex(b.BuildError, "mortgage term"):
            h.rate_path({}, {}, qs, scale=1.0, what="mortgage term")

    def test_migration_splice(self):
        em = {(2008, 1): 200.0, (2008, 2): 100.0}
        emcr = {2009: 400.0}
        out = h.migration_quarters(em, emcr, h.quarter_range((2008, 1), (2009, 4)), em_last_year=2008)
        self.assertEqual(out[(2008, 1)], 100.0)
        self.assertEqual(out[(2008, 3)], 50.0)
        self.assertEqual(out[(2009, 4)], 100.0)

    def test_migration_splice_refuses_a_gap(self):
        with self.assertRaises(b.BuildError):
            h.migration_quarters({(2008, 1): 1.0}, {}, h.quarter_range((2008, 1), (2008, 4)), em_last_year=2008)

    def test_natural_growth_is_household_growth_without_migration(self):
        qs = h.quarter_range((2008, 1), (2008, 4))
        hh = {q: 1000.0 + 10 * k + (3 if k % 4 == 0 else -1) for k, q in enumerate(h.quarter_range((2007, 3), (2009, 2)))}
        out = h.natural_growth(hh, {q: 4.0 for q in qs}, qs)
        for k, q in enumerate(qs):  # 10 a quarter, seasonal noise removed, less 4 of migration
            self.assertAlmostEqual(out[q], 6 / hh[q])

    def test_natural_growth_refuses_a_gap(self):
        qs = h.quarter_range((2008, 1), (2008, 4))
        hh = {q: 1000.0 for q in h.quarter_range((2007, 4), (2009, 2))}  # 2007Q3 is missing
        with self.assertRaises(b.BuildError):
            h.natural_growth(hh, {q: 0.0 for q in qs}, qs)

    def household_inputs(self):
        span = h.quarter_range((2019, 1), (2023, 4))
        pop = {"01": {y: 1000.0 + 100 * (y - 2011) for y in range(2011, 2022)}, "02": {y: 2000.0 for y in range(2011, 2022)}}
        main = {"01": 400.0, "02": 800.0}
        # 2021 from population: 400 x 2000 / 1083.3 = 738.5 and 800; the counts are 2 % higher in both
        counts = {"01": {q: 753.2 + 5 * k for k, q in enumerate(h.quarter_range((2021, 1), (2023, 4)))},
                  "02": {q: 816.0 for q in h.quarter_range((2021, 1), (2023, 4))}}
        return main, pop, counts, span

    def test_household_shares_follow_population_and_then_the_count(self):
        main, pop, counts, span = self.household_inputs()
        s = h.household_shares(main, pop, counts, span)
        for q in span:
            self.assertAlmostEqual(s["01"][q] + s["02"][q], 1)
        at = 1000 + 100 * 10 / 12  # 1 November 2011, the census
        a = 400 * 1800 / at
        self.assertAlmostEqual(s["01"][(2019, 1)], a / (a + 800))
        mid = 400 * 1850 / at
        self.assertAlmostEqual(s["01"][(2019, 3)], mid / (mid + 800))  # half way to 1 January 2020
        jan21 = 400 * 2000 / at
        self.assertAlmostEqual(s["01"][(2021, 1)], jan21 / (jan21 + 800))  # the count gives growth, not a jump of level
        grown = jan21 * counts["01"][(2022, 1)] / counts["01"][(2021, 1)]
        self.assertAlmostEqual(s["01"][(2022, 1)], grown / (grown + 800))

    def test_household_shares_refuse_a_count_that_contradicts_the_population(self):
        main, pop, counts, span = self.household_inputs()
        counts["01"] = {q: 1.3 * v for q, v in counts["01"].items()}
        with self.assertRaisesRegex(b.BuildError, "households of 2021"):
            h.household_shares(main, pop, counts, span)
        with self.assertRaisesRegex(b.BuildError, "02"):
            h.household_shares(main, {"01": pop["01"]}, counts, span)

    def test_household_shares_refuse_a_count_that_jumps_in_one_quarter(self):
        for bad in (0.0, -5.0, float("nan"), 1.3, 1000.0):  # times the real count, in a quarter the splice does not look at
            main, pop, counts, span = self.household_inputs()
            counts["01"][(2022, 3)] *= bad
            with self.subTest(bad=bad), self.assertRaisesRegex(b.BuildError, "province 01.*2022Q3"):
                h.household_shares(main, pop, counts, span)

    def test_arrivals_add_up_to_the_foreign_balance(self):
        span = h.quarter_range((2019, 1), (2021, 4))
        qs = span[2:-2]
        hh = {q: 1000.0 + 4 * k for k, q in enumerate(span)}
        intl = {q: 1.5 for q in qs}
        natural = h.natural_growth(hh, intl, qs)
        shares = {"01": {q: 0.4 + 0.001 * k for k, q in enumerate(span)}, "02": {q: 0.6 - 0.001 * k for k, q in enumerate(span)}}
        arr = h.net_arrivals(hh, shares, natural, qs)
        for q in qs:
            self.assertAlmostEqual(arr["01"][q] + arr["02"][q], 1.5)
            self.assertGreater(arr["01"][q], 0)
            self.assertLess(arr["02"][q], 0)

    def court_rows(self) -> list[list]:
        geo = b.Geo()
        names = [p for p in geo.provinces if p.code not in ("51", "52")]
        rows = [[None, None, "07-T1", "07-T2", "Evolución 07-T2", "Total \n2007"]]
        rows += [[None, p.name.upper(), 10, 20, 0.5, 30] for p in names]
        return [[None] * 6, *rows, [None, "TOTAL", 500, 1000, 1.0, 1500], [None] * 6, [None, names[0].name.upper(), 0.3, 0.1, 0, 0]]

    def test_court_table_gives_every_province_and_quarter(self):
        out = h.court_quarters(self.court_rows(), b.Geo())
        self.assertEqual(len(out), 52)
        self.assertEqual(out["28"], {(2007, 1): 10.0, (2007, 2): 20.0})
        self.assertEqual(out["51"], {(2007, 1): 0.0, (2007, 2): 0.0})  # Ceuta reports with Cadiz

    def test_court_table_refuses_what_does_not_add_up(self):
        for i, j, v in ((-4, 2, 501), (5, 2, None), (5, 2, "n.d."), (5, 2, -10), (5, 2, 10**400), (5, 5, 31), (5, 1, "ATLANTIS"), (1, 3, "07-T1")):
            rows = self.court_rows()
            rows[i if i > 0 else len(rows) - 4 + 1][j] = v
            with self.assertRaises(b.BuildError, msg=(i, j, v)):
                h.court_quarters(rows, b.Geo())

    def test_court_table_refuses_quarters_shifted_against_the_yearly_totals(self):
        names = [p.name.upper() for p in b.Geo().provinces if p.code not in ("51", "52")]
        q = [10, 20, 30, 40, 50, 60, 70, 80]
        head = [f"{y}-T{k}" for y in ("07", "08") for k in (1, 2, 3, 4)]
        body = [[None, n, *q, 90, 100, 260] for n in names] + [[None, "TOTAL", *(50 * v for v in (*q, 90, 100, 260))]]
        good = [[None, None, *head, "09-T1", "Total  2007", "Total \n2008"], *body]
        self.assertEqual(h.court_quarters(good, b.Geo())["28"][(2008, 4)], 80.0)
        with self.assertRaises(b.BuildError):
            h.court_quarters([[None, None, "06-T4", *head, "Total  2007", "Total \n2008"], *body], b.Geo())
        with self.assertRaises(b.BuildError):  # four quarters of a year and no yearly total to check them against
            h.court_quarters([[None, None, *head, "09-T1", "Total  2007", None], *body], b.Geo())

    def test_court_sheet_refuses_a_file_that_unpacks_huge(self):
        import tempfile, zipfile
        from pathlib import Path
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "bomb.xlsx"
            with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
                z.writestr("xl/worksheets/sheet1.xml", b" " * (h.COURT_MAX_UNPACKED + 1))
            with self.assertRaisesRegex(b.BuildError, "unpack"):
                h.court_sheet(path)

    def test_forced_path_lags_the_filings_and_takes_the_share_of_homes(self):
        filings = {"28": {q: 100.0 for q in h.quarter_range((2007, 1), (2015, 4))}}
        home = {q: 40.0 if q[0] == 2014 else 20.0 for q in h.quarter_range((2014, 1), (2015, 4))}
        qs = h.quarter_range((2008, 1), (2016, 4))
        out = h.forced_path(filings, home, qs, 4)["28"]
        self.assertEqual(out[(2008, 1)], 40.0)  # filed in 2007Q1; before 2014 the share of 2014
        self.assertEqual((out[(2015, 4)], out[(2016, 1)]), (40.0, 20.0))
        with self.assertRaises(b.BuildError):
            h.forced_path(filings, home, h.quarter_range((2007, 4), (2008, 4)), 4)

    def test_household_counts_must_be_plausible(self):
        qs = h.quarter_range((2007, 3), (2009, 2))
        good = {q: 17.0e6 + 5e4 * k for k, q in enumerate(qs)}
        h.check_households(good)
        for bad in ({q: 1000 * v for q, v in good.items()}, {**good, qs[3]: 1.1 * good[qs[3]]}, {**good, qs[3]: -1.0}):
            with self.assertRaises(b.BuildError):
                h.check_households(bad)

    def test_rates_keep_six_decimals_in_the_csv(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "x.csv"
            h.write_csv(pd.DataFrame([["shock_natural", "es", "2008Q1", 0.003859, "share of households per quarter"],
                                      ["shock_i", "es", "2008Q1", 0.051234, "annual rate"]],
                                     columns=["series", "zone", "period", "value", "unit"]), p)
            text = p.read_text(encoding="utf-8")
        self.assertIn("0.003859", text)
        self.assertIn("0.0512,", text)

    def test_cost_index_is_one_at_the_base_and_weights_its_parts(self):
        qs = h.quarter_range((2008, 1), (2008, 2))
        labour = {qs[0]: 10.0, qs[1]: 12.0}
        materials = {qs[0]: 50.0, qs[1]: 50.0}
        cc = h.cost_index(labour, materials, 0.4, qs)
        self.assertAlmostEqual(cc[qs[0]], 1.0)
        self.assertAlmostEqual(cc[qs[1]], 0.4 * 1.2 + 0.6)

    def test_series_by_place_refuses_two_different_series_for_one_province(self):
        geo = b.Geo()
        same = [{"Nombre": "Madrid, Comunidad de. General", "Data": [pt(2010, 1, 5)]},
                {"Nombre": "Madrid. General", "Data": [pt(2010, 1, 5)]}]
        self.assertEqual(list(h.series_by_place(same, r"General", geo.province)), ["28"])
        diff = [same[0], {"Nombre": "Madrid. General", "Data": [pt(2010, 1, 6)]}]
        with self.assertRaises(b.BuildError):
            h.series_by_place(diff, r"General", geo.province)


class Tables(unittest.TestCase):
    def test_completions_add_tables_and_flag_a_year_one_table_lacks(self):
        free = {"04": {2008: 10.0, 2009: 20.0}}
        prot = {"04": {2008: 1.0}}
        total, gaps = h.add_years([free, prot])
        self.assertEqual(total["04"], {2008: 11.0, 2009: 20.0})
        self.assertEqual(gaps, [("04", 2009)])

    def test_province_years_reads_every_year_column(self):
        geo = b.Geo()
        frame = pd.DataFrame([
            [None, None, 2009, 2008, 2010],
            [None, "TOTAL NACIONAL", 30, 20, 40],
            [None, "Andalucía", 9, 9, 9],
            [None, "Almería", 3, "ND", 5],
        ])
        out = h.province_years(frame, geo)
        self.assertEqual(out["04"], {2009: 3.0, 2010: 5.0})

    def test_appraisal_sheet_columns_map_to_year_and_quarter(self):
        geo = b.Geo()
        head = [None, None] + ["1º", "2º", "3º", "4º"] * 2
        frame = pd.DataFrame([
            [None, None] + [None] * 8,
            head,
            [None, "TOTAL NACIONAL"] + [1.0] * 8,
            [None, "Almería"] + [float(i) for i in range(8)],
        ])
        out = h.appraisal_sheet(frame, "2007, 2008", geo)
        self.assertEqual(out["04"][(2007, 1)], 0.0)
        self.assertEqual(out["04"][(2008, 4)], 7.0)
        self.assertEqual(out["es"][(2008, 2)], 1.0)


class Rollback(unittest.TestCase):
    def test_completions_come_out_of_the_stock_and_households_follow_population(self):
        r = h.stock_rollback(total11=1000, main11=600, second11=150, pop08=950, pop_census=1000, completed=100, tourist08=10)
        self.assertEqual(r["total"], 900)
        self.assertAlmostEqual(r["main"], 570)
        self.assertAlmostEqual(r["nonmain"], 330)
        self.assertAlmostEqual(r["vacant"], 330 - 150 - 10)

    def test_fewer_households_where_the_household_shrank_afterwards(self):
        r = h.stock_rollback(1000, 600, 150, 950, 1000, 100, 10, size=0.96)
        self.assertAlmostEqual(r["main"], 570 * 0.96)
        self.assertAlmostEqual(r["vacant"], 330 + 570 * 0.04 - 150 - 10)  # the homes they do not fill are empty

    def test_size_factor_brings_the_total_to_the_epa(self):
        count = {(2007, 4): 90.0, (2008, 1): 92.0, (2011, 4): 100.0}
        main = {"01": 60.0, "02": 40.0}
        ratio = {"01": 1.0, "02": 0.9}  # population of 2008 over that of the census
        k = h.household_size_factor(count, main, ratio)
        self.assertAlmostEqual(k * (60 + 36) / 100, 91 / 100)

    def test_empty_stock_is_never_negative(self):
        r = h.stock_rollback(1000, 800, 190, 1000, 1000, 50, 5)
        self.assertEqual(r["vacant"], 0.0)

    def test_refuses_impossible_inputs(self):
        for args in [(1000, 600, 150, 950, 0, 100, 0), (1000, 600, 150, 950, 1000, 1000, 0),
                     (1000, 990, 0, 1000, 1000, 100, 0), (1000, float("nan"), 0, 1, 1, 1, 0), (1000, 600, -1, 950, 1000, 1, 0)]:
            with self.subTest(args=args), self.assertRaises(b.BuildError):
                h.stock_rollback(*args)


@unittest.skipUnless((b.RAW / "hist_sales.json").exists(), "history data not fetched")
class FullHistory(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.shocks = h.build_shocks()
        cls.targets = h.build_targets()

    def test_shock_path_covers_2008_2025_and_is_finite(self):
        q = self.shocks["quarters"]
        self.assertEqual(self.shocks["start"], "2008Q1")
        self.assertEqual(len(q), 72)
        for t, s in enumerate(q):
            for k in ("i", "gY", "intl", "cc"):
                self.assertTrue(math.isfinite(s[k]), f"{t} {k}")
        self.assertAlmostEqual(q[0]["cc"], 1.0)

    def test_shock_path_matches_the_record(self):
        q = self.shocks["quarters"]
        self.assertGreater(q[0]["i"], 0.05)  # 2008: about 5.8 %
        self.assertLess(min(s["i"] for s in q[52:60]), 0.025)  # 2021: the floor
        self.assertLess(sum(s["intl"] for s in q[16:24]), 0)  # 2012-2013: net emigration
        self.assertGreater(q[-1]["cc"], 1.2)
        self.assertEqual(q[0]["years"], 27)  # INE 24461: mean term of 2008
        self.assertTrue(all(20 <= s["years"] <= 30 for s in q))

    def test_forced_path_covers_the_pack_in_its_order(self):
        q = self.shocks["quarters"]
        codes = [z["code"] for z in b.build_pack(inputs=h.load_inputs_2008(shocks=self.shocks))["zones"]]
        self.assertTrue(all(len(s["forced"]) == len(codes) for s in q))
        self.assertAlmostEqual(sum(sum(s["forced"]) for s in q[4:8]), 0.432 * 58686, delta=300)  # filed in 2008
        self.assertEqual(codes, [p.code for p in b.Geo().provinces])
        madrid = codes.index("28")
        self.assertAlmostEqual(q[4]["forced"][madrid], 0.432 * 1247, delta=2)

    def test_household_growth_of_the_path_matches_the_epa(self):
        hh = 17.0e6
        for s in self.shocks["quarters"]:
            hh += s["natural"] * hh + s["intl"]
        self.assertGreater(hh, 19.2e6)  # EPA: 17.1 million in 2008Q3, 19.8 in 2025Q3
        self.assertLess(hh, 20.4e6)
        self.assertTrue(all(abs(s["natural"]) < 0.01 for s in self.shocks["quarters"]))

    def test_arrivals_go_where_people_went(self):
        q = self.shocks["quarters"]
        codes = [p.code for p in b.Geo().provinces]
        self.assertTrue(all(len(s["arrivals"]) == 52 for s in q))
        for s in q:
            self.assertAlmostEqual(sum(s["arrivals"]), s["intl"], delta=10)  # rounding of 52 figures
        total = {c: sum(s["arrivals"][k] for s in q) for k, c in enumerate(codes)}
        self.assertGreater(total["29"], 0)  # Malaga gained people from 2008 to 2025
        self.assertLess(total["49"], 0)  # Zamora lost them

    def test_targets_have_every_province(self):
        for name in ("price_appraisal", "sales", "completions"):
            with self.subTest(name=name):
                df = self.targets[name]
                zones = set(df["zone"])
                self.assertEqual(len(zones - {"es"}), 52)
                self.assertFalse(df["value"].isna().any())

    def test_household_target_ends_at_the_count_of_the_ine(self):
        df = self.targets["households"]
        es = df[df.zone == "es"].set_index("period")["value"]
        self.assertEqual((len(set(df.zone)), len(es)), (53, 72))
        self.assertAlmostEqual(es["2025Q4"] / 19_709_515, 1, delta=0.02)  # ECP, 1 October 2025; ours comes from census and EPA
        self.assertAlmostEqual(es["2008Q1"] / 17.0e6, 1, delta=0.01)

    def test_rent_lacks_only_foral_provinces(self):
        zones = set(self.targets["rent_serpavi"]["zone"])
        self.assertGreaterEqual(len(zones), 48)
        self.assertTrue({p.code for p in b.Geo().provinces} - zones <= h.SERPAVI_FORAL)

    def test_pack_2008(self):
        pack = b.build_pack(inputs=h.load_inputs_2008(shocks=self.shocks))
        self.assertEqual((pack["id"], len(pack["zones"])), ("es-2008", 52))
        stock = sum(sum(z["D"].values()) for z in pack["zones"])
        hh = sum(z["D"]["ownocc"] + sum(z["occupied"].values()) for z in pack["zones"])
        self.assertTrue(23e6 < stock < 25.2e6, stock)  # below the 25.2 M dwellings of the 2011 census
        self.assertTrue(16.8e6 < hh < 17.1e6, hh)  # EPA: 16.9 M around 1 January 2008, 1.1 M fewer than at the census
        madrid = next(z for z in pack["zones"] if z["id"] == "madrid")
        self.assertTrue(250_000 < madrid["P"] < 350_000, madrid["P"])  # 2008Q1 appraisal x 90 m2
        self.assertEqual(pack["baseShock"]["i"], self.shocks["quarters"][0]["i"])
        self.assertIn("stock_rollback", pack["meta"]["assumptions"])
        # The boom still under way: the first ten quarters deliver what MIVAU recorded for 2008-2010Q2.
        first_year = sum(sum(z["pipe0"][:4]) for z in pack["zones"])
        self.assertTrue(550_000 < first_year < 700_000, first_year)  # 2008: about 630,000 completions
        self.assertTrue(all(len(z["pipe0"]) == 10 for z in pack["zones"]))
        starts = sum(4 * z["starts0"] * sum(z["D"].values()) for z in pack["zones"])
        self.assertTrue(150_000 < starts < 300_000, starts)  # 2008 starts = completions of 2010-2011

    def test_bust_in_the_targets(self):
        p = self.targets["price_appraisal"]
        es = p[p.zone == "es"].set_index("period")["value"]
        trough = es.loc["2008Q1":"2015Q4"].min() / es.loc["2008Q1"]
        self.assertTrue(0.55 < trough < 0.8, trough)  # appraisals fell about 30 % (MIVAU)


if __name__ == "__main__":
    unittest.main()
