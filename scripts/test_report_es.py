"""Tests of the F3 B4 backtest report: indices, errors, naive rules, differences between provinces and stale fits."""
import json
import math
import sys
import unittest
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
import fit_es as f  # noqa: E402
import report_es as r  # noqa: E402


def side(ser: str, zone: str, how: str, model: dict, data: dict) -> pd.DataFrame:
    return r._side(pd.Series(model), pd.Series(data), how).rename_axis("period").reset_index().assign(series=ser, zone=zone)


class Errors(unittest.TestCase):
    def test_an_index_is_judged_from_its_second_period(self):
        years = [str(y) for y in range(2011, 2015)]
        p = pd.concat([side("rent", "01", "index", dict(zip(years, [500, 550, 500, 600])), dict(zip(years, [100, 100, 100, 100]))),
                       side("rent", "es", "index", dict(zip(years, [1, 1, 1, 1])), dict(zip(years, [10, 11, 10, 12])))])
        e = r.errors(p).set_index(["zone", "span"]).loc[("01", "all")]
        self.assertEqual(e.n, 3)
        self.assertAlmostEqual(e.mape, (0.1 + 0 + 0.2) / 3)  # the level (500 against 100) does not count
        self.assertAlmostEqual(e.bias, 0.1)
        self.assertEqual(e.mape_flat, 0)
        self.assertAlmostEqual(e.mape_nation, (0.1 + 0 + 0.2) / 3)

    def test_errors_of_opposite_sign_cancel_in_the_bias_only(self):
        p = pd.concat([side("rent", z, "index", {"2011": 1, "2012": 1.2, "2013": 0.8}, {"2011": 1, "2012": 1, "2013": 1}) for z in ("01", "es")])
        e = r.errors(p).set_index(["zone", "span"]).loc[("01", "all")]
        self.assertAlmostEqual(e.mape, 0.2)
        self.assertAlmostEqual(e.bias, 0.0)

    def test_completions_are_levels_and_the_rules_start_from_the_first_year(self):
        p = pd.concat([side("completions", "01", "level", {"2008": 100, "2009": 60}, {"2008": 200, "2009": 50}),
                       side("completions", "es", "level", {"2008": 1000, "2009": 500}, {"2008": 1000, "2009": 500})])
        e = r.errors(p).set_index(["zone", "span"]).loc[("01", "all")]
        self.assertEqual(e.n, 1)
        self.assertAlmostEqual(e.mape, 0.2)         # 60 against 50
        self.assertAlmostEqual(e.mape_flat, 3.0)    # 200 against 50
        self.assertAlmostEqual(e.mape_nation, 1.0)  # half of 200 against 50

    def test_sales_start_from_the_mean_of_the_first_year(self):
        q = ["2008Q1", "2008Q2", "2009Q1"]
        s = r._side(pd.Series([1, 3, 4], q), pd.Series([10, 10, 5], q), "index_year")
        self.assertEqual(s.model.tolist(), [0.5, 1.5, 2.0])
        self.assertEqual(s.base.tolist(), [True, True, False])


class BetweenProvinces(unittest.TestCase):
    def test_a_model_that_mirrors_the_data_has_correlation_minus_one(self):
        c = pd.DataFrame([{"series": "price", "from": "2013", "to": "2025", "zone": z, "model": -d, "data": d} for z, d in (("01", .1), ("02", .3), ("03", .2))])
        self.assertAlmostEqual(r.apart(c).r[0], -1.0)

    def test_population_of_january_goes_with_the_quarter_before(self):
        h = pd.DataFrame([("01", "2008Q4", 100.), ("01", "2009Q1", 999.), ("01", "2013Q4", 110.), ("01", "2020Q4", 121.)], columns=["zone", "period", "value"])
        d = pd.DataFrame([("01", "2009", 200.), ("01", "2014", 210.), ("01", "2021", 189.)], columns=["zone", "period", "value"])
        c = r.people(h, d).set_index("from")
        self.assertAlmostEqual(c.loc["2009"].model, 0.1)
        self.assertAlmostEqual(c.loc["2014"].model, 0.1)
        self.assertAlmostEqual(c.loc["2014"].data, -0.1)


class Stale(unittest.TestCase):
    ROW = pd.DataFrame([("price", "01", "2008Q1", 100.0)], columns=["series", "zone", "period", "value"])

    def test_refuses_a_fit_of_another_engine(self):
        r.check_fresh(self.ROW, self.ROW)
        with self.assertRaisesRegex(ValueError, "stale"):
            r.check_fresh(self.ROW, self.ROW.assign(value=101.0))
        with self.assertRaisesRegex(ValueError, "do not cover"):
            r.check_fresh(self.ROW, self.ROW.assign(zone="02"))
        with self.assertRaisesRegex(ValueError, "stale"):
            r.check_fresh(self.ROW, self.ROW.assign(value=math.nan))


class Published(unittest.TestCase):
    """The committed report against the committed fit: the same numbers by two routes."""

    @classmethod
    def setUpClass(cls):
        cls.rep = json.loads((r.OUT / "report.json").read_text(encoding="utf-8"))
        cls.mode = r.reference()
        m, _ = r.engine(cls.mode["theta"])
        cls.p = r.pairs(pd.read_csv(f.OUT / "model_fit.csv", dtype={"zone": str, "period": str}), m.targets, m.stock, m.let)

    def test_the_report_is_about_the_reference_fit(self):
        self.assertEqual(self.rep["variant"], f.REFERENCE)
        self.assertEqual(self.rep["tolerance"], self.mode["tolerance"])

    def test_errors_agree_with_the_tolerance_of_the_fit(self):
        e, t = r.errors(self.p), self.mode["tolerance"]
        e = e[e.span == "all"]
        es = e[e.zone == "es"].set_index("series").mape
        prov = e[e.zone != "es"]
        for got, check in ((es.price, "price_mape"), (es.rent, "rent_mape"), (es.sales, "sales_mape"),
                           (prov[prov.series == "price"].mape.median(), "price_province_median"),
                           (prov[prov.series == "price"].mape.max(), "price_province_worst"),
                           (prov[prov.series == "rent"].mape.median(), "rent_province_median")):
            self.assertAlmostEqual(got, t[check]["model"], places=3, msg=check)

    def test_the_committed_errors_are_those_of_the_committed_series(self):
        got = r.errors(self.p).round(4)
        kept = pd.read_csv(r.OUT / "errors.csv", dtype={"zone": str})
        pd.testing.assert_frame_equal(got, kept, atol=2e-4, check_dtype=False)

    def test_the_range_holds_the_reference_value(self):
        ref = [b for b in self.rep["build"] if b["anchorStock"] == 2.3]
        self.assertEqual(len(ref), 1)
        self.assertAlmostEqual(ref[0]["price_2025Q4"], self.mode["build_more"]["price_2025Q4"], places=3)

    def test_every_province_has_price_and_population(self):
        self.assertEqual(len(self.rep["names"]), 52)
        self.assertTrue(all("price" in self.rep["zones"][z] for z in self.rep["names"]))
        pop = pd.read_csv(f.TARGETS / "population.csv", dtype={"zone": str, "period": str})
        self.assertEqual(set(pop.zone), set(self.rep["names"]))
        # INE, 1 January 2021: 47,385,107 people
        self.assertAlmostEqual(pop[pop.period == "2021"].value.sum(), 47_385_107, delta=1)


if __name__ == "__main__":
    unittest.main()
