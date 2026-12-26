from __future__ import annotations

import copy
import json
import os
import socket
import subprocess
import threading
import time
from decimal import Decimal
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

import httpx
import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url

from contracts.query import QueryOverlay
from modules.cube_gateway import overlay, registry
from modules.cube_gateway.client import CubeClient, CubeTransportError
from modules.cube_gateway.time_values import normalize_plain_times

pytestmark = pytest.mark.skipif(
    os.environ.get("CUBE_OVERLAY_LIVE") != "1", reason="opt-in real Cube (CUBE_OVERLAY_LIVE=1)"
)

ROOT = Path(__file__).resolve().parents[2]
SECRET = "overlay-live-secret-at-least-32-bytes-long-xx"


ROWS = """
    (1, 'CN', 'A', CAST(0.1000 AS numeric(20,4)), DATE '2026-01-05', 'a' || chr(92) || 'b'),
    (2, 'CN', 'B', 0.2000, DATE '2026-01-18', 'x' || chr(92)),
    (3, 'US', 'A', 1234567890.1234, DATE '2026-01-20', '50%_off'),
    (4, 'HK', 'B', 3.3333, DATE '2026-01-25', '500off'),
    (5, 'CN', 'A', -5.5000, DATE '2026-02-06', 'O''Neil'),
    (6, 'US', 'B', 17.0001, DATE '2026-02-11', chr(123) || 'market' || chr(125)),
    (7, 'HK', 'A', 99.9999, DATE '2026-02-19', chr(123) || chr(123) || ' 1 ' || chr(125) || chr(125)),
    (8, 'HK', 'A', 0.3000, DATE '2026-02-24', 'a' || chr(123) || 'b'),
    (9, 'CN', 'B', 42.4242, DATE '2026-03-09', 'line' || chr(10) || 'break'),
    (10, 'US', 'A', 0.0001, DATE '2026-03-14', 'plain'),
    (11, 'US', 'B', 250.5050, DATE '2026-03-22', 'plain'),
    (12, 'HK', 'B', 7.7777, DATE '2026-03-27', 'plain')
"""
NOTES = ["a\\b", "x\\", "50%_off", "500off", "O'Neil", "{market}", "{{ 1 }}", "a{b", "line\nbreak"]
SOURCE = f"SELECT * FROM (VALUES {ROWS}) AS t(id, market, desk, nav, trade_date, note)"
MODEL = {
    "cubes": [
        {
            "name": "valuations",
            "sql": SOURCE,
            "dimensions": [
                {"name": "id", "sql": "{CUBE}.id", "type": "number", "primary_key": True},
                {"name": "market", "sql": "{CUBE}.market", "type": "string"},
                {"name": "desk", "sql": "{CUBE}.desk", "type": "string"},
                {"name": "note", "sql": "{CUBE}.note", "type": "string"},
                {"name": "nav", "sql": "{CUBE}.nav", "type": "number"},
                {"name": "trade_date", "sql": "{CUBE}.trade_date", "type": "time"},
            ],
            "measures": [{"name": "nav_total", "sql": "{CUBE}.nav", "type": "sum"}],
        }
    ],
    "views": [
        {
            "name": "overview",
            "cubes": [
                {
                    "join_path": "valuations",
                    "includes": ["market", "desk", "nav", "trade_date", "note", "nav_total"],
                }
            ],
        }
    ],
}
MONTHS = {
    "dimension": "overview.trade_date",
    "granularity": "month",
    "dateRange": ["2026-01-01", "2026-03-31"],
}


ENGINE_LOGS: list[dict] = []


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _exact(value: object) -> Decimal | None:
    return None if value is None else Decimal(str(value))


@pytest.fixture(scope="module")
def live(tmp_path_factory):
    server_dir = Path(os.environ.get("CUBE_SERVER_DIR", ""))
    binary = server_dir / "node_modules" / "@cubejs-backend" / "server" / "bin" / "server"
    if not binary.exists():
        pytest.fail(f"CUBE_SERVER_DIR 下没有 cubejs-server：{binary}")
    models: dict[str, dict] = {}

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            if self.headers.get("X-Cube-Model-Secret") != SECRET:
                self.send_response(403)
                self.end_headers()
                return
            if self.path.startswith("/internal/cube/row-filter"):
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(b'{"none": true}')
                return
            key = self.path.rsplit("/", 1)[-1]
            body = [] if self.path.endswith("/refresh-contexts") else models.get(key)
            self.send_response(200 if body is not None else 404)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps(body).encode())

        def do_POST(self) -> None:
            ok = (
                self.headers.get("X-Cube-Model-Secret") == SECRET
                and self.path == "/internal/cube/logs"
            )
            body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
            if ok:
                ENGINE_LOGS.append(json.loads(body))
            self.send_response(204 if ok else 403)
            self.end_headers()

        def log_message(self, *args) -> None:
            pass

    callback = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=callback.serve_forever, daemon=True).start()
    workdir = tmp_path_factory.mktemp("cube")
    (workdir / "cube.js").symlink_to(ROOT / "cube" / "cube.js")
    (workdir / "node_modules").symlink_to(server_dir / "node_modules")
    url = make_url(os.environ["DATABASE_URL"])
    port = _free_port()
    env = {
        **os.environ,
        "PORT": str(port),
        "CUBEJS_API_SECRET": SECRET,
        "CUBEJS_DEV_MODE": "false",
        "CUBEJS_TESSERACT_SQL_PLANNER": "true",
        "CUBEJS_CACHE_AND_QUEUE_DRIVER": "memory",
        "CUBEJS_TELEMETRY": "false",
        "CUBEJS_LOG_LEVEL": "warn",
        "CUBEJS_DB_TYPE": "postgres",
        "CUBEJS_DB_HOST": url.host or url.query.get("host", "127.0.0.1"),
        "CUBEJS_DB_PORT": str(url.port or 5432),
        "CUBEJS_DB_NAME": url.database or "",
        "CUBEJS_DB_USER": url.username or "",
        "CUBEJS_DB_PASS": url.password or "",
        "SHUZI_MODEL_API_URL": f"http://127.0.0.1:{callback.server_address[1]}",
    }
    log = (workdir / "cube.log").open("w")
    process = subprocess.Popen(["node", str(binary)], cwd=workdir, env=env, stdout=log, stderr=log)
    cube_url = f"http://127.0.0.1:{port}"
    try:
        deadline = time.monotonic() + 90
        while True:
            try:
                if httpx.get(f"{cube_url}/readyz", timeout=2).status_code == 200:
                    break
            except httpx.HTTPError:
                pass
            if process.poll() is not None or time.monotonic() > deadline:
                pytest.fail(f"Cube 没起来，日志：{(workdir / 'cube.log').read_text()[-2000:]}")
            time.sleep(0.5)
        engine = create_engine(os.environ["DATABASE_URL"])
        with CubeClient(cube_url, SECRET, timeout=120) as client, engine.connect() as db:

            def query(
                q: dict,
                spec: dict | None = None,
                *,
                model: dict = MODEL,
                groups=None,
                compiling: bool = False,
            ) -> Any:
                key = registry.digest(
                    {"model": model, "revision": "live", "engine_version": registry.COMPILE_FORMAT}
                )
                models[key] = model
                artifact = registry.Artifact(
                    "live_base", "live", "ds", "v1", {"semantic_model": "m"}, model, key
                )
                if spec is not None:
                    artifact = overlay.overlay_artifact(
                        artifact, "overview", QueryOverlay.model_validate(spec)
                    )
                    models[artifact.model_key] = artifact.model
                context = {
                    **registry.cube_context(artifact, groups=groups),
                    "tenant": "live",
                    "actor": "live",
                }
                if compiling:
                    return client.compile_sql({"limit": 5000, **q}, context, detail=True)
                return client.load_response({"limit": 5000, **q}, context)["data"]

            def compile_sql(q: dict, spec: dict | None = None) -> tuple[str, list]:

                return query(q, spec, compiling=True)

            def sql(body: str, **params) -> list[tuple]:
                return [tuple(r) for r in db.execute(text(f"WITH v AS ({SOURCE}) {body}"), params)]

            query.compile_sql = compile_sql  # type: ignore[attr-defined]
            query.db = db  # type: ignore[attr-defined]
            yield query, sql
    finally:
        process.terminate()
        process.wait(timeout=30)
        callback.shutdown()
        log.close()


def test_custom_measures_count_distinct_and_avg(live):
    query, sql = live
    rows = query(
        {"measures": ["overview.x_markets", "overview.x_avg"], "dimensions": ["overview.desk"]},
        {
            "measures": [
                {"name": "x_markets", "aggregation": "count_distinct", "base": "market"},
                {"name": "x_avg", "aggregation": "avg", "base": "nav"},
            ]
        },
    )
    got = {
        r["overview.desk"]: (_exact(r["overview.x_markets"]), _exact(r["overview.x_avg"]))
        for r in rows
    }
    expected = {
        d: (Decimal(c), a)
        for d, c, a in sql("SELECT desk, COUNT(DISTINCT market), AVG(nav) FROM v GROUP BY 1")
    }
    assert got == expected


def test_fixed_width_bin(live):
    query, sql = live
    rows = query(
        {
            "measures": ["overview.nav_total"],
            "dimensions": ["overview.x_band", "overview.x_band__order"],
        },
        {"bins": [{"name": "x_band", "base": "nav", "kind": "fixed_width", "width": "10"}]},
    )
    got = {r["overview.x_band"]: _exact(r["overview.nav_total"]) for r in rows}
    expected = dict(
        sql(
            "SELECT (FLOOR(nav / 10) * 10)::text || '-' || (FLOOR(nav / 10) * 10 + 10)::text, SUM(nav) "
            "FROM v GROUP BY 1"
        )
    )
    assert got == expected and len(got) > 3


def test_percent_of_column_total(live):
    query, sql = live
    rows = query(
        {"measures": ["overview.x_share"], "dimensions": ["overview.market"]},
        {"calculations": [{"name": "x_share", "kind": "percent_of_total", "measure": "nav_total"}]},
    )
    got = {r["overview.market"]: _exact(r["overview.x_share"]) for r in rows}
    expected = dict(
        sql("SELECT market, 1.0 * SUM(nav) / NULLIF(SUM(SUM(nav)) OVER (), 0) FROM v GROUP BY 1")
    )
    assert got == expected


def test_percent_within_group(live):
    query, sql = live
    rows = query(
        {"measures": ["overview.x_share"], "dimensions": ["overview.market", "overview.desk"]},
        {
            "calculations": [
                {
                    "name": "x_share",
                    "kind": "percent_of_total",
                    "measure": "nav_total",
                    "partition": ["market"],
                }
            ]
        },
    )
    got = {(r["overview.market"], r["overview.desk"]): _exact(r["overview.x_share"]) for r in rows}
    expected = {
        (m, d): s
        for m, d, s in sql(
            "SELECT market, desk, 1.0 * SUM(nav) / NULLIF(SUM(SUM(nav)) OVER (PARTITION BY market), 0) "
            "FROM v GROUP BY 1, 2"
        )
    }
    assert got == expected


def test_percent_change_from_previous_month(live):
    query, sql = live
    rows = query(
        {"measures": ["overview.x_mom"], "timeDimensions": [MONTHS]},
        {
            "calculations": [
                {
                    "name": "x_mom",
                    "kind": "percent_change_from_previous",
                    "measure": "nav_total",
                    "time_dimension": "trade_date",
                    "granularity": "month",
                }
            ]
        },
    )
    got = {r["overview.trade_date.month"][:7]: _exact(r["overview.x_mom"]) for r in rows}
    expected = {
        m: c
        for m, c in sql(
            "SELECT to_char(m, 'YYYY-MM'), 1.0 * (s - LAG(s) OVER (ORDER BY m)) / NULLIF(LAG(s) OVER (ORDER BY m), 0) "
            "FROM (SELECT date_trunc('month', trade_date) m, SUM(nav) s FROM v GROUP BY 1) x"
        )
    }
    assert got == expected and got["2026-01"] is None


def test_running_total_by_month(live):
    query, sql = live
    rows = query(
        {"measures": ["overview.x_cum"], "timeDimensions": [MONTHS]},
        {
            "calculations": [
                {
                    "name": "x_cum",
                    "kind": "running_total",
                    "measure": "nav_total",
                    "time_dimension": "trade_date",
                    "granularity": "month",
                }
            ]
        },
    )
    got = {r["overview.trade_date.month"][:7]: _exact(r["overview.x_cum"]) for r in rows}
    expected = dict(
        sql(
            "SELECT to_char(m, 'YYYY-MM'), SUM(s) OVER (ORDER BY m) "
            "FROM (SELECT date_trunc('month', trade_date) m, SUM(nav) s FROM v GROUP BY 1) x"
        )
    )
    assert got == expected


def test_rank_within_group(live):
    query, sql = live
    rows = query(
        {"measures": ["overview.x_rank"], "dimensions": ["overview.market", "overview.desk"]},
        {
            "calculations": [
                {"name": "x_rank", "kind": "rank", "measure": "nav_total", "partition": ["market"]}
            ]
        },
    )
    got = {(r["overview.market"], r["overview.desk"]): int(r["overview.x_rank"]) for r in rows}
    expected = {
        (m, d): int(k)
        for m, d, k in sql(
            "SELECT market, desk, RANK() OVER (PARTITION BY market ORDER BY SUM(nav) DESC) FROM v GROUP BY 1, 2"
        )
    }
    assert got == expected


def test_base_members_unchanged_through_overlay(live):
    query, sql = live
    q = {"measures": ["overview.nav_total"], "dimensions": ["overview.market"]}
    plain = {r["overview.market"]: _exact(r["overview.nav_total"]) for r in query(q)}
    through = {
        r["overview.market"]: _exact(r["overview.nav_total"])
        for r in query(q, {"measures": [{"name": "x_n", "aggregation": "count"}]})
    }
    expected = dict(sql("SELECT market, SUM(nav) FROM v GROUP BY 1"))
    assert plain == through == expected


def test_global_rank(live):

    query, sql = live
    rows = query(
        {"measures": ["overview.x_rank"], "dimensions": ["overview.market"]},
        {"calculations": [{"name": "x_rank", "kind": "rank", "measure": "nav_total"}]},
    )
    got = {r["overview.market"]: int(r["overview.x_rank"]) for r in rows}
    expected = {
        m: int(k)
        for m, k in sql("SELECT market, RANK() OVER (ORDER BY SUM(nav) DESC) FROM v GROUP BY 1")
    }
    assert got == expected and sorted(got.values()) == [1, 2, 3]


@pytest.mark.parametrize("value", NOTES)
def test_filter_literal_reaches_sql_unchanged(live, value):

    query, sql = live
    for operator, where in (
        ("equals", "note = :v"),
        ("contains", "strpos(lower(note), lower(:v)) > 0"),
    ):
        spec = {
            "measures": [
                {
                    "name": "x_n",
                    "aggregation": "count",
                    "filters": [{"member": "note", "operator": operator, "values": [value]}],
                }
            ]
        }
        [row] = query({"measures": ["overview.x_n"]}, spec)
        [(expected,)] = sql(f"SELECT COUNT(*) FROM v WHERE {where}", v=value)
        assert (operator, int(row["overview.x_n"])) == (operator, expected)


def test_labels_with_template_characters(live):

    query, _ = live
    rows = query(
        {"measures": ["overview.x_n"], "dimensions": ["overview.x_g"]},
        {
            "measures": [{"name": "x_n", "aggregation": "count", "label": "Rev {USD} {{ x }}"}],
            "bins": [
                {
                    "name": "x_g",
                    "label": "组 {a}",
                    "base": "market",
                    "kind": "custom_group",
                    "groups": [{"label": "{CN}\\组", "values": ["CN"]}],
                    "other_label": "其他 {x}",
                }
            ],
        },
    )
    assert {r["overview.x_g"]: int(r["overview.x_n"]) for r in rows} == {
        "{CN}\\组": 4,
        "其他 {x}": 8,
    }


POLICY_MODEL = copy.deepcopy(MODEL)
POLICY_MODEL["views"][0]["access_policy"] = [
    {"group": "viewer", "member_level": {"includes": "*"}},
    {"group": "limited", "member_level": {"includes": "*", "excludes": ["nav"]}},
    {"group": "listed", "member_level": {"includes": ["market", "nav_total"]}},
]


def test_view_policy_hides_overlay_members_built_on_hidden_members(live):

    query, _ = live
    top = {"measures": [{"name": "x_top", "aggregation": "max", "base": "nav"}]}
    q = {"measures": ["overview.x_top"], "dimensions": ["overview.market"]}
    assert len(query(q, top, model=POLICY_MODEL, groups=["viewer"])) == 3
    for group in ("limited", "listed"):
        with pytest.raises(CubeTransportError):
            query(q, top, model=POLICY_MODEL, groups=[group])

    count = {"measures": [{"name": "x_n", "aggregation": "count"}]}
    rows = query(
        {"measures": ["overview.x_n"], "dimensions": ["overview.market"]},
        count,
        model=POLICY_MODEL,
        groups=["listed"],
    )
    assert sum(int(r["overview.x_n"]) for r in rows) == 12


def test_running_total_keeps_base_measure_filters(live):

    query, sql = live
    rows = query(
        {"measures": ["overview.x_cum"], "timeDimensions": [MONTHS]},
        {
            "measures": [
                {
                    "name": "x_cn",
                    "aggregation": "sum",
                    "base": "nav",
                    "filters": [{"member": "market", "operator": "equals", "values": ["CN"]}],
                }
            ],
            "calculations": [
                {
                    "name": "x_cum",
                    "kind": "running_total",
                    "measure": "x_cn",
                    "time_dimension": "trade_date",
                    "granularity": "month",
                }
            ],
        },
    )
    got = {r["overview.trade_date.month"][:7]: _exact(r["overview.x_cum"]) for r in rows}
    expected = dict(
        sql(
            "SELECT to_char(m, 'YYYY-MM'), SUM(s) OVER (ORDER BY m) FROM (SELECT date_trunc('month', trade_date) m, "
            "SUM(nav) FILTER (WHERE market = 'CN') s FROM v GROUP BY 1) x"
        )
    )
    assert got == expected


JOIN_MODEL = {
    "cubes": [
        {
            "name": "facts",
            "sql": "SELECT * FROM (VALUES (1, 'F1', 10.5), (2, 'F2', 20.25), (3, 'F2', 1.0)) "
            "AS t(id, fund_id, amount)",
            "joins": [
                {
                    "name": "funds",
                    "relationship": "many_to_one",
                    "sql": "{CUBE}.fund_id = {funds.fund_id}",
                }
            ],
            "dimensions": [
                {"name": "id", "sql": "{CUBE}.id", "type": "number", "primary_key": True},
                {"name": "fund_id", "sql": "{CUBE}.fund_id", "type": "string"},
            ],
            "measures": [{"name": "amount_total", "sql": "{CUBE}.amount", "type": "sum"}],
        },
        {
            "name": "funds",
            "sql": "SELECT * FROM (VALUES ('F1', 'east'), ('F2', 'west')) AS t(fund_id, region)",
            "dimensions": [
                {"name": "fund_id", "sql": "{CUBE}.fund_id", "type": "string", "primary_key": True},
                {"name": "region", "sql": "{CUBE}.region", "type": "string"},
            ],
            "access_policy": [
                {
                    "group": "limited",
                    "row_level": {
                        "filters": [{"member": "region", "operator": "equals", "values": ["east"]}]
                    },
                },
                {"group": "viewer"},
            ],
        },
    ],
    "views": [
        {
            "name": "overview",
            "cubes": [
                {"join_path": "facts", "includes": ["fund_id", "amount_total"]},
                {"join_path": "facts.funds", "includes": ["region"]},
            ],
        }
    ],
}


def test_row_level_policy_of_cube_reached_only_through_overlay_sql(live):

    query, _ = live
    west = {
        "measures": [
            {
                "name": "x_w",
                "aggregation": "count",
                "filters": [{"member": "region", "operator": "equals", "values": ["west"]}],
            }
        ]
    }
    q = {"measures": ["overview.x_w"]}
    [seen] = query(q, west, model=JOIN_MODEL, groups=["viewer"])
    assert int(seen["overview.x_w"]) == 2
    [hidden] = query(q, west, model=JOIN_MODEL, groups=["limited"])
    assert int(hidden["overview.x_w"] or 0) == 0

    rows = query(
        {"measures": ["overview.amount_total"], "dimensions": ["overview.region"]},
        model=JOIN_MODEL,
        groups=["limited"],
    )
    assert {r["overview.region"]: Decimal(r["overview.amount_total"]) for r in rows} == {
        "east": Decimal("10.5")
    }


def test_引擎日志回传_没有筛选值与安全上下文_合后端契约(live) -> None:

    from contracts.cube_ops import CubeLogBatch

    query, _ = live
    secret = "live-note-" + str(time.time_ns())
    query(
        {
            "measures": ["overview.nav_total"],
            "dimensions": ["overview.market"],
            "filters": [{"member": "overview.note", "operator": "equals", "values": [secret]}],
        }
    )

    def successes() -> list[dict]:
        return [
            e
            for batch in ENGINE_LOGS
            for e in batch["events"]
            if e["message"] == "Load Request Success"
            and any(
                f.get("member") == "overview.note" for f in e.get("query", {}).get("filters", [])
            )
        ]

    deadline = time.monotonic() + 15
    while not successes() and time.monotonic() < deadline:
        time.sleep(0.3)
    assert successes(), f"没收到回传：{ENGINE_LOGS[-3:]}"
    dump = json.dumps(ENGINE_LOGS, ensure_ascii=False)
    for leaked in (secret, "securityContext", "snapshots", "values"):
        assert leaked not in dump, leaked
    event = successes()[-1]
    assert event["tenant"] == "live" and event["duration_ms"] >= 0
    assert event["query"]["filters"] == [{"member": "overview.note", "operator": "equals"}]
    for batch in ENGINE_LOGS:
        CubeLogBatch.model_validate(batch)


def _plan_nodes(plan: dict) -> list[dict]:
    nodes = [plan]
    for child in plan.get("Plans", []):
        nodes += _plan_nodes(child)
    return nodes


@pytest.mark.parametrize(
    ("q", "spec"),
    [
        (
            {"measures": ["overview.x_mom"], "timeDimensions": [MONTHS]},
            {
                "calculations": [
                    {
                        "name": "x_mom",
                        "kind": "percent_change_from_previous",
                        "measure": "nav_total",
                        "time_dimension": "trade_date",
                        "granularity": "month",
                    }
                ]
            },
        ),
        (
            {"measures": ["overview.x_share"], "dimensions": ["overview.market", "overview.desk"]},
            {
                "calculations": [
                    {
                        "name": "x_share",
                        "kind": "percent_of_total",
                        "measure": "nav_total",
                        "partition": ["market"],
                    }
                ]
            },
        ),
    ],
    ids=["time_shift", "grain"],
)
def test_多阶段合并键_真_Cube_生成可哈希写法_查询库走哈希或归并(live, q, spec):

    query, _ = live
    sql_text, params = query.compile_sql(q, spec)
    assert "COALESCE(CAST(" in sql_text and "AS TEXT), '') = COALESCE(CAST(" in sql_text, sql_text
    bare = sql_text.replace(" AND ", "\n").count("IS NOT DISTINCT FROM")
    assert bare == sql_text.count("COALESCE(CAST(") // 2, sql_text

    literal = sql_text
    for index in range(len(params), 0, -1):
        value = str(params[index - 1]).replace("'", "''")
        literal = literal.replace(f"${index}", f"'{value}'")
    db = query.db
    with db.begin_nested():
        db.execute(text("SET LOCAL enable_nestloop = off"))
        [(plan,)] = db.exec_driver_sql("EXPLAIN (FORMAT JSON) " + literal.replace("%", "%%")).all()
    nodes = _plan_nodes(plan[0]["Plan"])
    joins = [
        n["Node Type"] for n in nodes if "Join" in n["Node Type"] or n["Node Type"] == "Nested Loop"
    ]
    assert joins and "Nested Loop" not in joins, joins


def test_视图里的普通时间维度_按这个版本的行为开关还原后等于原值(live):

    query, _ = live
    package = (
        Path(os.environ["CUBE_SERVER_DIR"]) / "node_modules/@cubejs-backend/server/package.json"
    )
    version = json.loads(package.read_text())["version"]
    rows = query(
        {
            "dimensions": ["overview.trade_date"],
            "order": [["overview.trade_date", "asc"]],
            "timezone": "Asia/Shanghai",
        }
    )
    normalize_plain_times(
        rows, dimensions=["overview.trade_date"], timezone="Asia/Shanghai", version=version
    )
    assert rows[0]["overview.trade_date"] == "2026-01-05T00:00:00.000", (version, rows[:2])
