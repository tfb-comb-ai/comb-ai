from __future__ import annotations

import json
import os
import shlex
import socket
import subprocess
import threading
import time
from collections.abc import Iterator
from decimal import Decimal
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse
from uuid import uuid4

import httpx
import pytest
from sqlalchemy.engine import make_url

from modules.cube_gateway import registry
from modules.cube_gateway.client import CubeClient, CubeTransportError

pytestmark = pytest.mark.skipif(
    os.environ.get("CUBE_ROW_SEMANTICS_LIVE") != "1",
    reason="opt-in real Cube (CUBE_ROW_SEMANTICS_LIVE=1)",
)
ROOT = Path(__file__).resolve().parents[2]
SECRET = "row-semantics-live-secret-at-least-32-bytes"

PARKS = {"P1": 1, "P2": 10, "P3": 100, "P4": 1000}
SEEN = ("P1", "P2")
MONTHS = ["2025-01", "2025-02", "2025-03", "2026-01", "2026-02", "2026-03"]
LEASES = {"P1": 2, "P2": 3, "P3": 1, "P4": 4}


def _rent(park: str, month: str) -> int:

    return PARKS[park] * (2 if month.startswith("2026") else 1)


def _values(rows: list[str], cols: str) -> str:
    return f"SELECT * FROM (VALUES {', '.join(rows)}) AS t({cols})"


def _dim(name: str, kind: str = "string", **extra: Any) -> dict[str, Any]:
    return {"name": name, "sql": "{CUBE}." + name, "type": kind, **extra}


RENT_ROWS = [
    f"('{p}{m}', '{p}', '{m}', DATE '{m}-01', CAST({_rent(p, m)} AS numeric(20,2)))"
    for p in PARKS
    for m in MONTHS
]
OCC_ROWS = [f"('{p}{m}', '{p}', '{m}', {2 * PARKS[p]})" for p in PARKS for m in MONTHS]
LEASE_ROWS = [f"('{p}-{i}', '{p}')" for p, n in LEASES.items() for i in range(n)]

MODEL: dict[str, Any] = {
    "cubes": [
        {
            "name": "dim_park",
            "sql": _values(
                [f"('{p}', '{'C1' if p in ('P1', 'P2') else 'C2'}')" for p in PARKS],
                "park_code, company",
            ),
            "dimensions": [_dim("park_code", primary_key=True), _dim("company")],
        },
        {
            "name": "dim_month",
            "sql": _values([f"('{m}', DATE '{m}-01')" for m in MONTHS], "month_key, month_date"),
            "dimensions": [_dim("month_key", primary_key=True), _dim("month_date", "time")],
        },
        {
            "name": "rent",
            "sql": _values(RENT_ROWS, "id, park_code, month_key, month_date, amount"),
            "joins": [
                {
                    "name": "dim_park",
                    "relationship": "many_to_one",
                    "sql": "{CUBE}.park_code = {dim_park}.park_code",
                },
                {
                    "name": "dim_month",
                    "relationship": "many_to_one",
                    "sql": "{CUBE}.month_key = {dim_month}.month_key",
                },
            ],
            "dimensions": [_dim("id", primary_key=True), _dim("month_date", "time")],
            "measures": [
                {"name": "total", "sql": "{CUBE}.amount", "type": "sum"},
                {
                    "name": "total_py",
                    "multi_stage": True,
                    "sql": "{total}",
                    "type": "number",
                    "time_shift": [
                        {"time_dimension": "month_date", "interval": "1 year", "type": "prior"}
                    ],
                },
                {
                    "name": "total_ytd",
                    "sql": "{CUBE}.amount",
                    "type": "sum",
                    "rolling_window": {"type": "to_date", "granularity": "year"},
                },
                {
                    "name": "total_all_parks",
                    "multi_stage": True,
                    "sql": "{total}",
                    "type": "sum",
                    "reduce_by": ["dim_park.park_code"],
                },
                {
                    "name": "share",
                    "multi_stage": True,
                    "type": "number",
                    "sql": "1.0 * {total} / NULLIF({total_all_parks}, 0)",
                },
            ],
        },
        {
            "name": "occ",
            "sql": _values(OCC_ROWS, "id, park_code, month_key, area"),
            "joins": [
                {
                    "name": "dim_park",
                    "relationship": "many_to_one",
                    "sql": "{CUBE}.park_code = {dim_park}.park_code",
                },
                {
                    "name": "dim_month",
                    "relationship": "many_to_one",
                    "sql": "{CUBE}.month_key = {dim_month}.month_key",
                },
            ],
            "dimensions": [_dim("id", primary_key=True)],
            "measures": [{"name": "area", "sql": "{CUBE}.area", "type": "sum"}],
        },
        {
            "name": "park_kpi",
            "sql": _values([f"('{p}', {5 * PARKS[p]})" for p in PARKS], "park_code, gfa"),
            "joins": [
                {
                    "name": "dim_park",
                    "relationship": "many_to_one",
                    "sql": "{CUBE}.park_code = {dim_park}.park_code",
                },
                {
                    "name": "lease",
                    "relationship": "one_to_many",
                    "sql": "{CUBE}.park_code = {lease}.park_code",
                },
            ],
            "dimensions": [_dim("park_code", primary_key=True)],
            "measures": [{"name": "gfa", "sql": "{CUBE}.gfa", "type": "sum"}],
        },
        {
            "name": "lease",
            "sql": _values(LEASE_ROWS, "id, park_code"),
            "dimensions": [_dim("id", primary_key=True)],
            "measures": [{"name": "count", "type": "count"}],
        },
        {
            "name": "contract",
            "sql": _values(
                [
                    "('K1', 'P1', 'B3', CAST(7 AS numeric(20,2)))",
                    "('K2', 'P3', 'B1', CAST(70 AS numeric(20,2)))",
                ],
                "id, sign_park, building_id, amount",
            ),
            "joins": [
                {
                    "name": "dim_park",
                    "relationship": "many_to_one",
                    "sql": "{CUBE}.sign_park = {dim_park}.park_code",
                },
                {
                    "name": "building",
                    "relationship": "many_to_one",
                    "sql": "{CUBE}.building_id = {building}.building_id",
                },
            ],
            "dimensions": [_dim("id", primary_key=True)],
            "measures": [{"name": "amount", "sql": "{CUBE}.amount", "type": "sum"}],
        },
        {
            "name": "building",
            "sql": _values(["('B1', 'P1')", "('B3', 'P3')"], "building_id, park_code"),
            "joins": [
                {
                    "name": "dim_park",
                    "relationship": "many_to_one",
                    "sql": "{CUBE}.park_code = {dim_park}.park_code",
                },
            ],
            "dimensions": [_dim("building_id", primary_key=True)],
        },
    ],
    "views": [
        {
            "name": "v_rent",
            "cubes": [
                {
                    "join_path": "rent",
                    "includes": ["total", "total_py", "total_ytd", "share", "month_date"],
                },
                {"join_path": "rent.dim_park", "includes": ["park_code", "company"]},
                {"join_path": "rent.dim_month", "includes": ["month_key"]},
            ],
        },
        {
            "name": "v_multi",
            "cubes": [
                {"join_path": "rent", "includes": ["total"]},
                {"join_path": "occ", "includes": ["area"]},
                {"join_path": "dim_month", "includes": ["month_key"]},
            ],
        },
        {
            "name": "v_multi_via_fact",
            "cubes": [
                {"join_path": "rent", "includes": ["total"]},
                {"join_path": "occ", "includes": ["area"]},
                {"join_path": "rent.dim_month", "includes": ["month_key"]},
            ],
        },
        {
            "name": "v_kpi",
            "cubes": [
                {"join_path": "park_kpi", "includes": ["gfa"]},
                {"join_path": "park_kpi.lease", "prefix": True, "includes": ["count"]},
                {"join_path": "park_kpi.dim_park", "includes": ["park_code"]},
            ],
        },
        {"name": "v_contract", "cubes": [{"join_path": "contract", "includes": ["amount"]}]},
    ],
}
KEY = registry.digest({"model": MODEL, "revision": "row-semantics-live"})
DECISIONS = {
    "u1": {"member": "dim_park.park_code", "values": list(SEEN)},
    "all": {"all": True},
    "u1p": {"member": "dim_park.park_code", "values": list(SEEN), "public_cubes": ["dim_month"]},
}


def _context(actor: str) -> dict[str, Any]:
    return {
        "kind": "cube-query",
        "model": KEY,
        "artifact": "a" * 64,
        "tenant": "t",
        "actor": actor,
        "actorType": "user",
        "groups": ["user"],
    }


def _port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


class Live:
    def __init__(self, url: str) -> None:
        self.url = url

    def load(self, actor: str, query: dict[str, Any]) -> list[dict[str, Any]]:
        with CubeClient(self.url, SECRET, timeout=120) as client:
            payload = client.load_response({"limit": 5000, **query}, _context(actor), detail=True)
            return list(payload["data"])

    def sql(self, actor: str, query: dict[str, Any]) -> str:
        with CubeClient(self.url, SECRET, timeout=120) as client:
            return client.compile_sql(query, _context(actor), detail=True)[0]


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
            url = urlparse(self.path)
            if url.path == "/internal/cube/row-filter":
                actor = parse_qs(url.query)["actor"][0]
                return self._json(200, DECISIONS[actor])
            if url.path.endswith("/refresh-contexts"):
                return self._json(200, [])
            return self._json(200, MODEL) if url.path.endswith(KEY) else self._json(404, {})

        def do_POST(self) -> None:
            self.send_response(204)
            self.end_headers()

        def log_message(self, *args: object) -> None:
            pass

    callback = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=callback.serve_forever, daemon=True).start()
    url = make_url(os.environ["DATABASE_URL"])
    port = _port()
    env = {
        "PORT": str(port),
        "CUBEJS_PG_SQL_PORT": str(_port()),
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
    container = "shuzi-rowsem-" + uuid4().hex[:8]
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
        yield Live(base)
    finally:
        subprocess.run([*docker, "rm", "-f", container], check=False, capture_output=True)
        envfile.unlink(missing_ok=True)
        callback.shutdown()


def _num(value: object) -> Decimal | None:
    return None if value is None else Decimal(str(value)).quantize(Decimal("0.0001"))


def _rows(rows: list[dict[str, Any]], key: str, measures: list[str]) -> dict[Any, tuple]:
    return {r.get(key): tuple(_num(r[m]) for m in measures) for r in rows}


def _sum(values: Any) -> Decimal:
    return Decimal(sum(values)).quantize(Decimal("0.0001"))


def test_基线_只查事实合计(live: Live) -> None:
    rows = live.load("u1", {"measures": ["v_rent.total"]})
    assert _num(rows[0]["v_rent.total"]) == _sum(_rent(p, m) for p in SEEN for m in MONTHS)


def test_基线_按月份(live: Live) -> None:
    rows = live.load("u1", {"measures": ["v_rent.total"], "dimensions": ["v_rent.month_key"]})
    assert _rows(rows, "v_rent.month_key", ["v_rent.total"]) == {
        m: (_sum(_rent(p, m) for p in SEEN),) for m in MONTHS
    }


def test_同比_上一年同期只算能看的园区(live: Live) -> None:
    rows = live.load(
        "u1",
        {
            "measures": ["v_rent.total", "v_rent.total_py"],
            "timeDimensions": [
                {
                    "dimension": "v_rent.month_date",
                    "granularity": "year",
                    "dateRange": ["2026-01-01", "2026-12-31"],
                }
            ],
        },
    )
    got = _rows(rows, "v_rent.month_date.year", ["v_rent.total", "v_rent.total_py"])
    cur = _sum(_rent(p, m) for p in SEEN for m in MONTHS if m.startswith("2026"))
    prior = _sum(_rent(p, m) for p in SEEN for m in MONTHS if m.startswith("2025"))
    assert list(got.values()) == [(cur, prior)], live.sql("u1", {"measures": ["v_rent.total_py"]})


def test_年初至今_滚动窗口只算能看的园区(live: Live) -> None:
    rows = live.load(
        "u1",
        {
            "measures": ["v_rent.total_ytd"],
            "timeDimensions": [
                {
                    "dimension": "v_rent.month_date",
                    "granularity": "month",
                    "dateRange": ["2026-01-01", "2026-03-31"],
                }
            ],
        },
    )
    got = sorted(_num(r["v_rent.total_ytd"]) for r in rows)
    want = sorted(_sum(_rent(p, m) for p in SEEN for m in MONTHS[3 : 4 + i]) for i in range(3))
    assert got == want


def test_占比_分母也只算能看的园区(live: Live) -> None:

    rows = live.load(
        "u1", {"measures": ["v_rent.total", "v_rent.share"], "dimensions": ["v_rent.park_code"]}
    )
    total = _sum(_rent(p, m) for p in SEEN for m in MONTHS)
    want = {
        p: (
            _sum(_rent(p, m) for m in MONTHS),
            (_sum(_rent(p, m) for m in MONTHS) / total).quantize(Decimal("0.0001")),
        )
        for p in SEEN
    }
    assert _rows(rows, "v_rent.park_code", ["v_rent.total", "v_rent.share"]) == want


def test_被一对多放大的度量_去重后只算能看的园区(live: Live) -> None:
    rows = live.load("u1", {"measures": ["v_kpi.gfa", "v_kpi.lease_count"]})
    assert (_num(rows[0]["v_kpi.gfa"]), _num(rows[0]["v_kpi.lease_count"])) == (
        _sum(5 * PARKS[p] for p in SEEN),
        _sum(LEASES[p] for p in SEEN),
    ), live.sql("u1", {"measures": ["v_kpi.gfa", "v_kpi.lease_count"]})


def test_被一对多放大的度量_按园区(live: Live) -> None:
    rows = live.load(
        "u1",
        {"measures": ["v_kpi.gfa", "v_kpi.lease_count"], "dimensions": ["v_kpi.park_code"]},
    )
    assert _rows(rows, "v_kpi.park_code", ["v_kpi.gfa", "v_kpi.lease_count"]) == {
        p: (_sum([5 * PARKS[p]]), _sum([LEASES[p]])) for p in SEEN
    }


def test_多事实_日历挂在根上_两张事实都按园区筛(live: Live) -> None:
    rows = live.load(
        "u1",
        {"measures": ["v_multi.total", "v_multi.area"], "dimensions": ["v_multi.month_key"]},
    )
    assert _rows(rows, "v_multi.month_key", ["v_multi.total", "v_multi.area"]) == {
        m: (_sum(_rent(p, m) for p in SEEN), _sum(2 * PARKS[p] for p in SEEN)) for m in MONTHS
    }


def test_多事实_日历从事实表走过去_Cube不支持(live: Live) -> None:

    query = {
        "measures": ["v_multi_via_fact.total", "v_multi_via_fact.area"],
        "dimensions": ["v_multi_via_fact.month_key"],
    }
    for actor in ("u1", "all"):
        with pytest.raises(CubeTransportError, match="join path"):
            live.load(actor, query)


def test_只查日历_日历挂在根上(live: Live) -> None:

    try:
        rows = live.load("u1", {"dimensions": ["v_multi.month_key"]})
    except CubeTransportError as exc:
        pytest.xfail(f"报错（现状）：{str(exc)[:200]}")
    assert sorted(r["v_multi.month_key"] for r in rows) == MONTHS


def test_只查日历_从事实表走过去(live: Live) -> None:

    rows = live.load("u1", {"dimensions": ["v_multi_via_fact.month_key"]})
    assert sorted(r["v_multi_via_fact.month_key"] for r in rows) == MONTHS


def test_看全部的人_只查日历(live: Live) -> None:
    rows = live.load("all", {"dimensions": ["v_multi.month_key"]})
    assert sorted(r["v_multi.month_key"] for r in rows) == MONTHS


def test_两条路到园区_看Cube走哪条(live: Live) -> None:

    rows = live.load("u1", {"measures": ["v_contract.amount"]})
    got = _num(rows[0]["v_contract.amount"])
    print(
        "两条路径时 u1 看到的合同金额：", got, live.sql("u1", {"measures": ["v_contract.amount"]})
    )
    assert got in (Decimal("7.0000"), Decimal("70.0000"))


def test_公共维度_只查日历返回全部月份(live: Live) -> None:
    rows = live.load("u1p", {"dimensions": ["v_multi.month_key"]})
    assert sorted(r["v_multi.month_key"] for r in rows) == MONTHS


def test_公共维度_和事实一起查照常按园区筛(live: Live) -> None:
    rows = live.load(
        "u1p",
        {"measures": ["v_multi.total", "v_multi.area"], "dimensions": ["v_multi.month_key"]},
    )
    assert _rows(rows, "v_multi.month_key", ["v_multi.total", "v_multi.area"]) == {
        m: (_sum(_rent(p, m) for p in SEEN), _sum(2 * PARKS[p] for p in SEEN)) for m in MONTHS
    }


def test_公共维度_只查园区维度照常筛(live: Live) -> None:
    rows = live.load("u1p", {"dimensions": ["v_rent.park_code"]})
    assert sorted(r["v_rent.park_code"] for r in rows) == list(SEEN)


def test_公共维度_按日历筛选但查事实_照常筛(live: Live) -> None:
    rows = live.load(
        "u1p",
        {
            "measures": ["v_multi.total"],
            "filters": [
                {"member": "v_multi.month_key", "operator": "equals", "values": ["2026-01"]}
            ],
        },
    )
    assert _num(rows[0]["v_multi.total"]) == _sum(_rent(p, "2026-01") for p in SEEN)
