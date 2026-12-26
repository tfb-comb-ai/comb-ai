from __future__ import annotations

import json
import os
import shutil
import subprocess
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

CUBE_JS = Path(__file__).resolve().parents[2] / "cube" / "cube.js"
pytestmark = pytest.mark.skipif(shutil.which("node") is None, reason="需要 node 跑 cube.js")

SCRIPT = """
const c = require(%s);
const out = {};
const step = async (name, fn) => {
  try { out[name] = { ok: await fn() }; } catch (e) { out[name] = { error: String(e.message) }; }
};
(async () => {
  await step("login", () => c.checkSqlAuth({}, "demo_model", "pat_x"));
  const ctx = { securityContext: (out.login.ok || {}).securityContext || {} };
  await step("appId", () => c.contextToAppId(ctx));
  await step("rewrite", () => c.queryRewrite({ measures: [] }, ctx));
  process.stdout.write(JSON.stringify(out));
})();
"""


def _login(status: int, body: object) -> dict:
    class Handler(BaseHTTPRequestHandler):
        def do_POST(self) -> None:
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps(body).encode())

        def log_message(self, *args: object) -> None:
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    env = {
        "PATH": os.environ.get("PATH", ""),
        "CUBEJS_API_SECRET": "cube-js-sql-login-secret-at-least-32-bytes",
        "SHUZI_MODEL_API_URL": f"http://127.0.0.1:{server.server_address[1]}",
    }
    try:
        out = subprocess.run(
            [shutil.which("node") or "node", "-e", SCRIPT % json.dumps(str(CUBE_JS))],
            capture_output=True,
            text=True,
            check=True,
            env=env,
            timeout=30,
        )
    finally:
        server.shutdown()
        server.server_close()
    return json.loads(out.stdout)


def test_平台拒绝登录_原因和错误码带到第一条查询() -> None:
    refusal = {"error": {"code": "FORBIDDEN", "message": "该账号暂不能使用 PG 端口"}}
    r = _login(403, refusal)
    assert r["login"]["ok"]["password"] == "pat_x"
    assert r["login"]["ok"]["securityContext"] == {
        "channel": "sql",
        "loginRefused": "FORBIDDEN: 该账号暂不能使用 PG 端口",
    }

    assert r["appId"] == {"error": "FORBIDDEN: 该账号暂不能使用 PG 端口"}
    assert r["rewrite"] == {"error": "FORBIDDEN: 该账号暂不能使用 PG 端口"}


@pytest.mark.parametrize(
    ("status", "body"),
    [
        (500, {"error": {"message": "x"}}),
        (403, "<html>"),
        (422, {"error": {"code": "VALIDATION_ERROR", "message": "x"}}),
        (403, {"error": {"message": "没有码"}}),
    ],
)
def test_平台故障或不是报错信封_照旧登录失败(status: int, body: object) -> None:
    r = _login(status, body)
    assert "error" in r["login"]


def test_模型配置问题_也带着原因() -> None:

    r = _login(422, {"error": {"code": "INVALID_CONFIG", "message": "模型配置不完整"}})
    assert r["login"]["ok"]["securityContext"]["loginRefused"] == "INVALID_CONFIG: 模型配置不完整"
    assert r["appId"] == {"error": "INVALID_CONFIG: 模型配置不完整"}
