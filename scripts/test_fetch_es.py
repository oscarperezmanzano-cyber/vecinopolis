"""Hostile-input tests for fetch_es. Run: python -m unittest scripts/test_fetch_es.py"""
from __future__ import annotations

import http.server
import io
import sys
import threading
import unittest
import urllib.request
from pathlib import Path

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


if __name__ == "__main__":
    unittest.main()
