from __future__ import annotations

import json
import os
import socket
import subprocess
import threading
import time
from collections.abc import Callable, Iterator
from decimal import Decimal
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse

import httpx
import pytest
from sqlalchemy.engine import make_url

from modules.cube_gateway import registry
from modules.cube_gateway.client import CubeClient, CubeTransportError

pytestmark = pytest.mark.skipif(
    os.environ.get("CUBE_ROW_POLICY_LIVE") != "1",
    reason="opt-in real Cube (CUBE_ROW_POLICY_LIVE=1)",
)
ROOT = Path(__file__).resolve().parents[2]
SECRET = "row-policy-live-secret-at-least-32-bytes-xx"


def _values(rows: str, cols: str) -> str:
    return f"SELECT * FROM (VALUES {rows}) AS t({cols})"


def _pk(name: str, kind: str = "string") -> dict:
    return {"name": name, "sql": "{CUBE}." + name, "type": kind, "primary_key": True}


MODEL: dict[str, Any] = {
    "cubes": [
        {
            "name": "company",
            "sql": _values("('C1', 1), ('C2', 2), ('C3', 3)", "id, rank"),
            "dimensions": [
                _pk("id"),
                {"name": "rank", "sql": "{CUBE}.rank", "type": "number"},
            ],
        },
        {
            "name": "park",
            "sql": _values("('P1','C1'),('P2','C1'),('P3','C2'),('P4','C3')", "id, company_id"),
            "joins": [
                {
                    "name": "company",
                    "relationship": "many_to_one",
                    "sql": "{CUBE}.company_id = {company}.id",
                }
            ],
            "dimensions": [_pk("id")],
        },
        {
            "name": "trades",
            "sql": _values(
                "(1,'P1',CAST(100.00 AS numeric(20,2))),(2,'P2',20.00),(3,'P3',3.00),(4,'P4',0.40)",
                "id, park_id, amount",
            ),
            "joins": [
                {"name": "park", "relationship": "many_to_one", "sql": "{CUBE}.park_id = {park}.id"}
            ],
            "dimensions": [_pk("id", "number")],
            "measures": [{"name": "total", "sql": "{CUBE}.amount", "type": "sum"}],
        },
        {
            "name": "orphan",
            "sql": _values("(1, CAST(7.00 AS numeric(20,2)))", "id, amount"),
            "dimensions": [_pk("id", "number")],
            "measures": [{"name": "total", "sql": "{CUBE}.amount", "type": "sum"}],
        },
    ],
    "views": [
        {
            "name": "overview",
            "cubes": [
                {"join_path": "trades", "includes": ["total"]},
                {"join_path": "trades.park.company", "prefix": True, "includes": ["id"]},
            ],
        },
        {"name": "facts", "cubes": [{"join_path": "trades", "includes": ["total"]}]},
        {"name": "orph", "cubes": [{"join_path": "orphan", "includes": ["total"]}]},
    ],
}
KEY = registry.digest({"model": MODEL, "revision": "row-live", "engine_version": "1.7.8"})
POLICY: dict[str, tuple[int, dict]] = {
    "u1": (200, {"member": "company.id", "values": ["C1", "C2"]}),
    "u2": (200, {"all": True}),
    "u3": (200, {"member": "company.id", "values": []}),
    "u4": (200, {"member": "company.rank", "values": ["2"]}),
    "u5": (200, {"member": "company.rank", "values": ["002"]}),
    "boom": (500, {"detail": "决定点故障"}),
}

WRAPPER = "module.exports = require(process.env.REPO_CUBE_JS);\n"
MODEL_ID = "row_live"

REVOKED: set[str] = set()
SESSIONS: list[dict] = []


KEYED: dict[str, tuple[str, str]] = {}
KEYED_ENGINE: list[Any] = []


def _keyed_decision(actor: str) -> dict:
    from sqlalchemy.orm import Session

    from db.row_policy_models import RowPolicy
    from modules.governance import row_policy

    tenant, policy_id = KEYED[actor]
    with Session(KEYED_ENGINE[0], info={"tenant_id": tenant}) as session:
        policy = session.get(RowPolicy, policy_id)
        assert policy is not None
        values = row_policy.values_for(
            session, policy, tenant=tenant, actor=actor, actor_type="user"
        )
        assert values != row_policy.ALL_VALUES
        return {"member": "company.id", "values": sorted(values)}


def context(actor: str) -> dict:
    return {
        "kind": "cube-query",
        "model": KEY,
        "artifact": "b" * 64,
        "tenant": "t",
        "actor": actor,
        "actorType": "user",
    }


def _port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


class Live:
    def __init__(self, cube: str, pg_port: int) -> None:
        self.cube, self.pg_port = cube, pg_port

    def rest(self, actor: str, query: dict) -> list[dict]:
        with CubeClient(self.cube, SECRET, timeout=120) as client:
            return list(client.load_response({"limit": 1000, **query}, context(actor))["data"])

    def compile(self, actor: str, query: dict) -> str:
        with CubeClient(self.cube, SECRET, timeout=120) as client:
            return client.compile_sql(query, context(actor), detail=True)[0]

    def connect(self, actor: str, model: str = MODEL_ID) -> Any:
        import psycopg

        return psycopg.connect(
            host="127.0.0.1",
            port=self.pg_port,
            user=model,
            password=f"pat_{actor}",
            dbname="db",
            autocommit=True,
            connect_timeout=10,
        )

    def pg(self, actor: str, sql: str, params: list | None = None) -> list[tuple]:
        with self.connect(actor) as conn:
            return list(conn.execute(sql, params).fetchall())


@pytest.fixture(scope="module")
def live(tmp_path_factory: pytest.TempPathFactory) -> Iterator[Live]:
    server_dir = Path(os.environ.get("CUBE_SERVER_DIR", ""))
    binary = server_dir / "node_modules" / "@cubejs-backend" / "server" / "bin" / "server"
    if not binary.exists():
        pytest.fail(f"CUBE_SERVER_DIR 下没有 cubejs-server：{binary}")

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
            query = parse_qs(url.query)
            if url.path == "/internal/cube/row-filter":
                if query["actor"][0] in KEYED:
                    return self._json(200, _keyed_decision(query["actor"][0]))
                return self._json(
                    *POLICY.get(query["actor"][0], (200, {"member": "company.id", "values": []}))
                )
            if url.path.endswith("/refresh-contexts"):
                return self._json(200, [])
            return self._json(200, MODEL) if url.path.endswith(KEY) else self._json(404, {})

        def do_POST(self) -> None:
            body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
            if self.headers.get("X-Cube-Model-Secret") != SECRET:
                return self._json(403, {})
            if self.path.endswith("/internal/cube/sql-auth"):
                if body.get("user") != MODEL_ID:
                    return self._json(400, {"error": {"message": "该语义模型尚未发布或不可访问"}})
                actor = body["password"].removeprefix("pat_")
                extra = {"channel": "sql", "artifact": "art", "credential": f"tok-{actor}"}
                return self._json(200, {**context(actor), **extra})
            if self.path.endswith("/internal/cube/sql-session"):
                SESSIONS.append(body)
                if body.get("credential") in REVOKED:
                    return self._json(401, {"error": {"message": "API 令牌已撤销或过期"}})
            self.send_response(204)
            self.end_headers()

        def log_message(self, *args: object) -> None:
            pass

    callback = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=callback.serve_forever, daemon=True).start()
    workdir = tmp_path_factory.mktemp("cube-row-policy")
    (workdir / "cube.js").write_text(WRAPPER)
    (workdir / "node_modules").symlink_to(server_dir / "node_modules")
    url = make_url(os.environ["DATABASE_URL"])
    port, pg_port = _port(), _port()
    env = {
        **os.environ,
        "PORT": str(port),
        "CUBEJS_PG_SQL_PORT": str(pg_port),
        "REPO_CUBE_JS": str(ROOT / "cube" / "cube.js"),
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
    log = (workdir / "cube.log").open("w")
    process = subprocess.Popen(["node", str(binary)], cwd=workdir, env=env, stdout=log, stderr=log)
    cube = f"http://127.0.0.1:{port}"
    try:
        deadline = time.monotonic() + 90
        while True:
            try:
                if httpx.get(f"{cube}/readyz", timeout=2).status_code == 200:
                    break
            except httpx.HTTPError:
                pass
            if process.poll() is not None or time.monotonic() > deadline:
                pytest.fail(f"Cube 没起来，日志：{(workdir / 'cube.log').read_text()[-2000:]}")
            time.sleep(0.5)
        yield Live(cube, pg_port)
    finally:
        process.terminate()
        process.wait(timeout=30)
        callback.shutdown()
        log.close()


def _cents(value: object) -> Decimal | None:
    return None if value is None else Decimal(str(value)).quantize(Decimal("0.01"))


def _by_company(rows: list[dict], key: str = "overview.company_id") -> dict:
    return {r[key]: _cents(r["overview.total"]) for r in rows}


EXPECTED = {
    "u1": ({"C1": Decimal("120.00"), "C2": Decimal("3.00")}, Decimal("123.00")),
    "u2": (
        {"C1": Decimal("120.00"), "C2": Decimal("3.00"), "C3": Decimal("0.40")},
        Decimal("123.40"),
    ),
    "u3": ({}, None),
}
PG_SHAPES: dict[str, Callable[[Live, str], object]] = {
    "只查事实": lambda live, a: _cents(live.pg(a, "SELECT MEASURE(total) FROM facts")[0][0]),
    "子查询再汇总": lambda live, a: _cents(
        live.pg(
            a,
            "SELECT SUM(t) FROM (SELECT company_id, MEASURE(total) AS t "
            "FROM overview GROUP BY 1) x",
        )[0][0]
    ),
}


@pytest.mark.parametrize("actor", ["u1", "u2", "u3"])
def test_渠道一致_REST_与_PG_端口结果相同(live: Live, actor: str) -> None:
    companies, total = EXPECTED[actor]
    rest_total = live.rest(actor, {"measures": ["facts.total"]})
    assert _cents(rest_total[0]["facts.total"]) == total
    rest = live.rest(actor, {"measures": ["overview.total"], "dimensions": ["overview.company_id"]})
    assert _by_company(rest) == companies
    grouped = live.pg(actor, "SELECT company_id, MEASURE(total) FROM overview GROUP BY 1")
    assert {c: _cents(v) for c, v in grouped} == companies
    window = live.pg(
        actor,
        "SELECT company_id, MEASURE(total), RANK() OVER (ORDER BY MEASURE(total) DESC) "
        "FROM overview GROUP BY 1",
    )
    assert {c: _cents(v) for c, v, _ in window} == companies
    cte = live.pg(
        actor,
        "WITH a AS (SELECT company_id, MEASURE(total) AS t FROM overview GROUP BY 1) "
        "SELECT * FROM a WHERE t > 0",
    )
    assert {c: _cents(v) for c, v in cte} == companies
    detail = live.pg(actor, "SELECT company_id FROM overview")
    assert {c for (c,) in detail} == set(companies)
    for shape, run in PG_SHAPES.items():
        assert run(live, actor) == total, shape
    named = live.pg(
        actor,
        "SELECT company_id, MEASURE(total) FROM overview WHERE company_id = %s GROUP BY 1",
        ["C3"],
    )
    assert {c: _cents(v) for c, v in named} == {k: v for k, v in companies.items() if k == "C3"}


def test_没有权限得到空结果(live: Live) -> None:
    assert (
        live.rest("u3", {"measures": ["overview.total"], "dimensions": ["overview.company_id"]})
        == []
    )
    assert live.rest("u3", {"measures": ["facts.total"]}) == [{"facts.total": None}]


def test_数字维度(live: Live) -> None:
    rows = live.rest("u4", {"measures": ["overview.total"], "dimensions": ["overview.company_id"]})
    assert _by_company(rows) == {"C2": Decimal("3.00")}

    padded = live.rest(
        "u5", {"measures": ["overview.total"], "dimensions": ["overview.company_id"]}
    )
    assert _by_company(padded) == {"C2": Decimal("3.00")}


def test_决定点出错时两个渠道都拒绝(live: Live) -> None:
    with pytest.raises(CubeTransportError):
        live.rest("boom", {"measures": ["facts.total"]})
    with pytest.raises(Exception):  # noqa: B017
        live.pg("boom", "SELECT MEASURE(total) FROM facts")


def test_连不到被筛成员时编译报_join_path(live: Live) -> None:
    query = {
        "measures": ["orph.total"],
        "filters": [{"member": "company.id", "operator": "equals", "values": ["C1"]}],
    }
    with pytest.raises(CubeTransportError, match="join path"):
        live.compile("u2", query)


def test_PG_端口只开放视图_直接查_cube_被拒(live: Live) -> None:

    with pytest.raises(Exception, match="(?i)trades"):  # noqa: B017
        live.pg("u2", "SELECT MEASURE(total) FROM trades")
    tables = {t for (t,) in live.pg("u2", "SELECT table_name FROM information_schema.tables")}
    assert {"overview", "facts", "orph"} <= tables
    assert not {"company", "park", "trades", "orphan"} & tables

    assert _cents(live.rest("u2", {"measures": ["trades.total"]})[0]["trades.total"]) == Decimal(
        "123.40"
    )


def test_PG_端口登录_模型不可访问就拒绝(live: Live) -> None:

    with pytest.raises(Exception, match="password authentication failed"):  # noqa: B017
        live.connect("u2", model="nope").close()


def test_PG_端口每次查询都复查令牌_撤销后同一连接立即失效(live: Live) -> None:
    with live.connect("u1") as conn:
        before = len(SESSIONS)
        assert conn.execute("SELECT MEASURE(total) FROM facts").fetchall()
        assert SESSIONS[before:] and SESSIONS[-1] == {
            "tenant": "t",
            "actor": "u1",
            "artifact": "art",
            "credential": "tok-u1",
        }
        REVOKED.add("tok-u1")
        try:
            with pytest.raises(Exception, match="已撤销"):  # noqa: B017
                conn.execute("SELECT MEASURE(total) FROM facts").fetchall()
        finally:
            REVOKED.discard("tok-u1")


@pytest.fixture(scope="module")
def keyed(live: Live) -> Iterator[dict[str, str]]:

    import uuid

    import duckdb
    from sqlalchemy import create_engine, delete
    from sqlalchemy.orm import Session

    from core.settings import get_settings
    from db.models import AppUser, DataVersion, IdentityKey, TableAsset
    from db.row_policy_models import RowPolicy
    from modules.data_platform.storage import VersionLayout

    get_settings.cache_clear()
    tag = uuid.uuid4().hex[:8]
    tenant = f"t_rp_live_{tag}"
    engine = create_engine(get_settings().database_url)
    KEYED_ENGINE.append(engine)
    users = {
        name: AppUser(
            id=str(uuid.uuid4()),
            tenant_id=tenant,
            code=f"{name}_{tag}",
            manual_keys={"emp": value},
        )
        for name, value in (("li", "Li.Si"), ("twin_a", "twin"), ("twin_b", "TWIN"))
    }
    table = TableAsset(
        id=f"perm_{tag}",
        tenant_id=tenant,
        name="权限表",
        table_name=f"perm_{tag}",
        primary_key=["person", "company"],
        columns=[
            {"column": "person", "type": "string", "nullable": False},
            {"column": "company", "type": "string", "nullable": False},
        ],
    )
    policy = RowPolicy(
        id=f"rp_{tag}",
        tenant_id=tenant,
        space_id=None,
        name="工号权限",
        dataset_id=table.id,
        user_column="person",
        user_match="emp",
        value_column="company",
        created_by="t",
        updated_by="t",
    )

    user_ids = {name: user.id for name, user in users.items()}
    policy_id, table_id = policy.id, table.id
    with Session(engine, info={"tenant_id": tenant}) as session:
        session.add_all(
            [
                IdentityKey(
                    tenant_id=tenant,
                    id="emp",
                    name="工号",
                    is_default=False,
                    created_by="t",
                    updated_by="t",
                ),
                *users.values(),
                table,
            ]
        )
        session.flush()
        layout = VersionLayout(get_settings().data_root, table.id, "v1")
        layout.ensure_directory()
        duckdb.connect().execute(
            "COPY (SELECT * FROM (VALUES ('li.si', 'C2'), ('twin', 'C3')) AS t(person, company)) "
            f"TO '{layout.table_path(table.table_name)}' (FORMAT PARQUET)"
        )
        session.add_all(
            [
                DataVersion(
                    source_id=table.id,
                    version_id="v1",
                    path=str(layout.root),
                    status="ready",
                    is_current=True,
                ),
                policy,
            ]
        )
        session.commit()
    for user_id in user_ids.values():
        KEYED[user_id] = (tenant, policy_id)
    try:
        yield user_ids
    finally:
        for user_id in user_ids.values():
            KEYED.pop(user_id, None)
        with Session(engine, info={"tenant_id": tenant}) as session:
            session.execute(delete(RowPolicy).where(RowPolicy.id == policy_id))
            session.execute(delete(DataVersion).where(DataVersion.source_id == table_id))
            session.execute(delete(TableAsset).where(TableAsset.id == table_id))
            session.execute(delete(IdentityKey).where(IdentityKey.tenant_id == tenant))
            session.execute(delete(AppUser).where(AppUser.tenant_id == tenant))
            session.commit()
        KEYED_ENGINE.clear()
        engine.dispose()


def test_自定义权限键_REST_与_PG_端口都按键值过滤(live: Live, keyed: dict[str, str]) -> None:

    query = {"measures": ["overview.total"], "dimensions": ["overview.company_id"]}
    sql = "SELECT company_id, MEASURE(total) FROM overview GROUP BY 1"
    li = keyed["li"]
    assert _by_company(live.rest(li, query)) == {"C2": Decimal("3.00")}
    assert {c: _cents(v) for c, v in live.pg(li, sql)} == {"C2": Decimal("3.00")}
    assert [c for (c,) in live.pg(li, "SELECT company_id FROM overview")] == ["C2"]
    for twin in ("twin_a", "twin_b"):
        assert live.rest(keyed[twin], query) == []
        assert live.pg(keyed[twin], sql) == []
