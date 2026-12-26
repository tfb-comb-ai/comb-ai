

from __future__ import annotations

import json
import re
import tempfile
import unittest
from pathlib import Path

from scripts import third_party_licenses as tpl


class ClassifyTest(unittest.TestCase):
    def test_permissive(self) -> None:
        for expr in ("MIT", "Apache-2.0", "(MIT OR CC0-1.0)", "(MIT AND Zlib)", "Apache-2.0 OR GPL-2.0-or-later"):
            self.assertEqual(tpl.classify(expr), "ok", expr)

    def test_weak_copyleft(self) -> None:
        for expr in ("LGPL-3.0-only", "MPL-2.0", "Apache-2.0 AND LGPL-3.0-or-later"):
            self.assertEqual(tpl.classify(expr), "weak", expr)

    def test_risk(self) -> None:
        for expr in ("Hippocratic-2.1", "EPL-2.0", "", "无许可证（上游没写）", "SEE LICENSE IN LICENSE.md"):
            self.assertEqual(tpl.classify(expr), "risk", expr)

    def test_or_picks_the_compatible_side(self) -> None:
        self.assertEqual(tpl.classify("EPL-2.0 OR GPL-3.0-or-later"), "ok")
        self.assertEqual(tpl.classify("MIT OR SEE LICENSE IN FEEL-FREE.md"), "ok")


class NpmTest(unittest.TestCase):
    def test_skips_dev_and_fills_known(self) -> None:
        lock = {
            "lockfileVersion": 3,
            "packages": {
                "": {"name": "app"},
                "node_modules/a": {"version": "1.0.0", "license": "MIT"},
                "node_modules/b": {"version": "2.0.0", "license": "MIT", "dev": True},
                "node_modules/khroma": {"version": "2.1.0"},
                "node_modules/x/node_modules/a": {"version": "1.0.0", "license": "MIT"},
            },
        }
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "package-lock.json"
            p.write_text(json.dumps(lock), encoding="utf-8")
            rows = tpl.npm_packages(p)
        self.assertEqual([(r["name"], r["license"]) for r in rows], [("a", "MIT"), ("khroma", "MIT")])

    def test_decided_wildcard(self) -> None:
        self.assertIsNotNone(tpl._decided("@img/sharp-libvips-linux-x64"))
        self.assertIsNone(tpl._decided("react-leaflet"))


class NoticeCountTest(unittest.TestCase):
    def test_audit_count_matches_lock(self) -> None:

        text = (tpl.ROOT / "THIRD_PARTY_NOTICES.md").read_text(encoding="utf-8")
        written = re.search(r"不是开发依赖的 (\d+) 个包", text)
        assert written, "THIRD_PARTY_NOTICES.md 里找不到前端运行时依赖的包数"
        lock = tpl.npm_packages(tpl.ROOT / "frontend/package-lock.json")
        self.assertEqual(int(written.group(1)), len(lock))


if __name__ == "__main__":
    unittest.main()
