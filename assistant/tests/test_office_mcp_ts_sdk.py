from __future__ import annotations

import json
import os
import shutil
import subprocess
from pathlib import Path

import httpx

from shuzi_assistant.app import create_app
from shuzi_assistant.config import Settings
from shuzi_assistant.platform import PlatformClient
from shuzi_assistant.routes import office_mcp
from tests.support.needs import requires
from tests.support.servers import serve
from tests.test_mcp_auth import BASE, OFFICE, Platform

SDK = os.environ.get("MCP_TS_SDK", "")
SCRIPT = Path(__file__).parent / "support" / "ts_mcp_client.mjs"
HAVE_SDK = bool(
    SDK and (Path(SDK) / "dist" / "esm" / "client" / "index.js").is_file() and shutil.which("node")
)


@requires(
    not HAVE_SDK, "没有 TypeScript SDK：MCP_TS_SDK=<…/node_modules/@modelcontextprotocol/sdk>"
)
def test_typescript_sdk_client_sees_tool_errors_instead_of_throwing():
    app = create_app(
        platform=PlatformClient(
            "http://platform", transport=httpx.MockTransport(Platform().handler)
        ),
        settings=Settings(console_base_url=BASE),
    )
    with serve(app) as url:
        done = subprocess.run(
            ["node", str(SCRIPT), f"{url}{OFFICE}", "pat"],
            capture_output=True,
            text=True,
            timeout=60,
            env={**os.environ, "MCP_TS_SDK": SDK},
        )
    assert done.returncode == 0, done.stderr
    out = json.loads(done.stdout.strip().splitlines()[-1])
    assert out["server"]["name"] == "shuzi-office" and out["server"]["title"]
    assert "office_propose" in out["instructions"]
    assert [t["name"] for t in out["tools"]] == [t["name"] for t in office_mcp.OFFICE_TOOLS]
    assert all(t["outputSchema"] and t["title"] for t in out["tools"])
    ok = out["calls"]["ok"]
    assert not ok["isError"] and ok["structured"]["commands"], ok
    for label in ("bad_format", "bad_app"):
        got = out["calls"][label]
        assert "threw" not in got, got
        assert got["isError"] and got["structured"] is None
        assert json.loads(got["texts"][1])["error"]["code"] == "INVALID_PARAMS"
