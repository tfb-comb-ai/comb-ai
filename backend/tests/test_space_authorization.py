from contextlib import contextmanager
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, delete, event, text
from sqlalchemy.orm import sessionmaker

from apps.api.deps import get_session
from apps.api.main import create_app
from contracts.errors import NotFoundError
from core.settings import get_settings
from db.models import SemanticModel
from db.space_models import SpaceMember
from modules.governance.authorization import has_resource
from modules.governance.spaces import require_space
from modules.governance.tokens import Principal, issue_token


@pytest.fixture
def authorization_api(monkeypatch):
    monkeypatch.setenv("DEV_SKIP_AUTH", "false")
    get_settings.cache_clear()
    engine = create_engine(get_settings().database_url)
    factory = sessionmaker(engine, expire_on_commit=False)
    tenant = "acl_" + uuid4().hex[:12]
    app = create_app()

    if not any(getattr(route, "path", "").endswith("/permission-catalog") for route in app.routes):
        from apps.api.routers.authorization import router

        app.include_router(router, prefix="/api/v1")

    def sessions():
        with factory.begin() as session:
            yield session

    app.dependency_overrides[get_session] = sessions

    def auth(user="owner", admin=False):
        return {
            "Authorization": "Bearer "
            + issue_token(
                actor_type="user",
                actor_id=user,
                role="admin" if admin else "viewer",
                tenant_id=tenant,
                scopes=("spaces.create",),
            )
        }

    with TestClient(app) as client:
        response = client.post("/api/v1/spaces", json={"name": "授权测试"}, headers=auth())
        assert response.status_code == 201, response.text
        sid = response.json()["id"]
        for user in ("reader", "delegate"):
            client.get("/api/v1/spaces", headers=auth(user))
            response = client.put(
                f"/api/v1/spaces/{sid}/members/{user}",
                json={"actions": []},
                headers=auth(),
            )
            assert response.status_code == 200, response.text
        mid = "model_" + uuid4().hex[:12]
        with factory.begin() as session:
            session.info["tenant_id"] = tenant
            session.add(
                SemanticModel(
                    id=mid, tenant_id=tenant, space_id=sid, draft={"name": "测试模型"}, revision=1
                )
            )
        yield client, auth, sid, mid, contextmanager(sessions), tenant
    with engine.begin() as conn:
        conn.execute(text("DELETE FROM semantic_model WHERE tenant_id=:tenant"), {"tenant": tenant})
        conn.execute(
            text("DELETE FROM audit_log WHERE detail->>'tenant_id'=:tenant"), {"tenant": tenant}
        )
        conn.execute(text("DELETE FROM workspace WHERE tenant_id=:tenant"), {"tenant": tenant})
        conn.execute(
            text("DELETE FROM workspace_person WHERE tenant_id=:tenant"), {"tenant": tenant}
        )
    engine.dispose()
    get_settings.cache_clear()


def make_role(client, auth, sid, actions):
    result = client.post(
        f"/api/v1/spaces/{sid}/roles", headers=auth(), json={"name": "建模者", "actions": actions}
    )
    assert result.status_code == 201, result.text
    return result.json()


@pytest.mark.integration
def test_named_roles_and_groups_are_real_and_revoke_immediately(authorization_api):
    client, auth, sid, mid, sessions, tenant = authorization_api
    base = f"/api/v1/spaces/{sid}"
    role = make_role(client, auth, sid, ["models.view", "models.edit"])
    group = client.post(
        base + "/groups",
        headers=auth(),
        json={
            "name": "分析师",
            "role_ids": [role["id"]],
            "member_ids": ["reader"],
        },
    )
    assert group.status_code == 201, group.text
    group = group.json()
    result = client.get(base + "/members/reader/access", headers=auth())
    assert result.status_code == 200, result.text
    model = next(r for r in result.json()["resources"] if r["id"] == mid)
    assert "edit" in model["permissions"]
    decision = next(d for d in model["explanation"] if d["action"] == "edit")
    assert any(s["kind"] == "group_role" and s["id"] == role["id"] for s in decision["sources"])
    with sessions() as session:
        session.info["tenant_id"] = tenant
        from modules.governance.authorization import require_resource

        assert (
            require_resource(
                session,
                Principal(actor_type="user", actor_id="reader", role="viewer", tenant_id=tenant),
                "model",
                mid,
                "edit",
            ).id
            == mid
        )
    assert (
        client.put(
            base + f"/groups/{group['id']}",
            headers=auth(),
            json={
                "name": "分析师",
                "role_ids": [role["id"]],
                "member_ids": [],
                "expected_revision": group["revision"],
            },
        ).status_code
        == 200
    )
    with sessions() as session:
        session.info["tenant_id"] = tenant
        from contracts.errors import ForbiddenError
        from modules.governance.authorization import require_resource

        with pytest.raises(ForbiddenError):
            require_resource(
                session,
                Principal(actor_type="user", actor_id="reader", role="viewer", tenant_id=tenant),
                "model",
                mid,
                "edit",
            )


@pytest.mark.integration
def test_stop_inheritance_requires_direct_access_and_owner_can_restore(authorization_api):
    client, auth, sid, mid, sessions, tenant = authorization_api
    base = f"/api/v1/spaces/{sid}"
    role = make_role(client, auth, sid, ["models.view", "models.edit"])
    assert (
        client.put(
            base + "/members/reader",
            headers=auth(),
            json={
                "actions": [],
                "role_ids": [role["id"]],
            },
        ).status_code
        == 200
    )
    access = base + f"/resources/model/{mid}/access"
    saved = client.put(access, headers=auth(), json={"inherit": False, "grants": []})
    assert saved.status_code == 200, saved.text
    assert "edit" not in saved.json()["allowed_actions"]
    assert "manage" in saved.json()["allowed_actions"]
    result = client.get(access, headers=auth(), params={"user_id": "reader"})
    assert result.status_code == 200 and result.json()["allowed_actions"] == []
    updated = client.put(
        access,
        headers=auth(),
        json={
            "expected_revision": saved.json()["revision"],
            "inherit": False,
            "grants": [{"subject_type": "user", "subject_id": "reader", "actions": ["view"]}],
        },
    )
    assert updated.status_code == 200, updated.text
    result = client.get(access, headers=auth(), params={"user_id": "reader"})
    assert result.json()["allowed_actions"] == ["view"]
    assert (
        client.put(access, headers=auth(), json={"inherit": True, "grants": []}).status_code == 409
    )
    restored = client.put(
        access,
        headers=auth(),
        json={
            "expected_revision": updated.json()["revision"],
            "inherit": True,
            "grants": [],
        },
    )
    assert restored.status_code == 200 and "edit" in restored.json()["allowed_actions"]


@pytest.mark.integration
def test_roles_reject_owner_and_delegates_cannot_escalate(authorization_api):
    client, auth, sid, mid, sessions, tenant = authorization_api
    base = f"/api/v1/spaces/{sid}"
    assert (
        client.post(
            base + "/roles",
            headers=auth(),
            json={
                "name": "所有者",
                "actions": ["space.manage"],
            },
        ).status_code
        == 422
    )
    role = make_role(client, auth, sid, ["roles.manage", "members.manage"])
    assert (
        client.put(
            base + "/members/delegate",
            headers=auth(),
            json={
                "actions": [],
                "role_ids": [role["id"]],
            },
        ).status_code
        == 200
    )
    assert (
        client.post(
            base + "/roles",
            headers=auth("delegate"),
            json={
                "name": "发布者",
                "actions": ["models.publish"],
            },
        ).status_code
        == 403
    )
    assert client.get(base + "/resources", headers=auth("stranger")).status_code == 404

    assert client.get(base + "/resources", headers=auth("stranger", admin=True)).status_code == 200


@pytest.mark.integration
def test_permission_catalog_marks_platform_execution_limits(authorization_api):
    client, auth, sid, mid, sessions, tenant = authorization_api
    result = client.get(f"/api/v1/spaces/{sid}/permission-catalog", headers=auth())
    assert result.status_code == 200, result.text
    catalog = {r["id"]: r for r in result.json()["capabilities"]}
    assert catalog["workflows.run"]["platform_required"] is True
    assert catalog["models.edit"]["platform_required"] is False
    assert "space.manage" not in catalog


@pytest.mark.integration
def test_governance_read_does_not_grant_member_writes(authorization_api):
    client, auth, sid, mid, sessions, tenant = authorization_api
    base = f"/api/v1/spaces/{sid}"
    role = make_role(client, auth, sid, ["groups.manage", "access.manage"])
    assert (
        client.put(
            base + "/members/delegate",
            headers=auth(),
            json={
                "actions": [],
                "role_ids": [role["id"]],
            },
        ).status_code
        == 200
    )
    assert client.get(base + "/members", headers=auth("delegate")).status_code == 200
    assert (
        client.get(
            base + f"/resources/model/{mid}/access",
            headers=auth("delegate"),
            params={"user_id": "reader"},
        ).status_code
        == 200
    )
    assert client.get(base + "/people", headers=auth("delegate")).status_code == 403
    assert client.delete(base + "/members/reader", headers=auth("delegate")).status_code == 403
    assert client.get(base + "/roles", headers=auth("reader")).status_code == 200
    assert client.get(base + "/groups", headers=auth("reader")).status_code == 200


@pytest.mark.integration
def test_group_acl_union_counts_and_member_deletion_clear_sources(authorization_api):
    client, auth, sid, mid, sessions, tenant = authorization_api
    base = f"/api/v1/spaces/{sid}"
    role = make_role(client, auth, sid, ["models.view", "models.edit"])
    group = client.post(
        base + "/groups",
        headers=auth(),
        json={
            "name": "数据组",
            "role_ids": [role["id"]],
            "member_ids": ["reader"],
        },
    ).json()
    saved = client.put(
        base + f"/resources/model/{mid}/access",
        headers=auth(),
        json={
            "inherit": False,
            "grants": [
                {"subject_type": "user", "subject_id": "reader", "actions": ["view"]},
                {"subject_type": "group", "subject_id": group["id"], "actions": ["edit"]},
            ],
        },
    )
    assert saved.status_code == 200, saved.text
    access = client.get(
        base + f"/resources/model/{mid}/access", headers=auth(), params={"user_id": "reader"}
    ).json()
    assert access["allowed_actions"] == ["view", "edit"]
    edit = next(d for d in access["explanation"] if d["action"] == "edit")
    assert any(s["kind"] == "group" and s["name"] == "数据组" for s in edit["sources"])

    plain = client.get("/api/v1/spaces", headers=auth("reader")).json()
    plain_summary = next(s for s in plain if s["id"] == sid)
    assert plain_summary["member_count"] is None and plain_summary["resource_count"] is None
    counted = {"counts": "true"}
    member_spaces = client.get("/api/v1/spaces", headers=auth("reader"), params=counted).json()
    summary = next(s for s in member_spaces if s["id"] == sid)
    assert summary["member_count"] == 3 and summary["resource_count"] == 1
    admin_spaces = client.get(
        "/api/v1/spaces", headers=auth("delegate", admin=True), params=counted
    ).json()

    assert next(s for s in admin_spaces if s["id"] == sid)["resource_count"] == 1
    assert client.delete(base + "/members/reader", headers=auth()).status_code == 204
    assert (
        client.put(
            base + "/members/reader",
            headers=auth(),
            json={
                "actions": [],
                "role_ids": [role["id"]],
            },
        ).status_code
        == 200
    )
    renewed = client.get(
        base + f"/resources/model/{mid}/access", headers=auth(), params={"user_id": "reader"}
    ).json()
    assert renewed["allowed_actions"] == []
    assert client.get(base + "/groups", headers=auth()).json()[0]["member_ids"] == []


@pytest.mark.integration
@pytest.mark.parametrize("subject_type", ["user", "group"])
def test_subject_removal_invalidates_stale_access_forms(authorization_api, subject_type):
    client, auth, sid, mid, sessions, tenant = authorization_api
    base = f"/api/v1/spaces/{sid}"
    subject_id = "reader"
    if subject_type == "group":
        group = client.post(
            base + "/groups",
            headers=auth(),
            json={"name": "撤权组", "member_ids": ["reader"]},
        )
        assert group.status_code == 201, group.text
        subject_id = group.json()["id"]
    second_model = "model_" + uuid4().hex[:12]
    with sessions() as session:
        session.info["tenant_id"] = tenant
        session.add(
            SemanticModel(
                id=second_model,
                tenant_id=tenant,
                space_id=sid,
                draft={"name": "第二个测试模型"},
                revision=1,
            )
        )
    stale_forms = []
    for model_id in (mid, second_model):
        url = base + f"/resources/model/{model_id}/access"
        body = {
            "inherit": False,
            "grants": [
                {"subject_type": subject_type, "subject_id": subject_id, "actions": ["view"]}
            ],
        }
        saved = client.put(url, headers=auth(), json=body)
        assert saved.status_code == 200, saved.text
        stale_forms.append((url, {**body, "expected_revision": saved.json()["revision"]}))

    path = f"/members/{subject_id}" if subject_type == "user" else f"/groups/{subject_id}"
    removed = client.delete(base + path, headers=auth())
    assert removed.status_code == 204, removed.text
    if subject_type == "user":
        joined = client.put(base + path, headers=auth(), json={"actions": []})
        assert joined.status_code == 200, joined.text
    for url, stale in stale_forms:
        current = client.get(url, headers=auth())
        assert current.status_code == 200, current.text
        assert current.json()["grants"] == []
        assert current.json()["inherit"] is False
        assert current.json()["revision"] == stale["expected_revision"] + 1
        assert client.put(url, headers=auth(), json=stale).status_code == 409


@pytest.mark.integration
@pytest.mark.parametrize("target", ["policy", "role", "group"])
def test_permission_writes_are_serialized(authorization_api, target):
    from concurrent.futures import ThreadPoolExecutor

    client, auth, sid, mid, sessions, tenant = authorization_api
    url = f"/api/v1/spaces/{sid}/resources/model/{mid}/access"
    body = {"inherit": False, "grants": []}
    if target != "policy":
        path = f"/api/v1/spaces/{sid}/{target}s"
        response = client.post(path, headers=auth(), json={"name": "并发修改"})
        assert response.status_code == 201, response.text
        resource = response.json()
        url = path + "/" + resource["id"]
        body = {"name": "修改名称", "expected_revision": resource["revision"]}

    def write(_):
        return client.put(url, headers=auth(), json=body).status_code

    with ThreadPoolExecutor(max_workers=2) as executor:
        results = list(executor.map(write, range(2)))
    assert sorted(results) == [200, 409]


@pytest.mark.integration
def test_shared_credential_explanation_preserves_source_authorization(authorization_api):
    from db.models import CredentialGrant, FlowCredential

    client, auth, sid, mid, sessions, tenant = authorization_api
    credential_id = str(uuid4())
    with sessions() as session:
        session.info["tenant_id"] = tenant
        session.add(
            FlowCredential(
                id=credential_id,
                tenant_id=tenant,
                code="shared_" + credential_id[:8],
                name="平台密钥",
                secret_enc="encrypted",
                space_id=None,
            )
        )
        session.flush()
        session.add(CredentialGrant(credential_id=credential_id, space_id=sid, tenant_id=tenant))
    try:
        base = f"/api/v1/spaces/{sid}"
        catalog = client.get(base + "/resources", headers=auth("reader")).json()
        entry = next(i for i in catalog["items"] if i["id"] == credential_id)
        assert entry["shared"] is True and entry["permissions"] == ["view", "use"]
        detail = client.get(
            base + f"/resources/credential/{credential_id}/access", headers=auth("reader")
        )
        assert detail.status_code == 200, detail.text
        assert detail.json()["allowed_actions"] == ["view", "use"]
        assert all(
            not d["allowed"]
            for d in detail.json()["explanation"]
            if d["action"] in {"share", "manage", "edit"}
        )
        assert any(
            s["kind"] == "shared" for d in detail.json()["explanation"] for s in d["sources"]
        )
    finally:
        with sessions() as session:
            session.info["tenant_id"] = tenant
            session.delete(session.get(FlowCredential, credential_id))


@pytest.mark.integration
def test_nested_folder_scope_revocation_reaches_descendant_reports(authorization_api):
    from contracts.errors import ForbiddenError
    from db.report_models import LibraryEntry
    from modules.governance.authorization import require_resource

    client, auth, sid, mid, sessions, tenant = authorization_api
    folder_id, report_id = str(uuid4()), str(uuid4())
    with sessions() as session:
        session.info["tenant_id"] = tenant
        session.add(
            LibraryEntry(
                id=folder_id,
                space_id=sid,
                name="目录",
                kind="folder",
                created_by="owner",
                updated_by="owner",
            )
        )
        model = session.get(SemanticModel, mid)
        model.draft = {**model.draft, "folder_id": folder_id}
        session.flush()
        session.add(
            LibraryEntry(
                id=report_id,
                space_id=sid,
                parent_id=folder_id,
                name="报表",
                kind="graphic",
                created_by="owner",
                updated_by="owner",
            )
        )
    reader = Principal(actor_type="user", actor_id="reader", role="viewer", tenant_id=tenant)
    role = make_role(client, auth, sid, ["reports.publish"])
    assert (
        client.put(
            f"/api/v1/spaces/{sid}/members/reader",
            headers=auth(),
            json={
                "actions": [],
                "role_ids": [role["id"]],
            },
        ).status_code
        == 200
    )
    with sessions() as session:
        session.info["tenant_id"] = tenant
        assert require_resource(session, reader, "report", report_id, "view").id == report_id
        assert require_resource(session, reader, "report", report_id, "publish").id == report_id
    saved = client.put(
        f"/api/v1/spaces/{sid}/resources/folder/{folder_id}/access",
        headers=auth(),
        json={"inherit": False, "grants": []},
    )
    assert saved.status_code == 200, saved.text
    with sessions() as session:
        session.info["tenant_id"] = tenant
        with pytest.raises(ForbiddenError):
            require_resource(session, reader, "report", report_id, "view")
        with pytest.raises(ForbiddenError):
            require_resource(session, reader, "model", mid, "view")


@pytest.mark.integration
def test_variable_space_owner_mapping_and_role_deletion(authorization_api):
    from db.variable_models import VariableGroup

    client, auth, sid, mid, sessions, tenant = authorization_api
    group_id = str(uuid4())
    with sessions() as session:
        session.info["tenant_id"] = tenant
        session.add(
            VariableGroup(
                id=group_id, tenant_id=tenant, scope="space", owner_id=sid, name="空间变量"
            )
        )
    try:
        base = f"/api/v1/spaces/{sid}"
        resource = client.get(base + "/resources", headers=auth("reader")).json()
        variable = next(r for r in resource["items"] if r["id"] == group_id)
        assert variable["kind"] == "variable_group" and variable["space_id"] == sid
        assert variable["permissions"] == ["view", "use"]
        role = make_role(client, auth, sid, ["models.edit"])
        assert (
            client.put(
                base + "/members/reader",
                headers=auth(),
                json={
                    "actions": [],
                    "role_ids": [role["id"]],
                },
            ).status_code
            == 200
        )
        assert (
            "models.edit"
            in next(
                s
                for s in client.get("/api/v1/spaces", headers=auth("reader")).json()
                if s["id"] == sid
            )["permissions"]
        )
        assert client.delete(base + f"/roles/{role['id']}", headers=auth()).status_code == 204
        assert (
            "models.edit"
            not in next(
                s
                for s in client.get("/api/v1/spaces", headers=auth("reader")).json()
                if s["id"] == sid
            )["permissions"]
        )
    finally:
        with sessions() as session:
            session.delete(session.get(VariableGroup, group_id))


def _reader(tenant):
    return Principal(actor_type="user", actor_id="reader", role="viewer", tenant_id=tenant)


def _let_reader_view_models(client, auth, sid):
    role = make_role(client, auth, sid, ["models.view"])
    response = client.put(
        f"/api/v1/spaces/{sid}/members/reader",
        json={"actions": [], "role_ids": [role["id"]]},
        headers=auth(),
    )
    assert response.status_code == 200, response.text


@pytest.mark.integration
def _api_request():

    from starlette.requests import Request

    return Request({"type": "http", "method": "GET", "path": "/api/v1/x", "headers": []})


def test_api_request_reads_a_spaces_permissions_once(authorization_api):

    client, auth, sid, mid, _, tenant = authorization_api
    _let_reader_view_models(client, auth, sid)
    statements = []

    def count(conn, cursor, statement, *args):
        statements.append(statement)

    request = get_session(_api_request())
    session = next(request)
    try:
        session.info["tenant_id"] = tenant
        assert has_resource(session, _reader(tenant), "model", mid)
        event.listen(session.get_bind(), "before_cursor_execute", count)
        try:
            assert has_resource(session, _reader(tenant), "model", mid)
        finally:
            event.remove(session.get_bind(), "before_cursor_execute", count)
    finally:
        request.close()
    assert statements == [], statements


@pytest.mark.integration
@pytest.mark.parametrize("write", ["flush", "pending", "core", "commit"])
def test_permission_cache_never_outlives_a_write(authorization_api, write):

    client, auth, sid, mid, sessions, tenant = authorization_api
    _let_reader_view_models(client, auth, sid)
    revoke = delete(SpaceMember).where(SpaceMember.space_id == sid, SpaceMember.user_id == "reader")
    request = get_session(_api_request())
    session = next(request)
    try:
        session.info["tenant_id"] = tenant
        assert has_resource(session, _reader(tenant), "model", mid)
        if write == "core":
            session.execute(revoke)
        elif write == "commit":
            with sessions() as other:
                other.execute(revoke)
            session.commit()
        else:
            session.delete(session.get(SpaceMember, (sid, "reader")))
            if write == "flush":
                session.flush()

        with pytest.raises(NotFoundError):
            require_space(session, _reader(tenant), sid)
        assert not has_resource(session, _reader(tenant), "model", mid)
    finally:
        request.close()
