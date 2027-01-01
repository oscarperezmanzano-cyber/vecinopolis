"""Download the open data sources of the Spain pack (data/catalog/es.json) into data/raw/es/.

Dry run by default: prints what it would fetch. Use --apply to download.

The bytes come from outside, so the client is deliberately narrow:
- only https to an allowlisted host, and redirects are refused (no silent hop to another host);
- connect/read timeout and a hard size cap read before parsing;
- JSON parsed with duplicate keys rejected and deep nesting turned into FetchError;
- spreadsheets and CSV files are checked by structure (OLE/ZIP magic, workbook part, delimited rows), so an
  HTML error page served with status 200 is rejected instead of being saved as data;
- output file names come from our catalogue (validated key and format), never from the server;
- atomic writes and a manifest with URL, size, sha256 and retrieval time.
Standard library only, so the public repository has no Python dependency.
"""
from __future__ import annotations

import argparse
import hashlib
import http.client
import io
import json
import logging
import os
import sys
import tempfile
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from datetime import datetime, timezone
from pathlib import Path

LOG = logging.getLogger("fetch_es")
ROOT = Path(__file__).resolve().parent.parent
CATALOG = ROOT / "data" / "catalog" / "es.json"
RAW = ROOT / "data" / "raw" / "es"

# Official publishers only: INE (Tempus API and jaxi CSV exports), the housing ministry CDNs (MIVAU), the judiciary's
# council (CGPJ) and the map services of the geographic institute (IGN).
ALLOWED_HOSTS = frozenset({"servicios.ine.es", "www.ine.es", "cdn.mivau.gob.es", "cdn.transportes.gob.es",
                           "www.poderjudicial.es", "servicios.idee.es"})
INE_TABLE_URL = "https://servicios.ine.es/wstempus/js/ES/DATOS_TABLA/{table}"
MAX_BYTES = 60 * 1024 * 1024
HARD_MAX_MB = 120
MAX_UNPACKED = 600 * 1024 * 1024  # of a spreadsheet; the largest source (SERPAVI) unpacks to 332 MB
FILE_FORMATS = ("csv", "xls", "xlsx")
OLE_MAGIC = bytes.fromhex("D0CF11E0A1B11AE1")
TIMEOUT_S = 60
USER_AGENT = "vecinopolis-data-fetch/0.1 (open-source housing simulator)"


class FetchError(Exception):
    """The only error type this module raises for anything that came from outside."""


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):  # noqa: D102 - stdlib signature
        raise FetchError(f"redirect refused ({code}) to {newurl!r}")


_OPENER = urllib.request.build_opener(_NoRedirect)


def check_url(url: str) -> str:
    parts = urllib.parse.urlsplit(url)
    if parts.scheme != "https":
        raise FetchError(f"only https is allowed: {url!r}")
    if parts.hostname not in ALLOWED_HOSTS or parts.port not in (None, 443) or parts.username or parts.password:
        raise FetchError(f"host not allowed: {url!r}")
    return url


def table_url(table: object, nult: object) -> str:
    if type(table) is not int or not 0 < table < 10_000_000:
        raise FetchError(f"invalid table id: {table!r}")
    if type(nult) is not int or not 0 < nult <= 1000:
        raise FetchError(f"invalid nult: {nult!r}")
    return check_url(INE_TABLE_URL.format(table=table) + "?" + urllib.parse.urlencode({"nult": nult}))


def read_capped(stream, limit: int = MAX_BYTES) -> bytes:
    data = stream.read(limit + 1)
    if len(data) > limit:
        raise FetchError(f"response larger than {limit} bytes")
    return data


def _no_duplicates(pairs: list[tuple[str, object]]) -> dict:
    out: dict = {}
    for k, v in pairs:
        if k in out:
            raise FetchError(f"duplicate JSON key: {k!r}")
        out[k] = v
    return out


def parse_json(data: bytes) -> object:
    try:
        return json.loads(data.decode("utf-8"), object_pairs_hook=_no_duplicates)
    except FetchError:
        raise
    except RecursionError as e:
        raise FetchError("JSON nested too deeply") from e
    except (UnicodeDecodeError, ValueError) as e:
        raise FetchError(f"invalid JSON: {e}") from e


def fetch(url: str, opener=_OPENER, limit: int = MAX_BYTES) -> bytes:
    req = urllib.request.Request(check_url(url), headers={"User-Agent": USER_AGENT, "Accept": "*/*"})
    try:
        with opener.open(req, timeout=TIMEOUT_S) as resp:
            if resp.status != 200:
                raise FetchError(f"HTTP {resp.status} for {url}")
            data = read_capped(resp, limit)
            if resp.length:  # what http.client still expects: read(n) does not complain when the connection is cut
                raise FetchError(f"{url} was cut: {resp.length} bytes missing")
            return data
    except FetchError:
        raise
    except urllib.error.HTTPError as e:
        raise FetchError(f"HTTP {e.code} for {url}") from e
    except (urllib.error.URLError, http.client.HTTPException, TimeoutError, OSError) as e:
        raise FetchError(f"network error for {url}: {e}") from e


def validate_ine_table(doc: object) -> int:
    """An INE Tempus table is a non-empty list of series objects with a Nombre and a Data list."""
    if type(doc) is not list or not doc:
        raise FetchError("INE table: expected a non-empty list of series")
    for s in doc:
        if type(s) is not dict or type(s.get("Nombre")) is not str or type(s.get("Data")) is not list:
            raise FetchError("INE table: series without Nombre/Data")
    return len(doc)


def plan_source(s: dict) -> tuple[str, str, int]:
    """URL, output file name and size limit for one catalogue entry. Everything is validated here."""
    kind = s.get("kind", "tempus")
    if kind == "tempus":
        return table_url(s.get("table"), s.get("nult")), f"{s['key']}.json", MAX_BYTES
    if kind != "file":
        raise FetchError(f"{s['key']}: unknown kind {kind!r}")
    fmt, url, max_mb = s.get("format"), s.get("url"), s.get("max_mb")
    if fmt not in FILE_FORMATS:
        raise FetchError(f"{s['key']}: unsupported format {fmt!r}")
    if type(url) is not str:
        raise FetchError(f"{s['key']}: url must be a string")
    if max_mb is None:
        limit = MAX_BYTES
    elif type(max_mb) is int and 0 < max_mb <= HARD_MAX_MB:
        limit = max_mb * 1024 * 1024
    else:
        raise FetchError(f"{s['key']}: max_mb must be an int in 1..{HARD_MAX_MB}")
    return check_url(url), f"{s['key']}.{fmt}", limit


def validate_file(data: bytes, fmt: str) -> int:
    """Structural check of a downloaded file. Returns data rows for CSV, 0 for spreadsheets."""
    if fmt == "csv":
        try:
            text = data.decode("utf-8-sig")
        except UnicodeDecodeError as e:
            raise FetchError(f"CSV is not UTF-8: {e}") from e
        lines = [ln for ln in text.splitlines() if ln.strip()]
        if len(lines) < 2 or ";" not in lines[0] or lines[0].lstrip().startswith("<"):
            raise FetchError("CSV: expected a ';' header and at least one data row")
        return len(lines) - 1
    if fmt == "xls":
        if not data.startswith(OLE_MAGIC):
            raise FetchError("XLS: not an OLE2 compound file")
        return 0
    if fmt == "xlsx":
        try:
            with zipfile.ZipFile(io.BytesIO(data)) as z:  # reads the central directory only, no decompression
                names = set(z.namelist())
                unpacked = sum(i.file_size for i in z.infolist())  # zipfile never reads a part beyond its declared size
        except (zipfile.BadZipFile, ValueError, OSError) as e:
            raise FetchError(f"XLSX: not a ZIP archive: {e}") from e
        if not {"[Content_Types].xml", "xl/workbook.xml"} <= names:
            raise FetchError("XLSX: ZIP without a workbook part")
        if unpacked > MAX_UNPACKED:
            raise FetchError(f"XLSX: would unpack to {unpacked} bytes")
        return 0
    raise FetchError(f"unsupported format {fmt!r}")


def write_atomic(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=path.name, suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise


def load_catalog(path: Path = CATALOG) -> list[dict]:
    doc = parse_json(read_capped(path.open("rb"), 1_000_000))
    if type(doc) is not dict or type(doc.get("sources")) is not list:
        raise FetchError("catalog: missing sources list")
    keys = set()
    for s in doc["sources"]:
        if type(s) is not dict or type(s.get("key")) is not str or not s["key"].replace("_", "").isalnum():
            raise FetchError(f"catalog: bad entry {s!r}")
        if s["key"] in keys:
            raise FetchError(f"catalog: duplicate key {s['key']}")
        keys.add(s["key"])
    return doc["sources"]


def run(apply: bool, only: set[str] | None = None) -> int:
    sources = [s for s in load_catalog() if not only or s["key"] in only]
    manifest_path = RAW / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8")) if manifest_path.exists() else {}
    failures = 0
    for s in sources:
        url, name, limit = plan_source(s)
        target = RAW / name
        if not apply:
            LOG.info("[dry-run] %s <- %s -> %s", s["key"], url, target.relative_to(ROOT))
            continue
        try:
            data = fetch(url, limit=limit)
            if name.endswith(".json"):
                n = validate_ine_table(parse_json(data))
            else:
                n = validate_file(data, s["format"])
        except FetchError as e:
            LOG.error("%s: %s", s["key"], e)
            failures += 1
            continue
        write_atomic(target, data)
        manifest[s["key"]] = {
            "url": url, "file": name, "bytes": len(data), "items": n, "sha256": hashlib.sha256(data).hexdigest(),
            "retrieved": datetime.now(timezone.utc).isoformat(timespec="seconds"), "publisher": s.get("publisher"),
        }
        LOG.info("%s: %d items, %d bytes", s["key"], n, len(data))
    if apply:
        write_atomic(manifest_path, (json.dumps(manifest, indent=2, ensure_ascii=False) + "\n").encode("utf-8"))
    return 1 if failures else 0


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--apply", action="store_true", help="download (default: dry run)")
    ap.add_argument("--only", nargs="*", help="catalogue keys to fetch")
    a = ap.parse_args()
    return run(a.apply, set(a.only) if a.only else None)


if __name__ == "__main__":
    raise SystemExit(main())
