from __future__ import annotations

import os
import shlex
import shutil
import socket
import subprocess
import threading
import time
from collections.abc import Iterator
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

import httpx
import pyarrow as pa
import pyarrow.parquet as pq
import pytest
import uvicorn
from sqlalchemy import create_engine, delete, select
from sqlalchemy.engine import make_url

from apps.scheduler.main import SchedulerApp, reachable_for_job
from contracts.dataset import DatasetSpec
from core.settings import get_settings
from db.code_models import CodeDeployment
from db.models import (
    CollectionJob,
    CollectionSnapshot,
    CubeSnapshotPublication,
    DataVersion,
    SemanticModel,
    TableAsset,
)
from db.version_references import VersionReference
from modules.codebase import deploy
from modules.data_platform import collection_builds, collection_jobs, repository, versioning
from modules.data_platform.cube_snapshot import drop_snapshot
from modules.data_platform.materialize import internal_asset_id
from modules.data_platform.storage import VersionLayout
from modules.governance.collection_execution import bind_runtime
from modules.semantic_models import service as models
from tests.test_code_deploy import codes, request, ship
from tests.test_code_repository import (
    Env,
    default_env,  # noqa: F401  pytest
)

pytestmark = [
    pytest.mark.integration,
    pytest.mark.skipif(
        os.environ.get("CUBE_REFRESH_LIVE") != "1", reason="opt-in real Cube (CUBE_REFRESH_LIVE=1)"
    ),
]

ROOT = Path(__file__).resolve().parents[2]


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _wait(url: str, *, seconds: float, what: str, log: Path | None = None) -> None:
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        try:
            if httpx.get(url, timeout=2).status_code == 200:
                return
        except httpx.HTTPError:
            pass
        time.sleep(0.5)
    detail = log.read_text()[-3000:] if log is not None and log.exists() else ""
    pytest.fail(f"{what} 没起来：{detail}")


@pytest.fixture
def live(default_env: Env, monkeypatch) -> Iterator[SimpleNamespace]:  # noqa: F811

    env = default_env
    env.ok(
        "PUT",
        "/settings",
        json={
            "required_approvals": 0,
            "require_code_owner_review": False,
            "allow_self_approval": False,
        },
    )
    production = env.ok("GET", "/environments")[0]
    env.ok(
        "PUT",
        "/environments/production",
        json={
            "auto_deploy": False,
            "row_policies": {codes(env)[1]: {"unrestricted": True}},
            "expected_revision": production["revision"],
        },
    )
    settings = get_settings()
    database_url = settings.database_url
    secret = settings.cube_api_secret
    assert len(secret.encode()) >= 32

    api_port = _free_port()
    server = uvicorn.Server(
        uvicorn.Config(env.client.app, host="127.0.0.1", port=api_port, log_level="warning")
    )
    threading.Thread(target=server.run, daemon=True).start()
    _wait(f"http://127.0.0.1:{api_port}/health", seconds=30, what="平台回调服务")

    url = make_url(database_url)
    port = _free_port()
    cube_env = {
        "PORT": str(port),
        "CUBEJS_PG_SQL_PORT": str(_free_port()),
        "CUBEJS_API_SECRET": secret,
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
        "SHUZI_MODEL_API_URL": f"http://127.0.0.1:{api_port}/api/v1",
    }
    name = "shuzi-refresh-live-" + uuid4().hex[:8]
    workdir = Path(f"/tmp/{name}")
    server_dir = os.environ.get("CUBE_SERVER_DIR", "")
    docker = shlex.split(os.environ.get("CUBE_DOCKER", "docker"))
    process: subprocess.Popen | None = None
    log = workdir / "cube.log"
    workdir.mkdir()
    try:
        if server_dir:
            (workdir / "cube.js").symlink_to(ROOT / "cube" / "cube.js")
            (workdir / "node_modules").symlink_to(Path(server_dir) / "node_modules")
            binary = Path(server_dir) / "node_modules/@cubejs-backend/server/bin/server"
            process = subprocess.Popen(
                ["node", str(binary)],
                cwd=workdir,
                env={**os.environ, **cube_env},
                stdout=log.open("w"),
                stderr=subprocess.STDOUT,
            )
        else:
            envfile = workdir / "cube.env"
            envfile.write_text("\n".join(f"{k}={v}" for k, v in cube_env.items()))
            image = os.environ.get(
                "CUBE_IMAGE",
                "cubejs/cube:v1.8.31@sha256:62b3596bb6405b4663d18ca3215a2970b7fb0959f565f57078d8bd4a707c6f65",
            )
            subprocess.run(
                [
                    *docker, "run", "-d", "--name", name, "--network", "host",
                    "--env-file", str(envfile),
                    "-v", f"{ROOT}/cube/cube.js:/cube/conf/cube.js:ro", image,
                ],
                check=True,
                capture_output=True,
            )  # fmt: skip
        cube_url = f"http://127.0.0.1:{port}"
        _wait(f"{cube_url}/readyz", seconds=120, what="Cube", log=log)

        monkeypatch.setattr(models.cluster, "query_urls", lambda _session, _fallback: [cube_url])

        scheduler = SchedulerApp.__new__(SchedulerApp)
        scheduler.settings = settings.model_copy(
            update={"cube_snapshot_database_url": database_url, "cube_snapshot_reader": ""}
        )
        scheduler.session_factory = env.factory
        scheduler.scheduler = SimpleNamespace(get_job=lambda *_a: None)
        source = "refresh_live_" + uuid4().hex[:10]
        state = SimpleNamespace(env=env, scheduler=scheduler, source=source, settings=settings)
        yield state
    finally:
        if process is not None:
            process.terminate()
            process.wait(timeout=30)
        else:
            subprocess.run([*docker, "rm", "-f", name], check=False, capture_output=True)
        if os.environ.get("KEEP_CUBE_LOG"):
            print(log.read_text()[-5000:] if log.exists() else "")
        shutil.rmtree(workdir, ignore_errors=True)
        server.should_exit = True
        _cleanup(env, locals().get("source"))


def _cleanup(env: Env, source: str | None) -> None:

    sales, _ = codes(env)
    internal = internal_asset_id(sales, "orders")
    sources = [s for s in (source, internal) if s]
    engine = create_engine(get_settings().database_url)
    try:
        with env.factory.begin() as session:
            published = session.scalars(
                select(CubeSnapshotPublication).where(
                    CubeSnapshotPublication.source_id.in_(sources)
                )
            ).all()
            for row in published:
                drop_snapshot(engine, row.source_id, row.version_id)
            session.execute(
                delete(CubeSnapshotPublication).where(
                    CubeSnapshotPublication.source_id.in_(sources)
                )
            )
            session.info["tenant_id"] = "default"
            if source:
                session.execute(
                    delete(VersionReference).where(VersionReference.source_id == source)
                )
                session.execute(delete(DataVersion).where(DataVersion.source_id == source))
                session.execute(delete(TableAsset).where(TableAsset.id == source))
    finally:
        engine.dispose()


def _write_source(live: SimpleNamespace, version: str, amount: str) -> None:

    settings = live.settings
    layout = VersionLayout(settings.data_root, live.source, version)
    layout.ensure_directory()
    pq.write_table(
        pa.table(
            {
                "id": pa.array([1], pa.int64()),
                "name": ["a"],
                "amount": pa.array([Decimal(amount)], pa.decimal128(18, 2)),
            }
        ),
        layout.table_path(live.source),
    )
    with live.env.factory.begin() as session:
        session.info["tenant_id"] = "default"
        versioning.begin_version(session, source_id=live.source, layout=layout)
        versioning.publish_version(
            session, source_id=live.source, version_id=version, row_counts={live.source: 1}
        )


def _dataset(live: SimpleNamespace) -> dict:
    sales, _ = codes(live.env)
    return {
        "id": sales,
        "name": "刷新直达模型",
        "tables": [
            {
                "id": "orders",
                "name": "订单",
                "source": {
                    "kind": "sql",
                    "sql": "select id, name, amount from src",
                    "inputs": [{"alias": "src", "table_asset_id": live.source}],
                },
                "grain": ["id"],
                "storage_mode": "materialized",
                "columns": [
                    {"column": "id", "type": "integer", "nullable": False},
                    {"column": "name", "type": "string"},
                    {"column": "amount", "type": "decimal", "precision": 18, "scale": 2},
                ],
            }
        ],
    }


def _model(live: SimpleNamespace) -> dict:
    sales, finance = codes(live.env)
    return {
        "id": finance,
        "name": "刷新直达模型",
        "native": {
            "cubes": [
                {
                    "name": "orders",
                    "dimensions": [
                        {"name": "id", "sql": '"id"', "type": "number", "primary_key": True},
                        {"name": "name", "sql": '"name"', "type": "string"},
                    ],
                    "measures": [{"name": "total", "type": "sum", "sql": '"amount"'}],
                }
            ],
            "views": [
                {
                    "name": "revenue",
                    "cubes": [{"join_path": "orders", "includes": ["total", "name"]}],
                }
            ],
        },
        "bindings": {
            "orders": {"collection_id": sales, "definition_revision": 1, "table_id": "orders"}
        },
    }


def _tick(live: SimpleNamespace) -> None:

    env, scheduler = live.env, live.scheduler
    while True:
        with env.factory() as session:
            job = collection_jobs.claim_next_build(session)
            if job is None:
                session.commit()
                break
            job_id, reachable = job.id, reachable_for_job(session, job)
            session.commit()
        collection_builds.run_build(
            job_id,
            env.factory,
            data_root=live.settings.data_root,
            reachable_space_ids=reachable,
            bind_execution=bind_runtime,
        )
    scheduler.publish_cube_snapshots()
    follow = getattr(scheduler, "follow_collection_refreshes", None)
    if follow is not None:
        follow()


def _deploy(live: SimpleNamespace) -> None:
    env = live.env
    deployment_id = request(env)
    for _ in range(40):
        if deploy.advance(env.factory, live.settings, deployment_id):
            break
        _tick(live)
    with env.factory() as session:
        row = session.get(CodeDeployment, deployment_id)
        assert row.status == "succeeded", row.error


def _total(live: SimpleNamespace, *, release_id: str | None = None) -> Decimal:

    env = live.env
    _, finance = codes(env)
    body: dict = {"model_id": finance, "view": "revenue", "query": {"measures": ["revenue.total"]}}
    if release_id is not None:
        body["release_id"] = release_id
    response = env.client.post("/api/v1/query", headers=env.auth("owner"), json=body)
    assert response.status_code == 200, response.text
    rows = response.json()["data"]
    assert len(rows) == 1, rows
    return Decimal(str(rows[0]["revenue.total"]))


def test_dataset_refresh_reaches_published_model(live: SimpleNamespace) -> None:
    env = live.env
    sales, finance = codes(env)
    with env.factory.begin() as session:
        session.info["tenant_id"] = "default"
        repository.save_dataset(
            session,
            DatasetSpec(
                id=live.source,
                name="刷新来源",
                primary_key=["id"],
                columns=[
                    {"column": "id", "type": "integer", "nullable": False},
                    {"column": "name", "type": "string"},
                    {"column": "amount", "type": "decimal", "precision": 18, "scale": 2},
                ],
            ),
        )
    _write_source(live, "v20261122T010000000", "10.00")
    ship(env, [("dataset", sales, _dataset(live), {}), ("model", finance, _model(live), {})])
    _deploy(live)
    assert _total(live) == Decimal("10")
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        release_id = session.get(SemanticModel, finance).published_release_id
    assert _total(live, release_id=release_id) == Decimal("10")

    _write_source(live, "v20261122T020000000", "99.00")
    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        job = collection_jobs.enqueue_refresh(
            session, collection_id=sales, actor_id="owner", trigger="schedule", tables=None
        )
        job_id = job.id
    for _ in range(6):
        _tick(live)
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        job = session.get(CollectionJob, job_id)
        snapshot = session.get(CollectionSnapshot, job.snapshot_id)
        model = session.get(SemanticModel, finance)
        print("refresh job:", job.status, job.error, "snapshot:", snapshot.number, snapshot.status)
        print("follow:", job.follow, "model set:", model.current_snapshot_set_id)
        assert job.status == "success", job.error
        assert snapshot.status == "ready"
    assert _total(live) == Decimal("99")

    assert _total(live, release_id=release_id) == Decimal("99")

    assert job.follow["stage"] == "done", job.follow
    assert [(m["model_id"], m["status"], m["from_version"], m["to_version"])
            for m in job.follow["models"]] == [(finance, "advanced", 1, 2)]  # fmt: skip


def test_scheduled_run_reaches_published_model(live: SimpleNamespace) -> None:

    from datetime import datetime, timedelta, timezone

    from db.task_models import TaskRun, TaskRunNode
    from modules.tasks import executor, firing, schedules

    env = live.env
    sales, finance = codes(env)
    with env.factory.begin() as session:
        session.info["tenant_id"] = "default"
        repository.save_dataset(
            session,
            DatasetSpec(
                id=live.source,
                name="刷新来源",
                primary_key=["id"],
                columns=[
                    {"column": "id", "type": "integer", "nullable": False},
                    {"column": "name", "type": "string"},
                    {"column": "amount", "type": "decimal", "precision": 18, "scale": 2},
                ],
            ),
        )
    _write_source(live, "v20261123T010000000", "10.00")
    ship(env, [("dataset", sales, _dataset(live), {}), ("model", finance, _model(live), {})])
    _deploy(live)
    assert _total(live) == Decimal("10")

    saved = env.client.put(
        f"/api/v1/dataset-collections/{sales}/schedule",
        headers=env.auth("owner"),
        json={"cron": "0 3 * * *", "tables": []},
    )
    assert saved.status_code == 200, saved.text
    _write_source(live, "v20261123T020000000", "42.00")
    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        row = schedules.find(session, "dataset", sales)
        row.next_fire_at = datetime.now(timezone.utc) - timedelta(seconds=5)
        schedule_id = row.id
    with env.factory() as session:
        fired = firing.fire_due(session, datetime.now(timezone.utc))
        session.commit()
    (run_id,) = [f.run_id for f in fired if f.schedule_id == schedule_id]
    for _ in range(12):
        executor.advance(env.factory, live.settings, only={run_id})
        _tick(live)
        with env.factory() as session:
            session.info["tenant_id"] = env.tenant
            if session.get(TaskRun, run_id).status not in ("queued", "running"):
                break
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        run = session.get(TaskRun, run_id)
        nodes = {
            n.kind: n
            for n in session.scalars(select(TaskRunNode).where(TaskRunNode.run_id == run_id))
        }
        print("run:", run.status, run.reason, {k: (n.status, n.error) for k, n in nodes.items()})
        assert run.status == "succeeded", run.reason
        assert [(m["model_id"], m["status"]) for m in nodes["models"].detail["models"]] == [
            (finance, "advanced")
        ]
        release_id = session.get(SemanticModel, finance).published_release_id
    assert _total(live) == Decimal("42")
    assert _total(live, release_id=release_id) == Decimal("42")
