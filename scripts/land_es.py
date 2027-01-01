"""Share of the land that could be urban and was still free in 2000, by municipality: the instrument of Chiocchio, Guner
and Sanchez-Marcos (2026), for the municipalities with enough rents. Writes data/formation/es/land.csv, which
scripts/form_rent_census.py reads.

    free / (free + built), from CORINE Land Cover 2000: built is any artificial surface; water and wetlands are left out,
    and free land needs a slope under 15 degrees (IGN elevation model, 200 m).

The maps come from the public services of the IGN (servicios.idee.es), in squares of 100 km: the land cover as an image,
read by the colour of its legend, and the elevations as a TIFF. The municipal borders are those of the census sections of
2021 (INE). Dry run by default: with the borders on disk, prints how many squares it would ask for.
"""
from __future__ import annotations

import argparse
import io
import logging
import struct
import sys
import urllib.parse
import zipfile
import zlib
from collections.abc import Callable
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch_es import MAX_BYTES, FetchError, fetch, write_atomic  # noqa: E402

LOG = logging.getLogger("land_es")
ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw" / "es"
MAPS = RAW / "land"
OUT = ROOT / "data" / "formation" / "es" / "land.csv"
WMS = "https://servicios.idee.es/wms-inspire/ocupacion-suelo-historico"
WCS = "https://servicios.idee.es/wcs-inspire/mdt"
BORDERS = "https://www.ine.es/censos2021/Cartografia_secc.zip"
MAX_BORDERS = 300 * 1024 * 1024
SPAIN = ((-1_200_000, 3_000_000), (1_300_000, 5_000_000))  # EPSG:25830, Canary Islands included
SIDE, PIXEL, STEP = 100_000, 50, 200  # metres: square, land-cover pixel, elevation step
MAX_SLOPE = 15.0
MAX_UNREAD = 0.05  # of a municipality
MIN_LEASES = 100
# Legend of CORINE in this service, in its order: 11 artificial surfaces, 23 of farmland and nature, 10 of wetlands and water.
BUILT = ("e6004d", "ff0000", "cc4df2", "cc0000", "e6cccc", "e6cce6", "a600cc", "a64d00", "ff4dff", "ffa6ff", "ffe6ff")
WET = ("a6a6ff", "4d4dff", "ccccff", "e6e6ff", "a6a6e6", "00ccf2", "80f2e6", "00ffa6", "a6ffe6", "e6f2ff")
FREE = ("ffffa8", "ffff00", "e6e600", "e68000", "f2a64d", "e6a600", "e6e64d", "ffe6a6", "ffe64d", "e6cc4d", "f2cca6",
        "80ff00", "00a600", "4dff00", "ccf24d", "a6ff80", "a6e64d", "a6f200", "e6e6e6", "cccccc", "ccffcc", "000000",
        "a6e6cc")


class LandError(Exception):
    """The only error type this module raises for a map that is not what it should be."""


def classify(rgb: np.ndarray) -> np.ndarray:
    """1 built, 2 free, 3 water or wetland, 0 what is not on the map."""
    code = (rgb[..., 0].astype(np.int64) << 16) | (rgb[..., 1].astype(np.int64) << 8) | rgb[..., 2]
    out = np.zeros(code.shape, dtype=np.uint8)
    for value, palette in ((1, BUILT), (2, FREE), (3, WET)):
        out[np.isin(code, [int(c, 16) for c in palette])] = value
    return fill_borders(out)


def fill_borders(cover: np.ndarray, reach: float = 3) -> np.ndarray:
    """The service draws the borders between patches in blended colours: those pixels take the class of the nearest patch."""
    from scipy.ndimage import distance_transform_edt
    if not (cover == 0).any() or not (cover != 0).any():
        return cover
    far, nearest = distance_transform_edt(cover == 0, return_indices=True)
    return np.where(far <= reach, cover[tuple(nearest)], 0).astype(np.uint8)


def slope(height: np.ndarray, step: float = STEP) -> np.ndarray:
    dy, dx = np.gradient(height.astype(float), step)
    return np.degrees(np.arctan(np.hypot(dx, dy)))


def tally(labels: np.ndarray, cover: np.ndarray, steep: np.ndarray, size: int) -> pd.DataFrame:
    """Pixels of each municipality (labels from 1): built, free and flat enough, and read at all."""
    def count(mask: np.ndarray) -> np.ndarray:
        return np.bincount(labels[mask], minlength=size + 1)[1:]
    return pd.DataFrame({"built": count(cover == 1), "free": count((cover == 2) & ~steep), "steep": count((cover == 2) & steep),
                         "wet": count(cover == 3), "unread": count(cover == 0)})


def image(data: bytes, size: int) -> np.ndarray:
    from PIL import Image
    try:
        with Image.open(io.BytesIO(data), formats=["PNG"]) as im:
            if im.size != (size, size):
                raise LandError(f"map of {im.size}, expected {size} x {size}")
            return np.asarray(im.convert("RGB"))
    except (OSError, ValueError, SyntaxError, Image.DecompressionBombError) as e:
        raise LandError(f"unreadable map: {e}") from e


def land_cover(data: bytes, size: int) -> np.ndarray:
    cover = classify(image(data, size))
    if not cover.any():
        raise LandError("a map without any colour of the legend")
    return cover


def elevations(data: bytes, x: int, y: int, cells: int = SIDE // STEP) -> np.ndarray:
    """Heights of a whole square, 0 outside the model: near its edge the service sends a smaller piece, placed here by its
    own coordinates (GeoTIFF tags: size of the pixel and position of the first corner)."""
    from PIL import Image
    try:
        with Image.open(io.BytesIO(data), formats=["TIFF"]) as im:
            if im.width > cells + 1 or im.height > cells + 1:
                raise LandError(f"elevations of {im.size}, expected up to {cells} x {cells}")
            scale, corner, raw = im.tag_v2[33550], im.tag_v2[33922], np.asarray(im)
        if raw.ndim != 2 or raw.dtype.kind not in "iu" or not raw.any():
            raise LandError("elevations that are not whole metres, or all of them zero")
        if not (abs(scale[0] - STEP) <= 5 and abs(scale[1] - STEP) <= 5):
            raise LandError(f"elevations every {scale[:2]} metres, expected {STEP}")
        left, top = round((corner[3] - x) / STEP), round((y + SIDE - corner[4]) / STEP)
    except (OSError, ValueError, SyntaxError, KeyError, IndexError, TypeError, OverflowError,
            Image.DecompressionBombError) as e:
        raise LandError(f"unreadable elevations: {e}") from e
    height = raw.astype(np.int64)
    height = np.where(height >= 32768, height - 65536, height)
    height = np.where((height < -100) | (height > 4000), 0, height)
    out = np.zeros((cells, cells), dtype=np.int64)
    rows, cols = range(max(top, 0), min(top + raw.shape[0], cells)), range(max(left, 0), min(left + raw.shape[1], cells))
    if not rows or not cols:
        raise LandError("elevations of another place")
    out[rows.start:rows.stop, cols.start:cols.stop] = height[rows.start - top:rows.stop - top, cols.start - left:cols.stop - left]
    return out


def cached(name: str, url: str, params: object, download: bool, read: Callable[[bytes], Any], limit: int = MAX_BYTES) -> Any:
    """What `read` gets from a file, on disk or from the network. What it refuses is not kept."""
    path = MAPS / name
    if path.exists():
        return read(path.read_bytes())
    if not download:
        raise LandError(f"{name} is not on disk: run with --apply")
    data = fetch(url + ("?" + urllib.parse.urlencode(params, safe=":(),") if params else ""), limit=limit)
    out = read(data)
    write_atomic(path, data)
    return out


def square(epsg: int, x: int, y: int, download: bool) -> tuple[np.ndarray, np.ndarray]:
    """Land cover (north up) and whether each pixel is too steep, for the square whose south-west corner is x, y."""
    size = SIDE // PIXEL
    cover = cached(f"corine_{epsg}_{x}_{y}.png", WMS, {
        "service": "WMS", "version": "1.3.0", "request": "GetMap", "layers": "corine2000", "styles": "", "crs": f"EPSG:{epsg}",
        "bbox": f"{x},{y},{x + SIDE},{y + SIDE}", "width": size, "height": size, "format": "image/png"}, download,
        lambda data: land_cover(data, size))
    model = {25830: "Elevacion25830_200", 25828: "Elevacion4083_200"}[epsg]
    height = cached(f"mdt_{epsg}_{x}_{y}.tif", WCS, [
        ("service", "WCS"), ("version", "2.0.1"), ("request", "GetCoverage"), ("coverageId", model),
        ("subset", f"x({x},{x + SIDE})"), ("subset", f"y({y},{y + SIDE})"), ("format", "image/tiff")], download,
        lambda data: elevations(data, x, y))
    steep = slope(height) >= MAX_SLOPE
    return cover, np.repeat(np.repeat(steep, STEP // PIXEL, axis=0), STEP // PIXEL, axis=1)


def rings(data: bytes, wanted: set[str]) -> dict[str, list[np.ndarray]]:
    """Outlines of the census sections of each municipality, in EPSG:25830. Holes go the other way round."""
    import shapefile
    try:
        return _rings(data, wanted, shapefile)
    except (zipfile.BadZipFile, zlib.error, shapefile.ShapefileException, struct.error, KeyError, IndexError, TypeError, ValueError, AttributeError,
            OverflowError, MemoryError, AssertionError, NotImplementedError, RuntimeError, OSError, EOFError) as e:
        raise LandError(f"unreadable borders: {type(e).__name__}: {e}") from e


def _rings(data: bytes, wanted: set[str], shapefile: Any) -> dict[str, list[np.ndarray]]:
    out: dict[str, list[np.ndarray]] = {}
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        stems = [n[:-4] for n in z.namelist() if n.lower().endswith(".shp")]
        if len(stems) != 1 or sum(i.file_size for i in z.infolist()) > MAX_BORDERS:
            raise LandError(f"borders: {len(stems)} maps in the ZIP, or too large")
        parts = {k: io.BytesIO(z.read(stems[0] + e)) for k, e in (("shp", ".shp"), ("dbf", ".dbf"), ("shx", ".shx"))}
    with shapefile.Reader(**parts, encoding="utf-8", encodingErrors="replace") as r:
        for sr in r.iterShapeRecords(fields=["CUMUN"]):
            town = str(sr.record["CUMUN"]).zfill(5)
            if town in wanted:
                xy = np.asarray(sr.shape.points, dtype=float).reshape(-1, 2)
                if len(xy) < 3 or not ((xy >= SPAIN[0]) & (xy <= SPAIN[1])).all():
                    raise LandError(f"borders of {town} out of Spain")
                cuts = [*sr.shape.parts, len(xy)]
                out.setdefault(town, []).extend(xy[a:b] for a, b in zip(cuts, cuts[1:]))
    return out


def area(ring: np.ndarray) -> float:
    """Square metres: below zero in a hole, which a shapefile draws anticlockwise."""
    x, y = ring[:, 0] - ring[0, 0], ring[:, 1] - ring[0, 1]
    return float(np.dot(y, np.roll(x, -1)) - np.dot(x, np.roll(y, -1))) / 2


def order(shape: tuple[int, np.ndarray]) -> tuple[int, int]:
    """Large outlines first, so what lies inside one stays on top; a hole goes before what fills it exactly."""
    size = area(shape[1])
    return -round(abs(size)), int(size > 0)


def paint(shapes: list[tuple[int, np.ndarray]], x: int, y: int) -> np.ndarray:
    """Number of the municipality of each pixel, 0 for none. The outlines come sorted by `order`."""
    from PIL import Image, ImageDraw
    im = Image.new("I", (SIDE // PIXEL, SIDE // PIXEL), 0)
    draw = ImageDraw.Draw(im)
    for label, ring in shapes:
        draw.polygon([((px - x) / PIXEL, (y + SIDE - py) / PIXEL) for px, py in ring], fill=label if area(ring) > 0 else 0)
    return np.asarray(im)


def towns_with_rents() -> list[str]:
    rents = pd.read_excel(RAW / "serpavi.xlsx", sheet_name="Municipios", dtype={"CUMUN": str},
                          usecols=["CUMUN", "BI_ALVHEPCO_TVC_11", "BI_ALVHEPCO_TVC_21"])
    enough = (pd.to_numeric(rents["BI_ALVHEPCO_TVC_11"], errors="coerce") >= MIN_LEASES) & \
             (pd.to_numeric(rents["BI_ALVHEPCO_TVC_21"], errors="coerce") >= MIN_LEASES)
    return sorted(rents.loc[enough, "CUMUN"].str.zfill(5))


def run(apply: bool) -> int:
    from pyproj import Transformer
    towns = towns_with_rents()
    outlines = cached("Cartografia_secc.zip", BORDERS, None, apply, lambda data: rings(data, set(towns)), limit=MAX_BORDERS)
    to_canary = Transformer.from_crs(25830, 25828, always_xy=True)
    shapes: dict[int, list[tuple[int, np.ndarray]]] = {25830: [], 25828: []}
    for label, town in enumerate(towns, 1):
        for ring in outlines.get(town, []):
            if town[:2] in ("35", "38"):
                shapes[25828].append((label, np.column_stack(to_canary.transform(ring[:, 0], ring[:, 1]))))
            elif town[:2] not in ("51", "52"):
                shapes[25830].append((label, ring))
    total = None
    squares = 0
    for epsg, items in shapes.items():
        items.sort(key=order)
        where: dict[tuple[int, int], list[tuple[int, np.ndarray]]] = {}
        for label, ring in items:
            lo, hi = ring.min(axis=0) // SIDE, ring.max(axis=0) // SIDE
            for i in range(int(lo[0]), int(hi[0]) + 1):
                for j in range(int(lo[1]), int(hi[1]) + 1):
                    where.setdefault((i * SIDE, j * SIDE), []).append((label, ring))
        squares += len(where)
        for (x, y), inside in sorted(where.items()) if apply else ():
            cover, steep = square(epsg, x, y, True)
            part = tally(paint(inside, x, y), cover, steep, len(towns))
            total = part if total is None else total + part
            LOG.info("EPSG:%d %d %d: %d outlines", epsg, x, y, len(inside))
    if not apply:
        LOG.info("[dry-run] %d municipalities, %d squares; would write %s", len(towns), squares, OUT.relative_to(ROOT))
        return 0
    land = total.assign(town=towns)
    read = land[["built", "free", "steep", "wet"]].sum(axis=1)
    lost = land["unread"] / (read + land["unread"]).clip(lower=1)
    LOG.info("pixels of unknown colour: %.1f %% on average, %.1f %% at most", 100 * lost.mean(), 100 * lost.max())
    if lost.max() > MAX_UNREAD:
        raise LandError(f"{100 * lost.max():.0f} % of a municipality cannot be read")
    land = land[land["built"] + land["free"] > 0]
    land["share_free"] = (land["free"] / (land["built"] + land["free"])).round(4)
    write_atomic(OUT, land[["town", "built", "free", "steep", "wet", "unread", "share_free"]].to_csv(index=False, lineterminator="\n").encode("utf-8"))
    LOG.info("%s: %d municipalities", OUT.name, len(land))
    return 0


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--apply", action="store_true", help="download and write (default: dry run)")
    try:
        return run(ap.parse_args().apply)
    except (LandError, FetchError) as e:
        LOG.error("%s", e)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
