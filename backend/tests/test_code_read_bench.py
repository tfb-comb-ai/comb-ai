from __future__ import annotations

import os
import statistics
import time
import uuid
from collections import Counter, defaultdict
from contextlib import contextmanager

import pytest
from sqlalchemy import delete, event, select, text

from db.code_models import CodeEnvironment, CodeRepo
from db.models import DataConnection
from db.space_connection_models import SpaceConnection
from modules.codebase import dryrun, resources, service, validation, visibility
from modules.data_platform import warehouse
from modules.governance import metric_code
from modules.repository import engine
from modules.semantic_models import service as models
from tests.test_code_deploy import (  # noqa: F401  pytest
    CHART,
    default_env,
    env,
    ship,
)
from tests.test_code_repository import Env

pytestmark = [
    pytest.mark.integration,
    pytest.mark.skipif(
        not os.environ.get("CODE_READ_BENCH"), reason="压测：CODE_READ_BENCH=1 才跑"
    ),
]

N = int(os.environ.get("BENCH_N", "5"))
MODELS = int(os.environ.get("BENCH_MODELS", "30"))
LOCAL = int(os.environ.get("BENCH_LOCAL", "10"))
CHARTS = int(os.environ.get("BENCH_CHARTS", "150"))
DIMS = int(os.environ.get("BENCH_DIMS", "20"))
TABLES = 3


def _columns() -> list[dict]:
    return [{"column": "id", "type": "integer", "nullable": False}] + [
        {"column": f"c{j}", "type": "decimal" if j % 2 else "string", "precision": 38, "scale": 6}
        if j % 2
        else {"column": f"c{j}", "type": "string"}
        for j in range(DIMS)
    ]


def _direct_dataset(code: str, cid: str) -> dict:
    cols = ", ".join(["id"] + [f"c{j}" for j in range(DIMS)])
    return {
        "id": code,
        "name": "直连数据集",
        "tables": [
            {
                "id": f"t{k}",
                "name": f"表{k}",
                "source": {
                    "kind": "sql",
                    "sql": f"select {cols} from fact_{k}",
                    "query_context": {"connection_id": cid, "schema_name": "dw"},
                },
                "columns": _columns(),
                "grain": ["id"],
                "storage_mode": "query_ref",
            }
            for k in range(TABLES)
        ],
    }


def _local_dataset(code: str) -> dict:
    return {
        "id": code,
        "name": "本地数据集",
        "tables": [
            {
                "id": "orders",
                "name": "订单",
                "source": {"kind": "sql", "sql": "select 1 as id, 'a' as name"},
                "grain": ["id"],
                "storage_mode": "materialized",
                "columns": [
                    {"column": "id", "type": "integer", "nullable": False},
                    {"column": "name", "type": "string"},
                ],
            }
        ],
    }


def _model(code: str, dataset: str) -> dict:
    cubes = []
    for k in range(TABLES):
        dims = [{"name": "id", "sql": '{CUBE}."id"', "type": "number", "primary_key": True}]
        measures = []

        for j in range(DIMS):
            if j % 2:
                sql = f"CASE WHEN '{code}' <> '' THEN {{CUBE}}.\"c{j}\" END"
                measures.append({"name": f"m{j}", "sql": sql, "type": "sum"})
            else:
                sql = f"CONCAT('{code}', {{CUBE}}.\"c{j}\")"
                dims.append({"name": f"d{j}", "sql": sql, "type": "string"})
        cube = {"name": f"t{k}", "dimensions": dims, "measures": measures}
        if k:
            cube["joins"] = [
                {
                    "name": "t0",
                    "relationship": "many_to_one",
                    "sql": "{CUBE}.id = {t0}.id",
                }
            ]
        cubes.append(cube)
    return {
        "id": code,
        "name": "直连模型",
        "native": {
            "cubes": cubes,
            "views": [
                {
                    "name": "revenue",
                    "cubes": [{"join_path": "t0", "includes": "*"}],
                }
            ],
        },
        "bindings": {
            f"t{k}": {"collection_id": dataset, "definition_revision": 1, "table_id": f"t{k}"}
            for k in range(TABLES)
        },
    }


def _chart(model_code: str) -> dict:
    binding = CHART["binding"] | {"model": CHART["binding"]["model"] | {"id": model_code}}
    config = CHART["config"] | {
        "tableName": f"{model_code}__revenue",
        "metricQuery": CHART["config"]["metricQuery"] | {"exploreName": f"{model_code}__revenue"},
    }
    return CHART | {"binding": binding, "config": config}


class _Probe:
    def __init__(self, monkeypatch, bind) -> None:
        self.time: dict[str, float] = defaultdict(float)
        self.calls: dict[str, int] = defaultdict(int)
        self.sql = 0
        targets = [
            (resources, "_texts"),
            (resources, "_context"),
            (resources, "_decode"),
            (resources, "_cross_check"),
            (resources, "_direct_checks"),
            (metric_code, "tree_issues"),
            (visibility, "hidden"),
            (service, "_hidden"),
            (validation, "validate"),
            (dryrun, "sql_issues"),
            (models, "direct_problems"),
        ]
        for module, name in targets:
            self._wrap(monkeypatch, module, name)

        self.statements: Counter[str] = Counter()

        def count(_conn, _cursor, statement, *_a, **_k):
            self.sql += 1
            self.statements[" ".join(statement.split())[:110]] += 1

        event.listen(bind, "before_cursor_execute", count)

    def _wrap(self, monkeypatch, module, name) -> None:
        original = getattr(module, name)
        base = f"{module.__name__.rsplit('.', 1)[-1]}.{name}"

        def timed(*args, **kwargs):
            started = time.perf_counter()
            label = f"{base}[{args[0].kind}]" if name == "_decode" else base
            try:
                return original(*args, **kwargs)
            finally:
                self.time[label] += time.perf_counter() - started
                self.calls[label] += 1

        monkeypatch.setattr(module, name, timed)

    @contextmanager
    def measure(self, label: str, out: list[str]):
        samples: list[float] = []
        self.time.clear()
        self.calls.clear()
        self.sql = 0
        self.statements.clear()

        def once(fn):
            started = time.perf_counter()
            result = fn()
            samples.append(time.perf_counter() - started)
            return result

        yield once
        rounds = max(1, len(samples))
        out.append(
            f"{label:<22} 中位 {statistics.median(samples) * 1000:7.0f} ms  "
            f"SQL {self.sql / rounds:6.0f} 条/次"
        )
        for name, seconds in sorted(self.time.items(), key=lambda kv: -kv[1]):
            out.append(
                f"    {name:<32} {seconds / rounds * 1000:7.0f} ms  {self.calls[name] / rounds:6.0f} 次"
            )
        if os.environ.get("BENCH_SQL"):
            for statement, times in self.statements.most_common(12):
                out.append(f"      {times / rounds:5.0f}× {statement}")


@pytest.fixture
def connection(env: Env, monkeypatch):  # noqa: F811
    cid = "wh_" + uuid.uuid4().hex[:10]
    with env.factory.begin() as session:
        session.execute(
            text(
                "INSERT INTO data_connection (id,tenant_id,name,description,kind,dsn,default_schema,"
                "read_only,enabled,last_check_error,direct_query) VALUES (:id,'default','数仓','',"
                "'hive',:dsn,'dw',true,true,'',true)"
            ),
            {"id": cid, "dsn": "impala://u:p@hive.example:10000/dw?auth_mechanism=PLAIN"},
        )
    response = env.client.put(
        f"/api/v1/spaces/{env.sid}/connections/{cid}/registration",
        json={"all_tables": True},
        headers=env.auth("owner", admin=True),
    )
    assert response.status_code == 200, response.text
    monkeypatch.setattr(warehouse, "table_columns", lambda *_a, **_k: ([], []))
    yield cid
    with env.factory.begin() as session:
        session.execute(delete(SpaceConnection).where(SpaceConnection.connection_id == cid))
        session.execute(delete(DataConnection).where(DataConnection.id == cid))


def build_repo(env: Env, cid: str, models_n: int, local_n: int, charts_n: int) -> dict:  # noqa: F811

    sfx = env.sid.replace("-", "")[:8]
    ds, md, lc, ch = f"bd{sfx}x", f"bm{sfx}x", f"bl{sfx}x", f"bc{sfx}x"
    ship(
        env,
        [
            ("dataset", ds, _direct_dataset(ds, cid), {}),
            ("dataset", lc, _local_dataset(lc), {}),
            ("model", md, _model(md, ds), {}),
            ("chart", ch, _chart(md), {"name": ch}),
        ],
    )
    with env.factory() as session:
        repo = session.scalar(select(CodeRepo).where(CodeRepo.space_id == env.sid))
        store = service._store(repo)
        main = service._ref(session, repo, service.MAIN).commit_sha
        files = {
            p: engine.get_blob(store, b).decode() for p, b in engine.files_at(store, main).items()
        }
    change = env.change("owner")

    def copy(template: str, swaps: list[tuple[str, str]]) -> None:
        for path, content in files.items():
            if not path.startswith(template + "/"):
                continue
            for old, new in swaps:
                path, content = path.replace(old, new), content.replace(old, new)
            assert env.save(change, path, content, "owner").status_code == 200

    for i in range(models_n):
        copy(ds, [(ds, f"{ds}{i}")])
        copy(md, [(md, f"{md}{i}"), (ds, f"{ds}{i}")])
    for i in range(local_n):
        copy(lc, [(lc, f"{lc}{i}")])
    for i in range(charts_n):
        copy(ch, [(ch, f"{ch}{i}"), (md, f"{md}{i % max(1, models_n)}")])
    env.ok("POST", f"/changes/{change}/commit", "owner", json={})
    env.ok("POST", f"/changes/{change}/merge", "owner")
    with env.factory.begin() as session:
        repo = session.scalar(select(CodeRepo).where(CodeRepo.space_id == env.sid))
        production = session.scalar(
            select(CodeEnvironment).where(
                CodeEnvironment.repo_id == repo.id, CodeEnvironment.name == "production"
            )
        )

        production.deployed_commit = service._ref(session, repo, service.MAIN).commit_sha
    return {"dataset": f"{ds}0", "model": f"{md}0", "chart": f"{ch}0", "local": f"{lc}0"}


def test_code_read_bench(env: Env, connection, monkeypatch) -> None:  # noqa: F811
    started = time.perf_counter()
    codes = build_repo(env, connection, MODELS, LOCAL, CHARTS)
    lines = [
        f"代码仓库读接口压测：模型 {MODELS}（各 {TABLES} 张直连表 × {DIMS} 列）、本地数据集 {LOCAL}、"
        f"图表 {CHARTS}，每项 {N} 次；造数 {time.perf_counter() - started:.0f} 秒"
    ]
    probe = _Probe(monkeypatch, env.factory.kw["bind"])

    def get(path: str, **kwargs):
        response = env.call("GET", path, **kwargs)
        assert response.status_code == 200, response.text
        return response

    def forget() -> None:

        from modules.data_platform import member_sql

        for holder, name in (
            (member_sql, "_check_cached"),
            (member_sql, "_literal_cached"),
            (models, "_qualified_cached"),
        ):
            if hasattr(holder, name):
                getattr(holder, name).cache_clear()
        dryrun._CACHE.clear()

    forget()
    with probe.measure("读一份模型（冷）", lines) as once:
        once(lambda: get(f"/resources/model/{codes['model']}"))
    forget()
    with probe.measure("资源列表（冷）", lines) as once:
        once(lambda: get("/resources"))
    for label, path in (
        ("读一份模型", f"/resources/model/{codes['model']}"),
        ("读一份图表", f"/resources/chart/{codes['chart']}"),
        ("读一份数据集", f"/resources/dataset/{codes['dataset']}"),
        ("资源列表", "/resources"),
        ("问题清单", "/problems"),
    ):
        with probe.measure(label, lines) as once:
            for _ in range(N):
                once(lambda path=path: get(path))

    dataset = get(f"/resources/dataset/{codes['dataset']}").json()
    definition = dataset["definition"]
    definition["tables"][0]["name"] = "改了名"
    item = {
        "kind": "dataset",
        "code": codes["dataset"],
        "op": "save",
        "definition": definition,
        "base": dataset["files"],
    }
    production = env.ok("GET", "/environments")[0]
    env.ok(
        "PUT",
        "/environments/production",
        json={"auto_deploy": True, "expected_revision": production["revision"]},
    )
    forget()
    with probe.measure("应用前检查·数据集（冷）", lines) as once:
        once(lambda: env.call("POST", "/apply/check", admin=True, json={"items": [item]}))
    with probe.measure("应用前检查·数据集", lines) as once:
        for _ in range(N):
            response = once(
                lambda: env.call("POST", "/apply/check", admin=True, json={"items": [item]})
            )
            assert response.status_code == 200, response.text
    print("\n" + "\n".join(lines))
    if os.environ.get("BENCH_PROFILE"):
        import cProfile
        import pstats

        profiler = cProfile.Profile()
        profiler.enable()
        get(f"/resources/model/{codes['model']}")
        profiler.disable()
        pstats.Stats(profiler).sort_stats("cumulative").print_stats(45)
