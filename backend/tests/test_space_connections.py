import pytest
from pydantic import ValidationError

from contracts.space_connection import ConnectionScope


def legacy_share(db, registration: str, target: str, scope: dict) -> None:

    import json

    from sqlalchemy import text

    from modules.governance.space_connections import _scope_of

    stored = _scope_of(ConnectionScope(**scope), "")
    db.execute(
        text(
            "INSERT INTO space_connection_grant "
            "(registration_id, target_space_id, tables, all_tables, excluded, preview_all) "
            "VALUES (:r, :t, CAST(:tables AS jsonb), :a, CAST(:e AS jsonb), :p)"
        ),
        {
            "r": registration,
            "t": target,
            "tables": json.dumps(stored["tables"]),
            "a": stored["all_tables"],
            "e": json.dumps(stored["excluded"]),
            "p": stored["preview_all"],
        },
    )


@pytest.mark.parametrize(
    "tables",
    [[{"name": ""}], [{"name": "a\n"}], [{"name": "a"}, {"name": "a"}]],
)
def test_connection_scope_rejects_ambiguous_tables(tables):
    with pytest.raises(ValidationError):
        ConnectionScope(tables=tables)


def test_connection_scope_may_list_no_tables():

    assert ConnectionScope(tables=[]).tables == []


@pytest.mark.integration
def test_approved_reference_is_not_configuration_or_reshare_permission(connection_api, monkeypatch):
    from contracts.connection import ColumnRef, TableDetail, TableRef
    from modules.data_platform import connection as engine

    client, auth, source, table, db = connection_api

    def create(name):
        r = client.post("/api/v1/spaces", json={"name": name}, headers=auth(name))
        assert r.status_code == 201, r.text
        return r.json()["id"]

    owner, recipient = create("owner"), create("reader")
    base = f"/api/v1/spaces/{owner}/connections"
    scope = {"tables": [{"schema_name": "public", "name": table, "preview": True}]}
    assert (
        client.put(base + f"/{source}/registration", json=scope, headers=auth()).status_code == 403
    )
    result = client.put(base + f"/{source}/registration", json=scope, headers=auth(admin=True))
    assert result.status_code == 200, result.text
    registration = result.json()["id"]
    assert "dsn" not in result.text and "last_check_error" not in result.text

    gone = client.put(base + f"/{registration}/grants/{recipient}", json=scope, headers=auth())
    assert gone.status_code == 410 and "新建连接" in gone.text, gone.text
    legacy_share(db, registration, recipient, scope)
    received = f"/api/v1/spaces/{recipient}/connections"
    rows = client.get(received, headers=auth("reader"))
    assert rows.status_code == 200 and rows.json()[0]["shared"] is True

    seen = client.get(f"/api/v1/connections/{source}", headers=auth("reader"))
    assert seen.status_code == 200 and seen.json()["dsn"].endswith("://***"), seen.text
    assert (
        client.post(f"/api/v1/connections/{source}/check", headers=auth("reader")).status_code
        == 403
    )
    calls = []

    def describe(*args, **kwargs):
        calls.append(kwargs)
        return TableDetail(
            table=TableRef(name=table, schema_name="public"),
            columns=[ColumnRef(name="amount", type="NUMERIC")],
            sample=[{"amount": "9007199254740993.123456"}],
        )

    monkeypatch.setattr(engine, "describe", describe)
    preview = received + f"/{registration}/tables/{table}/preview"
    assert (
        client.get(preview, params={"schema": "other"}, headers=auth("reader")).status_code == 403
    )
    assert not calls
    assert (
        client.get(preview, params={"schema": "public"}, headers=auth("reader")).json()["sample"][
            0
        ]["amount"]
        == "9007199254740993.123456"
    )
    assert len(calls) == 1
    assert (
        client.delete(base + f"/{registration}/grants/{recipient}", headers=auth()).status_code
        == 204
    )
    assert (
        client.get(preview, params={"schema": "public"}, headers=auth("reader")).status_code == 404
    )
    assert len(calls) == 1


@pytest.mark.integration
@pytest.mark.parametrize("archived_side", ["source", "recipient"])
@pytest.mark.parametrize("during_preview", [False, True])
def test_shared_preview_rechecks_both_archive_endpoints(
    connection_api, monkeypatch, archived_side, during_preview
):
    from sqlalchemy import text

    from contracts.connection import TableDetail, TableRef
    from modules.data_platform import connection as engine

    client, auth, source, table, db = connection_api
    owner = client.post("/api/v1/spaces", json={"name": "source"}, headers=auth()).json()["id"]
    recipient = client.post(
        "/api/v1/spaces", json={"name": "recipient"}, headers=auth("reader")
    ).json()["id"]
    base = f"/api/v1/spaces/{owner}/connections"
    scope = {"tables": [{"schema_name": "public", "name": table, "preview": True}]}
    registered = client.put(base + f"/{source}/registration", json=scope, headers=auth(admin=True))
    assert registered.status_code == 200, registered.text
    registration = registered.json()["id"]
    legacy_share(db, registration, recipient, scope)
    archived = owner if archived_side == "source" else recipient
    calls = []

    def describe(*args, **kwargs):
        calls.append(1)
        if during_preview:
            db.execute(text("UPDATE workspace SET archived=true WHERE id=:id"), {"id": archived})
        return TableDetail(table=TableRef(name=table, schema_name="public"), sample=[{"id": 1}])

    monkeypatch.setattr(engine, "describe", describe)
    preview = f"/api/v1/spaces/{recipient}/connections/{registration}/tables/{table}/preview"
    if not during_preview:
        db.execute(text("UPDATE workspace SET archived=true WHERE id=:id"), {"id": archived})
    response = client.get(preview, params={"schema": "public"}, headers=auth("reader"))
    assert response.status_code == 403, response.text
    assert calls == ([1] if during_preview else [])


@pytest.mark.integration
def test_preview_rechecks_config_and_masks_external_errors(connection_api, monkeypatch):
    from sqlalchemy import text

    from contracts.errors import InvalidRequestError
    from modules.data_platform import connection as engine

    client, auth, source, table, db = connection_api
    sid = client.post("/api/v1/spaces", json={"name": "A"}, headers=auth()).json()["id"]
    base = f"/api/v1/spaces/{sid}/connections"
    scope = {"tables": [{"schema_name": "public", "name": table, "preview": True}]}
    r = client.put(base + f"/{source}/registration", json=scope, headers=auth(admin=True))
    assert r.status_code == 200, r.text
    registration = r.json()["id"]
    preview = base + f"/{registration}/tables/{table}/preview"
    calls = []

    def fail(*args, **kwargs):
        calls.append(1)
        raise InvalidRequestError("driver failed: password=private-token")

    monkeypatch.setattr(engine, "describe", fail)
    result = client.get(preview, params={"schema": "public"}, headers=auth())
    assert result.status_code == 502 and "private-token" not in result.text
    db.execute(
        text("UPDATE data_connection SET dsn = dsn || '?changed=1' WHERE id=:id"), {"id": source}
    )
    assert client.get(preview, params={"schema": "public"}, headers=auth()).status_code == 409
    assert len(calls) == 1
    assert client.get(base, headers=auth(tenant="foreign")).status_code in (403, 404)


@pytest.mark.integration
def test_real_postgresql_preview_keeps_decimal_and_disabled_source_is_denied(connection_api):
    from sqlalchemy import create_engine, text

    from core.settings import get_settings

    client, auth, source, table, db = connection_api

    actual_table = table + "_real"
    engine = create_engine(get_settings().database_url)
    with engine.begin() as external:
        external.execute(text(f'CREATE TABLE "{actual_table}" (amount numeric(38,6))'))
        external.execute(text(f'INSERT INTO "{actual_table}" VALUES (9007199254740993.123456)'))
    try:
        sid = client.post("/api/v1/spaces", json={"name": "真实预览"}, headers=auth()).json()["id"]
        base = f"/api/v1/spaces/{sid}/connections"
        result = client.put(
            base + f"/{source}/registration",
            json={"tables": [{"schema_name": "public", "name": actual_table, "preview": True}]},
            headers=auth(admin=True),
        )
        assert result.status_code == 200, result.text
        preview = base + f"/{result.json()['id']}/tables/{actual_table}/preview"
        result = client.get(preview, params={"schema": "public"}, headers=auth())
        assert result.status_code == 200, result.text
        assert result.json()["sample"] == [{"amount": "9007199254740993.123456"}]
        db.execute(text("UPDATE data_connection SET enabled=false WHERE id=:id"), {"id": source})
        assert client.get(preview, params={"schema": "public"}, headers=auth()).status_code == 404
    finally:
        with engine.begin() as external:
            external.execute(text(f'DROP TABLE "{actual_table}"'))
        engine.dispose()


@pytest.mark.integration
def test_grant_revoked_during_preview_cannot_return_rows(connection_api, monkeypatch):
    from sqlalchemy import text

    from contracts.connection import TableDetail, TableRef
    from modules.data_platform import connection as engine

    client, auth, source, table, db = connection_api
    owner = client.post("/api/v1/spaces", json={"name": "A"}, headers=auth()).json()["id"]
    target = client.post("/api/v1/spaces", json={"name": "B"}, headers=auth("reader")).json()["id"]
    base = f"/api/v1/spaces/{owner}/connections"
    scope = {"tables": [{"schema_name": "public", "name": table, "preview": True}]}
    registration = client.put(
        base + f"/{source}/registration", json=scope, headers=auth(admin=True)
    ).json()["id"]
    legacy_share(db, registration, target, scope)

    def revoke_during_read(*args, **kwargs):
        db.execute(
            text("DELETE FROM space_connection_grant WHERE registration_id=:id"),
            {"id": registration},
        )
        return TableDetail(table=TableRef(name=table), sample=[{"private": "data"}])

    monkeypatch.setattr(engine, "describe", revoke_during_read)
    result = client.get(
        f"/api/v1/spaces/{target}/connections/{registration}/tables/{table}/preview",
        params={"schema": "public"},
        headers=auth("reader"),
    )
    assert result.status_code == 404 and "private" not in result.text


@pytest.mark.integration
def test_space_preview_budget_rejects_concurrent_read_before_connecting(
    connection_api, monkeypatch
):
    from sqlalchemy import create_engine, text

    from core.settings import get_settings
    from modules.data_platform import connection as engine

    client, auth, source, table, db = connection_api
    sid = client.post("/api/v1/spaces", json={"name": "A"}, headers=auth()).json()["id"]
    base = f"/api/v1/spaces/{sid}/connections"
    scope = {"tables": [{"schema_name": "public", "name": table, "preview": True}]}
    registration = client.put(
        base + f"/{source}/registration", json=scope, headers=auth(admin=True)
    ).json()["id"]
    calls = []
    from contracts.connection import TableDetail, TableRef

    def describe(*args, **kwargs):
        calls.append(True)
        return TableDetail(table=TableRef(name=table))

    monkeypatch.setattr(engine, "describe", describe)
    lock_engine = create_engine(get_settings().database_url)
    with lock_engine.begin() as holder:
        holder.execute(
            text("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))"),
            {"key": "space-preview:" + sid},
        )
        result = client.get(
            base + f"/{registration}/tables/{table}/preview",
            params={"schema": "public"},
            headers=auth(),
        )
        assert result.status_code == 429 and calls == []
    lock_engine.dispose()


@pytest.mark.integration
def test_space_members_read_their_space_connection_without_platform_admin(connection_api):

    from sqlalchemy import text

    client, auth, _source, table, db = connection_api
    created = client.post("/api/v1/spaces", json={"name": "仓库"}, headers=auth("builder"))
    assert created.status_code == 201, created.text
    space = created.json()["id"]
    own = "own_" + table
    db.execute(
        text(
            "INSERT INTO data_connection (id,tenant_id,name,description,kind,dsn,default_schema,"
            "read_only,enabled,last_check_error,space_id) VALUES "
            "(:id,'default','空间里的连接','','postgresql',:dsn,'public',true,true,'',:space)"
        ),
        {
            "id": own,
            "dsn": str(db.engine.url.render_as_string(hide_password=False)),
            "space": space,
        },
    )
    base = f"/api/v1/connections/{own}"
    listed = client.get("/api/v1/connections", headers=auth("builder"))
    assert listed.status_code == 200 and own in [c["spec"]["id"] for c in listed.json()]
    assert client.get(base, headers=auth("builder")).status_code == 200
    tables = client.get(base + "/tables", params={"schema": "public"}, headers=auth("builder"))
    assert tables.status_code == 200, tables.text
    assert "alembic_version" in [t["name"] for t in tables.json()]

    assert client.get(base, headers=auth("stranger")).status_code in (403, 404)

    assert client.get(f"/api/v1/connections/{_source}", headers=auth("loner")).status_code == 403

    assert client.post(f"{base}/check", headers=auth("builder")).status_code == 200
    assert client.post(f"{base}/check", headers=auth("stranger")).status_code in (403, 404)


@pytest.mark.integration
def test_space_people_maintain_their_own_connections_but_not_platform_ones(connection_api):

    client, auth, _source, table, db = connection_api
    created = client.post("/api/v1/spaces", json={"name": "自建连接"}, headers=auth("builder"))
    assert created.status_code == 201, created.text
    space = created.json()["id"]
    code = "mine_" + table
    spec = {
        "id": code,
        "name": "我自己的库",
        "kind": "postgresql",
        "dsn": "postgresql+psycopg://u@127.0.0.1:1/x",
        "space_id": space,
    }
    made = client.put(
        f"/api/v1/connections/{code}", params={"create": "true"}, json=spec, headers=auth("builder")
    )
    assert made.status_code == 200, made.text
    conn_id = made.json()["id"]
    renamed = client.put(
        f"/api/v1/connections/{conn_id}",
        json={**made.json(), "name": "改个名"},
        headers=auth("builder"),
    )
    assert renamed.status_code == 200 and renamed.json()["name"] == "改个名", renamed.text

    other = {**spec, "id": code + "_x"}
    assert client.put(
        f"/api/v1/connections/{code}_x",
        params={"create": "true"},
        json=other,
        headers=auth("stranger"),
    ).status_code in (403, 404)
    assert client.delete(
        f"/api/v1/connections/{conn_id}", headers=auth("stranger")
    ).status_code in (
        403,
        404,
    )

    platform = {**spec, "id": code + "_p", "space_id": None}
    denied = client.put(
        f"/api/v1/connections/{code}_p",
        params={"create": "true"},
        json=platform,
        headers=auth("builder"),
    )
    assert denied.status_code == 403, denied.text
    gone = client.delete(
        f"/api/v1/connections/{conn_id}",
        params={"recycle": "false", "confirmation": "确认删除"},
        headers=auth("builder"),
    )

    assert gone.status_code == 403
    assert (
        client.delete(f"/api/v1/connections/{conn_id}", headers=auth("builder")).status_code == 204
    )


@pytest.mark.integration
def test_sql_console_is_for_people_with_dataset_rights_in_a_team_space(connection_api):

    client, auth, *_ = connection_api
    created = client.post("/api/v1/spaces", json={"name": "分析组"}, headers=auth("analyst"))
    assert created.status_code == 201, created.text
    assert client.get("/api/v1/sql/schema", headers=auth("analyst")).status_code == 200
    denied = client.get("/api/v1/sql/schema", headers=auth("loner"))
    assert denied.status_code == 403 and "预览数据集" in denied.json()["error"]["message"]


@pytest.mark.integration
def test_a_space_registers_its_own_connection_without_platform_admin(connection_api):

    client, auth, _source, table, db = connection_api
    space = client.post("/api/v1/spaces", json={"name": "自登记"}, headers=auth("builder")).json()[
        "id"
    ]
    other = client.post("/api/v1/spaces", json={"name": "别处"}, headers=auth("builder")).json()[
        "id"
    ]
    code = "own_" + table
    spec = {
        "id": code,
        "name": "自己的数仓",
        "kind": "postgresql",
        "dsn": "postgresql+psycopg://u@127.0.0.1:1/x",
        "space_id": space,
    }
    made = client.put(
        f"/api/v1/connections/{code}", params={"create": "true"}, json=spec, headers=auth("builder")
    )
    assert made.status_code == 200, made.text
    conn_id = made.json()["id"]
    scope = {"all_tables": True}
    own = client.put(
        f"/api/v1/spaces/{space}/connections/{conn_id}/registration",
        json=scope,
        headers=auth("builder"),
    )
    assert own.status_code == 200, own.text
    cross = client.put(
        f"/api/v1/spaces/{other}/connections/{conn_id}/registration",
        json=scope,
        headers=auth("builder"),
    )
    assert cross.status_code == 403, cross.text

    hive = {
        **spec,
        "id": code + "_h",
        "kind": "hive",
        "dsn": "impala://u@127.0.0.1:1/default?auth_mechanism=PLAIN",
        "direct_query": True,
    }
    saved = client.put(
        f"/api/v1/connections/{code}_h",
        params={"create": "true"},
        json=hive,
        headers=auth("builder"),
    )
    assert saved.status_code == 200, saved.text
    listed = client.get(f"/api/v1/spaces/{space}/connections", headers=auth("builder")).json()
    assert saved.json()["id"] in {c["connection_id"] for c in listed}, listed


@pytest.mark.integration
def test_a_member_made_space_admin_maintains_connections(connection_api):

    client, auth, _source, table, _db = connection_api
    sid = client.post("/api/v1/spaces", json={"name": "拉人进来"}, headers=auth()).json()["id"]
    roles = client.get(f"/api/v1/spaces/{sid}/roles", headers=auth()).json()
    role = next(r["id"] for r in roles if r["system"] == "space_admin")
    client.get("/api/v1/spaces", headers=auth("helper"))
    put = client.put(
        f"/api/v1/spaces/{sid}/members/{table.removeprefix('preview_')}helper",
        headers=auth(),
        json={"actions": [], "role_ids": [role]},
    )
    assert put.status_code == 200, put.text
    code = "helper_" + table
    spec = {
        "id": code,
        "name": "成员建的库",
        "kind": "postgresql",
        "dsn": "postgresql+psycopg://u@127.0.0.1:1/x",
        "space_id": sid,
    }
    made = client.put(
        f"/api/v1/connections/{code}", params={"create": "true"}, json=spec, headers=auth("helper")
    )
    assert made.status_code == 200, made.text
    conn_id = made.json()["id"]
    listed = client.get("/api/v1/connections", headers=auth("helper"))
    assert conn_id in {row["spec"]["id"] for row in listed.json()}, listed.text
    renamed = client.put(
        f"/api/v1/connections/{conn_id}",
        json={**made.json(), "name": "改个名"},
        headers=auth("helper"),
    )
    assert renamed.status_code == 200, renamed.text

    assert (
        client.post(f"/api/v1/connections/{conn_id}/check", headers=auth("helper")).status_code
        == 200
    )
    assert (
        client.delete(f"/api/v1/connections/{conn_id}", headers=auth("helper")).status_code == 204
    )


def _direct_spec(code: str, space: str) -> dict:
    return {
        "id": code,
        "name": "数仓",
        "kind": "hive",
        "dsn": "impala://u@127.0.0.1:1/default?auth_mechanism=PLAIN",
        "space_id": space,
        "direct_query": True,
    }


@pytest.mark.integration
def test_saving_with_direct_on_registers_without_share_right(connection_api):

    client, auth, _source, table, _db = connection_api
    sid = client.post("/api/v1/spaces", json={"name": "只能编辑"}, headers=auth()).json()["id"]
    roles = client.get(f"/api/v1/spaces/{sid}/roles", headers=auth()).json()

    role = next(r["id"] for r in roles if r["system"] == "data_engineer")
    client.get("/api/v1/spaces", headers=auth("editor"))
    put = client.put(
        f"/api/v1/spaces/{sid}/members/{table.removeprefix('preview_')}editor",
        headers=auth(),
        json={"actions": [], "role_ids": [role]},
    )
    assert put.status_code == 200, put.text
    code = "ed_" + table
    saved = client.put(
        f"/api/v1/connections/{code}",
        params={"create": "true"},
        json=_direct_spec(code, sid),
        headers=auth("editor"),
    )
    assert saved.status_code == 200, saved.text
    listed = client.get(f"/api/v1/spaces/{sid}/connections", headers=auth()).json()
    assert saved.json()["id"] in {c["connection_id"] for c in listed}, listed


@pytest.mark.integration
def test_editing_own_connection_keeps_it_usable(connection_api):

    client, auth, _source, table, _db = connection_api
    sid = client.post("/api/v1/spaces", json={"name": "改配置"}, headers=auth("builder")).json()[
        "id"
    ]
    code = "rf_" + table
    saved = client.put(
        f"/api/v1/connections/{code}",
        params={"create": "true"},
        json=_direct_spec(code, sid),
        headers=auth("builder"),
    )
    assert saved.status_code == 200, saved.text
    conn_id = saved.json()["id"]
    listed = client.get(f"/api/v1/spaces/{sid}/connections", headers=auth("builder")).json()
    reg = next(c["id"] for c in listed if c["connection_id"] == conn_id)
    tables = f"/api/v1/spaces/{sid}/connections/{reg}/tables"
    assert client.get(tables, headers=auth("builder")).status_code == 200
    changed = client.put(
        f"/api/v1/connections/{conn_id}",
        json={**saved.json(), "name": "改个名"},
        headers=auth("builder"),
    )
    assert changed.status_code == 200, changed.text
    assert client.get(tables, headers=auth("builder")).status_code == 200


@pytest.mark.integration
def test_revoked_registration_is_not_recreated_by_a_later_save(connection_api):

    client, auth, _source, table, _db = connection_api
    sid = client.post("/api/v1/spaces", json={"name": "撤销"}, headers=auth("builder")).json()["id"]
    code = "rv_" + table
    saved = client.put(
        f"/api/v1/connections/{code}",
        params={"create": "true"},
        json=_direct_spec(code, sid),
        headers=auth("builder"),
    )
    assert saved.status_code == 200, saved.text
    conn_id = saved.json()["id"]
    listed = client.get(f"/api/v1/spaces/{sid}/connections", headers=auth("builder")).json()
    reg = next(c["id"] for c in listed if c["connection_id"] == conn_id)
    gone = client.delete(
        f"/api/v1/spaces/{sid}/connections/{reg}/registration", headers=auth("builder")
    )
    assert gone.status_code == 204, gone.text
    again = client.put(
        f"/api/v1/connections/{conn_id}",
        json={**saved.json(), "name": "改个名"},
        headers=auth("builder"),
    )
    assert again.status_code == 200, again.text
    listed = client.get(f"/api/v1/spaces/{sid}/connections", headers=auth("builder")).json()
    assert conn_id not in {c["connection_id"] for c in listed}, listed


@pytest.mark.integration
def test_non_default_tenant_does_not_auto_register(connection_api):

    from sqlalchemy import text
    from sqlalchemy.orm import Session

    from modules.governance import space_connections
    from modules.governance.tokens import Principal

    client, auth, _source, table, db = connection_api
    created = client.post(
        "/api/v1/spaces", json={"name": "外租户"}, headers=auth("builder", tenant="foreign")
    )
    assert created.status_code == 201, created.text
    sid = created.json()["id"]
    conn_id = "ft_" + table
    db.execute(
        text(
            "INSERT INTO data_connection (id,tenant_id,name,description,kind,dsn,default_schema,"
            "read_only,enabled,last_check_error,space_id,direct_query) VALUES "
            "(:id,'foreign','外租户数仓','','hive','impala://u@127.0.0.1:1/default',"
            "'default',true,true,'',:space,true)"
        ),
        {"id": conn_id, "space": sid},
    )
    owner = Principal(
        actor_type="user",
        actor_id=table.removeprefix("preview_") + "builder",
        role="viewer",
        tenant_id="foreign",
    )
    with Session(bind=db, info={"tenant_id": "foreign"}) as session:
        space_connections.ensure_registered(session, owner, conn_id)
        rows = session.execute(
            text("SELECT count(*) FROM space_connection WHERE connection_id = :id"),
            {"id": conn_id},
        ).scalar()
    assert rows == 0


@pytest.mark.integration
def test_connections_are_no_longer_shared_to_other_spaces(connection_api):

    client, auth, _source, table, _db = connection_api
    space = client.post(
        "/api/v1/spaces", json={"name": "自登记源"}, headers=auth("builder")
    ).json()["id"]
    target = client.post(
        "/api/v1/spaces", json={"name": "别人家"}, headers=auth("stranger")
    ).json()["id"]
    code = "share_" + table
    spec = {
        "id": code,
        "name": "自己的库",
        "kind": "postgresql",
        "dsn": "postgresql+psycopg://u@127.0.0.1:1/x",
        "space_id": space,
    }
    made = client.put(
        f"/api/v1/connections/{code}", params={"create": "true"}, json=spec, headers=auth("builder")
    )
    assert made.status_code == 200, made.text
    base = f"/api/v1/spaces/{space}/connections"
    own = client.put(
        base + f"/{made.json()['id']}/registration",
        json={"all_tables": True},
        headers=auth("builder"),
    )
    assert own.status_code == 200, own.text
    shared = client.put(
        base + f"/{own.json()['id']}/grants/{target}",
        json={"all_tables": True},
        headers=auth("builder"),
    )
    assert shared.status_code == 410, shared.text
    by_admin = client.put(
        base + f"/{own.json()['id']}/grants/{target}",
        json={"all_tables": True},
        headers=auth(admin=True),
    )
    assert by_admin.status_code == 410, by_admin.text
    received = client.get(f"/api/v1/spaces/{target}/connections", headers=auth("stranger"))
    assert received.status_code == 200 and received.json() == [], received.text
