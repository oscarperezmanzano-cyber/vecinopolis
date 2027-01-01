"""Tests of the land measure: reading the legend, the slope and the count by municipality. No network, no files."""
import io
import struct
import sys
import tempfile
import unittest
import zipfile
import zlib
from pathlib import Path
from unittest import mock

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import land_es as L  # noqa: E402


def rgb(*rows):
    return np.array([[[int(c[i:i + 2], 16) for i in (0, 2, 4)] for c in row] for row in rows], dtype=np.uint8)


class Cover(unittest.TestCase):
    def test_the_legend_has_every_class_once(self):
        palette = L.BUILT + L.FREE + L.WET
        self.assertEqual(len(palette), 44)
        self.assertEqual(len(set(palette)), 44)

    def test_each_colour_goes_to_its_class(self):
        self.assertEqual(L.classify(rgb(["e6004d", "ffffa8", "80f2e6"])).tolist(), [[1, 2, 3]])

    def test_a_blended_border_takes_the_nearest_patch(self):
        self.assertEqual(L.classify(rgb(["ff0000", "ff0000", "ff8054", "ffffa8", "ffffa8"])).tolist()[0][0], 1)
        self.assertNotIn(0, L.classify(rgb(["ff0000", "ff0000", "ff8054", "ffffa8", "ffffa8"])))

    def test_what_is_far_from_any_patch_is_not_read(self):
        row = L.fill_borders(np.array([[1] + [0] * 9], dtype=np.uint8))
        self.assertEqual(row.tolist()[0], [1, 1, 1, 1, 0, 0, 0, 0, 0, 0])


class Slope(unittest.TestCase):
    def test_a_plane_has_the_slope_it_was_given(self):
        plane = np.tile(np.arange(6) * L.STEP * np.tan(np.radians(20)), (6, 1))
        np.testing.assert_allclose(L.slope(plane), 20)
        np.testing.assert_allclose(L.slope(np.full((6, 6), 700)), 0)


class Count(unittest.TestCase):
    def test_steep_and_wet_land_is_not_free(self):
        labels = np.array([[1, 1, 1, 1, 2, 0]])
        cover = np.array([[1, 2, 2, 3, 1, 1]])
        steep = np.array([[True, False, True, False, False, False]])
        out = L.tally(labels, cover, steep, 2)
        self.assertEqual(out.loc[0].to_dict(), {"built": 1, "free": 1, "steep": 1, "wet": 1, "unread": 0})
        self.assertEqual(out.loc[1].to_dict(), {"built": 1, "free": 0, "steep": 0, "wet": 0, "unread": 0})

    def test_a_municipality_inside_another_keeps_its_pixels(self):
        big = np.array([[0, 0], [0, L.SIDE], [L.SIDE, L.SIDE], [L.SIDE, 0]], dtype=float)
        small = big * 0.1
        label = L.paint(sorted([(2, small), (1, big)], key=lambda s: -L.area(s[1])), 0, 0)
        self.assertEqual(label[-1, 0], 2)  # the south-west corner is the last row
        self.assertEqual(label[0, -1], 1)
        self.assertAlmostEqual((label == 2).mean(), 0.01, places=2)

    def box(self, lo, hi, hole=False):
        ring = np.array([[lo, lo], [lo, hi], [hi, hi], [hi, lo]], dtype=float) * L.SIDE
        return ring[::-1] if hole else ring

    def test_a_hole_belongs_to_what_fills_it_or_to_nobody(self):
        around = [(3, self.box(0, 1)), (3, self.box(0.4, 0.6, hole=True))]
        for label in (1, 9):  # before or after the one around it, the one inside keeps its land
            shapes = sorted([*around, (label, self.box(0.4, 0.6))], key=L.order)
            self.assertAlmostEqual((L.paint(shapes, 0, 0) == label).mean(), 0.04, places=3)
        alone = L.paint(sorted(around, key=L.order), 0, 0)
        self.assertAlmostEqual((alone == 0).mean(), 0.04, places=3)
        self.assertAlmostEqual((alone == 3).mean(), 0.96, places=3)


class Images(unittest.TestCase):
    def test_a_page_or_a_map_of_another_size_is_refused(self):
        from PIL import Image
        buf = io.BytesIO()
        Image.new("RGB", (10, 10)).save(buf, "PNG")
        for data, size in ((b"<html>busy</html>", 10), (buf.getvalue(), 11), (buf.getvalue()[:40], 10), (b"", 10)):
            with self.assertRaises(L.LandError):
                L.image(data, size)

    def tiff(self, heights, left, top, step=200, kind=np.uint16):
        from PIL import Image, TiffImagePlugin
        info = TiffImagePlugin.ImageFileDirectory_v2()
        info.tagtype[33550] = info.tagtype[33922] = 12
        info[33550], info[33922] = (float(step), float(step), 0.0), (0.0, 0.0, 0.0, float(left), float(top), 0.0)
        buf = io.BytesIO()
        Image.fromarray(np.array(heights, dtype=kind)).save(buf, "TIFF", tiffinfo=info)
        return buf.getvalue()

    def test_a_piece_near_the_edge_goes_to_its_place(self):
        out = L.elevations(self.tiff([[700, 65535], [710, 32769]], L.SIDE - 400, L.SIDE), 0, 0)
        self.assertEqual(out.shape, (500, 500))
        self.assertEqual(out[:2, -2:].tolist(), [[700, -1], [710, 0]])  # signed heights, and no data as 0
        self.assertEqual(out.sum(), 1409)

    def test_elevations_of_another_place_or_step_are_refused(self):
        nan = float("nan")
        for bad in (self.tiff([[1]], 5 * L.SIDE, L.SIDE), self.tiff([[1]], 0, L.SIDE, step=500), b"<html>", b"", self.tiff([[1]], 0, L.SIDE, step=nan),
                    self.tiff([[1]], nan, L.SIDE), self.tiff([[1]], float("inf"), L.SIDE), self.tiff([[0, 0]], 0, L.SIDE),
                    self.tiff([[1.5, 2.5]], 0, L.SIDE, kind=np.float32)):
            with self.assertRaises(L.LandError):
                L.elevations(bad, 0, 0)

    def test_a_picture_that_says_it_is_huge_is_refused(self):
        def chunk(kind, data):
            return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
        png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 20_000, 20_000, 8, 2, 0, 0, 0)) + chunk(b"IDAT", b"") + chunk(b"IEND", b"")
        with self.assertRaises(L.LandError):
            L.image(png, 10)

    def test_a_map_without_any_known_colour_is_refused(self):
        from PIL import Image
        buf = io.BytesIO()
        Image.new("RGB", (10, 10), "white").save(buf, "PNG")
        with self.assertRaises(L.LandError):
            L.land_cover(buf.getvalue(), 10)

    def test_a_bad_answer_is_not_kept(self):
        with tempfile.TemporaryDirectory() as folder, mock.patch.object(L, "MAPS", Path(folder)):
            with mock.patch.object(L, "fetch", return_value=b"<ServiceExceptionReport/>"), self.assertRaises(L.LandError):
                L.cached("a.png", "https://x", {}, True, lambda data: L.image(data, 10))
            self.assertEqual(list(Path(folder).iterdir()), [])
            with mock.patch.object(L, "fetch", return_value=b"good"):
                self.assertEqual(L.cached("a.png", "https://x", {}, True, bytes.upper), b"GOOD")
            self.assertEqual((Path(folder) / "a.png").read_bytes(), b"good")


class Borders(unittest.TestCase):
    def borders(self, points=((0, 0), (0, 9), (9, 9), (9, 0), (0, 0)), field="CUMUN", drop=""):
        import shapefile
        parts = {k: io.BytesIO() for k in ("shp", "dbf", "shx")}
        with shapefile.Writer(**parts) as w:
            w.field(field, "C", 5)
            w.poly([[(600_000 + x, 4_400_000 + y) for x, y in points]])
            w.record("28079")
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as z:
            for k, v in parts.items():
                if k != drop:
                    z.writestr(f"folder/SECC.{k}", v.getvalue())
        return buf.getvalue()

    def test_reads_the_outline_of_a_municipality(self):
        out = L.rings(self.borders(), {"28079"})
        self.assertEqual(out["28079"][0][1].tolist(), [600_000, 4_400_009])
        self.assertEqual(L.rings(self.borders(), {"08019"}), {})

    def test_refuses_what_is_not_the_map_of_spain(self):
        good = self.borders()
        bad = {"page": b"<html></html>", "empty": b"", "cut": good[:200], "no shp": self.borders(drop="shp"), "no dbf": self.borders(drop="dbf"),
               "other field": self.borders(field="OTHER"), "nowhere": self.borders(points=((0, 0), (0, 1e12), (1e12, 1e12), (0, 0)))}
        for name, data in bad.items():
            with self.subTest(name), self.assertRaises(L.LandError):
                L.rings(data, {"28079"})
        rng = np.random.default_rng(0)
        for _ in range(300):  # any damage gives a map or this error, never another one
            broken = bytearray(good)
            for i in rng.integers(0, len(broken), 4):
                broken[i] = rng.integers(0, 256)
            try:
                L.rings(bytes(broken), {"28079"})
            except L.LandError:
                pass


if __name__ == "__main__":
    unittest.main()
