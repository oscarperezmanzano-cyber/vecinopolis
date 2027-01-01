"""Tests of the reader of the Income Atlas."""
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
import atlas_towns as A  # noqa: E402

HEAD = "Municipios;Distritos;Secciones;Indicadores demográficos;Periodo;Total\n"
FIGURES = dict(zip(A.NAMES, ("43,1", "17,0", "20,1", "2,51", "29,8", "80,2", "3.422.416")))


def town(code="28079 Madrid", year=2024, **change):
    by_kind = {A.NAMES[k]: k for k in A.NAMES}
    figures = {**FIGURES, **{by_kind[k]: v for k, v in change.items()}}
    return [f"{code};;;{k};{year};{v}" for k, v in figures.items()]


def table(*rows):
    return (HEAD + "\n".join(rows) + "\n").encode("utf-8-sig")


class Parse(unittest.TestCase):
    def test_keeps_whole_municipalities_and_spanish_numbers(self):
        t = A.parse(table(*town(), "28079 Madrid;2807901 Madrid distrito 01;;Población;2024;140.000"), "x")
        self.assertEqual(len(t), 1)
        self.assertEqual(t.loc[0, ["town", "year", "size", "people", "spanish"]].tolist(), [28079, 2024, 2.51, 3422416, 80.2])

    def test_a_hidden_figure_is_left_out(self):
        t = A.parse(table(*town(), *town("28001 Acebeda, La", size=".")), "x").set_index("town")
        self.assertTrue(pd.isna(t.loc[28001, "size"]))
        self.assertEqual(t.loc[28001, "alone"], 29.8)

    def test_refuses_other_shapes(self):
        good = town()
        for bad in (b"", b"<html></html>", table(), table(*town("Madrid")), table(*good, *good), table(*town(year=1999)),
                    table(*town(size="abc")), table(*town(size="251")), table(*good[:-1]), b"\xff\xfe;;",
                    table(*good, "28079 Madrid;;;Un indicador nuevo;2024;1,0")):
            with self.assertRaises(A.AtlasError, msg=bad):
                A.parse(bad, "x")

    def test_sections_are_dropped_before_keeping_the_file(self):
        kept = A.whole_municipalities(table(*town(), "28079 Madrid;2807901 Madrid distrito 01;;Población;2024;140.000"))
        self.assertEqual(kept.count(b"\n"), 8)
        self.assertEqual(A.parse(kept, "x")["people"].tolist(), [3422416])


class Files(unittest.TestCase):
    def test_a_bad_download_is_refused_and_not_kept(self):
        with tempfile.TemporaryDirectory() as folder:
            raw = Path(folder) / "raw.csv"
            (Path(folder) / "land.csv").write_text("town\n28079\n", encoding="utf-8")
            with mock.patch.object(A, "RAW", raw), mock.patch.object(A, "OUT", Path(folder) / "atlas.csv"), mock.patch.object(A, "MIN_TOWNS", 2):
                for bad in (b"<html>busy</html>", table(*town())):  # the second one has too few municipalities
                    with mock.patch.object(A, "fetch", return_value=bad), self.assertRaises(A.AtlasError):
                        A.run(True)
                    self.assertFalse(raw.exists())
                with mock.patch.object(A, "fetch", return_value=table(*town(), *town("28001 Acebeda, La"))):
                    self.assertEqual(A.run(True), 0)
                self.assertTrue(raw.exists())
            self.assertEqual(pd.read_csv(Path(folder) / "atlas.csv")["town"].tolist(), [28079])


if __name__ == "__main__":
    unittest.main()
