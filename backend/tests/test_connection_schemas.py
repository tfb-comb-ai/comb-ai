from __future__ import annotations

from typing import Any

import pytest

from contracts.connection import DIALECTS, ConnectionSpec, SchemaRef
from contracts.errors import AppError
from modules.data_platform import connection as engine


class _Inspector:
    def __init__(self, names: list[str], default: str | None = None) -> None:
        self.names = names
        self.default_schema_name = default

    def get_schema_names(self) -> list[str]:
        return self.names


class _Rows:
    def __init__(self, rows: list[tuple[str]]) -> None:
        self.rows = rows

    def exec_driver_sql(self, sql: str) -> list[tuple[str]]:
        self.asked = sql
        return self.rows

    def __enter__(self) -> _Rows:
        return self

    def __exit__(self, *exc: object) -> None:
        return None


class _Engine:
    def __init__(self, conn: _Rows | None = None) -> None:
        self.conn = conn or _Rows([])

    def connect(self) -> _Rows:
        return self.conn


def _spec(kind: str, default_schema: str = "") -> ConnectionSpec:

    return ConnectionSpec(
        id="c1",
        name="连接",
        kind=kind,  # type: ignore[arg-type]
        dsn=f"{DIALECTS[kind]}://h/d",
        default_schema=default_schema,
    )


def test_系统库不出现在库树里_默认库排第一(monkeypatch: pytest.MonkeyPatch) -> None:
    names = ["z_biz", "information_schema", "sales", "pg_catalog", "pg_toast"]
    monkeypatch.setattr(engine, "inspect", lambda _e: _Inspector(names, default="sales"))
    result = engine._list_schemas(_Engine(), _spec("postgresql"))
    assert [(s.name, s.is_default) for s in result] == [("sales", True), ("z_biz", False)]


def test_Impala和StarRocks自带的内部库也不出现在库树里(monkeypatch: pytest.MonkeyPatch) -> None:

    names = ["dwd", "_impala_builtins", "_statistics_", "_Impala_Builtins", "ods"]
    monkeypatch.setattr(engine, "inspect", lambda _e: _Inspector(names, default="dwd"))
    result = engine._list_schemas(_Engine(), _spec("impala"))
    assert [s.name for s in result] == ["dwd", "ods"]


def test_连接上配的默认库优先于驱动报的默认库(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(engine, "inspect", lambda _e: _Inspector(["a", "b"], default="a"))
    result = engine._list_schemas(_Engine(), _spec("mysql", default_schema="b"))
    assert [(s.name, s.is_default) for s in result] == [("b", True), ("a", False)]


def test_Oracle用专门的查询_过滤掉系统用户(monkeypatch: pytest.MonkeyPatch) -> None:
    conn = _Rows([("HR",), ("APP",)])
    monkeypatch.setattr(engine, "inspect", lambda _e: _Inspector(["sys", "hr"], default="hr"))
    result = engine._list_schemas(_Engine(conn), _spec("oracle"))

    assert [(s.name, s.is_default) for s in result] == [("HR", True), ("APP", False)]
    assert "oracle_maintained" in conn.asked.lower()


def test_列库失败抛带原因的业务错误(monkeypatch: pytest.MonkeyPatch) -> None:
    from sqlalchemy.exc import OperationalError

    class _Boom:
        default_schema_name = None

        def get_schema_names(self) -> Any:
            raise OperationalError("SHOW DATABASES", {}, Exception("permission denied"))

    monkeypatch.setattr(engine, "inspect", lambda _e: _Boom())
    with pytest.raises(AppError, match="列库失败"):
        engine._list_schemas(_Engine(), _spec("mysql"))


@pytest.mark.integration
def test_schemas的鉴权等级和list_tables一致_有view无use被拒(
    connection_api: Any, monkeypatch: pytest.MonkeyPatch
) -> None:

    client, auth, _source, _table, _db = connection_api
    admin = auth("schemas_guard", admin=True)
    space = client.post(
        "/api/v1/spaces", json={"name": "库枚举守卫", "kind": "team"}, headers=admin
    )
    assert space.status_code == 201, space.text
    sid = space.json()["id"]
    cid = "guard_" + sid[:12]
    saved = client.put(
        f"/api/v1/connections/{cid}",
        params={"create": "true"},
        json={
            "id": cid,
            "name": "库枚举守卫",
            "kind": "postgresql",
            "dsn": "postgresql://h/d",
            "space_id": sid,
        },
        headers=admin,
    )
    assert saved.status_code == 200, saved.text

    monkeypatch.setattr(engine, "list_schemas", lambda *_a, **_k: [SchemaRef(name="hive_a")])
    monkeypatch.setattr(engine, "list_tables", lambda *_a, **_k: [])
    me = client.get("/api/v1/auth/me", headers=admin).json()["actor_id"]
    access_url = f"/api/v1/spaces/{sid}/resources/connection/{cid}/access"

    def set_use_denied(denied: bool) -> Any:
        revision = client.get(access_url, headers=admin).json()["revision"]
        rules = (
            [{"subject_type": "user", "subject_id": me, "actions": ["use"], "effect": "deny"}]
            if denied
            else []
        )
        return client.put(
            access_url,
            json={"expected_revision": revision, "inherit": True, "grants": rules},
            headers=admin,
        )

    denied = set_use_denied(True)
    assert denied.status_code == 200, denied.text

    base = f"/api/v1/connections/{cid}"

    assert client.get(base, headers=admin).status_code == 200
    assert client.get(base + "/tables", headers=admin).status_code == 403
    assert client.get(base + "/schemas", headers=admin).status_code == 403

    lifted = set_use_denied(False)
    assert lifted.status_code == 200, lifted.text
    assert client.get(base + "/tables", headers=admin).status_code == 200
    allowed = client.get(base + "/schemas", headers=admin)
    assert allowed.status_code == 200, allowed.text
    assert [s["name"] for s in allowed.json()] == ["hive_a"]
