"""Tests of the F3 B3 fit: credit path, model output to tidy frame, residuals against the backtest targets."""
import math
import sys
import unittest
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
import fit_es as f  # noqa: E402


def tidy(series: str, rows: list[tuple[str, str, float]]) -> pd.DataFrame:
    return pd.DataFrame([(series, z, p, v) for z, p, v in rows], columns=["series", "zone", "period", "value"])


def quarters(first_year: int, n: int) -> list[str]:
    return [f"{first_year + k // 4}Q{k % 4 + 1}" for k in range(n)]


class CreditPath(unittest.TestCase):
    def test_falls_linearly_to_the_base_and_stays(self):
        p = f.dsti_path(12, 0.55, 1.0, base=0.35)
        self.assertEqual(len(p), 12)
        self.assertAlmostEqual(p[0], 0.55)
        self.assertAlmostEqual(p[2], 0.55 - 0.2 * 2 / 4)
        self.assertTrue(all(abs(x - 0.35) < 1e-12 for x in p[4:]))

    def test_refuses_a_non_positive_span(self):
        with self.assertRaises(ValueError):
            f.dsti_path(4, 0.5, 0.0)

    def test_shock_file_carries_the_path_and_keeps_the_rest(self):
        shocks = {"start": "2008Q1", "quarters": [{"i": 0.05}, {"i": 0.04}], "meta": {"x": 1}}
        out = f.with_credit(shocks, [0.5, 0.4])
        self.assertEqual(out["quarters"], [{"i": 0.05, "dsti": 0.5}, {"i": 0.04, "dsti": 0.4}])
        self.assertNotIn("dsti", shocks["quarters"][0])  # the input is not modified


class ModelFrame(unittest.TestCase):
    def test_step_t_output_is_quarter_t(self):
        out = {"start": "2008Q1", "series": [
            {"t": 0, "zones": [{"id": "a", "price": 1.0, "rent": 5.0, "transactions": 0.0, "completions": 0.0}]},
            {"t": 1, "zones": [{"id": "a", "price": 2.0, "rent": 6.0, "transactions": 7.0, "completions": 8.0}]},
            {"t": 2, "zones": [{"id": "a", "price": 3.0, "rent": 7.0, "transactions": 9.0, "completions": 10.0}]},
        ]}
        m = f.model_frame(out, {"a": "01"})
        price = m[m.series == "price"].set_index("period")["value"]
        self.assertEqual(price.to_dict(), {"2008Q1": 2.0, "2008Q2": 3.0})
        self.assertEqual(set(m.zone), {"01"})

    def test_a_null_value_is_an_error_not_a_crash(self):
        out = {"start": "2008Q1", "series": [{"t": 0, "zones": []}, {"t": 1, "zones": [{"id": "a", "price": None}]}]}
        with self.assertRaises(ValueError):
            f.model_frame(out, {"a": "01"})

    def test_refuses_output_without_a_start(self):
        with self.assertRaises(ValueError):
            f.model_frame({"series": []}, {})


class Residuals(unittest.TestCase):
    def setUp(self):
        qs = quarters(2008, 12)
        rng = np.random.default_rng(1)
        self.price = [100 * math.exp(-0.03 * k) * (1 + 0.01 * rng.standard_normal()) for k in range(12)]
        self.sales = [50 + 10 * math.sin(k) for k in range(12)]
        self.targets = {
            "price_appraisal": tidy("price_appraisal", [("01", q, v) for q, v in zip(qs, self.price)]),
            "sales": tidy("sales", [("01", q, v) for q, v in zip(qs, self.sales)]),
            "rent_serpavi": tidy("rent_serpavi", [("01", "2009", 400.0), ("01", "2010", 380.0)]),
            "completions": tidy("completions", [("01", "2008", 1000.0), ("01", "2009", 600.0), ("01", "2010", 300.0)]),
        }
        self.qs = qs

    def model(self, scale=3.0, completions=(250.0, 150.0, 75.0)) -> pd.DataFrame:
        rows = []
        for k, q in enumerate(self.qs):
            year = int(q[:4])
            rows += [("price", "01", q, scale * self.price[k]), ("transactions", "01", q, scale * self.sales[k]),
                     ("rent", "01", q, scale * {2008: 1.0, 2009: 400.0, 2010: 380.0}[year]),
                     ("completions", "01", q, completions[year - 2008])]
        return pd.DataFrame(rows, columns=["series", "zone", "period", "value"])

    def test_zero_when_the_model_moves_like_the_data(self):
        r, stats = f.residuals(self.model(), self.targets)
        self.assertLess(float(np.abs(r).max()), 1e-12)
        self.assertEqual(stats["price"]["n"], 11)  # the first quarter is the index base
        self.assertEqual(stats["rent"]["n"], 1)  # 2010 against 2009
        self.assertEqual(stats["completions"]["n"], 3)  # levels: every year counts

    def test_completions_are_levels_not_an_index(self):
        r, stats = f.residuals(self.model(completions=(500.0, 300.0, 150.0)), self.targets)
        self.assertGreater(stats["completions"]["rmse_log"], 0.6)
        self.assertLess(stats["price"]["rmse_log"], 1e-12)

    def test_a_model_zero_is_a_large_residual_not_a_lost_row(self):
        zero = self.model(completions=(250.0, 0.0, 75.0))
        r0, _ = f.residuals(self.model(), self.targets)
        r, stats = f.residuals(zero, self.targets)
        self.assertEqual(len(r), len(r0))
        self.assertTrue(np.all(np.isfinite(r)))
        self.assertGreater(stats["completions"]["rmse_log"], 1.0)

    def test_missing_data_periods_are_skipped(self):
        t = dict(self.targets)
        t["price_appraisal"] = t["price_appraisal"].drop(index=[3, 4])
        _, stats = f.residuals(self.model(), t)
        self.assertEqual(stats["price"]["n"], 9)

    def test_each_series_weighs_the_same_whatever_its_length(self):
        bad = self.model()
        bad.loc[bad.series == "price", "value"] *= np.exp(0.1 * np.arange(12))
        bad.loc[bad.series == "transactions", "value"] *= np.exp(0.1 * np.arange(12))
        r, stats = f.residuals(bad, self.targets)
        self.assertAlmostEqual(stats["price"]["weighted_sse"] / stats["price"]["sse_log"],
                               1 / (stats["price"]["n"] * stats["price"]["scale"] ** 2))
        self.assertAlmostEqual(float(r @ r), sum(s["weighted_sse"] for s in stats.values()))


class Optimiser(unittest.TestCase):
    def test_near_bound_means_within_one_percent_of_the_range(self):
        names = [t.name for t in f.THETA]
        x = [t.x0 for t in f.THETA]
        end = names.index("dstiEnd")
        x[end] = 0.250261  # the first fit: 0.1 % of the range above the bound
        self.assertEqual(f.near_bound(x), ["dstiEnd"])

    def test_best_point_is_the_cheapest_evaluated(self):
        cache = {(1.0,): (np.array([2.0]), {}), (2.0,): (np.array([1.0]), {}), (3.0,): (np.full(1, 10.0), {"failed": "x"})}
        self.assertEqual(f.best_point(cache), (2.0,))

    def test_a_transient_failure_is_retried_once(self):
        class Flaky(f.Model):
            def __init__(self):
                self.cache, self.size, self.log_path, self.calls = {}, None, None, 0
                self.targets = {}
                import threading
                self.lock = threading.Lock()

            def frame(self, x):
                self.calls += 1
                if self.calls == 1:
                    raise RuntimeError("out of memory")
                return pd.DataFrame(columns=["series", "zone", "period", "value"])

        m = Flaky()
        orig = f.residuals
        f.residuals = lambda model, targets: (np.zeros(3), {"ok": True})
        try:
            r, stats = m.evaluate([1.0])
        finally:
            f.residuals = orig
        self.assertEqual((m.calls, stats), (2, {"ok": True}))


class Theta(unittest.TestCase):
    def test_every_free_parameter_has_a_default_inside_its_bounds(self):
        for t in f.THETA:
            self.assertLess(t.lo, t.hi, t.name)
            self.assertTrue(t.lo <= t.x0 <= t.hi, t.name)

    def test_split_puts_engine_parameters_in_params_and_credit_apart(self):
        x = [t.x0 for t in f.THETA]
        params, credit = f.split(x)
        self.assertEqual(set(credit), {"dsti0", "dstiYears", "dstiEnd"})
        self.assertNotIn("dsti0", params)
        self.assertEqual(params["kappaP"], next(t.x0 for t in f.THETA if t.name == "kappaP"))


if __name__ == "__main__":
    unittest.main()
