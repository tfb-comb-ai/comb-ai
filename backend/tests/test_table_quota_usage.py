from __future__ import annotations

import json
import threading
import uuid
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select, text

from tests.test_api import (
    _auth,
    _workbook,
    api_env,  # noqa: F401
    client,  # noqa: F401
)
from tests.test_upload_space_permission import (
    World,
    _drop_data_dirs,
    _jobs,
    drain,  # noqa: F401
    world,  # noqa: F401
)

pytestmark = pytest.mark.integration

COLUMNS: list[dict[str, Any]] = [{"column": "name", "type": "string"}]


@dataclass
class Personal:
    who: str
    space: str
    a: str
    b: str
    c: str

    def token(self) -> dict[str, str]:
        from modules.governance.tokens import issue_token

        return _auth(issue_token(actor_type="user", actor_id=self.who, role="viewer"))

    def principal(self) -> Any:
        from modules.governance.tokens import Principal

        return Principal(actor_type="user", actor_id=self.who, role="viewer", tenant_id="default")


def _set_quota(env: dict[str, Any], rows: int = 2_000_000, tables: int = 100) -> None:
    from db.models import SystemLogRetention

    with env["factory"].begin() as s:
        row = s.get(SystemLogRetention, 1)
        if row is None:
            row = SystemLogRetention(id=1)
            s.add(row)
        row.personal_table_rows_max = rows
        row.personal_tables_max = tables


@pytest.fixture
def personal(api_env: dict[str, Any]) -> Iterator[Personal]:  # noqa: F811
    from contracts.dataset import DatasetSpec
    from db.models import CubeSnapshotPublication, LandingJob, TableAsset
    from db.space_models import Space, SpacePerson
    from modules.data_platform import repository
    from modules.data_platform.analytical_snapshot import namespace
    from modules.governance.spaces import ensure_personal

    tag = uuid.uuid4().hex[:8]
    who = f"qt_person_{tag}"
    p = Personal(who=who, space="", a=f"qt_a_{tag}", b=f"qt_b_{tag}", c=f"qt_c_{tag}")
    with api_env["factory"].begin() as s:
        ensure_personal(s, p.principal())
        p.space = s.scalar(select(Space.id).where(Space.kind == "personal", Space.owner_id == who))
        for tid in (p.a, p.b, p.c):
            repository.save_dataset(
                s,
                DatasetSpec.model_validate(
                    {
                        "id": tid,
                        "name": f"配额_{tid}",
                        "primary_key": [],
                        "uploads": True,
                        "space_id": p.space,
                        "columns": COLUMNS,
                    }
                ),
            )
    yield p
    _set_quota(api_env)
    tables = [p.a, p.b, p.c]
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
        s.execute(delete(Space).where(Space.id == p.space))
        s.execute(delete(SpacePerson).where(SpacePerson.user_id == who))


def _fake_rows(env: dict[str, Any], table: str, rows: int) -> None:

    from db.models import DataVersion

    with env["factory"].begin() as s:
        s.add(
            DataVersion(
                source_id=table,
                version_id="v_quota_fake",
                path="/nonexistent",
                status="ready",
                is_current=True,
                row_counts={table: rows},
            )
        )


def _upload(
    http: TestClient, headers: dict[str, str], table: str, n: int, mode: str = "full"
) -> Any:
    return http.post(
        "/api/v1/uploads",
        files={"file": ("上传.xlsx", _workbook([["name"], *[[f"r{i}"] for i in range(n)]]))},
        data={
            "payload": json.dumps(
                {
                    "dataset_id": table,
                    "name": "配额",
                    "sheet": "数据",
                    "primary_key": [],
                    "columns": COLUMNS,
                    "mode": mode,
                    "existing": True,
                }
            )
        },
        headers=headers,
    )


def _error(response: Any) -> dict[str, Any]:
    body: dict[str, Any] = response.json()["error"]
    return body


def _last_used(env: dict[str, Any], table: str) -> datetime | None:
    from db.models import TableAsset

    with env["engine"].connect() as conn:
        value: datetime | None = conn.execute(
            select(TableAsset.__table__.c.last_used_at).where(TableAsset.__table__.c.id == table)
        ).scalar_one()
    return value


def _set_last_used(env: dict[str, Any], table: str, value: datetime | None) -> None:
    from db.models import TableAsset

    with env["engine"].begin() as conn:
        conn.execute(
            TableAsset.__table__.update()
            .where(TableAsset.__table__.c.id == table)
            .values(last_used_at=value)
        )


def test_配额设置_平台管理员读写_普通用户403(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    personal: Personal,
) -> None:
    from modules.governance.tokens import issue_token

    admin = _auth(issue_token(actor_type="user", actor_id="dev", role="admin"))
    got = client.get("/api/v1/admin/storage-quota", headers=admin)
    assert got.status_code == 200, got.text
    assert got.json() == {"personal_table_rows_max": 2_000_000, "personal_tables_max": 100}
    saved = client.put(
        "/api/v1/admin/storage-quota",
        json={"personal_table_rows_max": 500, "personal_tables_max": 3},
        headers=admin,
    )
    assert saved.status_code == 200, saved.text
    assert client.get("/api/v1/admin/storage-quota", headers=admin).json() == {
        "personal_table_rows_max": 500,
        "personal_tables_max": 3,
    }
    bad = client.put(
        "/api/v1/admin/storage-quota",
        json={"personal_table_rows_max": 0, "personal_tables_max": 3},
        headers=admin,
    )
    assert bad.status_code == 422
    assert client.get("/api/v1/admin/storage-quota", headers=personal.token()).status_code == 403

    assert client.get("/api/v1/admin/log-retention", headers=admin).json()["query_log_days"] >= 1


def test_个人空间_超行数413_不入队_别的表算进去自己原来的不算(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    personal: Personal,
) -> None:
    _set_quota(api_env, rows=5)
    _fake_rows(api_env, personal.a, 4)

    over = _upload(client, personal.token(), personal.b, 2)
    assert over.status_code == 413, over.text
    error = _error(over)
    assert error["code"] == "STORAGE_QUOTA_EXCEEDED"
    assert "已用 4 行" in error["message"] and "最多 5 行" in error["message"]
    assert "复制到团队空间" in error["message"] and "删掉不用的表" in error["message"]
    assert error["params"] == {"kind": "rows", "used": 4, "incoming": 2, "limit": 5}
    assert _jobs(api_env, personal.b) == []

    assert _upload(client, personal.token(), personal.b, 1).status_code == 202

    assert _upload(client, personal.token(), personal.a, 4).status_code == 202


def test_个人空间_还没落地的上传也算进用量(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    personal: Personal,
) -> None:

    _set_quota(api_env, rows=5)
    assert _upload(client, personal.token(), personal.a, 3).status_code == 202
    over = _upload(client, personal.token(), personal.b, 3)
    assert over.status_code == 413, over.text
    assert _error(over)["params"] == {"kind": "rows", "used": 3, "incoming": 3, "limit": 5}
    assert _jobs(api_env, personal.b) == []
    assert _upload(client, personal.token(), personal.b, 2).status_code == 202


def test_个人空间_在途作业的表算一张_同一张表不和当前版本重复算(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    personal: Personal,
) -> None:
    _set_quota(api_env, tables=1)
    assert _upload(client, personal.token(), personal.a, 1).status_code == 202
    over = _upload(client, personal.token(), personal.b, 1)
    assert over.status_code == 413, over.text
    assert _error(over)["params"] == {"kind": "tables", "used": 1, "limit": 1}

    assert _upload(client, personal.token(), personal.a, 2).status_code == 202

    _set_quota(api_env, rows=10, tables=100)
    _fake_rows(api_env, personal.c, 4)
    assert _upload(client, personal.token(), personal.c, 2).status_code == 202

    over = _upload(client, personal.token(), personal.b, 5)
    assert over.status_code == 413, over.text
    assert _error(over)["params"] == {"kind": "rows", "used": 6, "incoming": 5, "limit": 10}
    assert _upload(client, personal.token(), personal.b, 4).status_code == 202


def test_个人空间_超张数413_已有数据的表照常能传(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    personal: Personal,
) -> None:
    _set_quota(api_env, tables=1)
    _fake_rows(api_env, personal.a, 1)

    over = _upload(client, personal.token(), personal.b, 1)
    assert over.status_code == 413, over.text
    error = _error(over)
    assert error["code"] == "STORAGE_QUOTA_EXCEEDED"
    assert error["params"] == {"kind": "tables", "used": 1, "limit": 1}
    assert "上限 1 张" in error["message"]
    assert _jobs(api_env, personal.b) == []

    assert _upload(client, personal.token(), personal.a, 2).status_code == 202


def test_团队空间不判断配额(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    world: World,  # noqa: F811
) -> None:
    _set_quota(api_env, rows=1, tables=1)
    try:
        response = _upload(client, world.token(world.editor), world.table, 3)
        assert response.status_code == 202, response.text
    finally:
        _set_quota(api_env)


def test_复制进个人空间也判断配额(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    personal: Personal,
    drain: Callable[[], None],  # noqa: F811
) -> None:
    assert _upload(client, personal.token(), personal.a, 3).status_code == 202
    drain()

    _set_quota(api_env, rows=5)
    over = client.post(
        "/api/v1/uploads/from-table",
        json={"source": personal.a, "target": personal.b},
        headers=personal.token(),
    )
    assert over.status_code == 413, over.text
    assert _error(over)["params"] == {"kind": "rows", "used": 3, "incoming": 3, "limit": 5}
    assert _jobs(api_env, personal.b) == []

    _set_quota(api_env, rows=6)
    ok = client.post(
        "/api/v1/uploads/from-table",
        json={"source": personal.a, "target": personal.b},
        headers=personal.token(),
    )
    assert ok.status_code == 202, ok.text


def test_上传成功记最近使用_我的数据表带上它(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    personal: Personal,
    drain: Callable[[], None],  # noqa: F811
) -> None:
    assert _last_used(api_env, personal.a) is None
    assert _upload(client, personal.token(), personal.a, 2).status_code == 202
    assert _last_used(api_env, personal.a) is None, "排进队列还不算，落地成功才算"
    drain()
    used = _last_used(api_env, personal.a)
    assert used is not None

    mine = client.get("/api/v1/datasets/mine", headers=personal.token())
    assert mine.status_code == 200, mine.text
    item = {i["id"]: i for i in mine.json()}[personal.a]
    assert item["space_kind"] == "personal"
    assert datetime.fromisoformat(item["last_used_at"]) == used


def _request_session(env: dict[str, Any]) -> Any:
    s = env["factory"]()
    s.info["tenant_id"] = "default"
    return s


def test_关联读表和table_describe记最近使用_不在请求事务里写(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    personal: Personal,
    drain: Callable[[], None],  # noqa: F811
) -> None:
    from modules.cube_gateway import joining
    from modules.governance import cube_context, table_describe

    assert _upload(client, personal.token(), personal.a, 2).status_code == 202
    drain()

    _set_last_used(api_env, personal.a, None)
    with _request_session(api_env) as s:
        cube_context.bind(s, personal.principal())
        s.info[joining.TABLE_RESOLVER](s, personal.a)
        assert not s.dirty, "不能把最近使用记成请求会话里的改动"

        assert _last_used(api_env, personal.a) is not None
        s.rollback()
    assert _last_used(api_env, personal.a) is not None, "请求回滚也不影响（不在请求事务里）"

    _set_last_used(api_env, personal.a, None)
    with _request_session(api_env) as s:
        out = table_describe.call(s, personal.principal(), {"table": personal.a}, space_id=None)
        assert out["rows"] == 2
    assert _last_used(api_env, personal.a) is not None


def test_最近使用按表节流_一小时内不再写_被锁着就跳过不等(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    personal: Personal,
    drain: Callable[[], None],  # noqa: F811
) -> None:
    from modules.governance import table_access, table_usage

    assert _upload(client, personal.token(), personal.a, 1).status_code == 202
    drain()

    recent = datetime.now(timezone.utc) - timedelta(minutes=10)
    _set_last_used(api_env, personal.a, recent)
    with _request_session(api_env) as s:
        table_access.table_file(s, personal.principal(), personal.a)
    assert _last_used(api_env, personal.a) == recent, "节流窗口内第二次不写"

    old = datetime.now(timezone.utc) - table_usage.EVERY - timedelta(minutes=1)
    _set_last_used(api_env, personal.a, old)

    def use() -> None:
        with _request_session(api_env) as s:
            table_access.table_file(s, personal.principal(), personal.a)

    with api_env["engine"].connect() as holder:
        holder.execute(
            text("SELECT id FROM table_asset WHERE id = :id FOR UPDATE"), {"id": personal.a}
        )
        worker = threading.Thread(target=use)
        worker.start()
        worker.join(timeout=5)
        waited = worker.is_alive()
        holder.rollback()
        worker.join()
    assert not waited, "行被别人锁着时要跳过，不能等锁"
    assert _last_used(api_env, personal.a) == old

    with _request_session(api_env) as s:
        table_access.table_file(s, personal.principal(), personal.a)
    after = _last_used(api_env, personal.a)
    assert after is not None and after > old
