"""Tests of the F3 B3 fit: credit path, model output to tidy frame, residuals against the backtest targets."""
import math
import sys
import json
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
        out = f.with_credit(shocks, {"dsti": [0.5, 0.4]})
        self.assertEqual(out["quarters"], [{"i": 0.05, "dsti": 0.5}, {"i": 0.04, "dsti": 0.4}])
        self.assertNotIn("dsti", shocks["quarters"][0])  # the input is not modified


    def test_loans_fall_to_the_trough_and_come_back(self):
        p = f.loans_path(24, depth=0.5, trough=2.0, back=2.0)
        self.assertEqual((p[0], p[8], p[16], p[23]), (1.0, 0.5, 1.0, 1.0))
        self.assertAlmostEqual(p[4], 0.75)
        self.assertEqual(f.loans_path(3, 0.0, 2.0, 2.0), [1.0, 1.0, 1.0])
        q = f.loans_path(24, depth=0.6, trough=1.0, back=3.0)  # down in one year, back in three
        self.assertAlmostEqual(q[4], 0.4)
        self.assertAlmostEqual(q[10], 0.7)
        self.assertEqual(q[16], 1.0)


class RentInForce(unittest.TestCase):
    def test_follows_new_contracts_at_the_turnover_rate(self):
        m = tidy("rent", [("01", q, v) for q, v in zip(quarters(2008, 4), [100.0, 200.0, 200.0, 200.0])]
                 + [("02", q, 50.0) for q in quarters(2008, 4)])
        out = f.rent_in_force(pd.concat([m, tidy("price", [("01", "2008Q1", 7.0)])]), 0.1)
        one = out[(out.series == "rent") & (out.zone == "01")].sort_values("period").value.tolist()
        np.testing.assert_allclose(one, [100.0, 110.0, 119.0, 127.1])
        self.assertTrue((out[(out.series == "rent") & (out.zone == "02")].value == 50.0).all())
        self.assertEqual(out[out.series == "price"].value.tolist(), [7.0])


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
        self.assertEqual(stats["sales"]["n"], 8)  # the base is the mean of 2008: one quarter is seasonal noise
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


class Tolerance(unittest.TestCase):
    def setUp(self):
        qs = quarters(2008, 72)
        v = [100 * math.exp(-0.36 * min(k, 24) / 24 + 0.2 * max(0, k - 24) / 48) for k in range(72)]  # trough 2014Q1
        self.v, self.qs = v, qs
        rent = [300.0 + 5 * k for k in range(14)]
        self.targets = {
            "price_appraisal": tidy("price_appraisal", [(z, q, x) for z in ("01", "es") for q, x in zip(qs, v)]),
            "sales": tidy("sales", [(z, q, x) for z in ("01", "es") for q, x in zip(qs, v)]),
            "rent_serpavi": tidy("rent_serpavi", [("01", str(2011 + k), r) for k, r in enumerate(rent)]),
        }
        self.rent = rent

    def frame(self, price) -> pd.DataFrame:
        rows = [("price", "01", q, p) for q, p in zip(self.qs, price)]
        rows += [("transactions", "01", q, x) for q, x in zip(self.qs, self.v)]
        rows += [("rent", "01", q, self.rent[min(max(int(q[:4]) - 2011, 0), 13)]) for q in self.qs]
        return pd.DataFrame(rows, columns=["series", "zone", "period", "value"])

    def test_the_data_pass_their_own_test(self):
        t = f.tolerance(self.frame([7 * x for x in self.v]), self.targets, {"01": 1.0}, {"01": 1.0})
        self.assertTrue(all(c["ok"] for c in t.values()), t)
        self.assertEqual(t["price_trough"]["model"], "2014Q1")

    def test_a_slow_glide_fails_on_the_trough(self):
        t = f.tolerance(self.frame([100 * math.exp(-0.3 * k / 71) for k in range(72)]), self.targets, {"01": 1.0}, {"01": 1.0})
        self.assertFalse(t["price_trough"]["ok"])
        self.assertFalse(t["price_fall_2008_2013"]["ok"])

    def off(self, series: str, by: float, after: str) -> dict:
        m = self.frame(self.v)
        m.loc[(m.series == series) & (m.period >= after), "value"] *= by
        return f.tolerance(m, self.targets, {"01": 1.0}, {"01": 1.0})

    def test_each_limit_sits_where_the_spec_puts_it(self):
        for check, series, limit, after in (
                ("price_mape", "price", 0.10, "2008Q2"), ("price_province_median", "price", 0.15, "2008Q2"),
                ("price_province_worst", "price", 0.30, "2008Q2"), ("rent_mape", "rent", 0.10, "2012"),
                ("rent_province_median", "rent", 0.15, "2012"), ("sales_mape", "transactions", 0.25, "2009")):
            self.assertTrue(self.off(series, 1 + limit - 0.005, after)[check]["ok"], check)
            self.assertFalse(self.off(series, 1 + limit + 0.005, after)[check]["ok"], check)

    def test_the_sales_cycle_needs_both_turns(self):
        self.assertFalse(self.off("transactions", 0.5, "2014")["sales_cycle"]["ok"])  # falls, then falls again
        self.assertFalse(self.off("transactions", 2.0, "2013")["sales_cycle"]["ok"])  # rises from the start

    def test_sales_start_from_the_mean_of_their_first_year(self):
        m = self.frame(self.v)
        year = m[(m.series == "transactions") & (m.period < "2009")].index
        m.loc[year, "value"] = m.loc[year, "value"].sum() * np.array([0.4, 0.2, 0.2, 0.2])
        self.assertAlmostEqual(f.tolerance(m, self.targets, {"01": 1.0}, {"01": 1.0})["sales_mape"]["model"], 0.0, places=4)

    def test_the_peak_is_the_one_before_the_bust(self):
        last = [*self.v[:-1], 300.0]  # a later maximum is not the peak of 2008
        self.assertEqual(f.tolerance(self.frame(last), self.targets, {"01": 1.0}, {"01": 1.0})["price_peak"]["model"], "2008Q1")

    def test_prices_weigh_by_stock_and_rents_by_let_dwellings(self):
        one = self.frame(self.v)
        two = one.assign(zone="02")
        two.loc[two.series == "price", "value"] = 100.0  # flat price
        two.loc[(two.series == "rent") & (two.period >= "2012"), "value"] *= 2
        t = dict(self.targets)
        t["rent_serpavi"] = pd.concat([t["rent_serpavi"], t["rent_serpavi"].assign(zone="02")])
        out = f.tolerance(pd.concat([one, two]), t, {"01": 1.0, "02": 0.0}, {"01": 0.0, "02": 1.0})
        self.assertAlmostEqual(out["price_mape"]["model"], 0.0, places=4)
        self.assertGreater(out["rent_mape"]["model"], 0.5)

    def test_a_missing_province_is_an_error(self):
        with self.assertRaises(ValueError):
            f.tolerance(self.frame(self.v), self.targets, {"01": 1.0, "02": 1.0}, {"01": 1.0, "02": 1.0})


class Variants(unittest.TestCase):
    def test_base_keeps_the_new_structure_off(self):
        free = [t.name for t in f.variant("base")]
        for name in ("priceDown", "startsTheta", "loansDepth", "expGain", "forcedShare", "anchor", "anchorStock"):
            self.assertNotIn(name, free)
        params, credit = f.split([t.x0 for t in f.variant("base")], f.variant("base"))
        self.assertNotIn("priceDown", params)
        self.assertNotIn("loansDepth", credit)

    def test_each_variant_adds_to_the_base(self):
        base = {t.name for t in f.variant("base")}
        for v in f.VARIANTS:
            self.assertTrue(base <= {t.name for t in f.variant(v)}, v)
        self.assertEqual({t.name for t in f.variant("all")}, {t.name for t in f.THETA})

    def test_starts_are_repeatable_and_inside_the_bounds(self):
        free = f.variant("all")
        a, b = f.starting_points(free, 4), f.starting_points(free, 4)
        np.testing.assert_array_equal(a, b)
        np.testing.assert_array_equal(a[0], [t.x0 for t in free])
        for x in a:
            self.assertTrue(all(t.lo <= v <= t.hi for t, v in zip(free, x)))

    def test_a_new_parameter_does_not_move_the_starts_of_the_others(self):
        full = {t.name: list(x) for t, x in zip(f.THETA, np.array(f.starting_points(f.THETA, 4)).T)}
        orig, f.THETA = f.THETA, f.THETA[:-3]
        try:
            for t, x in zip(f.THETA, np.array(f.starting_points(f.THETA, 4)).T):
                self.assertEqual(full[t.name], list(x), t.name)
        finally:
            f.THETA = orig

    def test_comparison_leaves_out_fits_made_by_an_older_script(self):
        import tempfile
        from pathlib import Path
        new = {"theta": {"a": 1}, "cost_fit": 1.0, "stats_fit": {}, "tolerance": {}, "near_bound": [], "build_more": {"price_2025Q4": -0.1}}
        orig = f.OUT
        with tempfile.TemporaryDirectory() as tmp:
            f.OUT = Path(tmp)
            try:
                for name, m in (("base", {k: v for k, v in new.items() if k != "build_more"}), ("anchor", new)):
                    (f.OUT / name).mkdir()
                    (f.OUT / name / "mode.json").write_text(json.dumps(m), encoding="utf-8")
                with self.assertLogs("fit_es", "WARNING"):
                    table = f.comparison()
            finally:
                f.OUT = orig
        self.assertEqual(list(table.variant), ["anchor"])

    def test_building_more_is_measured_against_the_same_world(self):
        class Fake(f.Model):
            def __init__(self):
                self.stock = self.let = {"01": 1.0}

            def frame(self, x, policy=None):
                p = 90.0 if policy == {"startsMultiplier": 1.5} else 100.0
                return pd.DataFrame([(s, "01", "2025Q4", v) for s, v in (("price", p), ("rent", p + 5), ("completions", 200 - p))],
                                    columns=["series", "zone", "period", "value"])

        out = f.build_more(Fake(), [0.0])
        self.assertEqual(out, {"starts": 1.5, "completions": 0.1, "price_2025Q4": -0.1, "rent_2025Q4": -0.0952})

    def test_variants_start_from_the_same_values_of_what_they_share(self):
        every = [dict(zip((t.name for t in f.THETA), x)) for x in f.starting_points(f.variant("all"), 4)]
        for v in f.VARIANTS:
            free = f.variant(v)
            for x, full in zip(f.starting_points(free, 4), every):
                self.assertEqual([full[t.name] for t in free], list(x), v)


class Optimiser(unittest.TestCase):
    def test_the_jacobian_never_leaves_the_bounds(self):
        seen = []

        class Fake(f.Model):
            def __init__(self):
                self.free, self.workers = f.variant("base"), 2

            def fun(self, x):
                seen.append(np.array(x))
                return np.array([float(np.sum(x))])

        m = Fake()
        jac = m.jac(np.array([t.hi for t in m.free]))
        np.testing.assert_allclose(jac, np.ones((1, len(m.free))), rtol=1e-6)
        self.assertTrue(all(t.lo <= v <= t.hi for x in seen for t, v in zip(m.free, x)))

    def test_one_failed_variant_does_not_stop_the_rest(self):
        def fake(name, *_):
            if name == "b3c":
                raise RuntimeError("engine failed")
            return {"cost_fit": 1.0}

        orig, f.fit = f.fit, fake
        try:
            with self.assertLogs("fit_es", "ERROR"):
                done = f.fit_all(["base", "b3c", "anchor"], 1, 1, 1)
        finally:
            f.fit = orig
        self.assertEqual(sorted(done), ["anchor", "base"])

    def test_near_bound_means_within_one_percent_of_the_range(self):
        free = f.variant("base")
        x = [t.x0 for t in free]
        x[[t.name for t in free].index("dstiEnd")] = 0.250261  # the first fit: 0.1 % of the range above the bound
        self.assertEqual(f.near_bound(x, free), ["dstiEnd"])

    def test_best_point_is_the_cheapest_evaluated(self):
        cache = {(1.0,): (np.array([2.0]), {}), (2.0,): (np.array([1.0]), {}), (3.0,): (np.full(1, 10.0), {"failed": "x"})}
        self.assertEqual(f.best_point(cache), (2.0,))

    def test_a_transient_failure_is_retried_once(self):
        class Flaky(f.Model):
            def __init__(self):
                self.cache, self.size, self.log_path, self.calls, self.free = {}, None, None, 0, f.THETA[:1]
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
        self.assertEqual(set(credit), {"dsti0", "dstiYears", "dstiEnd", "loansDepth", "loansTrough", "loansBack"})
        self.assertNotIn("dsti0", params)
        self.assertEqual(params["kappaP"], next(t.x0 for t in f.THETA if t.name == "kappaP"))


if __name__ == "__main__":
    unittest.main()
