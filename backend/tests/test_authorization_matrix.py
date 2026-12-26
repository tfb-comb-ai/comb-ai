from __future__ import annotations

import io
import json
import uuid
from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import sessionmaker

from apps.api.deps import get_session
from apps.api.main import create_app
from contracts.dataset import DatasetSpec
from core.settings import get_settings
from db.models import LandingJob
from modules.data_platform import repository
from modules.governance.tokens import issue_token

pytestmark = pytest.mark.integration


class World:
    def __init__(self, client: TestClient, engine: Engine, tag: str) -> None:
        self.client = client
        self.engine = engine
        self.tag = tag
        self.who: dict[str, str] = {}
        self.space: dict[str, str] = {}
        self.key = f"qakey{tag}"
        self.cred_id = ""

    def hdr(self, who: str) -> dict[str, str]:
        return {"Authorization": f"Bearer {self.who[who]}"}

    def flow(self, who: str, wid: str, *, space_id: str | None, secret: str | None = None) -> None:

        from contracts.flow import FlowSpec
        from modules.flow import repository as flows

        headers = {"K": f"{{{{secret.{secret}}}}}"} if secret else {}
        spec = FlowSpec.model_validate(
            {
                "nodes": [
                    {"id": "start", "kind": "start", "label": "开始", "config": {}},
                    {
                        "id": "h",
                        "kind": "http",
                        "label": "取数",
                        "config": {"url": "https://api.example.com/x", "headers": headers},
                    },
                    {"id": "end", "kind": "end", "label": "结束", "config": {}},
                ],
                "edges": [
                    {"source": "start", "target": "h"},
                    {"source": "h", "target": "end"},
                ],
            }
        )
        actor = f"qa_{who}_{self.tag}"
        with sessionmaker(self.engine).begin() as session:
            workflow = flows.save_workflow(
                session, workflow_id=wid, name=f"交叉验证{wid}", space_id=space_id
            )
            workflow.code_managed = True
            flows.save_draft(session, wid, spec, actor_id=actor)
            flows.publish(session, wid, actor_id=actor, note="部署")

    def dataset(self, did: str, *, space_id: str | None = None, uploaded: bool = False) -> None:

        with sessionmaker(self.engine).begin() as session:
            repository.save_dataset(
                session,
                DatasetSpec(
                    id=did,
                    name=f"交叉验证{did}",
                    primary_key=["id"],
                    columns=[{"column": "id", "type": "string", "nullable": False}],
                    space_id=space_id,
                ),
            )
            if uploaded:
                session.add(LandingJob(dataset_id=did, source="upload", mode="full", request={}))

    def upload(self, who: str, did: str, *, existing: bool) -> Any:

        payload = json.dumps(
            {
                "dataset_id": did,
                "name": "x",
                "table": did,
                "sheet": "CSV",
                "primary_key": ["id"],
                "columns": [{"column": "id", "type": "string", "nullable": False}],
                "mode": "full",
                "existing": existing,
            }
        )
        files = {"file": ("t.csv", io.BytesIO(b"id\n1\n"), "text/csv")}
        return self.client.post(
            "/api/v1/uploads", data={"payload": payload}, files=files, headers=self.hdr(who)
        )


@pytest.fixture(scope="module")
def world() -> Iterator[World]:
    get_settings.cache_clear()
    engine = create_engine(get_settings().database_url)
    with engine.connect() as conn:
        if conn.execute(text("SELECT to_regclass('credential_grant')")).scalar() is None:
            pytest.skip("库还没迁移到 0044（make db-up && make migrate）")
    app = create_app()
    factory_engine = engine

    def session_dependency():
        from sqlalchemy.orm import sessionmaker

        factory = sessionmaker(bind=factory_engine, expire_on_commit=False)
        with factory.begin() as session:
            yield session

    app.dependency_overrides[get_session] = session_dependency
    tag = uuid.uuid4().hex[:8]
    with TestClient(app) as client:
        w = World(client, engine, tag)
        for name, role, scopes in (
            ("admin", "admin", ("spaces.create",)),
            ("ann", "admin", ()),
            ("bob", "admin", ("spaces.create",)),
            ("eve", "viewer", ()),
        ):
            w.who[name] = issue_token(
                actor_type="user",
                actor_id=f"qa_{name}_{tag}",
                role=role,
                tenant_id="default",
                display_name=name,
                scopes=scopes,
            )

            assert client.get("/api/v1/spaces", headers=w.hdr(name)).status_code == 200

        for owner, label in (("admin", "甲组"), ("bob", "乙组")):
            created = client.post(
                "/api/v1/spaces",
                json={"name": f"{label}{tag}", "kind": "team"},
                headers=w.hdr(owner),
            )
            assert created.status_code == 201, created.text
            w.space[label] = created.json()["id"]

        added = client.put(
            f"/api/v1/spaces/{w.space['甲组']}/members/qa_ann_{tag}",
            json={"actions": []},
            headers=w.hdr("admin"),
        )
        assert added.status_code == 200, added.text
        created_credential = client.post(
            "/api/v1/credentials",
            json={"code": w.key, "secret": "qa-secret-value", "description": "交叉验证"},
            headers=w.hdr("admin"),
        )
        assert created_credential.status_code == 201, created_credential.text
        w.cred_id = created_credential.json()["id"]
        yield w

    with engine.begin() as conn:
        conn.execute(text("DELETE FROM workflow_run WHERE workflow_id LIKE :p"), {"p": f"wf{tag}%"})
        conn.execute(text("DELETE FROM workflow WHERE id LIKE :p"), {"p": f"wf{tag}%"})
        conn.execute(text("DELETE FROM flow_credential WHERE code = :n"), {"n": w.key})

        conn.execute(text("DELETE FROM landing_job WHERE dataset_id LIKE :p"), {"p": f"ds{tag}%"})
        conn.execute(text("DELETE FROM table_asset WHERE id LIKE :p"), {"p": f"ds{tag}%"})
        conn.execute(text("DELETE FROM workspace WHERE name LIKE :p"), {"p": f"%{tag}"})
        conn.execute(
            text("DELETE FROM workspace_person WHERE user_id LIKE :p"), {"p": f"qa_%{tag}"}
        )
        conn.execute(text("DELETE FROM audit_log WHERE actor_id LIKE :p"), {"p": f"qa_%{tag}"})
    engine.dispose()


def test_a_viewer_sees_no_credentials_at_all(world: World) -> None:

    listed = world.client.get("/api/v1/credentials", headers=world.hdr("eve"))
    assert listed.status_code == 200 and listed.json() == []
    assert (
        world.client.put(
            f"/api/v1/credentials/{world.cred_id}/spaces/{world.space['甲组']}",
            json={},
            headers=world.hdr("eve"),
        ).status_code
        == 403
    )


def test_another_space_cannot_borrow_the_same_credential(world: World) -> None:

    from contracts.errors import ForbiddenError
    from modules.data_platform import credentials

    client, key = world.client, world.key
    client.put(
        f"/api/v1/credentials/{world.cred_id}/spaces/{world.space['甲组']}",
        json={},
        headers=world.hdr("admin"),
    )
    with sessionmaker(world.engine).begin() as session, pytest.raises(ForbiddenError) as denied:
        credentials.resolve(session, [key], space_id=world.space["乙组"])
    assert key in str(denied.value)


def test_members_see_the_name_but_never_the_value(world: World) -> None:

    world.client.put(
        f"/api/v1/credentials/{world.cred_id}/spaces/{world.space['甲组']}",
        json={},
        headers=world.hdr("admin"),
    )
    listed = world.client.get(
        f"/api/v1/spaces/{world.space['甲组']}/credentials", headers=world.hdr("ann")
    )
    assert listed.status_code == 200
    assert [row["code"] for row in listed.json()] == [world.key]
    assert "qa-secret-value" not in listed.text

    assert (
        world.client.get(
            f"/api/v1/spaces/{world.space['甲组']}/credentials", headers=world.hdr("eve")
        ).status_code
        == 404
    )


def test_an_admin_removed_from_the_space_keeps_the_queued_run(world: World) -> None:

    from apps.scheduler.main import SchedulerApp
    from modules.flow import runner

    client, tag = world.client, world.tag
    jia = world.space["甲组"]
    client.put(
        f"/api/v1/credentials/{world.cred_id}/spaces/{jia}", json={}, headers=world.hdr("admin")
    )
    wid = f"wf{tag}_queued"
    world.flow("ann", wid, space_id=jia, secret=world.key)
    queued = client.post(
        f"/api/v1/flows/{wid}/run", json={"draft": False, "params": {}}, headers=world.hdr("ann")
    )
    assert queued.status_code == 202, queued.text
    run_id = queued.json()["id"]

    assert (
        client.delete(
            f"/api/v1/spaces/{jia}/members/qa_ann_{tag}", headers=world.hdr("admin")
        ).status_code
        == 204
    )

    app = SchedulerApp()
    fired = []
    runner_execute = runner.execute
    try:
        runner.execute = lambda *a, **k: fired.append(1)  # type: ignore[assignment]
        app._run_one_flow(run_id)
    finally:
        runner.execute = runner_execute  # type: ignore[assignment]
        app._flow_workers.shutdown(wait=False)

    assert fired == [1], "管理员移出空间仍有权限，排着的执行照常跑"


def test_a_space_flow_is_not_visible_or_editable_from_outside(world: World) -> None:

    client, tag = world.client, world.tag
    wid = f"wf{tag}_private"

    world.flow("admin", wid, space_id=world.space["甲组"], secret=world.key)

    assert client.get(f"/api/v1/flows/{wid}/draft", headers=world.hdr("eve")).status_code == 404

    assert (
        client.put(
            f"/api/v1/flows/{wid}/enabled", json={"enabled": False}, headers=world.hdr("eve")
        ).status_code
        == 404
    )
    assert (
        client.post(
            f"/api/v1/flows/{wid}/run", json={"draft": True, "params": {}}, headers=world.hdr("eve")
        ).status_code
        == 404
    )
    assert client.delete(f"/api/v1/flows/{wid}", headers=world.hdr("eve")).status_code == 404

    listed = client.get("/api/v1/flows", headers=world.hdr("eve")).json()
    assert wid not in [row["id"] for row in listed]


def test_run_history_does_not_leak_across_spaces(world: World) -> None:

    client, tag = world.client, world.tag
    jia = world.space["甲组"]
    client.put(
        f"/api/v1/credentials/{world.cred_id}/spaces/{jia}", json={}, headers=world.hdr("admin")
    )
    wid = f"wf{tag}_history"
    world.flow("admin", wid, space_id=jia, secret=world.key)
    queued = client.post(
        f"/api/v1/flows/{wid}/run", json={"draft": True, "params": {}}, headers=world.hdr("admin")
    )
    assert queued.status_code == 202, queued.text
    run_id = queued.json()["id"]

    assert client.get(f"/api/v1/flows/runs/{run_id}", headers=world.hdr("admin")).status_code == 200
    assert client.get(f"/api/v1/flows/runs/{run_id}", headers=world.hdr("eve")).status_code == 404

    assert client.get("/api/v1/flows/runs", headers=world.hdr("eve")).status_code == 403
    listed = client.get("/api/v1/flows/runs", headers=world.hdr("bob")).json()
    assert run_id in [row["id"] for row in listed]


def test_a_space_dataset_is_not_visible_or_editable_from_outside(world: World) -> None:

    client, tag = world.client, world.tag
    did = f"ds{tag}_private"
    world.dataset(did, space_id=world.space["甲组"])

    assert client.get(f"/api/v1/datasets/{did}", headers=world.hdr("eve")).status_code == 404

    assert (
        client.delete(
            f"/api/v1/datasets/{did}",
            params={"recycle": "false", "confirmation": "确认删除"},
            headers=world.hdr("eve"),
        ).status_code
        == 404
    )
    listed = client.get("/api/v1/datasets", headers=world.hdr("eve")).json()
    assert did not in [row["id"] for row in listed]


def test_a_platform_dataset_stays_visible_to_every_admin(world: World) -> None:

    client, tag = world.client, world.tag
    did = f"ds{tag}_platform"
    world.dataset(did)

    assert client.get(f"/api/v1/datasets/{did}", headers=world.hdr("bob")).status_code == 200
    listed = client.get("/api/v1/datasets", headers=world.hdr("bob")).json()
    assert did in [row["id"] for row in listed]


def test_dataset_assets_listing_respects_space_boundary(world: World) -> None:

    client, tag = world.client, world.tag
    did = f"ds{tag}_assets"
    world.dataset(did, space_id=world.space["甲组"])

    assert client.get(f"/api/v1/dataset-assets/{did}", headers=world.hdr("eve")).status_code == 404
    listed = client.get("/api/v1/dataset-assets", headers=world.hdr("eve")).json()
    assert did not in [item["dataset"]["id"] for item in listed["items"]]


def test_a_platform_dataset_stays_visible_in_dataset_assets(world: World) -> None:

    client, tag = world.client, world.tag
    did = f"ds{tag}_platform_assets"
    world.dataset(did)

    assert client.get(f"/api/v1/dataset-assets/{did}", headers=world.hdr("bob")).status_code == 200
    listed = client.get("/api/v1/dataset-assets", headers=world.hdr("bob")).json()
    assert did in [item["dataset"]["id"] for item in listed["items"]]


def test_upload_commit_checks_space_even_though_id_is_in_the_body(world: World) -> None:

    client, tag = world.client, world.tag
    did = f"ds{tag}_upload"
    world.dataset(did, space_id=world.space["甲组"])

    payload = json.dumps(
        {
            "dataset_id": did,
            "name": "x",
            "table": did,
            "sheet": "CSV",
            "primary_key": ["id"],
            "columns": [{"column": "id", "type": "string"}],
            "mode": "full",
            "existing": True,
        }
    )
    files = {"file": ("t.csv", io.BytesIO(b"id\n1\n"), "text/csv")}
    resp = client.post(
        "/api/v1/uploads", data={"payload": payload}, files=files, headers=world.hdr("eve")
    )

    assert resp.status_code == 404, resp.text
    assert resp.json()["error"]["code"] == "DATASET_NOT_FOUND"


def test_upload_commit_with_existing_false_is_not_a_way_around_the_check(world: World) -> None:

    client, tag = world.client, world.tag
    did = f"ds{tag}_upload_new"
    world.dataset(did, space_id=world.space["甲组"])

    resp = world.upload("bob", did, existing=False)
    assert resp.status_code == 400 and "代码仓库" in resp.text, resp.text
    kept = client.get(f"/api/v1/datasets/{did}", headers=world.hdr("admin"))
    assert kept.status_code == 200, kept.text
    assert kept.json()["space_id"] == world.space["甲组"], "数据集被挤出空间了"


def test_uploading_to_a_platform_dataset_still_works_for_any_admin(world: World) -> None:

    did = f"ds{world.tag}_upload_open"
    world.dataset(did, uploaded=True)
    resp = world.upload("bob", did, existing=True)
    assert resp.status_code == 202, resp.text


def test_ingest_cannot_push_rows_into_someone_elses_space(world: World) -> None:

    client, tag = world.client, world.tag
    did = f"ds{tag}_ingest"
    world.dataset(did, space_id=world.space["甲组"])

    rows = {"rows": [{"id": "x1"}]}
    refused = client.post(f"/api/v1/ingest/{did}", json=rows, headers=world.hdr("eve"))
    assert refused.status_code == 404, refused.text

    mine = client.post(f"/api/v1/ingest/{did}", json=rows, headers=world.hdr("admin"))
    assert mine.status_code == 202, mine.text


def test_platform_storage_does_not_leak_datasets_across_spaces(world: World) -> None:

    client, tag = world.client, world.tag
    did = f"ds{tag}_storage"
    world.dataset(did, space_id=world.space["甲组"])

    outsider = world.hdr("eve")
    for path in (
        f"/api/v1/platform/storage/{did}/versions/v1/tables",
        f"/api/v1/platform/storage/{did}/versions/v1/tables/t",
    ):
        blocked = client.get(path, headers=outsider)
        assert blocked.status_code == 404, blocked.text
        assert blocked.json()["error"]["code"] == "DATASET_NOT_FOUND", blocked.text
    assert client.get("/api/v1/platform/storage", headers=outsider).status_code == 403
    listed = client.get("/api/v1/platform/storage", headers=world.hdr("bob"))
    assert did in [d["id"] for d in listed.json()["datasets"]]

    mine = client.get("/api/v1/platform/storage", headers=world.hdr("admin"))
    assert did in [d["id"] for d in mine.json()["datasets"]]


def test_a_space_member_can_still_reach_the_dataset(world: World) -> None:

    client, tag = world.client, world.tag

    assert (
        client.put(
            f"/api/v1/spaces/{world.space['甲组']}/members/qa_ann_{tag}",
            json={"actions": []},
            headers=world.hdr("admin"),
        ).status_code
        == 200
    )
    did = f"ds{tag}_member"
    world.dataset(did, space_id=world.space["甲组"])
    assert client.get(f"/api/v1/datasets/{did}", headers=world.hdr("ann")).status_code == 200


def test_version_tables_follow_space_permissions_not_platform_admin(world: World) -> None:

    client, tag = world.client, world.tag
    did = f"ds{tag}_vrows"
    world.dataset(did, space_id=world.space["甲组"])
    member = f"/api/v1/spaces/{world.space['甲组']}/members/qa_eve_{tag}"
    rows = f"/api/v1/platform/storage/{did}/versions/v1/tables/{did}/rows"
    roles = client.get(
        f"/api/v1/spaces/{world.space['甲组']}/roles", headers=world.hdr("admin")
    ).json()
    role = {r["name"]: r["id"] for r in roles}
    try:
        for name, status, marker in (
            ("数据分析师", 404, "VERSION_NOT_FOUND"),
            ("报表用户", 403, "tables."),
        ):
            body = {"actions": [], "role_ids": [role[name]]}
            saved = client.put(member, json=body, headers=world.hdr("admin"))
            assert saved.status_code == 200, saved.text
            got = client.get(rows, headers=world.hdr("eve"))
            assert got.status_code == status, (name, got.text)
            assert marker in got.text, (name, got.text)
    finally:
        client.delete(member, headers=world.hdr("admin"))
