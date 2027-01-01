"""Tests of the land measure: reading the legend, the slope and the count by municipality. No network, no files."""
import io
import sys
import unittest
from pathlib import Path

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


class Images(unittest.TestCase):
    def test_a_page_or_a_map_of_another_size_is_refused(self):
        from PIL import Image
        buf = io.BytesIO()
        Image.new("RGB", (10, 10)).save(buf, "PNG")
        for data, size in ((b"<html>busy</html>", 10), (buf.getvalue(), 11), (buf.getvalue()[:40], 10), (b"", 10)):
            with self.assertRaises(L.LandError):
                L.image(data, size)

    def tiff(self, heights, left, top, step=200):
        from PIL import Image, TiffImagePlugin
        info = TiffImagePlugin.ImageFileDirectory_v2()
        info.tagtype[33550] = info.tagtype[33922] = 12
        info[33550], info[33922] = (float(step), float(step), 0.0), (0.0, 0.0, 0.0, float(left), float(top), 0.0)
        buf = io.BytesIO()
        Image.fromarray(np.array(heights, dtype=np.uint16)).save(buf, "TIFF", tiffinfo=info)
        return buf.getvalue()

    def test_a_piece_near_the_edge_goes_to_its_place(self):
        out = L.elevations(self.tiff([[700, 65535], [710, 32769]], L.SIDE - 400, L.SIDE), 0, 0)
        self.assertEqual(out.shape, (500, 500))
        self.assertEqual(out[:2, -2:].tolist(), [[700, -1], [710, 0]])  # signed heights, and no data as 0
        self.assertEqual(out.sum(), 1409)

    def test_elevations_of_another_place_or_step_are_refused(self):
        for bad in (self.tiff([[1]], 5 * L.SIDE, L.SIDE), self.tiff([[1]], 0, L.SIDE, step=500), b"<html>", b""):
            with self.assertRaises(L.LandError):
                L.elevations(bad, 0, 0)


if __name__ == "__main__":
    unittest.main()
