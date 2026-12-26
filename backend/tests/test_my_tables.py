from __future__ import annotations

import json
import uuid
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, text

from tests.test_api import (
    _workbook,
    api_env,  # noqa: F401
    client,  # noqa: F401
)
from tests.test_upload_space_permission import (
    HIDDEN,
    LOCKED,
    POLICY_COLUMNS,
    PolicyTable,
    World,
    _drop_data_dirs,
    _error,
    _jobs,
    _rows,
    _set_manage,
    drain,  # noqa: F401
    policy_table,  # noqa: F401
    world,  # noqa: F401
)

pytestmark = pytest.mark.integration

COLUMNS: list[dict[str, Any]] = [
    {"column": "name", "type": "string"},
    {"column": "qty", "type": "integer"},
    {"column": "amount", "type": "decimal", "precision": 18, "scale": 2},
    {"column": "day", "type": "date"},
]
HEADER = ["name", "qty", "amount", "day"]


@dataclass
class Copy:
    source: str
    target: str
    plain: str
    policy_source: str
    previewer: str


def _save(s: Any, tid: str, space: str, columns: list[dict[str, Any]], uploads: bool) -> None:
    from contracts.dataset import DatasetSpec
    from modules.data_platform import repository

    repository.save_dataset(
        s,
        DatasetSpec.model_validate(
            {
                "id": tid,
                "name": f"复制_{tid}",
                "primary_key": [],
                "uploads": uploads,
                "space_id": space,
                "columns": columns,
            }
        ),
    )


def _upload(
    http: TestClient,
    w: World,
    table: str,
    columns: list[dict[str, Any]],
    rows: list[list[object]],
) -> None:
    header = [c["column"] for c in columns]
    response = http.post(
        "/api/v1/uploads",
        files={"file": ("上传.xlsx", _workbook([header, *rows]))},
        data={
            "payload": json.dumps(
                {
                    "dataset_id": table,
                    "name": "复制",
                    "sheet": "数据",
                    "primary_key": [],
                    "columns": columns,
                    "mode": "full",
                    "existing": True,
                }
            )
        },
        headers=w.token(w.editor),
    )
    assert response.status_code == 202, response.text


@pytest.fixture
def copy(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    world: World,  # noqa: F811
    drain: Callable[[], None],  # noqa: F811
) -> Iterator[Copy]:
    from db.authorization_models import SpaceMemberRole, SpaceRole
    from db.space_models import SpaceMember

    tag = uuid.uuid4().hex[:8]
    c = Copy(
        source=f"cp_src_{tag}",
        target=f"cp_dst_{tag}",
        plain=f"cp_plain_{tag}",
        policy_source=f"cp_psrc_{tag}",
        previewer=f"cp_previewer_{tag}",
    )
    role = str(uuid.uuid4())
    with api_env["factory"].begin() as s:
        _save(s, c.source, world.space, COLUMNS, True)
        _save(s, c.target, world.space, COLUMNS, True)
        _save(s, c.plain, world.space, COLUMNS, False)
        _save(s, c.policy_source, world.space, POLICY_COLUMNS, True)
        s.add(SpaceMember(space_id=world.space, user_id=c.previewer, actions=[]))
        s.add(
            SpaceRole(
                space_id=world.space,
                id=role,
                name="预览",
                actions=["tables.view", "tables.preview"],
            )
        )
        s.flush()
        s.add(SpaceMemberRole(space_id=world.space, user_id=c.previewer, role_id=role))

    _upload(
        client,
        world,
        c.source,
        COLUMNS,
        [["甲", 3, 12.5, date(2026, 11, 1)], ["乙", None, None, None]],
    )
    _upload(client, world, c.policy_source, POLICY_COLUMNS, [[world.editor, "全部"]])
    drain()
    yield c
    from db.models import CubeSnapshotPublication, LandingJob, TableAsset
    from modules.data_platform.analytical_snapshot import namespace

    tables = [c.source, c.target, c.plain, c.policy_source]
    _drop_data_dirs(*tables)
    with api_env["engine"].begin() as conn:
        for tid in tables:
            conn.execute(text(f'DROP SCHEMA IF EXISTS "{namespace(tid)}" CASCADE'))
    with api_env["factory"].begin() as s:
        s.execute(
            delete(CubeSnapshotPublication).where(CubeSnapshotPublication.source_id.in_(tables))
        )
        s.execute(delete(LandingJob).where(LandingJob.dataset_id.in_(tables)))

        s.execute(TableAsset.__table__.delete().where(TableAsset.__table__.c.id.in_(tables)))


def _copy(http: TestClient, w: World, who: str, source: str, target: str, **more: Any) -> Any:
    return http.post(
        "/api/v1/uploads/from-table",
        json={"source": source, "target": target, **more},
        headers=w.token(who),
    )


def test_复制_源表当前那一版原样进目标表_空值和小数都不走样(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    world: World,  # noqa: F811
    copy: Copy,
    drain: Callable[[], None],  # noqa: F811
) -> None:
    source_rows = _rows(api_env, copy.source)
    assert source_rows[1] == {"name": "乙", "qty": None, "amount": None, "day": None}
    response = _copy(client, world, world.editor, copy.source, copy.target)
    assert response.status_code == 202, response.text
    body = response.json()
    assert body["dataset_id"] == copy.target
    drain()
    [job] = _jobs(api_env, copy.target)
    assert job.source == "upload", "复制进来的算一次上传：目标表之后照样能用上传页维护"
    assert job.status == "success", job.error
    copied = _rows(api_env, copy.target)
    assert copied == source_rows
    assert copied[0] == {
        "name": "甲",
        "qty": 3,
        "amount": Decimal("12.50"),
        "day": date(2026, 11, 1),
    }

    status = client.get(f"/api/v1/uploads/{body['job_id']}", headers=world.token(world.editor))
    assert status.status_code == 200, status.text
    assert status.json()["status"] == "success"


def test_复制_源表没有预览权限被拒_不入队(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    world: World,  # noqa: F811
    copy: Copy,
) -> None:

    response = _copy(client, world, world.viewer, copy.source, copy.target)
    assert response.status_code == 403, response.text
    assert _jobs(api_env, copy.target) == []


def test_复制_目标表没有编辑权限被拒_不入队(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    world: World,  # noqa: F811
    copy: Copy,
) -> None:

    response = _copy(client, world, copy.previewer, copy.source, copy.target)
    assert response.status_code == 403, response.text
    assert _jobs(api_env, copy.target) == []


def test_复制_别的空间的人一律404(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    world: World,  # noqa: F811
    copy: Copy,
) -> None:
    response = _copy(client, world, world.outsider, copy.source, copy.target)
    assert response.status_code == 404, response.text
    assert _error(response) == HIDDEN
    missing = _copy(client, world, world.editor, f"nope_{uuid.uuid4().hex[:6]}", copy.target)
    assert missing.status_code == 404
    assert _error(missing) == HIDDEN
    assert _jobs(api_env, copy.target) == []


def test_复制_目标表不是上传维护的被拒(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    world: World,  # noqa: F811
    copy: Copy,
) -> None:
    response = _copy(client, world, world.editor, copy.source, copy.plain)
    assert response.status_code == 400, response.text
    assert "不是通过上传创建或维护的" in _error(response)[1]
    assert _jobs(api_env, copy.plain) == []


def test_复制_没有主键的表不能增量_同一张表不能复制给自己(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    world: World,  # noqa: F811
    copy: Copy,
) -> None:
    incremental = _copy(client, world, world.editor, copy.source, copy.target, mode="incremental")
    assert incremental.status_code == 400, incremental.text
    same = _copy(client, world, world.editor, copy.source, copy.source)
    assert same.status_code == 400, same.text
    assert _jobs(api_env, copy.target) == []


def test_复制_目标表的列源表里没有就拒绝(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    world: World,  # noqa: F811
    copy: Copy,
) -> None:

    response = _copy(client, world, world.editor, copy.policy_source, copy.target)
    assert response.status_code == 400, response.text
    assert "name" in _error(response)[1]
    assert _jobs(api_env, copy.target) == []


def test_复制进权限表_要管理行权限(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    world: World,  # noqa: F811
    copy: Copy,
    policy_table: PolicyTable,  # noqa: F811
    drain: Callable[[], None],  # noqa: F811
) -> None:
    before = {j.id for j in _jobs(api_env, policy_table.table)}
    denied = _copy(client, world, world.editor, copy.policy_source, policy_table.table)
    assert denied.status_code == 403, denied.text
    assert _error(denied)[1] == LOCKED
    assert {j.id for j in _jobs(api_env, policy_table.table)} == before, "不能排出新的落地作业"

    _set_manage(api_env, world, policy_table, True)
    allowed = _copy(client, world, world.editor, copy.policy_source, policy_table.table)
    assert allowed.status_code == 202, allowed.text
    drain()
    assert _rows(api_env, policy_table.table) == [{"user": world.editor, "region": "全部"}]


def test_我的数据表_列我上传过的_带空间和行数(
    client: TestClient,  # noqa: F811
    world: World,  # noqa: F811
    copy: Copy,
) -> None:
    response = client.get("/api/v1/datasets/mine", headers=world.token(world.editor))
    assert response.status_code == 200, response.text
    mine = {item["id"]: item for item in response.json()}
    assert copy.source in mine and copy.policy_source in mine

    assert copy.target not in mine and copy.plain not in mine
    item = mine[copy.source]
    assert item["space_id"] == world.space
    assert item["space_name"] == world.space
    assert item["space_kind"] == "team"
    assert item["rows"] == 2
    assert item["uploaded_at"]

    other = client.get("/api/v1/datasets/mine", headers=world.token(world.viewer))
    assert other.status_code == 200, other.text
    assert {copy.source, copy.policy_source}.isdisjoint(i["id"] for i in other.json())


def test_我的数据表_够不着了就不列(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    world: World,  # noqa: F811
    copy: Copy,
) -> None:

    from db.models import LandingJob

    with api_env["factory"].begin() as s:
        s.add(
            LandingJob(
                dataset_id=copy.source,
                source="upload",
                mode="full",
                status="success",
                actor_id=world.outsider,
                request={},
            )
        )
    response = client.get("/api/v1/datasets/mine", headers=world.token(world.outsider))
    assert response.status_code == 200, response.text
    assert copy.source not in {i["id"] for i in response.json()}


def test_我的数据表_回收站里的不列(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    world: World,  # noqa: F811
    copy: Copy,
) -> None:
    from datetime import datetime, timezone

    from db.models import TableAsset

    with api_env["factory"].begin() as s:
        s.execute(
            TableAsset.__table__.update()
            .where(TableAsset.__table__.c.id == copy.source)
            .values(deleted_at=datetime.now(timezone.utc))
        )
    response = client.get("/api/v1/datasets/mine", headers=world.token(world.editor))
    assert response.status_code == 200, response.text
    ids = {i["id"] for i in response.json()}
    assert copy.source not in ids
    assert copy.policy_source in ids
