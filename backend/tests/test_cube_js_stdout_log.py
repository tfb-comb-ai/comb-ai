from __future__ import annotations

import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest

pytestmark = pytest.mark.skipif(shutil.which("node") is None, reason="需要 node 跑 cube.js")

ROOT = Path(__file__).resolve().parents[2]
CUBE_DIR = Path(os.environ.get("CUBE_SERVER_DIR", "/tmp/cube-runtime"))
HAS_CUBE = (CUBE_DIR / "node_modules" / "@cubejs-backend" / "server-core").is_dir()

SECRET = "SECRETVAL"
SCRIPT = """
const cfg = require(process.argv[1]);
const sc = {
  kind: "cube-query", tenant: "t1", actor: "alice-actor", groups: ["grp-hidden"],
  snapshots: { orders: "snap-hidden" }, model: "a".repeat(64),
};
cfg.logger("REST API Request", {
  path: "/cubejs-api/v1/load?query=%7B%22v%22%3A%22SECRETVAL%22%7D", method: "GET",
  status: 200, ip: "10.9.8.7", securityContext: sc, requestId: "req-1",
});
cfg.logger("Executing SQL", {
  query: "SELECT * FROM t WHERE x = $1", values: ["SECRETVAL"], securityContext: sc, requestId: "req-2",
});
cfg.logger("Error while querying", {
  error: "invalid input syntax: 'SECRETVAL'", query: "SELECT 'SECRETVAL'", values: ["SECRETVAL"],
  securityContext: sc, requestId: "req-3", duration: 12,
});
cfg.logger("Slow Query Warning", { warning: "slow", securityContext: sc, requestId: "req-4" });
"""


def _run(level: str | None) -> list[dict]:
    env = {k: v for k, v in os.environ.items() if not k.startswith(("CUBEJS_", "SHUZI_MODEL"))}
    env["NODE_ENV"] = "production"
    if level:
        env["CUBEJS_LOG_LEVEL"] = level
    out = subprocess.run(
        ["node", "-e", SCRIPT, str(ROOT / "cube" / "cube.js")],
        cwd=CUBE_DIR if HAS_CUBE else ROOT,
        env=env,
        capture_output=True,
        text=True,
        check=True,
        timeout=60,
    ).stdout
    for hidden in (SECRET, "alice-actor", "grp-hidden", "snap-hidden", "10.9.8.7", "SELECT"):
        assert hidden not in out, f"{hidden} 进了标准输出：{out}"
    return [json.loads(line) for line in out.splitlines() if line.startswith("{")]


def test_stdout_never_carries_context_values_or_sql() -> None:
    lines = _run(None)
    messages = [line.get("message") for line in lines]
    assert "Error while querying" in messages
    error = next(line for line in lines if line.get("message") == "Error while querying")

    assert error["error"] == "invalid input syntax: ?"
    if HAS_CUBE:
        assert error["requestId"] == "req-3"
        assert error["tenant"] == "t1" and error["timestamp"]


@pytest.mark.skipif(not HAS_CUBE, reason="需要 Cube 包（CUBE_SERVER_DIR）核对级别过滤")
def test_production_default_is_warn() -> None:
    messages = [line["message"] for line in _run(None)]
    assert messages == ["Error while querying", "Slow Query Warning"]


@pytest.mark.skipif(not HAS_CUBE, reason="需要 Cube 包（CUBE_SERVER_DIR）核对级别过滤")
def test_info_keeps_request_line_without_query_string() -> None:
    lines = _run("info")
    request = next(line for line in lines if line["message"] == "REST API Request")
    assert request["path"] == "/cubejs-api/v1/load"
    assert (request["method"], request["status"], request["requestId"]) == ("GET", 200, "req-1")
    assert "securityContext" not in request and "ip" not in request
