"""Tests of the census count: who keeps a household, the fixed-width reader and the files it must refuse."""
import io
import sys
import tempfile
import unittest
import zipfile
from dataclasses import replace
from pathlib import Path
from unittest import mock

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
import census_cells as C  # noqa: E402

LAYOUT = replace(C.CENSUS[2021], length=8, people=(1, 5), fields={"province": (1, 2), "age": (3, 5), "father": (6, 7)})


def kept(*members):
    """Members of one home as (age, lives with a parent)."""
    ages, parent = (pd.Series(v) for v in zip(*members))
    return C.homes_kept(pd.Series([7] * len(members)), ages >= 18, parent.astype(bool)).round(3).tolist()


class Kept(unittest.TestCase):
    def test_a_son_who_stays_does_not_change_what_his_parents_count(self):
        self.assertEqual(kept((58, 0), (56, 0)), [0.5, 0.5])
        self.assertEqual(kept((58, 0), (56, 0), (27, 1)), [0.5, 0.5, 0])

    def test_living_with_a_parent_counts_zero_at_any_age(self):
        self.assertEqual(kept((80, 0), (52, 1)), [1, 0])

    def test_flatmates_share_the_home_and_alone_keeps_it_whole(self):
        self.assertEqual(kept((40, 0), (38, 0), (36, 0), (41, 0)), [0.25] * 4)
        self.assertEqual(kept((40, 0)), [1])

    def test_a_home_without_such_an_adult_still_adds_up_to_one(self):
        self.assertEqual(kept((17, 0), (16, 0)), [0.5, 0.5])

    def test_homes_do_not_mix(self):
        out = C.homes_kept(pd.Series([1, 2, 2]), pd.Series([True] * 3), pd.Series([False] * 3))
        self.assertEqual(out.tolist(), [1, 0.5, 0.5])


class Reader(unittest.TestCase):
    def rows(self, *rows, end=b"\r\n"):
        return C.read(io.BytesIO(b"".join(r + end for r in rows)), LAYOUT)

    def test_columns_and_blanks(self):
        t = self.rows(b"28 4401 ", b"08100   ")
        self.assertEqual(t.to_dict("list"), {"province": [28, 8], "age": [44, 100], "father": [1, -1]})

    def test_refuses_what_does_not_fit_the_layout(self):
        for bad in ((b"28 44 1",), (b"28 4401  ",), (b"2x 4401 ",), (b"28 44-1 ",), (b"284 4 1 ",), (b"2844  1 ",), (), (b"28 4401 ",) * 6):
            with self.assertRaises(C.CensusError, msg=bad):
                self.rows(*bad)
        with self.assertRaises(C.CensusError):
            self.rows(b"28 4401 ", end=b"\n\n")


class Files(unittest.TestCase):
    def zipped(self, name: bytes, data: bytes, method=zipfile.ZIP_DEFLATED):
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", method) as z:
            z.writestr("member.txt", data)
        return buf.getvalue().replace(b"member.txt", name)

    def load(self, data: bytes, folder: str):
        layout = replace(LAYOUT, path="x/c.zip", member="member.txt")
        with mock.patch.object(C, "RAW", Path(folder)), mock.patch.object(C, "fetch", return_value=data) as down:
            return C.load(layout, True), down.call_count

    def test_a_bad_download_is_refused_and_not_kept(self):
        good = self.zipped(b"member.txt", b"28 4401 \r\n")
        odd = bytearray(self.zipped(b"membe\xff.txt", b"28 4401 \r\n"))
        for head, flag in ((b"PK\x03\x04", 6), (b"PK\x01\x02", 8)):  # a name that says it is UTF-8 and is not
            odd[odd.index(head) + flag + 1] |= 0x08
        bad = {"cut": good[:-30], "page": b"<html>busy</html>", "empty": b"", "other member": self.zipped(b"nember.txt", b"28 4401 \r\n"),
               "other rows": self.zipped(b"member.txt", b"28 4401\r\n"), "odd name": bytes(odd)}
        with tempfile.TemporaryDirectory() as folder:
            for name, data in bad.items():
                with self.subTest(name), self.assertRaises(C.CensusError):
                    self.load(data, folder)
                self.assertEqual(list(Path(folder).iterdir()), [], name)
            self.assertEqual(self.load(good, folder)[1], 1)
            self.assertEqual(self.load(b"not asked", folder)[1], 0)  # the good one is on disk


class People(unittest.TestCase):
    def raw(self, **change):
        base = {"province": [28, 28, 28], "town": [79, 79, 79], "home": [1, 1, 2], "order": [1, 2, 1], "age": [60, 30, 70],
                "born": [108, 108, 343], "province_before": [28, 8, 66], "town_before": [79, 19, -1], "activity": [1, 2, 5],
                "father": [-1, 1, -1], "mother": [-1, -1, -1], "size": [2, 2, 1]}
        return pd.DataFrame({**base, **change})

    def test_bands_birth_and_where_they_lived(self):
        p = C.people(self.raw(), 2021)
        self.assertEqual(p["band"].tolist(), ["50-64", "20-34", "65+"])
        self.assertEqual(p["homes"].tolist(), [1, 0, 1])
        self.assertEqual(p["spain"].tolist(), [1, 1, 0])
        self.assertEqual(p["now"].tolist(), [28079] * 3)
        self.assertEqual(p["before"].tolist(), [28079, 8019, 0])

    def test_a_size_class_is_not_a_municipality(self):
        self.assertEqual(C.code(pd.Series([3, 3]), pd.Series([993, 14])).tolist(), [0, 3014])

    def test_households_add_up(self):
        p = C.people(self.raw(), 2021)
        self.assertEqual(C.count(p, "now")["homes"].sum(), 20)  # two homes, each standing for ten

    def test_refuses_impossible_people(self):
        for change in ({"province": [0, 28, 28]}, {"age": [60, 300, 70]}, {"size": [3, 3, 3]}, {"town": [-1, 79, 79]}, {"born": [0, 108, 108]}):
            with self.assertRaises(C.CensusError, msg=change):
                C.people(self.raw(**change), 2021)


if __name__ == "__main__":
    unittest.main()
