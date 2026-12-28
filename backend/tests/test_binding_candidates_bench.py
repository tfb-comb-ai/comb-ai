from __future__ import annotations

import os
import statistics
import time
from collections import Counter

import pytest
from sqlalchemy import event

from db.models import (
    CollectionRevision,
    CubeSnapshotPublication,
    DataConnection,
    DataVersion,
)
from tests.test_builder_resource_authorization import builders, seed_collection, seed_table  # noqa: F401

pytestmark = [
    pytest.mark.integration,
    pytest.mark.skipif(not os.environ.get("BINDING_BENCH"), reason="压测：BINDING_BENCH=1 才跑"),
]

COLLECTIONS = int(os.environ.get("BENCH_COLLECTIONS", "5"))
REVISIONS = int(os.environ.get("BENCH_REVISIONS", "40"))
N = int(os.environ.get("BENCH_N", "3"))


def definition(cid: str, sid: str, n: int, tables: dict[str, str]) -> dict:
    columns = [{"column": "id", "type": "string", "nullable": False}]
    return {
        "id": cid,
        "name": f"数据集{n}",
        "space_id": sid,
        "tables": [
            {
                "id": "ready",
                "name": f"能用{n}",
                "source": {"kind": "table_asset", "table_asset_id": tables["ready"]},
            },
            {
                "id": "waiting",
                "name": f"副本没发布{n}",
                "source": {"kind": "table_asset", "table_asset_id": tables["waiting"]},
            },
            {
                "id": "never",
                "name": f"没构建过{n}",
                "source": {"kind": "sql", "sql": f"select '{n}' as id"},
                "storage_mode": "materialized",
                "grain": ["id"],
                "columns": columns,
            },
            {
                "id": "direct",
                "name": f"直连{n}",
                "source": {
                    "kind": "sql",
                    "sql": f"select id from fact where n = {n}",
                    "query_context": {"connection_id": tables["connection"]},
                },
                "storage_mode": "query_ref",
                "grain": ["id"],
                "columns": columns,
            },
        ],
    }


def test_binding_candidates_bench(builders) -> None:  # noqa: F811
    client, auth, session, _role, sid, tag = builders
    owner = f"builder_owner_{tag}"
    tables = {
        "ready": f"bench_ready_{tag}",
        "waiting": f"bench_waiting_{tag}",
        "connection": f"bench_conn_{tag}",
    }
    for key in ("ready", "waiting"):
        seed_table(session, tables[key], sid)
        session.add(
            DataVersion(
                source_id=tables[key],
                version_id=f"v_{key}",
                path="/unused",
                status="ready",
                is_current=True,
            )
        )
    session.add(CubeSnapshotPublication(source_id=tables["ready"], version_id="v_ready"))
    session.add(
        DataConnection(
            id=tables["connection"],
            space_id=sid,
            name="数仓",
            kind="postgresql",
            dsn="postgresql://u@h/db",
            direct_query=True,
        )
    )
    session.flush()
    for c in range(COLLECTIONS):
        cid = f"bench_collection_{c}_{tag}"
        seed_collection(session, cid, sid, definition(cid, sid, REVISIONS, tables)["tables"])
        for n in range(1, REVISIONS + 1):
            session.add(
                CollectionRevision(
                    collection_id=cid, revision=n, definition=definition(cid, sid, n, tables)
                )
            )
    session.flush()

    statements: Counter[str] = Counter()

    def capture(_conn, _cursor, statement, *_a):
        statements[" ".join(statement.split())[:120]] += 1

    samples = []
    body = None
    event.listen(session.connection(), "before_cursor_execute", capture)
    try:
        for _ in range(N):
            started = time.perf_counter()
            response = client.get(
                "/api/v1/dataset-collections/binding-candidates",
                headers=auth(owner),
                params={"space_id": sid},
            )
            samples.append(time.perf_counter() - started)
            assert response.status_code == 200, response.text
            body = response.json()
    finally:
        event.remove(session.connection(), "before_cursor_execute", capture)
    mine = [r for r in body if r["collection_id"].endswith(tag)]
    lines = [
        f"可绑定的表：数据集 {COLLECTIONS} × 修订 {REVISIONS} × 4 张表，候选 {len(mine)} 条",
        f"中位 {statistics.median(samples) * 1000:.0f} ms  SQL {sum(statements.values()) / N:.0f} 条/次",
    ]
    for statement, times in statements.most_common(12):
        lines.append(f"  {times / N:6.0f}× {statement}")
    print("\n" + "\n".join(lines))
    if os.environ.get("BENCH_PROFILE"):
        import cProfile
        import pstats

        profiler = cProfile.Profile()
        profiler.enable()
        client.get(
            "/api/v1/dataset-collections/binding-candidates",
            headers=auth(owner),
            params={"space_id": sid},
        )
        profiler.disable()
        pstats.Stats(profiler).sort_stats("cumulative").print_stats(40)
