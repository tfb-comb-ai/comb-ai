from __future__ import annotations

import uuid
from collections.abc import Callable, Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select, update

from tests.test_api import (
    _auth,
    _collection_draft,
    admin_token,  # noqa: F401
    api_env,  # noqa: F401
    client,  # noqa: F401
    viewer_token,  # noqa: F401
)

pytestmark = pytest.mark.integration


@pytest.fixture
def make_space(api_env: dict[str, Any]) -> Iterator[Callable[[str], str]]:  # noqa: F811

    from db.space_models import Space

    created: list[str] = []

    def make(owner: str) -> str:
        space_id = f"space_{uuid.uuid4().hex[:8]}"
        with api_env["factory"]() as s:
            s.add(
                Space(id=space_id, tenant_id="default", name=space_id, kind="team", owner_id=owner)
            )
            s.commit()
        created.append(space_id)
        return space_id

    yield make
    with api_env["factory"]() as s:
        s.execute(delete(Space).where(Space.id.in_(created)))
        s.commit()


@pytest.fixture
def foreign_space(make_space: Callable[[str], str]) -> str:

    return make_space("someone_else")


def _error(response: Any) -> tuple[str, str]:
    body = response.json()["error"]
    return body["code"], body["message"]


def _listed(http: TestClient, headers: dict[str, str], kind: str, job_id: str) -> bool:
    page = http.get("/api/v1/jobs", params={"kind": kind}, headers=headers).json()
    return job_id in {j["id"] for j in page["items"]}


def _active_count(http: TestClient, headers: dict[str, str]) -> int:
    return http.get("/api/v1/jobs", headers=headers).json()["active_count"]


def _assert_hidden_then_visible(
    http: TestClient,
    headers: dict[str, str],
    kind: str,
    job_id: str,
    code: str,
    status_of: Any,
    expose: Any,
) -> None:
    assert not _listed(http, headers, kind, job_id), "够不着的空间里的作业不该列出来"
    hidden_count = _active_count(http, headers)
    refused = http.post(f"/api/v1/jobs/{kind}/{job_id}/cancel", headers=headers)
    assert refused.status_code == 404, refused.text
    assert refused.json()["error"]["code"] == code
    assert status_of() == "queued", "被拒的取消不能真的把它停了"
    missing = http.post(f"/api/v1/jobs/{kind}/{uuid.uuid4()}/cancel", headers=headers)
    assert missing.status_code == 404, missing.text
    assert _error(missing) == _error(refused), "查不到和够不着要是同一句话，不然能拿来探测"

    expose()
    assert _listed(http, headers, kind, job_id), "挪出空间后要看得见"
    assert _active_count(http, headers) == hidden_count + 1, "计数和列表是同一个口径"
    stopped = http.post(f"/api/v1/jobs/{kind}/{job_id}/cancel", headers=headers)
    assert stopped.status_code == 200, stopped.text
    assert status_of() == "cancelled"


def _assert_admin_sees(
    http: TestClient, headers: dict[str, str], kind: str, job_id: str, status_of: Any
) -> None:

    assert _listed(http, headers, kind, job_id), "管理员能看全部空间的作业"
    stopped = http.post(f"/api/v1/jobs/{kind}/{job_id}/cancel", headers=headers)
    assert stopped.status_code == 200, stopped.text
    assert status_of() == "cancelled"


def test_dataset_build_in_unreachable_space(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    admin_token: str,  # noqa: F811
    foreign_space: str,
) -> None:
    from db.models import CollectionJob, DatasetCollection

    factory = api_env["factory"]
    headers = _auth(admin_token)
    cid = f"ds_scope_{uuid.uuid4().hex[:8]}"
    job_id = str(uuid.uuid4())
    draft = {**_collection_draft(cid, []), "space_id": foreign_space}
    try:
        with factory() as s:
            s.add(
                DatasetCollection(
                    id=cid,
                    tenant_id="default",
                    draft=draft,
                    draft_revision=1,
                    space_id=foreign_space,
                )
            )
            s.flush()
            s.add(
                CollectionJob(
                    id=job_id,
                    tenant_id="default",
                    collection_id=cid,
                    kind="refresh",
                    status="queued",
                    actor_id="tester",
                )
            )
            s.commit()

        def status_of() -> str:
            with factory() as s:
                return s.get(CollectionJob, job_id).status

        _assert_admin_sees(client, headers, "dataset", job_id, status_of)
    finally:
        with factory() as s:
            s.execute(delete(CollectionJob).where(CollectionJob.collection_id == cid))
            s.execute(delete(DatasetCollection).where(DatasetCollection.id == cid))
            s.commit()


def test_workflow_run_in_unreachable_space(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    admin_token: str,  # noqa: F811
    foreign_space: str,
) -> None:
    from db.models import Workflow, WorkflowRun

    factory = api_env["factory"]
    headers = _auth(admin_token)
    wid = f"wf_scope_{uuid.uuid4().hex[:8]}"
    run_id = str(uuid.uuid4())
    try:
        with factory() as s:
            s.add(Workflow(id=wid, tenant_id="default", name="别人的流程", space_id=foreign_space))
            s.flush()
            s.add(
                WorkflowRun(
                    id=run_id,
                    workflow_id=wid,
                    tenant_id="default",
                    status="queued",
                    actor_id="tester",
                )
            )
            s.commit()

        def status_of() -> str:
            with factory() as s:
                return s.get(WorkflowRun, run_id).status

        _assert_admin_sees(client, headers, "workflow", run_id, status_of)
    finally:
        with factory() as s:
            s.execute(delete(WorkflowRun).where(WorkflowRun.id == run_id))
            s.execute(delete(Workflow).where(Workflow.id == wid))
            s.commit()


@pytest.mark.parametrize("via", ["space", "tenant"])
def test_landing_into_unreachable_space(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    admin_token: str,  # noqa: F811
    foreign_space: str,
    via: str,
) -> None:

    from contracts.dataset import DatasetSpec
    from db.models import LandingJob, TableAsset
    from modules.data_platform import repository

    factory = api_env["factory"]
    headers = _auth(admin_token)
    asset_id = f"src_scope_{uuid.uuid4().hex[:8]}"
    job_id = str(uuid.uuid4())
    try:
        with factory() as s:
            repository.save_dataset(
                s,
                DatasetSpec(
                    id=asset_id,
                    name="别人的表",
                    table=f"t_{asset_id}",
                    primary_key=["id"],
                    columns=[{"column": "id", "type": "string", "nullable": False}],
                ),
            )
            s.add(LandingJob(id=job_id, dataset_id=asset_id, status="queued", actor_id="tester"))
            s.commit()
        table = TableAsset.__table__
        hidden = {"space_id": foreign_space} if via == "space" else {"tenant_id": "other_tenant"}
        shown = {"space_id": None} if via == "space" else {"tenant_id": "default"}
        with factory() as s:
            s.execute(table.update().where(table.c.id == asset_id).values(**hidden))
            s.commit()

        def status_of() -> str:
            with factory() as s:
                return s.get(LandingJob, job_id).status

        def expose() -> None:
            with factory() as s:
                s.execute(table.update().where(table.c.id == asset_id).values(**shown))
                s.commit()

        if via == "space":
            _assert_admin_sees(client, headers, "landing", job_id, status_of)
        else:
            _assert_hidden_then_visible(
                client, headers, "landing", job_id, "DATASET_NOT_FOUND", status_of, expose
            )
    finally:
        with factory() as s:
            s.execute(delete(LandingJob).where(LandingJob.id == job_id))
            s.execute(TableAsset.__table__.delete().where(TableAsset.__table__.c.id == asset_id))
            s.commit()


def test_export_of_another_tenant(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    admin_token: str,  # noqa: F811
) -> None:

    from db.models import ExportJobRecord

    factory = api_env["factory"]
    headers = _auth(admin_token)
    job_id = f"exp_scope_{uuid.uuid4().hex[:8]}"
    try:
        with factory() as s:
            s.add(
                ExportJobRecord(
                    id=job_id,
                    query={},
                    format="csv",
                    status="pending",
                    tenant_id="other_tenant",
                    requested_by="tester",
                )
            )
            s.commit()

        own = client.get(f"/api/v1/query/export/{job_id}", headers=headers)
        assert own.status_code == 404 and own.json()["error"]["code"] == "EXPORT_JOB_NOT_FOUND"

        def status_of() -> str:
            with factory() as s:
                status = s.get(ExportJobRecord, job_id).status
            return "queued" if status == "pending" else status

        def expose() -> None:
            with factory() as s:
                s.get(ExportJobRecord, job_id).tenant_id = "default"
                s.commit()

        _assert_hidden_then_visible(
            client, headers, "export", job_id, "EXPORT_JOB_NOT_FOUND", status_of, expose
        )
    finally:
        with factory() as s:
            s.execute(delete(ExportJobRecord).where(ExportJobRecord.id == job_id))
            s.commit()


def test_admin_cannot_read_someone_elses_query_export(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    admin_token: str,  # noqa: F811
) -> None:

    from db.models import ExportJobRecord

    factory = api_env["factory"]
    job_id = f"exp_owner_{uuid.uuid4().hex[:8]}"
    try:
        with factory() as s:
            s.add(
                ExportJobRecord(
                    id=job_id,
                    query={},
                    format="csv",
                    status="done",
                    tenant_id="default",
                    actor_type="user",
                    requested_by="somebody_else",
                )
            )
            s.commit()
        for path in (f"/api/v1/query/export/{job_id}", f"/api/v1/query/export/{job_id}/download"):
            r = client.get(path, headers=_auth(admin_token))
            assert r.status_code == 404, (path, r.text)
            assert r.json()["error"]["code"] == "EXPORT_JOB_NOT_FOUND"
    finally:
        with factory() as s:
            s.execute(delete(ExportJobRecord).where(ExportJobRecord.id == job_id))
            s.commit()


def test_owner_loses_sight_of_own_job_when_space_becomes_unreachable(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    viewer_token: str,  # noqa: F811
    make_space: Callable[[str], str],
    foreign_space: str,
) -> None:

    from db.models import Workflow, WorkflowRun

    factory = api_env["factory"]
    headers = _auth(viewer_token)
    wid = f"wf_owner_{uuid.uuid4().hex[:8]}"
    run_id = str(uuid.uuid4())
    try:
        with factory() as s:
            s.add(
                Workflow(
                    id=wid, tenant_id="default", name="我的流程", space_id=make_space("viewer")
                )
            )
            s.flush()
            s.add(
                WorkflowRun(
                    id=run_id,
                    workflow_id=wid,
                    tenant_id="default",
                    status="queued",
                    actor_id="viewer",
                )
            )
            s.commit()

        assert _listed(client, headers, "workflow", run_id), "自己空间里自己的任务要看得见"
        visible_count = _active_count(client, headers)

        with factory() as s:
            s.get(Workflow, wid).space_id = foreign_space
            s.commit()
        assert not _listed(client, headers, "workflow", run_id)
        assert _active_count(client, headers) == visible_count - 1
        refused = client.post(f"/api/v1/jobs/workflow/{run_id}/cancel", headers=headers)
        assert refused.status_code == 404, refused.text
        assert refused.json()["error"]["code"] == "SOURCE_NOT_FOUND"
        with factory() as s:
            assert s.get(WorkflowRun, run_id).status == "queued"
    finally:
        with factory() as s:
            s.execute(delete(WorkflowRun).where(WorkflowRun.id == run_id))
            s.execute(delete(Workflow).where(Workflow.id == wid))
            s.commit()


@pytest.mark.parametrize("route", ["/api/v1/ingest/jobs/{}", "/api/v1/uploads/{}"])
@pytest.mark.parametrize("via", ["space", "tenant"])
def test_landing_status_routes_follow_target_asset(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    admin_token: str,  # noqa: F811
    make_space: Callable[[str], str],
    foreign_space: str,
    route: str,
    via: str,
) -> None:

    from contracts.dataset import DatasetSpec
    from db.models import LandingJob, TableAsset
    from modules.data_platform import repository

    factory = api_env["factory"]
    headers = _auth(admin_token)
    asset_id = f"src_status_{uuid.uuid4().hex[:8]}"
    job_id = str(uuid.uuid4())
    table = TableAsset.__table__
    try:
        with factory() as s:
            repository.save_dataset(
                s,
                DatasetSpec(
                    id=asset_id,
                    name="别人的表",
                    table=f"t_{asset_id}",
                    primary_key=["id"],
                    columns=[{"column": "id", "type": "string", "nullable": False}],
                ),
            )
            s.add(
                LandingJob(
                    id=job_id,
                    dataset_id=asset_id,
                    status="failed",
                    actor_id="someone_else",
                    error="上游原文：别人的错误",
                )
            )
            s.commit()
        hidden = {"space_id": foreign_space} if via == "space" else {"tenant_id": "other_tenant"}
        with factory() as s:
            s.execute(table.update().where(table.c.id == asset_id).values(**hidden))
            s.commit()

        if via == "space":
            seen = client.get(route.format(job_id), headers=headers)
            assert seen.status_code == 200, seen.text
        else:
            refused = client.get(route.format(job_id), headers=headers)
            assert refused.status_code == 404, refused.text
            assert "别人的错误" not in refused.text
            missing = client.get(route.format(uuid.uuid4()), headers=headers)
            assert _error(missing) == _error(refused), "查不到和够不着要是同一句话"

        shown = {"space_id": make_space("tester")} if via == "space" else {"tenant_id": "default"}
        with factory() as s:
            s.execute(table.update().where(table.c.id == asset_id).values(**shown))
            s.commit()
        ok = client.get(route.format(job_id), headers=headers)
        assert ok.status_code == 200, ok.text
        assert ok.json()["error"] == "上游原文：别人的错误"
    finally:
        with factory() as s:
            s.execute(delete(LandingJob).where(LandingJob.id == job_id))
            s.execute(table.delete().where(table.c.id == asset_id))
            s.commit()


def _flip_before(
    monkeypatch: pytest.MonkeyPatch, module: Any, factory: Any, table: Any, job_id: str
) -> None:

    real = module.request_cancel

    def claimed_meanwhile(session: Any, ident: str) -> Any:
        with factory() as other:
            other.execute(update(table).where(table.c.id == job_id).values(status="running"))
            other.commit()
        return real(session, ident)

    monkeypatch.setattr(module, "request_cancel", claimed_meanwhile)


@pytest.mark.parametrize(
    "route", ["/api/v1/jobs/dataset/{}/cancel", "/api/v1/dataset-collections/jobs/{}/cancel"]
)
def test_cancel_does_not_overwrite_a_build_claimed_meanwhile(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    admin_token: str,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
    route: str,
) -> None:

    from db.models import CollectionJob, DatasetCollection, DataVersion
    from db.version_references import VersionReference
    from modules.data_platform import collection_jobs

    factory = api_env["factory"]
    cid = f"ds_race_{uuid.uuid4().hex[:8]}"
    job_id = str(uuid.uuid4())
    with factory() as s:
        version_id = s.scalar(
            select(DataVersion.version_id).where(
                DataVersion.source_id == api_env["source_id"], DataVersion.is_current.is_(True)
            )
        )
    try:
        with factory() as s:
            s.add(
                DatasetCollection(
                    id=cid,
                    tenant_id="default",
                    draft=_collection_draft(cid, []),
                    draft_revision=1,
                )
            )
            s.flush()
            s.add(
                CollectionJob(
                    id=job_id,
                    tenant_id="default",
                    collection_id=cid,
                    kind="refresh",
                    status="queued",
                    actor_id="tester",
                )
            )
            s.add(
                VersionReference(
                    source_id=api_env["source_id"],
                    version_id=version_id,
                    kind="collection_job",
                    owner_id=job_id,
                )
            )
            s.commit()
        _flip_before(monkeypatch, collection_jobs, factory, CollectionJob.__table__, job_id)

        resp = client.post(route.format(job_id), headers=_auth(admin_token))
        assert resp.status_code == 200, resp.text
        with factory() as s:
            job = s.get(CollectionJob, job_id)
            assert (job.status, job.cancel_requested) == ("running", True), "跑着的只能立旗"
            assert job.finished_at is None
            held = s.scalar(
                select(VersionReference.owner_id).where(VersionReference.owner_id == job_id)
            )
            assert held == job_id, "构建还在跑，它的输入版本锁不能放"
    finally:
        with factory() as s:
            s.execute(delete(VersionReference).where(VersionReference.owner_id == job_id))
            s.execute(delete(CollectionJob).where(CollectionJob.id == job_id))
            s.execute(delete(DatasetCollection).where(DatasetCollection.id == cid))
            s.commit()


def test_cancel_does_not_overwrite_a_run_claimed_meanwhile(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    admin_token: str,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from db.models import WorkflowRun
    from modules.flow import repository as flow_repository

    factory = api_env["factory"]
    run_id = str(uuid.uuid4())
    try:
        with factory() as s:
            s.add(
                WorkflowRun(
                    id=run_id,
                    workflow_id="(未保存)",
                    tenant_id="default",
                    status="queued",
                    actor_id="tester",
                )
            )
            s.commit()
        _flip_before(monkeypatch, flow_repository, factory, WorkflowRun.__table__, run_id)

        resp = client.post(f"/api/v1/jobs/workflow/{run_id}/cancel", headers=_auth(admin_token))
        assert resp.status_code == 200, resp.text
        assert resp.json()["status"] == "running"
        with factory() as s:
            run = s.get(WorkflowRun, run_id)
            assert (run.status, run.cancel_requested, run.finished_at) == ("running", True, None)
    finally:
        with factory() as s:
            s.execute(delete(WorkflowRun).where(WorkflowRun.id == run_id))
            s.commit()


def test_cancel_does_not_overwrite_an_export_claimed_meanwhile(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    admin_token: str,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from db.models import ExportJobRecord
    from modules.cube_gateway import export

    factory = api_env["factory"]
    job_id = f"exp_race_{uuid.uuid4().hex[:8]}"
    try:
        with factory() as s:
            s.add(
                ExportJobRecord(
                    id=job_id, query={}, format="csv", status="pending", requested_by="tester"
                )
            )
            s.commit()
        _flip_before(monkeypatch, export, factory, ExportJobRecord.__table__, job_id)

        resp = client.post(f"/api/v1/jobs/export/{job_id}/cancel", headers=_auth(admin_token))
        assert resp.status_code == 200, resp.text
        assert resp.json()["status"] == "running"
        with factory() as s:
            record = s.get(ExportJobRecord, job_id)
            assert (record.status, record.cancel_requested) == ("running", True)
            assert record.finished_at is None
    finally:
        with factory() as s:
            s.execute(delete(ExportJobRecord).where(ExportJobRecord.id == job_id))
            s.commit()


def test_my_running_previews_are_listed_but_not_kept_in_history(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    admin_token: str,  # noqa: F811
    make_space: Callable[[str], str],
) -> None:

    from db.models import CollectionJob

    factory = api_env["factory"]
    headers = _auth(admin_token)
    mine, foreign = make_space("tester"), make_space("someone_else")
    cid = f"ds_new_{uuid.uuid4().hex[:8]}"
    definition = {
        **_collection_draft(cid, []),
        "name": "新数据集",
        "space_id": mine,
        "tables": [{"id": "t1", "name": "订单宽表", "source": {"kind": "sql", "sql": "select 1"}}],
    }
    ids = {name: str(uuid.uuid4()) for name in ("mine", "foreign", "other")}
    rows = {
        "mine": ("tester", mine),
        "foreign": ("tester", foreign),
        "other": ("someone_else", mine),
    }
    try:
        with factory() as s:
            for name, (actor, space) in rows.items():
                s.add(
                    CollectionJob(
                        id=ids[name],
                        tenant_id="default",
                        collection_id=cid,
                        kind="preview",
                        table_id="t1",
                        definition={**definition, "space_id": space},
                        status="queued",
                        actor_id=actor,
                    )
                )
            s.commit()
        page = client.get("/api/v1/jobs", headers=headers).json()
        listed = {j["id"]: j for j in page["items"]}
        assert ids["mine"] in listed
        assert listed[ids["mine"]]["title"] == "新数据集 · 预览「订单宽表」"
        assert listed[ids["mine"]]["kind"] == "dataset"

        assert ids["foreign"] in listed and ids["other"] not in listed
        before = page["active_count"]

        with factory() as s:
            s.get(CollectionJob, ids["mine"]).status = "success"
            s.commit()
        assert _active_count(client, headers) == before - 1
        done = client.get("/api/v1/jobs", params={"bucket": "done"}, headers=headers).json()
        assert ids["mine"] not in {j["id"] for j in done["items"]}
    finally:
        with factory() as s:
            s.execute(delete(CollectionJob).where(CollectionJob.collection_id == cid))
            s.commit()
