from __future__ import annotations

import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest

CUBE_JS = Path(__file__).resolve().parents[2] / "cube" / "cube.js"
pytestmark = pytest.mark.skipif(shutil.which("node") is None, reason="需要 node 跑 cube.js")


def default_driver(pg_options: str | None) -> dict:
    env = {
        "PATH": os.environ.get("PATH", ""),
        "CUBEJS_API_SECRET": "pg-options-secret-at-least-32-bytes-long",
        "SHUZI_MODEL_API_URL": "http://127.0.0.1:9",
    }
    if pg_options is not None:
        env["SHUZI_PG_OPTIONS"] = pg_options
    script = (
        f"const c = require({json.dumps(str(CUBE_JS))});"
        "c.driverFactory({dataSource: 'default'})"
        ".then(d => process.stdout.write(JSON.stringify(d)));"
    )
    out = subprocess.run(
        ["node", "-e", script], env=env, capture_output=True, text=True, timeout=30, check=True
    )
    return json.loads(out.stdout)


def test_有参数时作为连接参数带上() -> None:
    driver = default_driver("-c enable_mergejoin=off -c work_mem=64MB")
    assert driver == {
        "type": "postgres",
        "readOnly": True,
        "options": "-c enable_mergejoin=off -c work_mem=64MB",
    }


def test_没有参数时不带_options() -> None:
    assert default_driver(None) == {"type": "postgres", "readOnly": True}
    assert default_driver("") == {"type": "postgres", "readOnly": True}
