"""Tests for sensitivity_es. Run: .venv/Scripts/python.exe -m unittest scripts/test_sensitivity_es.py"""
from __future__ import annotations

import math
import sys
import unittest
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
import sensitivity_es as s  # noqa: E402


class Indices(unittest.TestCase):
    def test_ishigami_function_gives_its_known_indices(self):
        x = 2 * math.pi * s.saltelli_sample(3, 4096) - math.pi
        y = np.sin(x[:, 0]) + 7 * np.sin(x[:, 1]) ** 2 + 0.1 * x[:, 2] ** 4 * np.sin(x[:, 0])
        t = s.sobol_indices(y + 1000, 3, boot=50)  # a large mean must not spoil them
        for got, want in zip(t["first"], (0.3139, 0.4424, 0.0)):
            self.assertAlmostEqual(got, want, delta=0.03)
        for got, want in zip(t["total"], (0.5576, 0.4424, 0.2437)):
            self.assertAlmostEqual(got, want, delta=0.03)
        self.assertTrue((t.total_lo <= t.total).all() and (t.total <= t.total_hi).all())

    def test_a_failed_run_drops_its_row_and_not_the_rest(self):
        x = s.saltelli_sample(2, 256)
        y = 3 * x[:, 0] + x[:, 1]
        y[300] = np.nan  # row 44 of block B
        t = s.sobol_indices(y, 2, boot=20)
        self.assertEqual(t.rows[0], 255)
        self.assertAlmostEqual(t["first"][0], 0.9, delta=0.05)

    def test_an_output_that_never_moves_has_no_drivers(self):
        t = s.sobol_indices(np.full(4 * 16, 2.0), 2, boot=5)
        self.assertEqual(list(t.total), [0, 0])


class Routes(unittest.TestCase):
    def test_counts_the_tests_where_building_lowers_the_effort_more(self):
        y = pd.DataFrame({"supply_effort": [-0.2, -0.05, -0.1, np.nan], "publicAction_effort": [-0.1, -0.1, -0.05, -0.1]})
        self.assertEqual(s.building_wins(y), 0.667)


class Ranges(unittest.TestCase):
    def test_fitted_ranges_stay_in_bounds_and_open_at_a_bound(self):
        theta = {t.name: t.x0 for t in s.f.THETA} | {"omega": 0.0, "lambda": 0.9}
        fac = s.factors(theta)
        bounds = {t.name: (t.lo, t.hi) for t in s.f.THETA}
        for k in s.FITTED:
            lo, hi, _ = fac[k]
            self.assertTrue(bounds[k][0] <= lo < hi <= bounds[k][1], k)
        self.assertAlmostEqual(fac["omega"][1], 0.1)


class Identification(unittest.TestCase):
    def test_a_parameter_the_fit_does_not_feel_has_the_widest_interval(self):
        rng = np.random.default_rng(0)
        jac = rng.normal(size=(400, 3))
        jac[:, 1] = 0  # no effect at all
        w = s.half_widths(jac, sigma2=1.0)
        self.assertEqual(w[1], 1.0)
        self.assertAlmostEqual(w[0], 1.96 / 20, delta=0.02)
        twins = np.column_stack([jac[:, 0], jac[:, 0] * 2, jac[:, 2]])  # two that only count together
        w = s.half_widths(twins, sigma2=1.0)
        self.assertEqual(list(w[:2]), [1.0, 1.0])
        self.assertLess(w[2], 0.2)

    def test_each_reason_is_named(self):
        free = [{"name": n, "lo": 0.0, "hi": 1.0} for n in "abcd"]
        mode = {"theta": {"a": 1.0, "b": 0.5, "c": 0.5, "d": 0.5}, "free": free, "near_bound": ["a"], "starts": [
            {"cost_end": 1.0, "theta_end": {"a": 1.0, "b": 0.2, "c": 0.5, "d": 0.5}},
            {"cost_end": 1.02, "theta_end": {"a": 1.0, "b": 0.8, "c": 0.5, "d": 0.5}},
            {"cost_end": 2.0, "theta_end": {"a": 1.0, "b": 0.5, "c": 0.0, "d": 0.0}}]}  # a worse fit says nothing
        t = s.identification(mode, {"a": 0.01, "b": 0.01, "c": 0.9, "d": 0.01}).set_index("parameter")
        self.assertEqual(list(t.why_not), ["at a bound", "starts disagree", "flat cost", ""])
        self.assertEqual(list(t.identified), [False, False, False, True])


if __name__ == "__main__":
    unittest.main()
