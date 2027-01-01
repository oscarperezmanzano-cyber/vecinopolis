"""Run with the project venv: .venv/Scripts/python.exe -m unittest discover -s scripts -p "test_*.py" """
import sys
import unittest
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
import form_rent_es as f  # noqa: E402

ZONES = [f"{i:02d}" for i in range(1, 49)]


def made(effect: float, seed: int = 1) -> pd.DataFrame:
    """Provinces where a good year raises both rents and households, and an outside push raises only rents."""
    rng = np.random.default_rng(seed)
    rows = []
    for z in ZONES:
        level, steep, w = rng.normal(0, 0.3), rng.normal(0, 1), rng.uniform(1, 5)
        for y in range(2011, 2025):
            push, good = steep * (y - 2011) / 10 + rng.normal(0, 0.05), rng.normal(0, 0.05)
            rent = level + 0.02 * (y - 2011) + 0.1 * push + good
            rows.append((z, y, rent, level + 0.01 * (y - 2011) + effect * rent + 0.6 * good + rng.normal(0, 0.005), push, w))
    return pd.DataFrame(rows, columns=["zone", "year", "rent", "homes", "push", "weight"])


class Estimator(unittest.TestCase):
    def test_instrument_recovers_the_effect_that_plain_regression_gets_wrong(self):
        draws = [made(-0.2, s) for s in range(20)]  # one draw alone can land three errors away
        iv = [f.estimate(d, "homes", "rent", ("push",)) for d in draws]
        self.assertAlmostEqual(np.mean([e.b for e in iv]), -0.2, delta=0.02)
        self.assertAlmostEqual(np.mean([e.se for e in iv]), np.std([e.b for e in iv]), delta=0.01)
        self.assertGreater(min(e.first_f for e in iv), 100)
        self.assertGreater(np.mean([f.estimate(d, "homes", "rent").b for d in draws]), 0)

    def test_interval_covers_the_truth_about_nine_times_in_ten(self):
        hits = [(e := f.estimate(made(-0.2, s), "homes", "rent", ("push",))).lo90 <= -0.2 <= e.hi90 for s in range(120)]
        self.assertGreater(np.mean(hits), 0.82)
        self.assertLess(np.mean(hits), 0.97)

    def test_an_instrument_that_says_nothing_shows_it(self):
        d = made(-0.2)
        d["noise"] = np.random.default_rng(5).normal(size=len(d))
        e = f.estimate(d, "homes", "rent", ("noise",))
        self.assertLess(e.first_f, 10)
        lo, hi = map(float, e.ar90.split(".."))
        self.assertGreater(hi - lo, 1)

    def test_matches_the_textbook_formula_with_one_regressor(self):
        d = made(-0.2)
        m = d.assign(**{c: d[c] - d.groupby("zone")[c].transform("mean") - d.groupby("year")[c].transform("mean") + d[c].mean() for c in ("rent", "homes")})
        self.assertAlmostEqual(f.estimate(d, "homes", "rent", weighted=False).b, (m["rent"] @ m["homes"]) / (m["rent"] @ m["rent"]), places=9)


class RobustInterval(unittest.TestCase):
    def test_a_gap_in_the_middle_is_told(self):
        self.assertEqual(f.spans([-0.02, -0.01, 0.0, 0.5, 0.51]), "-0.02..0.00 | 0.50..0.51")
        self.assertEqual(f.spans([0.3]), "0.30..0.30")
        self.assertEqual(f.spans([]), "empty")


class Conversion(unittest.TestCase):
    YOUNG = pd.DataFrame([(2016, 1, 400.0, 260.0, 140.0, 70.0, 1000.0)] * 2, columns=["year", "quarter", "people", "with_parent", "left_home", "homes_of_left", "households"])

    def test_people_who_stay_at_home_become_households_not_formed(self):
        t = f.converted(self.YOUNG).set_index("source")
        # 9.6 points of 400 people per log point of the price, half a household each, over 1,000 households
        self.assertAlmostEqual(t.loc["CEMFI 2026, purchase price", "elasticity"], 0.096 * 400 * 0.5 / 1000)
        self.assertAlmostEqual(t.loc["CEMFI 2026, all through rents", "elasticity"], 0.096 * 1.22 / 0.33 * 0.2)
        self.assertLess(t.loc["CEMFI 2026, all through rents", "lo90"], t.loc["CEMFI 2026, all through rents", "elasticity"])

    def test_the_subsidy_is_read_as_a_fall_of_the_average_rent(self):
        t = f.converted(self.YOUNG).set_index("source")
        fall = -np.log(1 - 210 / 626)
        self.assertAlmostEqual(t.loc["Rental subsidy 2008, highest", "elasticity"], 0.023 / fall / 0.156 * 70 / 1000)


class Panel(unittest.TestCase):
    def test_age_structure_alone_does_not_move_the_household_rate(self):
        rate = dict(zip(f.ADULTS, (0.03, 0.3, 0.55, 0.57, 0.55), strict=True))
        rows = [(z, y, b, 0, float(n), n * rate[b]) for z, mix in (("01", (1, 1, 1, 1, 1)), ("02", (3, 2, 1, 1, 5))) for y in (2011, 2012)
                for b, n in zip(f.ADULTS, mix, strict=True)]
        s = f.standardised(pd.DataFrame(rows, columns=["zone", "year", "band", "abroad", "people", "shared"]), "ln")
        self.assertEqual(s["ln"].round(9).nunique(), 1)

    def test_enclave_uses_the_growth_of_the_rest_of_the_country(self):
        o = pd.DataFrame([(y, 1, z, r, v) for y in f.BASE for z, r, v in (("01", "a", 10.0), ("02", "a", 10.0), ("02", "b", 5.0))]
                         + [(2020, 1, "01", "a", 1000.0), (2020, 1, "02", "a", 20.0), (2020, 1, "02", "b", 5.0)],
                         columns=["year", "quarter", "zone", "region", "people"])
        people = pd.DataFrame([(y, z, 100.0) for y in f.BASE for z in ("01", "02")], columns=["year", "zone", "people"])
        e = f.enclave(o, people).set_index(["zone", "year"])["enclave"]
        self.assertAlmostEqual(e[("01", 2009)], 0.10)
        self.assertAlmostEqual(e[("01", 2020)], 0.20)  # doubled in the rest, whatever happened at home
        self.assertAlmostEqual(e[("02", 2020)], (10 * 100 + 5) / 100)  # origin b lives nowhere else: kept as it was

    def test_an_origin_that_changes_code_is_still_the_same_people(self):
        rows = [(y, 1, z, r, v) for y in f.BASE for z, r, v in (("01", "100", 10.0), ("02", "100", 10.0), ("01", "350", 5.0), ("02", "350", 5.0))]
        rows += [(2020, 1, z, r, v) for z in ("01", "02") for r, v in (("128", 7.0), ("100", 3.0), ("350", 5.0))]
        people = pd.DataFrame([(y, z, 100.0) for y in f.BASE for z in ("01", "02")], columns=["year", "zone", "people"])
        e = f.enclave(pd.DataFrame(rows, columns=["year", "quarter", "zone", "region", "people"]), people).set_index(["zone", "year"])["enclave"]
        self.assertAlmostEqual(e[("01", 2020)], e[("01", 2009)])  # INE moved Romania from "rest of Europe" to its own code

    def test_two_series_of_a_place_that_disagree_are_an_error(self):
        s = lambda v: {"Nombre": "Madrid. Total. Índice. ", "Data": [{"Anyo": 2024, "Valor": v}]}  # noqa: E731
        geo = f.Geo()
        self.assertEqual(f.yearly_by_place([s(1.0), s(1.0)], "Total", geo), {"28": {2024: 1.0}})
        with self.assertRaises(f.PanelError):
            f.yearly_by_place([s(1.0), s(2.0)], "Total", geo)


if __name__ == "__main__":
    unittest.main()
