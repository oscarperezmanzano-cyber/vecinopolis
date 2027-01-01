"""Tests of the census estimate, with made-up towns where the answer is known."""
import sys
import unittest
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
import form_rent_census as F  # noqa: E402

PROVINCES = [p for p in F.REGION if p < 51]
PER_GROUP = {"20-34": 300.0, "35-49": 400.0, "50-64": 400.0, "65+": 400.0}
BASE = {"20-34": 0.3, "35-49": 0.55, "50-64": 0.55, "65+": 0.65}


def made(effect: dict[str, float], seed: int = 1, sample: float = 0.002):
    """Towns where good years raise both rents and households, and scarce land raises only rents. `effect` is the change of
    households per person for each log point of rent."""
    rng = np.random.default_rng(seed)
    cells, towns, land, rent = [], [], [], {}
    for i in range(360):
        town = PROVINCES[i % len(PROVINCES)] * 1000 + 1 + i
        free, good = rng.uniform(0.2, 1), rng.normal(0, 0.03)
        rent[town] = 0.15 - 0.25 * free + good
        for g in F.GROUPS:
            h0 = BASE[g] + rng.normal(0, 0.01)
            h1 = h0 + 0.02 + effect[g] * rent[town] + 0.5 * good + rng.normal(0, sample)
            for year, basis, h in ((2011, "now", h0), (2021, "now", h1), (2021, "before", h1)):
                cells.append((year, basis, town, g, 1, 10, PER_GROUP[g], PER_GROUP[g] * h, 0.0))
        towns.append((town, rng.integers(20_000, 200_000), 2_000, 10_000, 2_000))
        land.append((town, free))
    return (pd.DataFrame(cells, columns=["year", "basis", "town", "band", "spain", "n", "people", "homes", "with_parent"]),
            pd.DataFrame(towns, columns=["town", "people", "abroad", "active", "unemployed"]),
            pd.DataFrame(land, columns=["town", "share_free"]), pd.Series(rent))


def main_of(table):
    return {e.outcome: e for e in table if e.spec == "main"}


class Estimate(unittest.TestCase):
    EFFECT = {"20-34": -0.3, "35-49": -0.1, "50-64": 0.0, "65+": 0.0}

    def test_recovers_each_group_in_units_of_the_parameter(self):
        got, want = [], None
        for s in range(8):
            args = made(self.EFFECT, s)
            want = F.national_shares(args[0]) * pd.Series(self.EFFECT)
            e = main_of(F.specifications(*args))
            got.append([e[g].b for g in F.GROUPS] + [e["35-64"].b, e["all"].b])
        mean = np.mean(got, axis=0)
        np.testing.assert_allclose(mean[:4], want.to_numpy(), atol=0.02)
        self.assertAlmostEqual(mean[4], want["35-49"] + want["50-64"], delta=0.03)
        self.assertAlmostEqual(mean[5], mean[:4].sum(), places=9)

    def test_without_instrument_the_good_years_hide_the_effect(self):
        table = F.specifications(*made(self.EFFECT))
        plain = {e.outcome: e.b for e in table if e.spec == "without instrument"}
        self.assertGreater(plain["35-64"], main_of(table)["35-64"].b)

    def test_shares_turn_people_into_households_of_the_country(self):
        cells = made(self.EFFECT)[0]
        now = cells[(cells["year"] == 2021) & (cells["basis"] == "now")]
        self.assertAlmostEqual(F.national_shares(cells)["65+"], now[now["band"] == "65+"]["people"].sum() / now["homes"].sum())

    def test_all_the_provinces_have_a_region(self):
        self.assertEqual(sorted(F.REGION), list(range(1, 53)))


class Atlas(unittest.TestCase):
    def test_recovers_the_effect_on_every_household(self):
        rng = np.random.default_rng(3)
        index = pd.Series({y: 100 * 1.03 ** (y - 2015) for y in F.ATLAS_YEARS})
        atlas, land, raw = [], [], []
        for i in range(200):
            town, free, level = PROVINCES[i % len(PROVINCES)] * 1000 + 1 + i, rng.uniform(0.2, 1), rng.normal(1, 0.1)
            row = {"CUMUN": f"{town:05d}"}
            for y in F.ATLAS_YEARS:
                good = rng.normal(0, 0.02)
                rent = 2 + level - 0.6 * free * np.log(index[y]) + good
                row[f"ALQM2_LV_M_VC_{y % 100}"] = np.exp(rent)
                size = 1 / (np.exp(-0.7 - 0.2 * rent + 0.5 * good) * 0.8)
                atlas.append((town, y, 42 + rng.normal(), 20.0, 20 + rng.normal(), size, 25.0, 90 + rng.normal(), 50_000))
            raw.append(row)
            land.append((town, free))
        a = pd.DataFrame(atlas, columns=["town", "year", "age", "under18", "over65", "size", "alone", "spanish", "people"])
        land = pd.DataFrame(land, columns=["town", "share_free"])
        check = F.atlas_check(F.atlas_panel(a, land, pd.DataFrame(raw), index, land["town"]))
        for e in check:
            self.assertAlmostEqual(-e.b, 0.2, delta=0.03, msg=e.spec)


class Rents(unittest.TestCase):
    def test_needs_enough_leases_in_both_years(self):
        raw = pd.DataFrame({"CUMUN": ["01001", "02002", "03003"], "BI_ALVHEPCO_TVC_11": [100, 99, None], "BI_ALVHEPCO_TVC_21": [100, 500, 500],
                            "ALQM2_LV_M_VC_11": [5, 5, None], "ALQM2_LV_M_VC_21": [10, 10, 10]})
        r = F.rents(raw)
        self.assertEqual(r.index.tolist(), [1001])
        self.assertAlmostEqual(r.iloc[0], np.log(2))

    def test_a_rent_of_zero_is_no_rent(self):
        raw = pd.DataFrame({"CUMUN": ["01001", "02002"], "BI_ALVHEPCO_TVC_11": [100, 100], "BI_ALVHEPCO_TVC_21": [100, 100],
                            "ALQM2_LV_M_VC_11": [0, 5], "ALQM2_LV_M_VC_21": [10, 10]})
        self.assertEqual(F.rents(raw).index.tolist(), [2002])


class Signs(unittest.TestCase):
    def test_the_robust_interval_changes_sign_with_the_rest(self):
        self.assertEqual([F.flipped(x) for x in ("-0.16..-0.02", "-0.03..3.00", "0.00..1.00", "-3.00..0.08 | 0.59..3.00", "empty", "")],
                         ["0.02..0.16", "-3.00..0.03", "-1.00..0.00", "-3.00..-0.59 | -0.08..3.00", "empty", ""])


class FirstStage(unittest.TestCase):
    def test_sees_a_map_that_moves_rents_and_one_that_does_not(self):
        rng = np.random.default_rng(2)
        index = pd.Series({y: 100 * 1.03 ** (y - 2014) for y in range(2014, 2025)})
        land = pd.DataFrame({"town": [p * 1000 + i for p in PROVINCES for i in range(1, 6)]})
        land["share_free"] = rng.uniform(0.2, 1, len(land))
        raw = pd.DataFrame({"CUMUN": [f"{t:05d}" for t in land["town"]]})
        for y in range(14, 25):
            raw[f"ALQM2_LV_M_VC_{y}"] = np.exp(2 - 0.6 * land["share_free"] * np.log(index[2000 + y]) + rng.normal(0, 0.02, len(land)))
        good = F.first_stage(raw, land, index, land["town"][:100])
        np.testing.assert_allclose(good["coef"], -0.6, atol=0.1)
        self.assertGreater(good["f"].min(), 50)
        self.assertEqual(good["n_towns"].unique().tolist(), [250, 100])
        bad = F.first_stage(raw, land.assign(share_free=rng.permutation(land["share_free"])), index, land["town"][:100])
        self.assertLess(bad["f"].max(), 15)


class Rule(unittest.TestCase):
    def table(self, **change):
        """(formRent, half width) by group."""
        v = {"20-34": (0.08, 0.05), "35-64": (0.05, 0.08), "65+": (0.0, 0.05), **change}
        f = v.pop("f", 20.0)
        return [F.Estimate("main", g, "rent", "IV", -b, h / 1.68, -b - h, -b + h, f, 300, 45) for g, (b, h) in v.items()]

    def test_holds_only_if_the_four_conditions_do(self):
        self.assertTrue(F.verdict(self.table()).holds)
        for name, change in {"first_stage": {"f": 9.9}, "control_65": {"65+": (0.06, 0.05)}, "young": {"20-34": (0.30, 0.10)},
                             "precise": {"35-64": (0.05, 0.11)}}.items():
            v = F.verdict(self.table(**change))
            self.assertFalse(v.holds, name)
            self.assertEqual([k for k in ("first_stage", "control_65", "young", "precise") if not getattr(v, k)], [name])

    def test_young_people_going_the_other_way_fail_too(self):
        self.assertFalse(F.verdict(self.table(**{"20-34": (-0.10, 0.05)})).young)


if __name__ == "__main__":
    unittest.main()
