"""Tests of the reader of the Income Atlas."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import atlas_towns as A  # noqa: E402

HEAD = "Municipios;Distritos;Secciones;Indicadores demográficos;Periodo;Total\n"


def table(*rows):
    return (HEAD + "\n".join(rows) + "\n").encode("utf-8-sig")


class Parse(unittest.TestCase):
    def test_keeps_whole_municipalities_and_spanish_numbers(self):
        t = A.parse(table("28079 Madrid;;;Tamaño medio del hogar;2024;2,51", "28079 Madrid;;;Población;2024;3.422.416",
                          "28079 Madrid;2807901 Madrid distrito 01;;Población;2024;140.000",
                          "28079 Madrid;;;Porcentaje de población española;2024;80,0"), "x")
        self.assertEqual(len(t), 1)
        self.assertEqual(t.loc[0, ["town", "year", "size", "people"]].tolist(), [28079, 2024, 2.51, 3422416])

    def test_a_hidden_figure_is_left_out(self):
        t = A.parse(table("28079 Madrid;;;Tamaño medio del hogar;2024;2,51", "28001 Acebeda, La;;;Tamaño medio del hogar;2024;."), "x")
        self.assertEqual(t["town"].tolist(), [28079])

    def test_refuses_other_shapes(self):
        good = "28079 Madrid;;;Tamaño medio del hogar;2024;2,51"
        for bad in (b"", b"<html></html>", table(), table("Madrid;;;Tamaño medio del hogar;2024;2,51"), table(good, good),
                    table("28079 Madrid;;;Tamaño medio del hogar;1999;2,51"), table("28079 Madrid;;;Tamaño medio del hogar;2024;abc"),
                    table("28079 Madrid;;;Tamaño medio del hogar;2024;251"), b"\xff\xfe;;"):
            with self.assertRaises(A.AtlasError, msg=bad):
                A.parse(bad, "x")

    def test_sections_are_dropped_before_keeping_the_file(self):
        kept = A.whole_municipalities(table("28079 Madrid;;;Población;2024;3.422.416", "28079 Madrid;2807901 Madrid distrito 01;;Población;2024;140.000"))
        self.assertEqual(kept.count(b"\n"), 2)
        self.assertEqual(A.parse(kept, "x")["people"].tolist(), [3422416])


if __name__ == "__main__":
    unittest.main()
