"""Run with the project venv: .venv/Scripts/python.exe -m unittest discover -s scripts -p "test_*.py" """
import io
import sys
import unittest
import zipfile
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import epa_cells as e  # noqa: E402

HEAD = ["CICLO", "PROV", "NVIVI", "EDAD1", "RELPP1", "NPADRE", "NMADRE", "REGNA1", "AOI", "FACTOREL"]
# A couple born in Spain with an adult son at home, and a foreign-born woman living alone.
PEOPLE = [
    ["206", "28", "00001", "45", "1", "00", "00", "", "04", "100.5"],
    ["206", "28", "00001", "45", "2", "00", "00", "", "08", "100.5"],
    ["206", "28", "00001", "25", "3", "01", "02", "", "06", "100.5"],
    ["206", "28", "00001", "10", "3", "01", "02", "", "", "100.5"],
    ["206", "28", "00002", "30", "1", "00", "00", "300", "03", "50"],
]


def table(rows=PEOPLE, head=HEAD, quote=False) -> bytes:
    q = (lambda c: f'"{c}"') if quote else str
    return "\n".join("\t".join(q(c) for c in r) for r in [head, *rows]).encode("latin-1")


def zipped(members: dict[str, bytes]) -> bytes:
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w", zipfile.ZIP_DEFLATED) as z:
        for n, d in members.items():
            z.writestr(n, d)
    return b.getvalue()


@mock.patch.object(e, "MIN_PEOPLE", 1)
class Parse(unittest.TestCase):
    def parse(self, raw):
        return e.parse_quarter(raw, 2024, 1)

    def changed(self, column, value, row=0):
        rows = [r[:] for r in PEOPLE]
        rows[row][HEAD.index(column)] = value
        return table(rows)

    def test_counts_households_by_their_reference_person(self):
        c = e.count(self.parse(table())).set_index(["band", "abroad"])
        self.assertEqual(c.loc[("45-64", 0), "households"], 100.5)
        self.assertEqual(c.loc[("45-64", 0), "people"], 201)
        self.assertEqual(c.loc[("45-64", 0), "employed"], 100.5)
        self.assertEqual((c.loc[("25-34", 0), "households"], c.loc[("25-34", 0), "with_parent"]), (0, 100.5))
        self.assertEqual((c.loc[("25-34", 1), "households"], c.loc[("25-34", 1), "with_parent"]), (50, 0))

    def test_spreads_each_household_among_its_adults_whoever_is_the_reference_person(self):
        swapped = [r[:] for r in PEOPLE]
        swapped[0][HEAD.index("RELPP1")], swapped[2][HEAD.index("RELPP1")] = "6", "1"  # the son is now the reference
        for rows in (PEOPLE, swapped):
            c = e.count(self.parse(table(rows))).set_index(["band", "abroad"])["shared"]
            self.assertAlmostEqual(c[("45-64", 0)], 2 / 3 * 100.5)
            self.assertAlmostEqual(c[("25-34", 0)], 1 / 3 * 100.5)
            self.assertAlmostEqual(c[("25-34", 1)], 50)
            self.assertEqual(c[("0-15", 0)], 0)

    def test_a_home_without_exactly_one_reference_person_is_an_error(self):
        for code in ("1", "9"):
            rows = [r[:] for r in PEOPLE]
            rows[1 if code == "1" else 0][HEAD.index("RELPP1")] = code
            with self.subTest(code), self.assertRaisesRegex(e.EpaError, "reference person"):
                self.parse(table(rows))

    def test_reads_the_quoted_files_of_before_2021_with_their_own_age_name(self):
        old = [h if h != "EDAD1" else "EDAD5" for h in HEAD]
        rows = [[c or "   " for c in r] for r in PEOPLE]  # those files pad the blanks
        got, want = e.count(self.parse(table(rows, old, quote=True))), e.count(self.parse(table()))
        self.assertTrue(got.equals(want))

    def test_a_file_that_does_not_fit_the_layout_is_an_error_not_a_wrong_count(self):
        bad = {
            "unknown province": self.changed("PROV", "53"),
            "unknown age": self.changed("EDAD1", "46"),
            "unknown relation": self.changed("RELPP1", "0"),
            "adult without an activity code": self.changed("AOI", ""),
            "weight with a comma": self.changed("FACTOREL", "100,5"),
            "negative weight": self.changed("FACTOREL", "-1"),
            "infinite weight": self.changed("FACTOREL", "inf"),
            "zero weight": self.changed("FACTOREL", "0"),
            "weight beyond any survey": self.changed("FACTOREL", "1e20"),
            "another quarter in one row": self.changed("CICLO", "207"),
            "no quarter at all": table([r[1:] for r in PEOPLE], HEAD[1:]),
            "home without a number": self.changed("NVIVI", ""),
            "blank parent": self.changed("NPADRE", ""),
            "parent that is not an order number": self.changed("NMADRE", "zz"),
            "parent with a NUL": self.changed("NPADRE", "00\0"),
            "birthplace that is not a code": self.changed("REGNA1", "abc"),
            "birthplace in other digits": self.changed("REGNA1", "\xb2\xb3\xb9"),
            "one row with a field too many": table([PEOPLE[0] + ["9"], *PEOPLE[1:]]),
            "one row with a field too few": table([PEOPLE[0][:-1], *PEOPLE[1:]]),
            "the same column twice": table([r + ["28"] for r in PEOPLE], HEAD + ["PROV"]),
            "missing column": table([r[:-1] for r in PEOPLE], HEAD[:-1]),
            "both names of the age": table([r + ["45"] for r in PEOPLE], HEAD + ["EDAD5"]),
            "an HTML page": b"<!DOCTYPE html><html><body>Error</body></html>",
            "nothing": b"",
        }
        for name, raw in bad.items():
            with self.subTest(name), self.assertRaises(e.EpaError):
                self.parse(raw)

    def test_stray_quotes_are_an_error_not_fewer_rows(self):
        rows = [r[:] for r in PEOPLE]
        rows[1][0], rows[2][0] = '"206', '206"'
        with self.assertRaisesRegex(e.EpaError, "CICLO"):
            self.parse(table(rows))

    def test_a_truncated_quarter_is_an_error(self):
        with mock.patch.object(e, "MIN_PEOPLE", len(PEOPLE) + 1), self.assertRaisesRegex(e.EpaError, "only 5 people"):
            self.parse(table())

    def test_young_counts_those_aged_20_to_34_and_the_homes_of_those_who_left(self):
        y = e.young(self.parse(table())).iloc[0]
        self.assertEqual((y["people"], y["with_parent"], y["left_home"]), (150.5, 100.5, 50))
        self.assertAlmostEqual(y["homes_of_left"], 50)  # the son at home adds no household of his own
        self.assertAlmostEqual(y["households"], 150.5)

    def test_origins_counts_only_the_foreign_born(self):
        o = e.origins(self.parse(table()))
        self.assertEqual(o[["zone", "region", "people"]].values.tolist(), [["28", "300", 50.0]])


class Zip(unittest.TestCase):
    def test_takes_the_one_delimited_file_of_that_quarter(self):
        data = zipped({"CSV/EPA_2024T1.tab": b"x", "md_EPA_2024T1.txt": b"y", "Leeme.txt": b"z"})
        self.assertEqual(e.read_member(data, 2024, 1), b"x")

    def test_rejects_another_quarter_two_candidates_and_odd_paths(self):
        for names in (["CSV/EPA_2023T1.tab"], ["CSV/EPA_2024T1.tab", "CSV/EPA_2024T1.csv"], ["../CSV/EPA_2024T1.tab"], ["Leeme.txt"]):
            with self.subTest(names), self.assertRaises(e.EpaError):
                e.read_member(zipped({n: b"x" for n in names}), 2024, 1)

    def test_caps_what_it_unpacks_and_reports_a_broken_zip(self):
        data = zipped({"CSV/EPA_2024T1.tab": b"0" * 11})
        self.assertEqual(len(e.read_member(data, 2024, 1, limit=11)), 11)
        with self.assertRaisesRegex(e.EpaError, "more than 10 bytes"):
            e.read_member(data, 2024, 1, limit=10)
        for broken in (b"", b"PK\x03\x04", data[: len(data) // 2]):
            with self.subTest(broken[:4]), self.assertRaises(e.EpaError):
                e.read_member(broken, 2024, 1)

    def test_only_the_compression_ine_uses_is_opened(self):
        for method in (zipfile.ZIP_LZMA, zipfile.ZIP_BZIP2):
            b = io.BytesIO()
            with zipfile.ZipFile(b, "w", method) as z:
                z.writestr("CSV/EPA_2024T1.tab", b"x" * 1000)
            with self.subTest(method), self.assertRaisesRegex(e.EpaError, "compression"):
                e.read_member(b.getvalue(), 2024, 1)

    def test_a_corrupt_member_is_reported_as_our_error(self):
        good = zipped({"CSV/EPA_2024T1.tab": bytes(range(256)) * 40})
        start = good.index(b"EPA_2024T1.tab") + len(b"EPA_2024T1.tab")
        for at in range(start, start + 60, 5):
            data = bytearray(good)
            data[at:at + 5] = b"\xff" * 5
            with self.subTest(at), self.assertRaises(e.EpaError):
                e.read_member(bytes(data), 2024, 1)


if __name__ == "__main__":
    unittest.main()
