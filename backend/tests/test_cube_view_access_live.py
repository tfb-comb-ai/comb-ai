from __future__ import annotations

import json
import os
import shlex
import socket
import subprocess
import threading
import time
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import urlparse
from uuid import uuid4

import httpx
import pytest
from sqlalchemy.engine import make_url

from modules.cube_gateway import registry
from modules.cube_gateway.client import CubeClient, CubeTransportError

pytestmark = pytest.mark.skipif(
    os.environ.get("CUBE_VIEW_ACCESS_LIVE") != "1",
    reason="opt-in real Cube (CUBE_VIEW_ACCESS_LIVE=1)",
)
ROOT = Path(__file__).resolve().parents[2]
SECRET = "view-access-live-secret-at-least-32-bytes-x"
MODEL_ID = "view_access_live"

LEASE_ROWS = ", ".join(
    f"('{p}-{i}', '{p}', CAST({(i + 1) * 100} AS numeric(20,2)), CAST({i + 1} AS numeric(20,2)))"
    for p in ("P1", "P2")
    for i in range(3)
)
SNAP = "a" * 64
MODEL: dict[str, Any] = {
    "cubes": [
        {
            "name": "snap",
            "sql": "SELECT * FROM (SELECT '" + SNAP + "' AS __shuzi_snapshot_id, 'P1' AS park, "
            "CAST(5 AS numeric(20,2)) AS area) t WHERE "
            "{SECURITY_CONTEXT.snapshots.snap.requiredFilter('__shuzi_snapshot_id')}",
            "dimensions": [
                {"name": "park", "sql": "{CUBE}.park", "type": "string", "primary_key": True},
            ],
            "measures": [{"name": "area", "sql": "{CUBE}.area", "type": "sum"}],
        },
        {
            "name": "lease",
            "sql": f"SELECT * FROM (VALUES {LEASE_ROWS}) AS t(id, park, rent, area)",
            "dimensions": [
                {"name": "id", "sql": "{CUBE}.id", "type": "string", "primary_key": True},
                {"name": "park", "sql": "{CUBE}.park", "type": "string"},
            ],
            "measures": [
                {"name": "rent", "sql": "{CUBE}.rent", "type": "sum"},
                {"name": "area", "sql": "{CUBE}.area", "type": "sum"},
            ],
        },
    ],
    "views": [
        {"name": "v_open", "cubes": [{"join_path": "lease", "includes": ["park", "area"]}]},
        {
            "name": "v_park",
            "cubes": [{"join_path": "lease", "includes": ["park", "area"]}],
            "access_policy": [
                {"group": "dag_park", "member_level": {"includes": "*"}},
                {"group": "dag_lease", "member_level": {"includes": "*"}},
            ],
        },
        {
            "name": "v_lease",
            "cubes": [{"join_path": "lease", "includes": ["id", "park", "rent", "area"]}],
            "access_policy": [
                {"group": "dag_lease", "member_level": {"includes": "*"}},
                {"group": "dag_mgr", "member_level": {"includes": "*", "excludes": ["rent"]}},
                {
                    "group": "dag_mask",
                    "member_level": {"includes": "*", "excludes": ["rent"]},
                    "member_masking": {"includes": ["rent"]},
                },
                {
                    "group": "dag_maskonly",
                    "member_level": {"includes": ["__shuzi_nobody__"]},
                    "member_masking": {"includes": ["rent"]},
                },
                {
                    "group": "dag_stale",
                    "member_level": {"includes": ["park", "area", "gone_a"]},
                    "member_masking": {"includes": ["gone_m"]},
                },
                {
                    "group": "dag_stale_ex",
                    "member_level": {"includes": "*", "excludes": ["rent", "gone_b"]},
                },
                {
                    "group": "dag_u_tight0000000000",
                    "member_level": {"includes": "*", "excludes": ["rent"]},
                },
            ],
        },
        {
            "name": "v_snap",
            "cubes": [{"join_path": "snap", "includes": ["park", "area"]}],
            "access_policy": [{"group": "dag_park", "member_level": {"includes": "*"}}],
        },
        {"name": "v_snap_open", "cubes": [{"join_path": "snap", "includes": ["park", "area"]}]},
        {
            "name": "v_unassigned",
            "cubes": [{"join_path": "lease", "includes": ["park", "area"]}],
            "access_policy": [{"group": "__shuzi_nobody__", "member_level": {"includes": "*"}}],
        },
    ],
}
KEY = registry.digest({"model": MODEL, "revision": "view-access-live"})
GROUPS = {
    "park": ["user", "dag_park"],
    "lease": ["user", "dag_lease"],
    "mgr": ["user", "dag_mgr"],
    "none": ["user"],
    "both": ["user", "dag_mgr", "dag_lease"],
    "masked": ["user", "dag_mask"],
    "masked_full": ["user", "dag_mask", "dag_lease"],
    "maskonly": ["user", "dag_maskonly"],
    "tightened": ["user", "dag_u_tight0000000000"],
    "stale": ["user", "dag_stale"],
    "stale_ex": ["user", "dag_stale_ex"],
}


def _context(actor: str, **extra: Any) -> dict[str, Any]:
    return {
        "kind": "cube-query",
        "model": KEY,
        "artifact": "a" * 64,
        "tenant": "t",
        "actor": actor,
        "actorType": "user",
        "groups": GROUPS[actor],
        "snapshotRequired": True,
        "snapshots": {"snap": SNAP},
        **extra,
    }


def _port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


class Live:
    def __init__(self, url: str, pg_port: int) -> None:
        self.url, self.pg_port = url, pg_port

    def load(self, actor: str, query: dict[str, Any]) -> list[dict[str, Any]]:
        with CubeClient(self.url, SECRET, timeout=120) as client:
            payload = client.load_response({"limit": 100, **query}, _context(actor), detail=True)
            return list(payload["data"])

    def meta(self, actor: str) -> dict[str, list[str]]:
        with CubeClient(self.url, SECRET, timeout=120) as client:
            data = client.meta(_context(actor), detail=True)
        return {
            c["name"]: [m["name"] for m in c.get("measures", []) + c.get("dimensions", [])]
            for c in data.get("cubes", [])
        }

    def pg(self, actor: str, sql: str) -> list[tuple]:
        import psycopg

        with psycopg.connect(
            host="127.0.0.1",
            port=self.pg_port,
            user=MODEL_ID,
            password=f"pat_{actor}",
            dbname="db",
            autocommit=True,
            connect_timeout=10,
        ) as conn:
            return list(conn.execute(sql).fetchall())


@pytest.fixture(scope="module")
def live() -> Iterator[Live]:
    class Handler(BaseHTTPRequestHandler):
        def _json(self, status: int, body: object) -> None:
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps(body).encode())

        def do_GET(self) -> None:
            if self.headers.get("X-Cube-Model-Secret") != SECRET:
                return self._json(403, {})
            path = urlparse(self.path).path
            if path == "/internal/cube/row-filter":
                return self._json(200, {"none": True})
            if path.endswith("/refresh-contexts"):
                return self._json(200, [])
            return self._json(200, MODEL) if path.endswith(KEY) else self._json(404, {})

        def do_POST(self) -> None:
            body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
            if self.path.endswith("/internal/cube/sql-auth"):
                actor = body["password"].removeprefix("pat_")
                return self._json(200, _context(actor, channel="sql", credential=f"tok-{actor}"))
            self.send_response(204)
            self.end_headers()

        def log_message(self, *args: object) -> None:
            pass

    callback = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=callback.serve_forever, daemon=True).start()
    url = make_url(os.environ["DATABASE_URL"])
    port, pg_port = _port(), _port()
    env = {
        "PORT": str(port),
        "CUBEJS_PG_SQL_PORT": str(pg_port),
        "CUBEJS_API_SECRET": SECRET,
        "CUBEJS_DEV_MODE": "false",
        "CUBEJS_TESSERACT_SQL_PLANNER": "true",
        "CUBEJS_CACHE_AND_QUEUE_DRIVER": "memory",
        "CUBEJS_TELEMETRY": "false",
        "CUBEJS_LOG_LEVEL": "warn",
        "CUBEJS_DB_TYPE": "postgres",
        "CUBEJS_DB_HOST": url.host or "127.0.0.1",
        "CUBEJS_DB_PORT": str(url.port or 5432),
        "CUBEJS_DB_NAME": url.database or "",
        "CUBEJS_DB_USER": url.username or "",
        "CUBEJS_DB_PASS": url.password or "",
        "SHUZI_MODEL_API_URL": f"http://127.0.0.1:{callback.server_address[1]}",
    }
    docker = shlex.split(os.environ.get("CUBE_DOCKER", "docker"))
    container = "shuzi-viewacc-" + uuid4().hex[:8]
    envfile = Path(f"/tmp/{container}.env")
    envfile.write_text("\n".join(f"{k}={v}" for k, v in env.items()))
    envfile.chmod(0o600)
    image = os.environ.get("CUBE_IMAGE", "docker.m.daocloud.io/cubejs/cube:v1.8.31")
    try:
        subprocess.run(
            [
                *docker,
                "run",
                "-d",
                "--name",
                container,
                "--cpus",
                os.environ.get("CUBE_TEST_CPUS", "2"),
                "--memory",
                os.environ.get("CUBE_TEST_MEMORY", "2g"),
                "--network",
                "host",
                "--env-file",
                str(envfile),
                "-v",
                f"{ROOT}/cube/cube.js:/cube/conf/cube.js:ro",
                image,
            ],
            check=True,
            capture_output=True,
        )
        base = f"http://127.0.0.1:{port}"
        deadline = time.monotonic() + 120
        while True:
            try:
                if httpx.get(f"{base}/readyz", timeout=2).status_code == 200:
                    break
            except httpx.HTTPError:
                pass
            if time.monotonic() > deadline:
                logs = subprocess.run(
                    [*docker, "logs", "--tail", "40", container], capture_output=True, text=True
                )
                pytest.fail(f"Cube 没起来：{logs.stdout[-2000:]}{logs.stderr[-2000:]}")
            time.sleep(0.5)
        yield Live(base, pg_port)
    finally:
        subprocess.run([*docker, "rm", "-f", container], check=False, capture_output=True)
        envfile.unlink(missing_ok=True)
        callback.shutdown()


def test_REST_没写策略的视图所有人都能查(live: Live) -> None:
    for actor in GROUPS:
        assert live.load(actor, {"measures": ["v_open.area"]})


@pytest.mark.parametrize("actor", ["park", "lease"])
def test_REST_组里的人能查(live: Live, actor: str) -> None:
    assert live.load(actor, {"measures": ["v_park.area"]})


@pytest.mark.parametrize("actor", ["mgr", "none"])
def test_REST_不在组里的人被拒(live: Live, actor: str) -> None:
    with pytest.raises(CubeTransportError) as exc:
        live.load(actor, {"measures": ["v_park.area"]})
    print(f"{actor} 查 v_park：", str(exc.value)[:200])


def test_REST_没放进任何组的视图谁也查不了(live: Live) -> None:
    for actor in GROUPS:
        with pytest.raises(CubeTransportError):
            live.load(actor, {"measures": ["v_unassigned.area"]})


def test_REST_字段级_被排除的字段查不了_其余照常(live: Live) -> None:
    assert live.load("mgr", {"measures": ["v_lease.area"]})
    with pytest.raises(CubeTransportError) as exc:
        live.load("mgr", {"measures": ["v_lease.rent"]})
    print("mgr 查 v_lease.rent：", str(exc.value)[:200])
    assert live.load("lease", {"measures": ["v_lease.rent"]})


def test_REST_字段级_用被排除的字段做筛选_拿不到任何数(live: Live) -> None:

    assert live.load("mgr", {"measures": ["v_lease.area"]}), "不带这个筛选有数"
    for op, value in (("gt", "150"), ("lt", "150"), ("set", None)):
        flt = {"member": "v_lease.rent", "operator": op, **({"values": [value]} if value else {})}
        try:
            rows = live.load("mgr", {"measures": ["v_lease.area"], "filters": [flt]})
        except CubeTransportError:
            continue
        assert all(r.get("v_lease.area") is None for r in rows), f"{op} 筛出了数：{rows}"


def test_meta_看不到没权限的视图和字段(live: Live) -> None:
    seen = {actor: live.meta(actor) for actor in GROUPS}
    print(json.dumps(seen, ensure_ascii=False, indent=1))
    assert "v_park" in seen["park"] and "v_park" not in seen["none"]
    assert "v_lease" not in seen["park"]
    assert "v_unassigned" not in seen["lease"]
    assert "v_lease.rent" in seen["lease"]["v_lease"]
    assert "v_lease.rent" not in seen["mgr"].get("v_lease", [])


def test_PG_组里的人能查(live: Live) -> None:
    assert live.pg("lease", "SELECT MEASURE(rent) FROM v_lease")


@pytest.mark.parametrize(
    ("actor", "sql"),
    [
        ("none", "SELECT MEASURE(area) FROM v_park"),
        ("park", "SELECT MEASURE(area) FROM v_lease"),
        ("lease", "SELECT MEASURE(area) FROM v_unassigned"),
        ("mgr", "SELECT MEASURE(rent) FROM v_lease"),
        ("mgr", "SELECT MEASURE(area) FROM v_lease WHERE rent > 150"),
        ("none", "SELECT * FROM v_park LIMIT 1"),
        ("none", "SELECT park FROM (SELECT park, MEASURE(area) a FROM v_park GROUP BY 1) x"),
    ],
)
def test_PG_没权限的视图和字段被拒(live: Live, actor: str, sql: str) -> None:
    try:
        rows = live.pg(actor, sql)
    except Exception as exc:  # noqa: BLE001
        print(f"{actor}: {sql} → 拒绝：{str(exc)[:160]}")
        return
    pytest.fail(f"{actor} 用 PG 端口查到了不该查的：{sql} → {rows[:3]}")


def test_PG_表清单里看不看得到没权限的视图(live: Live) -> None:

    names = {
        r[0]
        for r in live.pg(
            "none", "SELECT table_name FROM information_schema.tables WHERE table_schema='public'"
        )
    }
    print("none 在 PG 端口看到的表：", sorted(names))


def test_快照绑定的表_没有访问组策略的视图照常(live: Live) -> None:
    assert live.load("park", {"measures": ["v_snap_open.area"]})


def test_快照绑定的表_带访问组策略的视图_组里的人能查(live: Live) -> None:

    assert live.load("park", {"measures": ["v_snap.area"]})


def test_REST_字段级_用被排除的字段排序也被拒(live: Live) -> None:
    with pytest.raises(CubeTransportError, match="没有权限使用字段"):
        live.load(
            "mgr",
            {
                "measures": ["v_lease.area"],
                "dimensions": ["v_lease.id"],
                "order": {"v_lease.rent": "desc"},
            },
        )


def test_字段级_两个组取并集(live: Live) -> None:
    assert live.load("both", {"measures": ["v_lease.rent"]})
    assert "v_lease.rent" in live.meta("both")["v_lease"]


def test_脱敏_字段看得到_值是空_合计也是空(live: Live) -> None:
    assert "v_lease.rent" in live.meta("masked")["v_lease"]
    by_park = live.load("masked", {"measures": ["v_lease.rent"], "dimensions": ["v_lease.park"]})
    assert by_park and all(r["v_lease.rent"] is None for r in by_park)
    total = live.load("masked", {"measures": ["v_lease.rent", "v_lease.area"]})
    assert total[0]["v_lease.rent"] is None and total[0]["v_lease.area"] is not None


def test_脱敏_别的组给了完整权限就看原值(live: Live) -> None:
    rows = live.load("masked_full", {"measures": ["v_lease.rent"]})
    assert rows[0]["v_lease.rent"] is not None


@pytest.mark.parametrize(
    "query",
    [
        {
            "measures": ["v_lease.area"],
            "filters": [{"member": "v_lease.rent", "operator": "gt", "values": ["150"]}],
        },
        {
            "dimensions": ["v_lease.id"],
            "measures": ["v_lease.area"],
            "order": {"v_lease.rent": "desc"},
        },
        {
            "dimensions": ["v_lease.id"],
            "measures": ["v_lease.rent"],
            "order": {"v_lease.rent": "desc"},
        },
    ],
)
def test_脱敏_不能拿来筛选或排序(live: Live, query: dict) -> None:
    with pytest.raises(CubeTransportError, match="已脱敏"):
        live.load("masked", query)


def test_脱敏_PG端口同样是空_拿来筛选被拒(live: Live) -> None:
    rows = live.pg("masked", "SELECT park, MEASURE(rent) FROM v_lease GROUP BY 1")
    assert rows and all(r[1] is None for r in rows)
    try:
        leaked = live.pg("masked", "SELECT MEASURE(area) FROM v_lease WHERE rent > 150")
    except Exception:  # noqa: BLE001
        return
    assert all(r[0] is None for r in leaked), f"按真实租金筛出了数：{leaked}"


def test_脱敏_只给脱敏字段时_其余字段都不能用(live: Live) -> None:
    rows = live.load("maskonly", {"measures": ["v_lease.rent"]})
    assert rows[0]["v_lease.rent"] is None
    with pytest.raises(CubeTransportError):
        live.load("maskonly", {"measures": ["v_lease.area"]})


def test_个人合成组收紧_只带dag_u合成组时看不到被收紧字段且排序被guardFields拒(
    live: Live,
) -> None:
    assert "v_lease.rent" not in live.meta("tightened").get("v_lease", [])
    assert live.load("tightened", {"measures": ["v_lease.area"]})
    with pytest.raises(CubeTransportError):
        live.load("tightened", {"measures": ["v_lease.rent"]})
    with pytest.raises(CubeTransportError, match="没有权限使用字段"):
        live.load(
            "tightened",
            {
                "measures": ["v_lease.area"],
                "dimensions": ["v_lease.id"],
                "order": {"v_lease.rent": "desc"},
            },
        )


def test_失效字段_策略里写着已删除的字段_模型照常编译_其余字段照常(live: Live) -> None:

    assert live.load("stale", {"measures": ["v_lease.area"], "dimensions": ["v_lease.park"]})
    with pytest.raises(CubeTransportError):
        live.load("stale", {"measures": ["v_lease.rent"]})
    assert live.load("stale_ex", {"measures": ["v_lease.area"]})
    with pytest.raises(CubeTransportError):
        live.load("stale_ex", {"measures": ["v_lease.rent"]})
