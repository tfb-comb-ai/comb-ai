from __future__ import annotations

import json
import os
import secrets
import shlex
import subprocess
import threading
import time
from datetime import datetime, timezone
from decimal import Decimal
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import httpx
import pyarrow as pa
import pyarrow.parquet as pq
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, delete, select, text, update
from sqlalchemy.orm import Session

from contracts.dataset import DatasetSpec
from core.settings import Settings, get_settings
from db.models import (
    CubeModelArtifact,
    CubeSnapshotPublication,
    SemanticModel,
    SemanticModelRelease,
    TableAsset,
)
from modules.cube_gateway.client import CubeClient, CubeTransportError
from modules.cube_gateway.service import CubeQueryService
from modules.data_platform import cube_snapshot, repository, versioning
from modules.data_platform.analytical_snapshot import namespace
from modules.data_platform.cube_snapshot import drop_snapshot, publish_query_snapshot
from modules.data_platform.storage import VersionLayout

pytestmark = pytest.mark.skipif(
    os.environ.get("CUBE_DOCKER_TEST") != "1", reason="opt-in real Cube container"
)

_FIDELITY_SQL = "SELECT 1 AS id, 1 AS parent_id, 1 AS b_id, 1 AS c_id, 1 AS d_id, 'x' AS label"


def _fidelity_cube(
    name: str, *joins: str, dimensions: tuple = (), measures: tuple = ()
) -> dict[str, object]:
    return {
        "name": name,
        "sql": _FIDELITY_SQL,
        "dimensions": [
            {"name": "id", "sql": "id", "type": "number", "primary_key": True},
            {"name": "label", "sql": "label", "type": "string"},
            *dimensions,
        ],
        "measures": [{"name": "row_count", "type": "count"}, *measures],
        "joins": [
            {"name": target, "relationship": "many_to_one", "sql": f"{{CUBE}}.id = {{{target}}}.id"}
            for target in joins
        ],
    }


FIDELITY_MODELS: dict[str, dict[str, object]] = {
    "d" * 64: {
        "cubes": [_fidelity_cube("emp", "emp")],
        "views": [{"name": "v_emp", "cubes": [{"join_path": "emp", "includes": ["row_count"]}]}],
    },
    "e" * 64: {
        "cubes": [
            _fidelity_cube("a", "b", "c"),
            _fidelity_cube("b", "d"),
            _fidelity_cube("c", "d"),
            _fidelity_cube("d"),
        ],
        "views": [
            {
                "name": "v_both",
                "cubes": [
                    {"join_path": "a", "includes": ["row_count"]},
                    {"join_path": "a.b.d", "includes": ["label"]},
                    {"join_path": "a.c.d", "prefix": True, "includes": ["label"]},
                ],
            }
        ],
    },
    "f" * 64: {
        "cubes": [
            _fidelity_cube("a", "b", measures=({"name": "total", "type": "sum", "sql": "id"},)),
            _fidelity_cube("b", dimensions=({"name": "total", "type": "string", "sql": "label"},)),
        ],
        "views": [
            {
                "name": "v",
                "cubes": [
                    {"join_path": "a", "includes": ["total"]},
                    {"join_path": "a.b", "includes": ["total"]},
                ],
            }
        ],
    },
}


def _assert_cube_still_accepts_what_checks_rejects(client: CubeClient) -> None:
    def meta(key: str) -> dict[str, dict[str, list[str]]]:
        payload = client.meta({"kind": "cube-query", "model": key, "tenant": "default"})
        return {
            item["name"]: {
                kind: [member["name"] for member in item.get(kind, [])]
                for kind in ("dimensions", "measures")
            }
            for item in payload["cubes"]
        }

    assert "v_emp" in meta("d" * 64)
    assert {"v_both.label", "v_both.d_label"} <= set(meta("e" * 64)["v_both"]["dimensions"])
    collided = meta("f" * 64)["v"]
    assert "v.total" in collided["dimensions"] and "v.total" in collided["measures"]


def test_real_cube_queryapi_precision_versions_pagination_and_export(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from psycopg import sql as pg_sql
    from sqlalchemy.engine import make_url

    from apps.api.deps import get_query_service
    from apps.api.main import create_app

    secret = secrets.token_urlsafe(48)
    source = "cube_live_" + secrets.token_hex(5)
    reader = source + "_reader"
    database_url = get_settings().database_url
    parsed_url = make_url(database_url)
    reader_password = secrets.token_urlsafe(32)
    assert database_url.split("?", 1)[0].endswith("_test"), "must use isolated test database"
    engine = create_engine(database_url)
    monkeypatch.setenv("CUBEJS_API_SECRET", secret)
    monkeypatch.setenv("DEV_SKIP_AUTH", "true")
    get_settings.cache_clear()
    settings = Settings(
        DEV_SKIP_AUTH=True,
        CUBEJS_API_SECRET=secret,
        CUBE_URL="http://127.0.0.1:18981",
        DATA_ROOT=tmp_path,
        EXPORT_ROOT=tmp_path / "exports",
    )
    spec = DatasetSpec(
        id=source,
        name="Cube 实测",
        table="live_fact",
        primary_key=["id"],
        columns=[
            {"column": "id", "type": "string", "nullable": False},
            {"column": "region", "type": "string"},
            {"column": "amount", "type": "decimal", "precision": 38, "scale": 6},
            {"column": "area", "type": "decimal", "precision": 38, "scale": 6},
            {"column": "status", "type": "string"},
            {"column": "occurred_at", "type": "timestamp"},
        ],
    )
    region = DatasetSpec(
        id="cube_region",
        name="区域",
        table="live_region",
        primary_key=["region_id"],
        columns=[
            {"column": "region_id", "type": "string", "nullable": False},
            {"column": "parent", "type": "string"},
            {"column": "country", "type": "string"},
        ],
    )
    country = DatasetSpec(
        id="cube_country",
        name="国家",
        table="live_country",
        primary_key=["country_id"],
        columns=[
            {"column": "country_id", "type": "string", "nullable": False},
            {"column": "country_name", "type": "string"},
        ],
    )
    service = CubeQueryService(settings=settings)
    app = create_app()
    app.dependency_overrides[get_query_service] = lambda: service
    api = TestClient(app)

    capability_key = "c" * 64
    capability_model: dict[str, object] = {}

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            special_models = {
                f"/api/v1/internal/cube/model/{capability_key}": capability_model,
                **{f"/api/v1/internal/cube/model/{k}": m for k, m in FIDELITY_MODELS.items()},
            }

            if self.path.startswith("/api/v1/internal/cube/row-filter") and any(
                f"model={key}" in self.path for key in (capability_key, *FIDELITY_MODELS)
            ):
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(b'{"none": true}')
                return
            if self.path in special_models:
                if self.headers.get("X-Cube-Model-Secret") != secret:
                    self.send_response(401)
                    self.end_headers()
                    return
                payload = json.dumps(special_models[self.path]).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(payload)
                return
            response = api.get(
                self.path,
                headers={"X-Cube-Model-Secret": self.headers.get("X-Cube-Model-Secret", "")},
            )
            self.send_response(response.status_code)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(response.content)

        def log_message(self, format: str, *args: object) -> None:
            pass

    bridge = os.environ.get("CUBE_TEST_BRIDGE") == "1"
    callback = ThreadingHTTPServer(("0.0.0.0" if bridge else "127.0.0.1", 18980), Handler)
    threading.Thread(target=callback.serve_forever, daemon=True).start()
    versions = ["v20260908T120000000", "v20260908T120001000"]
    published_tables: dict[str, dict[str, object]] = {}
    docker = shlex.split(os.environ.get("CUBE_DOCKER", "docker"))
    container = source.replace("_", "-")
    store_container = container + "-store"
    network = container + "-net"
    started = False
    store_started = False
    network_started = False
    try:
        with engine.begin() as connection:
            connection.connection.driver_connection.execute(
                pg_sql.SQL("CREATE ROLE {} LOGIN PASSWORD {}").format(
                    pg_sql.Identifier(reader), pg_sql.Literal(reader_password)
                )
            )
            connection.execute(
                text(f'ALTER ROLE "{reader}" SET default_transaction_read_only = on')
            )
        with Session(engine) as session:
            repository.save_dataset(session, spec)
            session.commit()
        for index, version in enumerate(versions):
            layout = VersionLayout(tmp_path, source, version)
            layout.ensure_directory()
            pq.write_table(
                pa.table(
                    {
                        "id": ["1", "2", "3", "4"],
                        "region": ["East", "West", "West", None],
                        "amount": pa.array(
                            [
                                Decimal("9007199254740993.123456")
                                if index == 0
                                else Decimal("100"),
                                Decimal("30"),
                                Decimal("10"),
                                None,
                            ],
                            type=pa.decimal128(38, 6),
                        ),
                        "area": pa.array(
                            [Decimal("2"), Decimal("3"), Decimal("1"), Decimal("0")],
                            type=pa.decimal128(38, 6),
                        ),
                        "status": ["closed", "closed", "open", "open"],
                        "occurred_at": [
                            datetime(2024, 1, 1, tzinfo=timezone.utc),
                            datetime(2024, 1, 15, tzinfo=timezone.utc),
                            datetime(2024, 2, 1, tzinfo=timezone.utc),
                            datetime(2024, 2, 15, tzinfo=timezone.utc),
                        ],
                    }
                ),
                layout.table_path("live_fact"),
            )
            pq.write_table(
                pa.table(
                    {
                        "region_id": ["All", "East", "West"],
                        "parent": [None, "All", "All"],
                        "country": [None, "US", "UK"],
                    }
                ),
                layout.table_path("live_region"),
            )
            pq.write_table(
                pa.table({"country_id": ["US", "UK"], "country_name": ["America", "Britain"]}),
                layout.table_path("live_country"),
            )
            pq.write_table(
                pa.table(
                    {
                        "ancestor_id": ["All", "All", "All", "East", "West"],
                        "descendant_id": ["All", "East", "West", "East", "West"],
                    }
                ),
                layout.table_path("live_region_closure"),
            )
            with Session(engine) as session:
                versioning.begin_version(session, source_id=source, layout=layout)
                versioning.publish_version(
                    session, source_id=source, version_id=version, row_counts={"live_fact": 4}
                )
                session.commit()
            tables = publish_query_snapshot(
                engine,
                source,
                version,
                layout.directory,
                reader_role=reader,
            )
            published_tables[version] = tables
            with Session(engine) as session:
                session.add(
                    CubeSnapshotPublication(source_id=source, version_id=version, tables=tables)
                )
                session.commit()
        env = {
            "NODE_ENV": "production",
            "CUBEJS_API_SECRET": secret,
            "CUBEJS_DEV_MODE": "false",
            "CUBEJS_TESSERACT_SQL_PLANNER": "true",
            "CUBEJS_CACHE_AND_QUEUE_DRIVER": "cubestore",
            "CUBEJS_CUBESTORE_HOST": store_container if bridge else "127.0.0.1",
            "CUBEJS_REFRESH_WORKER": "true",
            "CUBEJS_SCHEDULED_REFRESH_DEFAULT": "false",
            "CUBEJS_TELEMETRY": "false",
            "CUBEJS_DB_TYPE": "postgres",
            "CUBEJS_DB_HOST": "host.docker.internal" if bridge else parsed_url.host or "127.0.0.1",
            "CUBEJS_DB_PORT": str(parsed_url.port or 5432),
            "CUBEJS_DB_PASS": reader_password,
            "CUBEJS_DB_NAME": database_url.split("?", 1)[0].rsplit("/", 1)[-1],
            "CUBEJS_DB_USER": reader,
            "CUBEJS_DB_QUERY_DEFAULT_LIMIT": "500001",
            "CUBEJS_DB_QUERY_LIMIT": "500001",
            "PORT": "18981",
            "SHUZI_MODEL_API_URL": f"http://{'host.docker.internal' if bridge else '127.0.0.1'}:18980/api/v1",
        }
        envfile = tmp_path / "cube.env"
        envfile.write_text("\n".join(f"{k}={v}" for k, v in env.items()))
        envfile.chmod(0o600)
        root = Path(__file__).resolve().parents[2]
        image = os.environ.get(
            "CUBE_IMAGE",
            "cubejs/cube:v1.8.31@sha256:62b3596bb6405b4663d18ca3215a2970b7fb0959f565f57078d8bd4a707c6f65",
        )
        store_image = os.environ.get(
            "CUBESTORE_IMAGE",
            "cubejs/cubestore:v1.8.31@sha256:50e91dc9fb75178424a0d116d47a40143d49bcf5ce1c10bc087389ec805a049e",
        )
        if bridge:
            subprocess.run([*docker, "network", "create", network], check=True, capture_output=True)
            network_started = True
        subprocess.run(
            [
                *docker,
                "run",
                "-d",
                "--platform",
                "linux/amd64",
                "--name",
                store_container,
                *(["--network", network] if bridge else ["--network", "host"]),
                "-e",
                "CUBESTORE_REMOTE_DIR=/cube/data",
                store_image,
            ],
            check=True,
            capture_output=True,
        )
        store_started = True
        subprocess.run(
            [
                *docker,
                "run",
                "-d",
                "--name",
                container,
                *(
                    ["--network", network, "-p", "127.0.0.1:18981:18981"]
                    if bridge
                    else ["--network", "host"]
                ),
                "--env-file",
                str(envfile),
                "-v",
                f"{root}/cube/cube.js:/cube/conf/cube.js:ro",
                image,
            ],
            check=True,
            capture_output=True,
        )
        started = True
        with CubeClient(settings.cube_url, secret, timeout=1) as client:
            for _ in range(60):
                if client.ready():
                    break
                time.sleep(1)
            else:
                state = subprocess.run(
                    [*docker, "inspect", "--format", "{{json .State}}", container],
                    capture_output=True,
                    text=True,
                )
                print("Cube container state:", state.stdout)
                try:
                    health = httpx.get(settings.cube_url + "/readyz", timeout=3)
                    print("Cube readiness:", health.status_code, health.text[:500])
                except httpx.HTTPError as exc:
                    print("Cube readiness:", type(exc).__name__)
                pytest.fail("Cube readiness timeout")
        assert api.get("/api/v1/internal/cube/model/" + "a" * 64).status_code == 401
        assert (
            httpx.post(
                settings.cube_url + "/cubejs-api/v1/load",
                json={"query": {"measures": ["analysis.revenue"]}},
            ).status_code
            == 403
        )

        old_location = published_tables[versions[0]]["live_fact"]
        new_location = published_tables[versions[1]]["live_fact"]
        assert old_location["schema"] == new_location["schema"]
        assert old_location["table"] == new_location["table"]
        capability_model.update(
            {
                "cubes": [
                    {
                        "name": "capability",
                        "sql": cube_snapshot.runtime_snapshot_sql(
                            old_location, "capability", legacy=True
                        ),
                        "measures": [
                            {"name": "amount", "type": "sum", "sql": '"amount"'},
                            {"name": "area", "type": "sum", "sql": '"area"'},
                            {"name": "row_count", "type": "count"},
                            {
                                "name": "rolling_count",
                                "type": "count",
                                "sql": '"id"',
                                "rolling_window": {"trailing": "2 month"},
                            },
                            {
                                "name": "prior_count",
                                "type": "number",
                                "sql": "{row_count}",
                                "multi_stage": True,
                                "time_shift": [
                                    {
                                        "time_dimension": "occurred_at",
                                        "interval": "1 month",
                                        "type": "prior",
                                    }
                                ],
                            },
                        ],
                        "dimensions": [
                            {"name": "status", "type": "string", "sql": '"status"'},
                            {
                                "name": "occurred_at",
                                "type": "time",
                                "sql": '"occurred_at"',
                            },
                            {
                                "name": "__shuzi_snapshot_id",
                                "type": "string",
                                "sql": '{CUBE}."__shuzi_snapshot_id"',
                            },
                        ],
                        "access_policy": [
                            {
                                "group": "all",
                                "member_level": {"includes": "*"},
                                "row_level": {"allow_all": True},
                            },
                            {
                                "group": "closed_only",
                                "member_level": {
                                    "includes": ["amount", "status", "__shuzi_snapshot_id"]
                                },
                                "row_level": {
                                    "filters": [
                                        {
                                            "member": "status",
                                            "operator": "equals",
                                            "values": ["closed"],
                                        }
                                    ]
                                },
                            },
                        ],
                        "pre_aggregations": [
                            {
                                "name": "by_status",
                                "type": "rollup",
                                "measures": ["row_count"],
                                "dimensions": ["status", "__shuzi_snapshot_id"],
                                "external": True,
                                "refresh_key": {"every": "1 hour"},
                            }
                        ],
                    },
                ]
            }
        )
        with CubeClient(settings.cube_url, secret) as client:
            query_body = {"measures": ["capability.amount"]}

            def runtime_total(snapshot_id: str, group: str = "all") -> str:
                rows = client.load(
                    query_body,
                    {
                        "kind": "cube-query",
                        "model": capability_key,
                        "artifact": "e" * 64,
                        "tenant": "default",
                        "actor": "live-test",
                        "snapshotRequired": True,
                        "snapshots": {"capability": snapshot_id},
                        "groups": [group],
                    },
                )
                return rows[0]["capability.amount"]

            assert runtime_total(old_location["snapshot_id"]) == "9007199254741033.123456"
            assert runtime_total(new_location["snapshot_id"]) == "140.000000"
            assert runtime_total(old_location["snapshot_id"]) == "9007199254741033.123456"
            old_context = {
                "kind": "cube-query",
                "model": capability_key,
                "artifact": "e" * 64,
                "tenant": "default",
                "actor": "live-test",
                "snapshotRequired": True,
                "snapshots": {"capability": old_location["snapshot_id"]},
                "groups": ["all"],
            }
            rollup = client.load_response({"measures": ["capability.row_count"]}, old_context)
            assert rollup["data"][0]["capability.row_count"] == "4"

            assert rollup.get("external") is False
            assert client.load_response(query_body, old_context).get("external") is False
            advanced = client.load(
                {
                    "measures": [
                        "capability.row_count",
                        "capability.rolling_count",
                        "capability.prior_count",
                    ],
                    "timeDimensions": [
                        {
                            "dimension": "capability.occurred_at",
                            "granularity": "month",
                            "dateRange": ["2024-01-01", "2024-02-29"],
                        }
                    ],
                },
                {
                    "kind": "cube-query",
                    "model": capability_key,
                    "artifact": "e" * 64,
                    "tenant": "default",
                    "actor": "live-test",
                    "snapshotRequired": True,
                    "snapshots": {"capability": old_location["snapshot_id"]},
                    "groups": ["all"],
                },
            )
            assert [row["capability.row_count"] for row in advanced] == ["2", "2"]
            assert [row["capability.rolling_count"] for row in advanced] == ["2", "4"]
            assert [row.get("capability.prior_count") for row in advanced] == [None, "2"]

            secured_context = {
                "kind": "cube-query",
                "model": capability_key,
                "artifact": "e" * 64,
                "tenant": "default",
                "actor": "live-test",
                "snapshotRequired": True,
                "snapshots": {"capability": old_location["snapshot_id"]},
                "groups": ["closed_only"],
            }
            assert (
                client.load({"measures": ["capability.amount"]}, secured_context)[0][
                    "capability.amount"
                ]
                == "9007199254741023.123456"
            )
            with pytest.raises(CubeTransportError):
                client.load({"measures": ["capability.area"]}, secured_context)
            with pytest.raises(CubeTransportError):
                client.load(
                    query_body,
                    {
                        "kind": "cube-query",
                        "model": capability_key,
                        "artifact": "e" * 64,
                        "tenant": "default",
                        "actor": "live-test",
                        "snapshotRequired": True,
                        "groups": ["all"],
                    },
                )

        with CubeClient(settings.cube_url, secret) as client:
            _assert_cube_still_accepts_what_checks_rejects(client)

        from tests.cube_canvas_live import exercise_canvas

        exercise_canvas(engine, service, api, settings, spec, region, country, reader, versions)
        print("Real Cube: precision, measures, filters, versions, cursors and exports verified")
    finally:
        if started:
            logs = subprocess.run(
                [*docker, "logs", "--tail", "30", container], capture_output=True, text=True
            )
            print(logs.stdout, logs.stderr)
            subprocess.run([*docker, "rm", "-f", container], check=False, capture_output=True)
        if store_started:
            subprocess.run([*docker, "rm", "-f", store_container], check=False, capture_output=True)
        if network_started:
            subprocess.run([*docker, "network", "rm", network], check=False, capture_output=True)
        callback.shutdown()
        callback.server_close()
        for version in versions:
            drop_snapshot(engine, source, version)
        with engine.begin() as connection:
            connection.execute(text(f'DROP SCHEMA IF EXISTS "{namespace(source)}" CASCADE'))
            connection.execute(text(f'DROP OWNED BY "{reader}"'))
            connection.execute(text(f'DROP ROLE IF EXISTS "{reader}"'))
        with Session(engine) as session:
            artifacts = list(
                session.scalars(
                    select(CubeModelArtifact.id).where(CubeModelArtifact.source_id == source)
                )
            )
            release_ids = list(
                session.scalars(
                    select(SemanticModelRelease.id).where(
                        SemanticModelRelease.artifact_id.in_(artifacts)
                    )
                )
            )
            session.execute(
                update(SemanticModel)
                .where(SemanticModel.published_release_id.in_(release_ids))
                .values(published_release_id=None)
            )
            session.execute(
                delete(SemanticModelRelease).where(SemanticModelRelease.artifact_id.in_(artifacts))
            )
            session.execute(delete(CubeModelArtifact).where(CubeModelArtifact.source_id == source))
            session.execute(
                delete(CubeSnapshotPublication).where(CubeSnapshotPublication.source_id == source)
            )
            session.execute(delete(TableAsset).where(TableAsset.id == source))
            session.commit()
        engine.dispose()
        get_settings.cache_clear()
