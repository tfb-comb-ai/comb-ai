from __future__ import annotations

import asyncio
import json
import shutil
import uuid
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import pyarrow.parquet as pq
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select, text
from sqlalchemy.orm import sessionmaker

from tests.test_api import (
    _auth,
    _drain_landing,
    _workbook,
    api_env,  # noqa: F401
    client,  # noqa: F401
)

pytestmark = pytest.mark.integration

COLUMNS = [{"column": "name", "type": "string"}]
HIDDEN = ("DATASET_NOT_FOUND", "数据集不存在或不可访问")


@dataclass
class World:
    space: str
    other: str
    table: str
    platform_table: str
    editor: str
    viewer: str
    outsider: str
    table_editor: str
    editor_role: str

    def token(self, who: str) -> dict[str, str]:
        from modules.governance.tokens import issue_token

        return _auth(issue_token(actor_type="user", actor_id=who, role="viewer"))


@pytest.fixture
def world(api_env: dict[str, Any]) -> Iterator[World]:  # noqa: F811
    from contracts.dataset import DatasetSpec
    from db.authorization_models import SpaceMemberRole, SpaceRole
    from db.models import CubeSnapshotPublication, LandingJob, TableAsset
    from db.space_models import Space, SpaceMember
    from modules.data_platform import repository
    from modules.data_platform.analytical_snapshot import namespace

    tag = uuid.uuid4().hex[:8]
    w = World(
        space=f"up_s_{tag}",
        other=f"up_o_{tag}",
        table=f"up_t_{tag}",
        platform_table=f"up_p_{tag}",
        editor=f"up_editor_{tag}",
        viewer=f"up_viewer_{tag}",
        outsider=f"up_outsider_{tag}",
        table_editor=f"up_teditor_{tag}",
        editor_role=str(uuid.uuid4()),
    )
    viewer_role, table_role = str(uuid.uuid4()), str(uuid.uuid4())
    with api_env["factory"].begin() as s:
        for sid in (w.space, w.other):
            s.add(Space(id=sid, tenant_id="default", name=sid, kind="team", owner_id=f"own_{tag}"))
        s.flush()
        s.add_all(
            [
                SpaceMember(space_id=w.space, user_id=w.editor, actions=[]),
                SpaceMember(space_id=w.space, user_id=w.viewer, actions=[]),
                SpaceMember(space_id=w.other, user_id=w.outsider, actions=[]),
                SpaceMember(space_id=w.space, user_id=w.table_editor, actions=[]),
                SpaceRole(
                    space_id=w.space,
                    id=w.editor_role,
                    name="上传者",
                    actions=["tables.create", "tables.view", "tables.edit", "tables.preview"],
                ),
                SpaceRole(space_id=w.space, id=viewer_role, name="只读", actions=["tables.view"]),
                SpaceRole(
                    space_id=w.space,
                    id=table_role,
                    name="改表",
                    actions=["tables.view", "tables.edit"],
                ),
            ]
        )
        s.flush()
        s.add_all(
            [
                SpaceMemberRole(space_id=w.space, user_id=w.editor, role_id=w.editor_role),
                SpaceMemberRole(space_id=w.space, user_id=w.viewer, role_id=viewer_role),
                SpaceMemberRole(space_id=w.space, user_id=w.table_editor, role_id=table_role),
            ]
        )
        s.flush()
        for tid, sid in ((w.table, w.space), (w.platform_table, None)):
            repository.save_dataset(
                s,
                DatasetSpec.model_validate(
                    {
                        "id": tid,
                        "name": "上传权限表",
                        "primary_key": [],
                        "uploads": True,
                        "space_id": sid,
                        "columns": COLUMNS,
                    }
                ),
            )
    yield w
    tables = [w.table, w.platform_table]
    _drop_data_dirs(*tables)
    with api_env["engine"].begin() as conn:
        for tid in tables:
            conn.execute(text(f'DROP SCHEMA IF EXISTS "{namespace(tid)}" CASCADE'))
    with api_env["factory"].begin() as s:
        s.execute(
            delete(CubeSnapshotPublication).where(CubeSnapshotPublication.source_id.in_(tables))
        )
        s.execute(delete(LandingJob).where(LandingJob.dataset_id.in_(tables)))
        s.execute(delete(TableAsset).where(TableAsset.id.in_(tables)))

        s.execute(delete(Space).where(Space.id.in_([w.space, w.other])))


def _drop_data_dirs(*tables: str) -> None:

    from core.settings import get_settings

    for tid in tables:
        shutil.rmtree(Path(get_settings().data_root) / tid, ignore_errors=True)


@pytest.fixture
def drain(api_env: dict[str, Any]) -> Callable[[], None]:  # noqa: F811

    from modules.governance.execution import bind_controlled_sessions

    factory = sessionmaker(bind=api_env["engine"], expire_on_commit=False)
    bind_controlled_sessions(factory)
    return lambda: _drain_landing({**api_env, "factory": factory})


def _payload(dataset_id: str, **changes: Any) -> str:
    body = {
        "dataset_id": dataset_id,
        "name": "上传权限表",
        "sheet": "数据",
        "primary_key": [],
        "columns": COLUMNS,
        "mode": "full",
        "existing": True,
        **changes,
    }
    return json.dumps(body)


def _file(*names: str) -> dict[str, Any]:
    return {"file": ("上传.xlsx", _workbook([["name"], *[[n] for n in names]]))}


def _post(
    http: TestClient, path: str, headers: dict[str, str], dataset_id: str, *names: str, **changes
):
    return http.post(
        f"/api/v1/uploads{path}",
        files=_file(*(names or ("a", "b"))),
        data={"payload": _payload(dataset_id, **changes)},
        headers=headers,
    )


def _jobs(env: dict[str, Any], dataset_id: str) -> list[Any]:
    from db.models import LandingJob

    with env["factory"]() as s:
        return list(s.scalars(select(LandingJob).where(LandingJob.dataset_id == dataset_id)))


def _rows(env: dict[str, Any], dataset_id: str) -> list[dict[str, Any]]:
    from core.settings import get_settings
    from modules.data_platform import repository, sync

    with env["factory"]() as s:
        s.info["tenant_id"] = "default"
        spec = repository.get_dataset(s, dataset_id)
        path = sync.current_table_path(s, spec, Path(get_settings().data_root))
    assert path is not None, "没有落出当前版本"
    return pq.read_table(path).to_pylist()


def _error(response: Any) -> tuple[str, str]:
    body = response.json()["error"]
    return body["code"], body["message"]


def _close_acl(env: dict[str, Any], w: World) -> None:

    from db.authorization_models import ResourcePolicy

    with env["factory"].begin() as s:
        s.add(ResourcePolicy(space_id=w.space, kind="table", resource_id=w.table, inherit=False))


def _grant_edit(env: dict[str, Any], w: World, who: str) -> None:
    from db.authorization_models import ResourceGrant

    with env["factory"].begin() as s:
        s.add(
            ResourceGrant(
                space_id=w.space,
                kind="table",
                resource_id=w.table,
                subject_type="user",
                subject_id=who,
                actions=["view", "edit"],
            )
        )


def test_预览_有新建表资产权限的成员可以(client: TestClient, world: World) -> None:  # noqa: F811
    response = client.post(
        "/api/v1/uploads/preview",
        files=_file("a", "b"),
        data={"space_id": world.space},
        headers=world.token(world.editor),
    )
    assert response.status_code == 200, response.text
    assert response.json()["sheets"]


def test_预览_没有表资产权限的人被拒(client: TestClient, world: World) -> None:  # noqa: F811
    def preview(who: str, **data: str) -> Any:
        return client.post(
            "/api/v1/uploads/preview", files=_file("a"), data=data, headers=world.token(who)
        )

    assert preview(world.viewer, space_id=world.space).status_code == 403
    assert preview(world.outsider, space_id=world.space).status_code in (403, 404)

    assert preview(world.editor).status_code == 403

    assert preview(world.editor, dataset_id=world.platform_table).status_code == 403


def test_预览_只对某张表有编辑的人带上表编码可以(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    world: World,
) -> None:
    def preview(**data: str) -> Any:
        return client.post(
            "/api/v1/uploads/preview",
            files=_file("a"),
            data=data,
            headers=world.token(world.table_editor),
        )

    _close_acl(api_env, world)
    assert preview(dataset_id=world.table).status_code == 403
    _grant_edit(api_env, world, world.table_editor)
    response = preview(dataset_id=world.table)
    assert response.status_code == 200, response.text

    assert preview(space_id=world.space).status_code == 403


def test_成员往自己能编辑的表里传_入队并落地(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    world: World,
    drain: Callable[[], None],
) -> None:
    response = _post(client, "", world.token(world.editor), world.table, "a", "b")
    assert response.status_code == 202, response.text
    job_id = response.json()["job_id"]
    drain()
    [job] = _jobs(api_env, world.table)
    assert job.status == "success", job.error
    assert _rows(api_env, world.table) == [{"name": "a"}, {"name": "b"}]
    status = client.get(f"/api/v1/uploads/{job_id}", headers=world.token(world.editor))
    assert status.status_code == 200, status.text
    assert status.json()["status"] == "success"


def test_没有编辑权限的成员_提交和对比都被拒_不入队(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    world: World,
) -> None:
    headers = world.token(world.viewer)
    assert _post(client, "", headers, world.table).status_code == 403
    assert _post(client, "/diff", headers, world.table).status_code == 403
    assert _jobs(api_env, world.table) == []


def test_别的空间的人_提交对比查状态都是404(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    world: World,
) -> None:
    outsider = world.token(world.outsider)
    for path in ("", "/diff"):
        response = _post(client, path, outsider, world.table)
        assert response.status_code == 404, response.text
        assert _error(response) == HIDDEN
    assert _jobs(api_env, world.table) == []

    submitted = _post(client, "", world.token(world.editor), world.table)
    assert submitted.status_code == 202, submitted.text
    job_id = submitted.json()["job_id"]
    hidden = client.get(f"/api/v1/uploads/{job_id}", headers=outsider)
    assert hidden.status_code == 404, hidden.text
    missing = client.get(f"/api/v1/uploads/{uuid.uuid4()}", headers=outsider)
    assert _error(hidden) == _error(missing), "够不着和查不到要是同一句话"


def test_平台级表_普通用户不能传(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    world: World,
) -> None:
    headers = world.token(world.editor)
    assert _post(client, "", headers, world.platform_table).status_code == 403
    assert _post(client, "/diff", headers, world.platform_table).status_code == 403
    assert _jobs(api_env, world.platform_table) == []


def test_推送接口_普通用户仍被拒(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    world: World,
) -> None:
    response = client.post(
        f"/api/v1/ingest/{world.table}",
        json={"rows": [{"name": "a"}], "mode": "full"},
        headers=world.token(world.editor),
    )
    assert response.status_code == 403, response.text
    assert _jobs(api_env, world.table) == []


def test_查状态_普通成员看不到同一张表上推送任务的报错(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    world: World,
) -> None:

    from db.models import LandingJob

    secret = f"upstream secret {uuid.uuid4().hex[:6]}"
    with api_env["factory"].begin() as s:
        job = LandingJob(
            dataset_id=world.table,
            source="push",
            mode="full",
            status="failed",
            actor_id="someone",
            request={"rows": []},
            error=secret,
        )
        s.add(job)
        s.flush()
        job_id = job.id
    hidden = client.get(f"/api/v1/uploads/{job_id}", headers=world.token(world.editor))
    assert hidden.status_code == 404, hidden.text
    assert secret not in hidden.text
    missing = client.get(f"/api/v1/uploads/{uuid.uuid4()}", headers=world.token(world.editor))
    assert _error(hidden) == _error(missing)


def test_入队后被收回编辑_执行时拒绝_数据不变(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    world: World,
    drain: Callable[[], None],
) -> None:
    from db.authorization_models import SpaceMemberRole

    headers = world.token(world.editor)
    assert _post(client, "", headers, world.table, "v1").status_code == 202
    drain()
    assert _rows(api_env, world.table) == [{"name": "v1"}]

    second = _post(client, "", headers, world.table, "v2")
    assert second.status_code == 202, second.text

    with api_env["factory"].begin() as s:
        s.execute(
            delete(SpaceMemberRole).where(
                SpaceMemberRole.space_id == world.space, SpaceMemberRole.user_id == world.editor
            )
        )
    drain()
    job = next(j for j in _jobs(api_env, world.table) if j.id == second.json()["job_id"])
    assert job.status == "failed", job.error
    assert _rows(api_env, world.table) == [{"name": "v1"}], "被拒的作业不能写出新版本"


def test_新表对比_要这个空间的新建表资产权限(
    client: TestClient,  # noqa: F811
    world: World,
) -> None:
    new_id = f"up_new_{uuid.uuid4().hex[:8]}"

    def diff(who: str, **changes: Any) -> Any:
        return _post(
            client,
            "/diff",
            world.token(who),
            new_id,
            "a",
            "b",
            existing=False,
            **changes,
        )

    response = diff(world.editor, space_id=world.space)
    assert response.status_code == 200, response.text
    assert response.json()["added"] == 2
    assert diff(world.viewer, space_id=world.space).status_code == 403
    assert diff(world.outsider, space_id=world.space).status_code in (403, 404)

    assert diff(world.editor).status_code == 403


POLICY_COLUMNS = [{"column": "user", "type": "string"}, {"column": "region", "type": "string"}]
LOCKED = "这张表是行权限的权限表：改它的数据需要「管理行权限」权限，请到行权限页面维护"


@dataclass
class PolicyTable:
    table: str
    v1_job: str
    manage_role: str


def _policy_file(*rows: tuple[str, str]) -> dict[str, Any]:
    return {"file": ("权限.xlsx", _workbook([["user", "region"], *[list(r) for r in rows]]))}


@pytest.fixture
def policy_table(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    world: World,
    drain: Callable[[], None],
) -> Iterator[PolicyTable]:

    from contracts.dataset import DatasetSpec
    from db.authorization_models import SpaceRole
    from db.row_policy_models import RowPolicy
    from modules.data_platform import repository
    from modules.governance.tokens import issue_token

    tid, pid, manage_role = f"{world.table}_rp", f"rp_{uuid.uuid4().hex[:8]}", str(uuid.uuid4())
    with api_env["factory"].begin() as s:
        repository.save_dataset(
            s,
            DatasetSpec.model_validate(
                {
                    "id": tid,
                    "name": "权限表",
                    "primary_key": [],
                    "uploads": True,
                    "space_id": world.space,
                    "columns": POLICY_COLUMNS,
                }
            ),
        )
        s.add(
            RowPolicy(
                id=pid,
                space_id=world.space,
                name="区域",
                dataset_id=tid,
                user_column="user",
                value_column="region",
                created_by="own",
                updated_by="own",
            )
        )
        s.add(
            SpaceRole(
                space_id=world.space, id=manage_role, name="管行权限", actions=["rowpolicy.manage"]
            )
        )
    admin = _auth(issue_token(actor_type="user", actor_id="tester", role="admin"))
    v1 = client.post(
        f"/api/v1/row-policies/{pid}/upload",
        files=_policy_file((world.editor, "华东")),
        data={"sheet": "数据"},
        headers=admin,
    )
    assert v1.status_code == 202, v1.text
    drain()
    assert _rows(api_env, tid) == [{"user": world.editor, "region": "华东"}]
    yield PolicyTable(table=tid, v1_job=v1.json()["job_id"], manage_role=manage_role)
    from db.models import CubeSnapshotPublication, LandingJob, TableAsset
    from modules.data_platform.analytical_snapshot import namespace

    _drop_data_dirs(tid)
    with api_env["engine"].begin() as conn:
        conn.execute(text(f'DROP SCHEMA IF EXISTS "{namespace(tid)}" CASCADE'))
    with api_env["factory"].begin() as s:
        s.execute(delete(CubeSnapshotPublication).where(CubeSnapshotPublication.source_id == tid))
        s.execute(delete(LandingJob).where(LandingJob.dataset_id == tid))
        s.execute(delete(TableAsset).where(TableAsset.id == tid))


def _set_manage(env: dict[str, Any], w: World, pt: PolicyTable, on: bool) -> None:
    from db.authorization_models import SpaceMemberRole

    with env["factory"].begin() as s:
        if on:
            s.add(SpaceMemberRole(space_id=w.space, user_id=w.editor, role_id=pt.manage_role))
        else:
            s.execute(
                delete(SpaceMemberRole).where(
                    SpaceMemberRole.space_id == w.space,
                    SpaceMemberRole.user_id == w.editor,
                    SpaceMemberRole.role_id == pt.manage_role,
                )
            )


def _post_policy(
    http: TestClient, path: str, headers: dict[str, str], table: str, *rows: tuple[str, str]
) -> Any:
    payload = {
        "dataset_id": table,
        "name": "权限表",
        "sheet": "数据",
        "primary_key": [],
        "columns": POLICY_COLUMNS,
        "mode": "full",
        "existing": True,
    }
    return http.post(
        f"/api/v1/uploads{path}",
        files=_policy_file(*rows),
        data={"payload": json.dumps(payload)},
        headers=headers,
    )


def test_权限表_只有表编辑没有管理行权限_提交对比预览都被拒(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    world: World,
    policy_table: PolicyTable,
) -> None:
    headers = world.token(world.editor)
    before = {j.id for j in _jobs(api_env, policy_table.table)}
    for path in ("", "/diff"):
        response = _post_policy(client, path, headers, policy_table.table, (world.editor, "全部"))
        assert response.status_code == 403, response.text
        assert response.json()["error"]["message"] == LOCKED
    preview = client.post(
        "/api/v1/uploads/preview",
        files=_policy_file((world.editor, "全部")),
        data={"dataset_id": policy_table.table},
        headers=headers,
    )
    assert preview.status_code == 403, preview.text
    assert preview.json()["error"]["message"] == LOCKED
    assert {j.id for j in _jobs(api_env, policy_table.table)} == before, "不能排出新的落地作业"
    assert _rows(api_env, policy_table.table) == [{"user": world.editor, "region": "华东"}]


def test_权限表_加上管理行权限就能传(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    world: World,
    policy_table: PolicyTable,
    drain: Callable[[], None],
) -> None:
    _set_manage(api_env, world, policy_table, True)
    response = _post_policy(
        client, "", world.token(world.editor), policy_table.table, (world.editor, "华南")
    )
    assert response.status_code == 202, response.text
    drain()
    job = next(j for j in _jobs(api_env, policy_table.table) if j.id == response.json()["job_id"])
    assert job.status == "success", job.error
    assert _rows(api_env, policy_table.table) == [{"user": world.editor, "region": "华南"}]


def test_权限表_入队后收回管理行权限_执行时拒绝_数据不变(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    world: World,
    policy_table: PolicyTable,
    drain: Callable[[], None],
) -> None:
    _set_manage(api_env, world, policy_table, True)
    response = _post_policy(
        client, "", world.token(world.editor), policy_table.table, (world.editor, "全部")
    )
    assert response.status_code == 202, response.text
    _set_manage(api_env, world, policy_table, False)
    drain()
    job = next(j for j in _jobs(api_env, policy_table.table) if j.id == response.json()["job_id"])
    assert job.status == "failed", job.error
    assert _rows(api_env, policy_table.table) == [{"user": world.editor, "region": "华东"}]


def test_查状态_权限表的上传要管理行权限才看得到(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    world: World,
    policy_table: PolicyTable,
) -> None:
    headers = world.token(world.editor)
    hidden = client.get(f"/api/v1/uploads/{policy_table.v1_job}", headers=headers)
    assert hidden.status_code == 404, hidden.text
    missing = client.get(f"/api/v1/uploads/{uuid.uuid4()}", headers=headers)
    assert _error(hidden) == _error(missing)
    _set_manage(api_env, world, policy_table, True)
    shown = client.get(f"/api/v1/uploads/{policy_table.v1_job}", headers=headers)
    assert shown.status_code == 200, shown.text


def test_说是已有表_表却不存在_回404而不是要管理员(
    client: TestClient,  # noqa: F811
    world: World,
) -> None:
    response = _post(client, "/diff", world.token(world.editor), f"up_none_{uuid.uuid4().hex[:8]}")
    assert response.status_code == 404, response.text
    assert _error(response) == HIDDEN


def _sql_table(table_id: str, reads: list[str]) -> dict[str, Any]:
    return {
        "id": table_id,
        "name": table_id,
        "source": {
            "kind": "sql",
            "sql": "select 'u' as user, 'r' as region",
            "inputs": [{"alias": f"t{i}", "table_asset_id": a} for i, a in enumerate(reads)],
        },
        "storage_mode": "materialized",
        "columns": POLICY_COLUMNS,
    }


@dataclass
class DerivedPolicy:
    datasets: list[str]
    policy_table: str
    manage_role: str


def _derived_policy(env: dict[str, Any], w: World, hops: int) -> DerivedPolicy:

    from contracts.dataset import DatasetSpec
    from db.authorization_models import SpaceRole
    from db.models import DatasetCollection, TableAsset
    from db.row_policy_models import RowPolicy
    from modules.data_platform import repository
    from modules.data_platform.materialize import internal_asset_id

    tag = uuid.uuid4().hex[:8]
    chain = [f"up_dc{i}_{tag}" for i in range(hops)]
    manage_role = str(uuid.uuid4())
    with env["factory"].begin() as s:
        upstream = w.table
        for cid in chain:
            s.add(
                DatasetCollection(
                    id=cid,
                    tenant_id="default",
                    space_id=w.space,
                    draft={"id": cid, "name": cid, "tables": [_sql_table("t", [upstream])]},
                )
            )
            upstream = internal_asset_id(cid, "t")
        repository.save_dataset(
            s,
            DatasetSpec.model_validate(
                {
                    "id": upstream,
                    "name": "派生权限表",
                    "primary_key": [],
                    "space_id": w.space,
                    "columns": POLICY_COLUMNS,
                }
            ),
        )
        s.flush()
        asset = s.get(TableAsset, upstream)
        assert asset is not None
        asset.origin, asset.owner_dataset_id = "dataset_internal", chain[-1]
        s.add(
            RowPolicy(
                id=f"rp_{tag}",
                space_id=w.space,
                name="派生区域",
                dataset_id=upstream,
                user_column="user",
                value_column="region",
                created_by="own",
                updated_by="own",
            )
        )
        s.add(
            SpaceRole(
                space_id=w.space, id=manage_role, name="管行权限", actions=["rowpolicy.manage"]
            )
        )
    return DerivedPolicy(datasets=chain, policy_table=upstream, manage_role=manage_role)


def _drop_derived(env: dict[str, Any], d: DerivedPolicy) -> None:
    from db.models import DatasetCollection, TableAsset
    from db.row_policy_models import RowPolicy

    with env["factory"].begin() as s:
        s.execute(delete(RowPolicy).where(RowPolicy.dataset_id == d.policy_table))
        s.execute(delete(TableAsset).where(TableAsset.id == d.policy_table))
        s.execute(delete(DatasetCollection).where(DatasetCollection.id.in_(d.datasets)))


@pytest.mark.parametrize("hops", [1, 2])
def test_权限表的上游表_只有编辑没有管理行权限_提交对比都被拒(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    world: World,
    hops: int,
) -> None:
    from db.authorization_models import SpaceMemberRole

    derived = _derived_policy(api_env, world, hops)
    try:
        headers = world.token(world.editor)
        for path in ("", "/diff"):
            response = _post(client, path, headers, world.table, "全部")
            assert response.status_code == 403, response.text
            assert response.json()["error"]["message"] == LOCKED
        assert _jobs(api_env, world.table) == [], "不能排出落地作业"

        with api_env["factory"].begin() as s:
            s.add(
                SpaceMemberRole(
                    space_id=world.space, user_id=world.editor, role_id=derived.manage_role
                )
            )
        response = _post(client, "", headers, world.table, "a")
        assert response.status_code == 202, response.text
    finally:
        _drop_derived(api_env, derived)


def test_没有规则引用数据集产出的表_上传不读数据集定义(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    world: World,
    monkeypatch: pytest.MonkeyPatch,
) -> None:

    from db.models import TableAsset
    from db.row_policy_models import RowPolicy
    from modules.data_platform.materialize import _ID_PREFIX
    from modules.tasks import graph

    with api_env["factory"]() as s:
        leftover = s.scalar(
            select(RowPolicy.id)
            .join(TableAsset, TableAsset.id == RowPolicy.dataset_id)
            .where(
                RowPolicy.tenant_id == "default",
                (TableAsset.origin == "dataset_internal") | TableAsset.id.startswith(_ID_PREFIX),
            )
            .limit(1)
        )
    assert leftover is None, f"测试库里残留了引用数据集产出表的规则 {leftover}，先清掉"

    from db.models import DatasetCollection

    cid = f"up_dcf_{uuid.uuid4().hex[:8]}"
    with api_env["factory"].begin() as s:
        s.add(
            DatasetCollection(
                id=cid,
                tenant_id="default",
                space_id=world.space,
                draft={"id": cid, "name": cid, "tables": [_sql_table("t", [world.table])]},
            )
        )

    def boom(*_args: Any, **_kwargs: Any) -> Any:
        raise AssertionError("快路径不该读数据集定义")

    monkeypatch.setattr(graph, "parsed", boom)
    monkeypatch.setattr(graph, "watch", boom)
    try:
        for path in ("/diff", ""):
            response = _post(client, path, world.token(world.editor), world.table, "a")
            assert response.status_code in (200, 202), response.text
    finally:
        with api_env["factory"].begin() as s:
            s.execute(delete(DatasetCollection).where(DatasetCollection.id == cid))


def test_普通用户在自己的个人空间预览_解析不在事件循环上(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from db.space_models import Space, SpacePerson
    from modules.data_platform import tabular
    from modules.governance.spaces import ensure_personal
    from modules.governance.tokens import Principal, issue_token

    who = f"up_person_{uuid.uuid4().hex[:8]}"
    principal = Principal(actor_type="user", actor_id=who, role="viewer", tenant_id="default")
    with api_env["factory"].begin() as s:
        ensure_personal(s, principal)
        space_id = s.scalar(select(Space.id).where(Space.kind == "personal", Space.owner_id == who))
    assert space_id
    on_loop: list[bool] = []
    real = tabular.parse

    def spy(raw: bytes, filename: str, **kwargs: Any) -> Any:
        try:
            asyncio.get_running_loop()
            on_loop.append(True)
        except RuntimeError:
            on_loop.append(False)
        return real(raw, filename, **kwargs)

    monkeypatch.setattr(tabular, "parse", spy)
    try:
        response = client.post(
            "/api/v1/uploads/preview",
            files=_file("a", "b"),
            data={"space_id": space_id},
            headers=_auth(issue_token(actor_type="user", actor_id=who, role="viewer")),
        )
        assert response.status_code == 200, response.text
        assert response.json()["sheets"]
        assert on_loop == [False], "解析要进线程池，不能卡住事件循环"
    finally:
        with api_env["factory"].begin() as s:
            s.execute(delete(Space).where(Space.id == space_id))
            s.execute(delete(SpacePerson).where(SpacePerson.user_id == who))


def test_解析按进程限并发() -> None:
    from apps.api.routers import uploads

    assert uploads._parse_limiter.total_tokens == uploads.PARSE_CONCURRENCY == 2


def test_报了大小且超限_不读正文直接拒绝() -> None:
    from apps.api.routers.uploads import MAX_BYTES, read_upload
    from contracts.errors import InvalidRequestError

    class Huge:
        size = MAX_BYTES + 1
        filename = "大.xlsx"

        @property
        def file(self) -> bytes:
            raise AssertionError("超限的文件不该读正文")

    with pytest.raises(InvalidRequestError, match="超过上限"):
        read_upload(Huge())  # type: ignore[arg-type]


def test_别的租户的普通用户_提交对比都不入队(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    world: World,
) -> None:
    from modules.governance.tokens import issue_token

    stranger = _auth(
        issue_token(
            actor_type="user", actor_id=world.editor, role="viewer", tenant_id="other_tenant"
        )
    )
    for path in ("", "/diff"):
        response = _post(client, path, stranger, world.table)
        assert response.status_code == 404, response.text
    assert _jobs(api_env, world.table) == []
