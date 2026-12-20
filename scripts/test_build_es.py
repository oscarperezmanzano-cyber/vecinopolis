"""Tests for build_es. Helpers always run; the full build runs only when data/raw/es/ has been fetched.
Run: .venv/Scripts/python.exe -m unittest scripts/test_build_es.py"""
from __future__ import annotations

import json
import sys
import unittest
import warnings
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_es as b  # noqa: E402


class Names(unittest.TestCase):
    def setUp(self):
        self.geo = b.Geo()

    def test_publisher_spellings_match_one_province(self):
        cases = {
            "Palmas (Las)": "35", "Palmas, Las": "35", "35 Palmas, Las": "35", "Coruña (A)": "15", "Coruña, A": "15",
            "Alicante/Alacant": "03", "Castellón/Castelló": "12", "Araba/Álava": "01", "Balears (Illes)": "07",
            "Balears, Illes": "07", "Madrid (Comunidad de)": "28", "Murcia (Región de)": "30", "Rioja (La)": "26",
            "Asturias (Principado de )": "33", "Navarra (Comunidad Foral de)": "31", "Valencia/València": "46",
            "Almería           ": "04", "Bizkaia": "48", "Gipuzkoa": "20", "Santa Cruz de Tenerife": "38",
        }
        for name, code in cases.items():
            with self.subTest(name=name):
                self.assertEqual(self.geo.province(name), code)

    def test_regions_and_aggregates_are_not_provinces(self):
        for name in ["Andalucía", "Canarias", "Comunitat Valenciana", "Ceuta y Melilla", "TOTAL NACIONAL",
                     "Castilla - La Mancha", "País Vasco", "Cataluña", "", "Total Nacional"]:
            with self.subTest(name=name):
                self.assertIsNone(self.geo.province(name))

    def test_region_names(self):
        self.assertEqual(self.geo.region("Castilla - La Mancha"), "08")
        self.assertEqual(self.geo.region("Madrid, Comunidad de"), "13")
        self.assertEqual(self.geo.region("Comunitat Valenciana"), "10")
        self.assertIsNone(self.geo.region("Albacete"))

    def test_spanish_numbers(self):
        self.assertEqual(b.es_number("26.623.708"), 26623708.0)
        self.assertEqual(b.es_number("1.234,5"), 1234.5)
        self.assertEqual(b.es_number(1788.4), 1788.4)
        for blank in ["", "..", None, "n.r", "abc"]:
            with self.subTest(blank=blank):
                self.assertNotEqual(b.es_number(blank), b.es_number(blank))  # NaN

    def test_distances(self):
        p = {x.code: x for x in self.geo.provinces}
        d = b.distance_matrix([p["28"], p["08"], p["35"]])
        self.assertAlmostEqual(d[0][1], 505 / 400, delta=0.05)  # Madrid-Barcelona about 505 km
        self.assertGreater(d[0][2], d[0][1] + 1)  # the sea crossing to Las Palmas costs extra
        self.assertEqual(d, [list(r) for r in zip(*d)])


class Completions(unittest.TestCase):
    """MIVAU yearly tables: a title block, a header row of years above TOTAL NACIONAL, then regions and provinces."""

    def frame(self, rows):
        import pandas as pd
        head = [["", "Tabla 3.2. Vivienda libre.", "", "", "", ""], ["", "", 2021.0, 2022.0, 2023.0, 2024.0]]
        return pd.DataFrame(head + [["", n, *v] for n, v in rows])

    def test_median_of_the_last_years_per_province(self):
        geo = b.Geo()
        rows = [("TOTAL NACIONAL", [9, 9, 9, 9]), ("Andalucía", [5, 5, 5, 5]), ("Almería           ", [100, 200, 300, 0]),
                ("Madrid (Comunidad de)", [1, 2, "ND", 4]), ("Canarias", [7, 7, 7, 7])]
        got = b.completions_from_frame(self.frame(rows), geo, years=3)
        self.assertEqual(set(got), {"04", "28"})  # regions and the national total are not provinces
        self.assertEqual(got["04"], 200)  # median of 2022-2024: 200, 300, 0
        self.assertEqual(got["28"], 3)  # ND is skipped: median of 2, 4

    def test_non_finite_values_are_missing(self):
        geo = b.Geo()
        got = b.completions_from_frame(self.frame([("TOTAL NACIONAL", [9, 9, 9, 9]), ("Almería", [float("inf"), "1e999", 4, 6])]), geo, years=4)
        self.assertEqual(got["04"], 5)  # inf is skipped like ND: median of 4, 6

    def test_takes_the_latest_years_by_value_not_by_position(self):
        import pandas as pd
        geo = b.Geo()
        head = [["", "Tabla", "", "", ""], ["", "", 2024.0, 2023.0, 2022.0]]
        rows = [["", "TOTAL NACIONAL", 1, 1, 1], ["", "Almería", 10, 20, 1000]]
        self.assertEqual(b.completions_from_frame(pd.DataFrame(head + rows), geo, years=2)["04"], 15)  # 2023-2024
        dup = [["", "Tabla", "", "", ""], ["", "", 2023.0, 2023.0, 2024.0]]
        with self.assertRaises(b.BuildError):
            b.completions_from_frame(pd.DataFrame(dup + rows), geo, years=2)

    def test_rejects_a_table_without_years_or_total(self):
        geo = b.Geo()
        import pandas as pd
        with self.assertRaises(b.BuildError):
            b.completions_from_frame(pd.DataFrame([["", "Almería", 1.0]]), geo, years=3)
        with self.assertRaises(b.BuildError):
            b.completions_from_frame(self.frame([("Almería", ["ND", "ND", "ND", "ND"])]), geo, years=3)


class ProvinceIncome(unittest.TestCase):
    """Regional ECV income scaled to each province by the ADRH (tax-based) income per household."""

    def setUp(self):
        self.geo = b.Geo()
        self.prov = {p.code: p for p in self.geo.provinces}

    def args(self, **over):
        inc_p = {"29": 36000.0, "23": 31000.0, "28": 52000.0}
        inc_r = {"01": 34000.0, "13": 52000.0}
        pop = {"29": 1_800_000.0, "23": 620_000.0, "28": 7_000_000.0}
        size = {"29": 2.5, "23": 2.5, "28": 2.5}
        hh = {"29": 720_000.0, "23": 248_000.0, "28": 2_800_000.0}
        a = dict(inc_p=inc_p, inc_r=inc_r, pop=pop, size=size, households=hh, provinces=[self.prov[c] for c in ("29", "23", "28")])
        a.update(over)
        return a

    def test_ratio_to_the_region(self):
        r = b.province_income_ratio(**self.args())
        self.assertAlmostEqual(r["29"], 36000 / 34000)
        self.assertAlmostEqual(r["23"], 31000 / 34000)
        self.assertAlmostEqual(r["28"], 1.0)  # single-province region

    def test_a_city_row_read_as_the_province_is_caught(self):
        # Malaga city has ~590,000 people against 1.8 million in the province: households would not match the ECP.
        with self.assertRaises(b.BuildError):
            b.province_income_ratio(**self.args(pop={"29": 590_000.0, "23": 620_000.0, "28": 7_000_000.0}))

    def test_out_of_range_ratio_or_households_fail_as_build_errors(self):
        for over in [dict(inc_p={"29": 1e9, "23": 31000.0, "28": 52000.0}),      # absurd province income
                     dict(inc_r={"01": 1e-320, "13": 52000.0}),                   # denormal region: ratio inf
                     dict(households={"29": 0.0, "23": 248_000.0, "28": 2_800_000.0}),
                     dict(households={"29": float("nan"), "23": 248_000.0, "28": 2_800_000.0}),
                     dict(households={"23": 248_000.0, "28": 2_800_000.0})]:
            with self.subTest(over=over), self.assertRaises(b.BuildError):
                b.province_income_ratio(**self.args(**over))

    def test_strict_lookup_rejects_two_different_values_for_one_place(self):
        doc = [{"Nombre": "Málaga. Dato base. Renta neta media por hogar. ", "Data": [{"Anyo": 2024, "Valor": 28000.0}]},
               {"Nombre": "Málaga. Dato base. Renta neta media por hogar. ", "Data": [{"Anyo": 2024, "Valor": 35844.0}]}]
        with self.assertRaises(b.BuildError):
            b.unique_by_place(doc, r"\. Renta neta media por hogar", self.geo.province, "adrh_income")
        same = [doc[1], doc[1]]  # a region and its single province carry the same value: fine
        self.assertEqual(b.unique_by_place(same, r"\. Renta neta media por hogar", self.geo.province, "adrh_income"), {"29": 35844.0})

    def test_missing_or_non_finite_values_fail(self):
        with self.assertRaises(b.BuildError):
            b.province_income_ratio(**self.args(inc_p={"29": 36000.0, "23": float("nan"), "28": 52000.0}))
        with self.assertRaises(b.BuildError):
            b.province_income_ratio(**self.args(inc_r={"01": 34000.0}))


@unittest.skipUnless((b.RAW / "manifest.json").exists(), "raw data not fetched")
class FullBuild(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            cls.pack = b.build_pack()

    def test_52_zones_and_national_totals(self):
        zs = self.pack["zones"]
        self.assertEqual(len(zs), 52)
        self.assertEqual(len({z["id"] for z in zs}), 52)
        stock = sum(sum(z["D"].values()) for z in zs)
        self.assertTrue(26_000_000 < stock < 30_000_000, stock)
        hh = sum(z["D"]["ownocc"] + z["occupied"]["rent"] + z["occupied"]["temp"] + z["occupied"]["soc"] for z in zs)
        self.assertTrue(18_500_000 < hh < 21_500_000, hh)

    def test_reproduces_ine_totals(self):
        """F1 acceptance: households equal the ECP national total and the stock equals the census total plus the
        households added since the census (the roll-forward), up to rounding."""
        ecp = next(b.latest_value(s) for s in b._tempus(b.RAW, "households_size")
                   if s["Nombre"].startswith("Total Nacional. Total. Hogares"))
        zs = self.pack["zones"]
        hh = sum(z["D"]["ownocc"] + z["occupied"]["rent"] + z["occupied"]["temp"] + z["occupied"]["soc"] for z in zs)
        self.assertAlmostEqual(hh / ecp, 1, delta=1e-5)
        census = b.load_census(b.RAW, b.Geo())
        stock = sum(sum(z["D"].values()) for z in zs)
        expected = census["total"].sum() + ecp - census["main"].sum()
        self.assertAlmostEqual(stock / expected, 1, delta=1e-5)  # empty stock is the residual, so it closes exactly

    def test_every_zone_is_feasible(self):
        for z in self.pack["zones"]:
            with self.subTest(zone=z["id"]):
                self.assertTrue(all(v >= 0 for v in z["D"].values()))
                self.assertLessEqual(z["occupied"]["rent"], z["D"]["rent"])
                self.assertLessEqual(z["occupied"]["soc"], z["D"]["soc"])
                self.assertLessEqual(z["occupied"]["temp"], b.RHO * z["D"]["temp"])
                self.assertTrue(200 < z["R"] < 3000 and 40_000 < z["P"] < 1_000_000)

    def test_ordering_sanity(self):
        z = {x["code"]: x for x in self.pack["zones"]}
        self.assertGreater(z["28"]["P"], z["13"]["P"])  # Madrid dearer than Ciudad Real
        self.assertGreater(z["07"]["R"], z["49"]["R"])  # Balears dearer than Zamora
        self.assertGreater(z["29"]["D"]["str"], z["42"]["D"]["str"])  # more tourist flats in Malaga than Soria

    def test_households_grow_at_the_recent_pace_of_each_province(self):
        base, zs = self.pack["baseShock"], self.pack["zones"]
        hh = {z["code"]: z["D"]["ownocc"] + sum(z["occupied"].values()) for z in zs}
        gain = {z["code"]: base["natural"] * hh[z["code"]] + a for z, a in zip(zs, base["arrivals"])}
        yearly = 4 * sum(gain.values())
        self.assertTrue(180_000 < yearly < 280_000, yearly)  # ECP: 19.03 to 19.97 million from late 2022 to late 2026
        self.assertGreater(gain["29"] / hh["29"], gain["49"] / hh["49"])  # Malaga gains, Zamora does not
        self.assertEqual(base["intl"], round(sum(base["arrivals"])))

    def test_plays_with_the_parameters_the_backtest_checks(self):
        theta = json.loads((b.ROOT / "data" / "fit" / "es" / b.A("behaviour") / "mode.json").read_text(encoding="utf-8"))["theta"]
        for k in b.FITTED_PARAMS:
            self.assertAlmostEqual(self.pack["params"][k], theta[k], places=4)
        self.assertNotIn("overvalued", self.pack["params"])  # a fact about 2008, not behaviour

    def test_building_rate_from_completions(self):
        """starts0 is recent completions (free + protected) per quarter over the stock; the national flow is
        about 80,000 free plus 10,000 protected dwellings a year (MIVAU 2022-2025)."""
        zs = self.pack["zones"]
        z = {x["code"]: x for x in zs}
        yearly = sum(4 * x["starts0"] * sum(x["D"].values()) for x in zs)
        self.assertTrue(75_000 < yearly < 110_000, yearly)
        for x in zs:
            with self.subTest(zone=x["id"]):
                self.assertTrue(0 < x["starts0"] < 0.005, x["starts0"])
        rate = lambda c: z[c]["starts0"]
        self.assertGreater(rate("29"), rate("49"))  # Malaga builds faster than Zamora
        self.assertGreater(rate("28"), rate("33"))  # Madrid faster than Asturias


if __name__ == "__main__":
    unittest.main()
