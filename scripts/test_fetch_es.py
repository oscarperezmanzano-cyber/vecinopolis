"""Hostile-input tests for fetch_es. Run: python -m unittest scripts/test_fetch_es.py"""
from __future__ import annotations

import http.server
import io
import sys
import threading
import unittest
import urllib.request
import zipfile
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import fetch_es as f  # noqa: E402


class UrlGuards(unittest.TestCase):
    def test_rejects_other_hosts_schemes_and_credentials(self):
        for bad in [
            "http://servicios.ine.es/x",
            "https://evil.example/x",
            "https://servicios.ine.es.evil.example/x",
            "https://user:pw@servicios.ine.es/x",
            "https://servicios.ine.es:8443/x",
            "file:///C:/Windows/win.ini",
        ]:
            with self.subTest(bad=bad), self.assertRaises(f.FetchError):
                f.check_url(bad)
        self.assertEqual(f.check_url("https://servicios.ine.es/x"), "https://servicios.ine.es/x")

    def test_table_ids_must_be_plain_integers(self):
        for bad in ["56940", "1/../../x", True, -1, 0, 1.5, None]:
            with self.subTest(bad=bad), self.assertRaises(f.FetchError):
                f.table_url(bad, 5)
        self.assertIn("DATOS_TABLA/56940?nult=5", f.table_url(56940, 5))


class Parsing(unittest.TestCase):
    def test_size_cap_bites_one_byte_over(self):
        self.assertEqual(f.read_capped(io.BytesIO(b"x" * 10), 10), b"x" * 10)
        with self.assertRaises(f.FetchError):
            f.read_capped(io.BytesIO(b"x" * 11), 10)

    def test_duplicate_keys_rejected(self):
        with self.assertRaises(f.FetchError):
            f.parse_json(b'{"a": 1, "a": 2}')

    def test_deep_nesting_and_garbage_become_fetcherror(self):
        for bad in [b"[" * 200_000 + b"]" * 200_000, b"\xff\xfe", b"{not json"]:
            with self.subTest(bad=bad[:10]), self.assertRaises(f.FetchError):
                f.parse_json(bad)

    def test_ine_shape_validated(self):
        self.assertEqual(f.validate_ine_table([{"Nombre": "x", "Data": []}]), 1)
        for bad in [[], {}, [{"Nombre": 1, "Data": []}], [{"Nombre": "x"}], ["x"]]:
            with self.subTest(bad=bad), self.assertRaises(f.FetchError):
                f.validate_ine_table(bad)


class _Redirect(http.server.BaseHTTPRequestHandler):
    def do_GET(self):  # noqa: N802
        self.send_response(302)
        self.send_header("Location", "http://127.0.0.1:9/elsewhere")
        self.end_headers()

    def log_message(self, *a):
        pass


class Redirects(unittest.TestCase):
    def test_redirect_is_refused(self):
        srv = http.server.HTTPServer(("127.0.0.1", 0), _Redirect)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        try:
            req = urllib.request.Request(f"http://127.0.0.1:{srv.server_port}/x")
            with self.assertRaises(f.FetchError):
                f._OPENER.open(req, timeout=5)
        finally:
            srv.shutdown()
            srv.server_close()


class _Cut(http.server.BaseHTTPRequestHandler):
    """Closes the connection halfway, with a declared length or in chunks."""

    def do_GET(self):  # noqa: N802
        if self.path == "/chunks":
            self.protocol_version = "HTTP/1.1"
            self.send_response(200)
            self.send_header("Transfer-Encoding", "chunked")
            self.end_headers()
            self.wfile.write(b"100\r\npartial")
        else:
            self.send_response(200)
            self.send_header("Content-Length", "7" if self.path == "/whole" else "1000")
            self.end_headers()
            self.wfile.write(b"partial")
        self.close_connection = True

    def log_message(self, *a):
        pass


class CutDownloads(unittest.TestCase):
    def test_half_a_file_is_not_a_file(self):
        srv = http.server.HTTPServer(("127.0.0.1", 0), _Cut)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        base = f"http://127.0.0.1:{srv.server_port}"
        try:
            with mock.patch.object(f, "check_url", side_effect=lambda u: u):  # only to reach a local server
                self.assertEqual(f.fetch(base + "/whole"), b"partial")
                for path in ("/length", "/chunks"):
                    with self.subTest(path=path), self.assertRaises(f.FetchError):
                        f.fetch(base + path)
        finally:
            srv.shutdown()
            srv.server_close()


class FileSources(unittest.TestCase):
    def test_new_official_hosts_allowed_lookalikes_not(self):
        for ok in ["https://www.ine.es/jaxi/files/tpx/es/csv_bdsc/59531.csv",
                   "https://cdn.mivau.gob.es/a.xlsx", "https://cdn.transportes.gob.es/b.xls"]:
            self.assertEqual(f.check_url(ok), ok)
        for bad in ["https://ine.es.evil.example/x", "https://cdn.mivau.gob.es.evil.example/x",
                    "https://mivau.gob.es/x", "http://www.ine.es/x"]:
            with self.subTest(bad=bad), self.assertRaises(f.FetchError):
                f.check_url(bad)

    def test_plan_file_entry(self):
        url, name, limit = f.plan_source({"key": "census_use", "kind": "file", "format": "csv",
                                          "url": "https://www.ine.es/jaxi/files/tpx/es/csv_bdsc/59531.csv"})
        self.assertEqual(name, "census_use.csv")
        self.assertEqual(limit, f.MAX_BYTES)
        _, name, limit = f.plan_source({"key": "serpavi", "kind": "file", "format": "xlsx", "max_mb": 100,
                                        "url": "https://cdn.mivau.gob.es/x.xlsx"})
        self.assertEqual((name, limit), ("serpavi.xlsx", 100 * 1024 * 1024))
        _, name, _ = f.plan_source({"key": "pop", "table": 56940, "nult": 8})
        self.assertEqual(name, "pop.json")

    def test_plan_rejects_bad_file_entries(self):
        base = {"key": "k", "kind": "file", "format": "csv", "url": "https://www.ine.es/x.csv"}
        for bad in [{"format": "exe"}, {"format": None}, {"max_mb": 10_000}, {"max_mb": "50"}, {"max_mb": True},
                    {"url": "https://evil.example/x.csv"}, {"url": 5}, {"kind": "shell"}]:
            with self.subTest(bad=bad), self.assertRaises(f.FetchError):
                f.plan_source({**base, **bad})

    def test_validate_csv(self):
        self.assertEqual(f.validate_file("\ufeffa;b;Total\nx;y;1\nx;z;2\n".encode("utf-8"), "csv"), 2)
        for bad in [b"<!DOCTYPE html><html>404</html>", b"<html><style>p{a:b;}</style>\n<p>404</p>\n", b"", b"a;b\n", b"\xff\xfe\x00garbage;\n1;2\n"]:
            with self.subTest(bad=bad[:12]), self.assertRaises(f.FetchError):
                f.validate_file(bad, "csv")

    def test_validate_xls_and_xlsx_by_magic_and_structure(self):
        ole = bytes.fromhex("D0CF11E0A1B11AE1") + b"\x00" * 504
        self.assertEqual(f.validate_file(ole, "xls"), 0)
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as z:
            z.writestr("[Content_Types].xml", "<x/>")
            z.writestr("xl/workbook.xml", "<x/>")
        self.assertEqual(f.validate_file(buf.getvalue(), "xlsx"), 0)
        big, f.MAX_UNPACKED = f.MAX_UNPACKED, 7
        try:
            with self.assertRaisesRegex(f.FetchError, "unpack"):
                f.validate_file(buf.getvalue(), "xlsx")
        finally:
            f.MAX_UNPACKED = big
        notbook = io.BytesIO()
        with zipfile.ZipFile(notbook, "w") as z:
            z.writestr("evil.txt", "x")
        for data, fmt in [(b"<html>503</html>", "xls"), (ole, "xlsx"), (b"PK\x03\x04broken", "xlsx"),
                          (notbook.getvalue(), "xlsx"), (ole, "pdf")]:
            with self.subTest(fmt=fmt, head=data[:6]), self.assertRaises(f.FetchError):
                f.validate_file(data, fmt)


if __name__ == "__main__":
    unittest.main()
