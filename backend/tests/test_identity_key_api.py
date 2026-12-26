from __future__ import annotations

import uuid
from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, text

from db.models import AppUser, AuditLog, OidcProvider, UserIdentity
from db.row_policy_models import RowPolicy
from db.session import session_scope
from modules.governance import identity_keys

pytestmark = pytest.mark.integration

EMAIL_PREFIX = {"claim": "email", "take": "before_at"}
EMPLOYEE_ID = {"claim": "employeeId", "take": "whole"}
BASE = "/api/v1/admin/identity-keys"


@pytest.fixture
def api() -> Iterator[tuple[TestClient, str]]:
    from apps.api.main import create_app

    tag = uuid.uuid4().hex[:8]
    with TestClient(create_app()) as client:
        yield client, tag
    like = f"%{tag}%"
    with session_scope() as session:
        for sql in (
            "DELETE FROM row_policy WHERE id LIKE :p",
            "DELETE FROM user_identity WHERE provider_id LIKE :p OR user_id IN "
            "(SELECT id FROM app_user WHERE code LIKE :p)",
            "DELETE FROM app_user WHERE code LIKE :p",
            "DELETE FROM oidc_provider WHERE id LIKE :p",
            "DELETE FROM identity_key WHERE tenant_id LIKE :p OR id LIKE :p",
            "DELETE FROM audit_log WHERE resource LIKE :p",
        ):
            session.execute(text(sql), {"p": like})


def headers(role: str = "admin") -> dict[str, str]:
    from modules.governance.tokens import issue_token

    token = issue_token(actor_type="user", actor_id="boss", role=role)
    return {"Authorization": f"Bearer {token}"}


def tenant_of(tag: str) -> str:
    return f"t_{tag}"


def define(client: TestClient, tenant: str, key_id: str, name: str = "工号", **body):
    return client.put(f"{BASE}/{tenant}/{key_id}", json={"name": name, **body}, headers=headers())


def provider_body(tag: str, name: str, tenant: str, **extra) -> dict:
    return {
        "id": f"p_{tag}_{name}",
        "display_name": f"登录 {name}",
        "issuer": f"https://{name}.{tag}.example.com",
        "client_id": "c",
        "client_secret": "s",
        "tenant_id": tenant,
        **extra,
    }


def save_provider(client: TestClient, tag: str, name: str, tenant: str, **extra):
    body = provider_body(tag, name, tenant, **extra)
    return client.put(f"/api/v1/admin/oidc-providers/{body['id']}", json=body, headers=headers())


def add_user(tenant: str, tag: str, name: str, *, enabled: bool = True, manual: dict | None = None):
    with session_scope() as session:
        user = AppUser(
            id=str(uuid.uuid4()),
            tenant_id=tenant,
            code=f"{name}_{tag}",
            email=f"{name}.{tag}@corp.com",
            enabled=enabled,
            manual_keys=manual or {},
        )
        session.add(user)
    return user.id


def add_identity(
    user_id: str, tenant: str, provider_id: str, *, email: str = "", keys: dict | None = None
) -> str:
    with session_scope() as session:
        row = UserIdentity(
            id=str(uuid.uuid4()),
            tenant_id=tenant,
            user_id=user_id,
            provider_id=provider_id,
            issuer=f"https://{provider_id}",
            subject=f"sub_{uuid.uuid4().hex}",
            email=email,
            keys=keys or {},
        )
        session.add(row)
    return row.id


def resolve(tenant: str, user_id: str, key_id: str = "emp"):
    with session_scope() as session:
        session.info["tenant_id"] = tenant
        user = session.get(AppUser, user_id)
        assert user is not None
        return identity_keys.resolve(session, tenant, user, key_id)


def listed(client: TestClient, tenant: str) -> dict[str, dict]:
    response = client.get(BASE, params={"tenant_id": tenant}, headers=headers())
    assert response.status_code == 200, response.text
    return {row["id"]: row for row in response.json()}


@pytest.mark.parametrize(
    "key_id", ["code", "email", "name", "Emp", "a" * 33, "1abc", "a-b", "_abc"]
)
def test_malformed_or_reserved_key_id_is_422(api, key_id: str) -> None:
    client, tag = api
    response = define(client, tenant_of(tag), key_id)
    assert response.status_code == 422, response.text
    assert listed(client, tenant_of(tag)) == {}


@pytest.mark.parametrize("tenant", ["t" * 65, "bad tenant", "a.b"])
def test_malformed_tenant_id_is_422_not_500(api, tenant: str) -> None:

    client, _ = api
    assert define(client, tenant, "emp").status_code == 422
    assert client.delete(f"{BASE}/{tenant}/emp", headers=headers()).status_code == 422
    assert client.get(BASE, params={"tenant_id": tenant}, headers=headers()).status_code == 422

    assert client.get(BASE, params={"tenant_id": "t" * 64}, headers=headers()).status_code == 200


def test_longest_valid_key_id_is_accepted(api) -> None:
    client, tag = api
    response = define(client, tenant_of(tag), "a" * 32)
    assert response.status_code == 200, response.text
    assert response.json() == {
        "id": "a" * 32,
        "tenant_id": tenant_of(tag),
        "name": "工号",
        "is_default": False,
        "rules": 0,
        "pending": 0,
    }


def test_define_rename_and_list(api) -> None:
    client, tag = api
    tenant = tenant_of(tag)
    assert define(client, tenant, "emp", "工号").status_code == 200
    assert define(client, tenant, "mail", "邮箱前缀").status_code == 200
    assert define(client, tenant, "emp", "员工编号").json()["name"] == "员工编号"
    assert {k: v["name"] for k, v in listed(client, tenant).items()} == {
        "emp": "员工编号",
        "mail": "邮箱前缀",
    }

    assert listed(client, f"other_{tag}") == {}

    assert define(client, tenant, "emp", "").status_code == 422
    assert define(client, tenant, "emp", "x" * 101).status_code == 422


def test_setting_a_new_default_clears_the_old_one_in_the_same_request(api) -> None:
    client, tag = api
    tenant = tenant_of(tag)
    assert define(client, tenant, "zz", is_default=True).json()["is_default"] is True

    second = define(client, tenant, "aa", "邮箱前缀", is_default=True)
    assert second.status_code == 200, second.text
    keys = listed(client, tenant)
    assert keys["zz"]["is_default"] is False
    assert keys["aa"]["is_default"] is True

    assert define(client, tenant, "aa", "新名字", is_default=True).status_code == 200

    assert define(client, tenant, "aa", "新名字", is_default=False).status_code == 200
    assert not any(row["is_default"] for row in listed(client, tenant).values())


def test_default_is_per_tenant(api) -> None:
    client, tag = api
    assert define(client, tenant_of(tag), "emp", is_default=True).status_code == 200
    assert define(client, f"t_{tag}_b", "emp", is_default=True).status_code == 200
    assert listed(client, tenant_of(tag))["emp"]["is_default"] is True


def test_in_tenant_scope_restores_the_session_tenant() -> None:
    with session_scope() as session:
        assert "tenant_id" not in session.info
        with identity_keys.in_tenant(session, "elsewhere"):
            assert session.info["tenant_id"] == "elsewhere"
        assert "tenant_id" not in session.info
        session.info["tenant_id"] = "default"
        with pytest.raises(RuntimeError), identity_keys.in_tenant(session, "elsewhere"):
            raise RuntimeError("boom")
        assert session.info["tenant_id"] == "default"


def test_admin_routes_require_an_admin(api) -> None:
    client, tag = api
    tenant = tenant_of(tag)
    assert define(client, tenant, "emp").status_code == 200
    viewer = headers("viewer")
    assert client.get(BASE, params={"tenant_id": tenant}, headers=viewer).status_code == 403
    assert client.put(f"{BASE}/{tenant}/emp", json={"name": "x"}, headers=viewer).status_code == 403
    assert client.delete(f"{BASE}/{tenant}/emp", headers=viewer).status_code == 403
    assert client.get(BASE, params={"tenant_id": tenant}).status_code == 401
    assert "emp" in listed(client, tenant)


def test_key_changes_are_audited(api) -> None:
    client, tag = api
    tenant = tenant_of(tag)
    define(client, tenant, f"k{tag}")
    client.delete(f"{BASE}/{tenant}/k{tag}", headers=headers())
    with session_scope() as session:
        actions = session.scalars(
            select(AuditLog.action).where(AuditLog.resource.like(f"%k{tag}%"))
        ).all()
    assert sorted(actions) == ["identity_key.delete", "identity_key.save"]


def test_delete_unreferenced_key_is_204_and_missing_key_is_404(api) -> None:
    client, tag = api
    tenant = tenant_of(tag)
    define(client, tenant, "emp")
    assert client.delete(f"{BASE}/{tenant}/emp", headers=headers()).status_code == 204
    assert listed(client, tenant) == {}
    assert client.delete(f"{BASE}/{tenant}/emp", headers=headers()).status_code == 404


def add_rule(tenant: str, tag: str, key_id: str, name: str) -> None:
    with session_scope() as session:
        session.info["tenant_id"] = tenant
        session.add(
            RowPolicy(
                id=f"rp_{tag}_{name}",
                tenant_id=tenant,
                space_id=None,
                name=name,
                dataset_id="perm",
                user_column="person",
                user_match=key_id,
                value_column="company",
                created_by="t",
                updated_by="t",
            )
        )


def test_delete_a_key_used_by_a_rule_is_409_and_lists_the_rule_names(api) -> None:
    client, tag = api
    tenant = tenant_of(tag)
    define(client, tenant, "emp")
    add_rule(tenant, tag, "emp", "工号权限")
    add_rule(tenant, tag, "emp", "另一条规则")

    add_rule(tenant, tag, "code", "按登录码")

    assert listed(client, tenant)["emp"]["rules"] == 2
    response = client.delete(f"{BASE}/{tenant}/emp", headers=headers())
    assert response.status_code == 409, response.text
    message = response.json()["error"]["message"]
    assert "工号权限" in message and "另一条规则" in message and "按登录码" not in message
    assert "emp" in listed(client, tenant)


def test_deleting_a_key_purges_every_stored_value_so_recreating_it_revives_nothing(api) -> None:
    client, tag = api
    tenant = tenant_of(tag)
    define(client, tenant, "emp")
    define(client, tenant, "other", "别的键")
    assert (
        save_provider(
            client, tag, "a", tenant, key_map={"emp": EMAIL_PREFIX, "other": EMAIL_PREFIX}
        ).status_code
        == 200
    )
    stored = {
        "emp": {"value": "zhang", "rule": EMAIL_PREFIX},
        "other": {"value": "z2", "rule": EMAIL_PREFIX},
    }
    user_id = add_user(tenant, tag, "u", manual={"emp": "E1", "other": "O1"})
    add_identity(user_id, tenant, f"p_{tag}_a", keys=stored)
    assert resolve(tenant, user_id) == ("conflict", None)

    assert client.delete(f"{BASE}/{tenant}/emp", headers=headers()).status_code == 204

    with session_scope() as session:
        provider = session.get(OidcProvider, f"p_{tag}_a")
        assert provider is not None and provider.key_map == {"other": EMAIL_PREFIX}
        user = session.get(AppUser, user_id)
        assert user is not None and user.manual_keys == {"other": "O1"}
        identity = session.scalars(
            select(UserIdentity).where(UserIdentity.user_id == user_id)
        ).one()
        assert identity.keys == {"other": stored["other"]}

    define(client, tenant, "emp")
    assert resolve(tenant, user_id) == ("none", None)
    assert listed(client, tenant)["emp"]["pending"] == 0


def test_provider_key_map_may_only_use_keys_of_the_providers_own_tenant(api) -> None:
    client, tag = api
    mine, theirs = tenant_of(tag), f"t_{tag}_b"
    define(client, theirs, "emp")

    response = save_provider(client, tag, "a", mine, key_map={"emp": EMAIL_PREFIX})
    assert response.status_code == 400, response.text
    assert "emp" in response.json()["error"]["message"]
    with session_scope() as session:
        assert session.get(OidcProvider, f"p_{tag}_a") is None

    assert save_provider(client, tag, "a", mine, key_map={"code": EMAIL_PREFIX}).status_code == 400

    bad = {"emp": {"claim": "email", "take": "regex"}}
    assert save_provider(client, tag, "a", mine, key_map=bad).status_code == 422
    assert (
        save_provider(
            client, tag, "a", mine, key_map={"emp": {"claim": "", "take": "whole"}}
        ).status_code
        == 422
    )

    define(client, mine, "emp")
    ok = save_provider(client, tag, "a", mine, key_map={"emp": EMAIL_PREFIX})
    assert ok.status_code == 200, ok.text
    assert ok.json()["key_map"] == {"emp": EMAIL_PREFIX}
    listing = client.get("/api/v1/admin/oidc-providers", headers=headers()).json()
    assert [p["key_map"] for p in listing if p["id"] == f"p_{tag}_a"] == [{"emp": EMAIL_PREFIX}]


def test_omitting_key_map_keeps_the_rules_and_an_empty_one_clears_them(api) -> None:

    client, tag = api
    tenant = tenant_of(tag)
    define(client, tenant, "emp")
    save_provider(client, tag, "a", tenant, key_map={"emp": EMAIL_PREFIX})

    again = save_provider(client, tag, "a", tenant, display_name="改了名字")
    assert again.status_code == 200 and again.json()["key_map"] == {"emp": EMAIL_PREFIX}

    cleared = save_provider(client, tag, "a", tenant, key_map={})
    assert cleared.status_code == 200 and cleared.json()["key_map"] == {}


def test_saving_an_email_rule_restamps_stored_emails_at_once(api) -> None:

    client, tag = api
    tenant = tenant_of(tag)
    define(client, tenant, "emp")
    save_provider(client, tag, "a", tenant)
    user_id = add_user(tenant, tag, "u")
    add_identity(user_id, tenant, f"p_{tag}_a", email="Zhang.San@corp.com")
    assert resolve(tenant, user_id) == ("none", None)

    response = save_provider(client, tag, "a", tenant, key_map={"emp": EMAIL_PREFIX})
    assert response.status_code == 200, response.text

    assert resolve(tenant, user_id) == ("ok", "zhang.san")
    with session_scope() as session:
        identity = session.scalars(
            select(UserIdentity).where(UserIdentity.user_id == user_id)
        ).one()
        assert identity.keys == {"emp": {"value": "Zhang.San", "rule": EMAIL_PREFIX}}
    assert listed(client, tenant)["emp"]["pending"] == 0


def test_a_rule_on_another_claim_waits_for_the_next_login(api) -> None:
    client, tag = api
    tenant = tenant_of(tag)
    define(client, tenant, "emp")
    save_provider(client, tag, "a", tenant)
    user_id = add_user(tenant, tag, "u")
    add_identity(user_id, tenant, f"p_{tag}_a", email="zhang@corp.com")

    gone = add_user(tenant, tag, "gone", enabled=False)
    add_identity(gone, tenant, f"p_{tag}_a", email="gone@corp.com")

    other = add_user(tenant, tag, "other")
    add_identity(other, tenant, f"p_{tag}_zzz", email="other@corp.com")

    save_provider(client, tag, "a", tenant, key_map={"emp": EMPLOYEE_ID})

    assert resolve(tenant, user_id) == ("none", None)
    assert listed(client, tenant)["emp"]["pending"] == 1

    with session_scope() as session:
        identity = session.scalars(
            select(UserIdentity).where(UserIdentity.user_id == user_id)
        ).one()
        identity.keys = {"emp": {"value": "10023", "rule": EMPLOYEE_ID}}
    assert listed(client, tenant)["emp"]["pending"] == 0
    assert resolve(tenant, user_id) == ("ok", "10023")


def test_changing_the_rule_drops_old_values_and_restamps_only_email_rules(api) -> None:
    client, tag = api
    tenant = tenant_of(tag)
    define(client, tenant, "emp")
    define(client, tenant, "mail", "邮箱")
    save_provider(client, tag, "a", tenant, key_map={"emp": EMPLOYEE_ID})
    user_id = add_user(tenant, tag, "u")
    add_identity(
        user_id,
        tenant,
        f"p_{tag}_a",
        email="Zhang@corp.com",
        keys={"emp": {"value": "10023", "rule": EMPLOYEE_ID}},
    )
    assert resolve(tenant, user_id) == ("ok", "10023")

    response = save_provider(
        client, tag, "a", tenant, key_map={"emp": EMAIL_PREFIX, "mail": EMAIL_PREFIX}
    )
    assert response.status_code == 200, response.text
    assert resolve(tenant, user_id) == ("ok", "zhang")
    assert resolve(tenant, user_id, "mail") == ("ok", "zhang")

    save_provider(client, tag, "a", tenant, key_map={"emp": EMPLOYEE_ID, "mail": EMAIL_PREFIX})
    assert resolve(tenant, user_id) == ("none", None)
    assert resolve(tenant, user_id, "mail") == ("ok", "zhang")


def test_an_unrelated_provider_save_does_not_revert_login_stamped_values(api) -> None:

    client, tag = api
    tenant = tenant_of(tag)
    define(client, tenant, "emp")
    save_provider(client, tag, "a", tenant, key_map={"emp": EMAIL_PREFIX})
    user_id = add_user(tenant, tag, "u")
    stamped = {"emp": {"value": "New.Zhang", "rule": EMAIL_PREFIX}}
    add_identity(user_id, tenant, f"p_{tag}_a", email="old.zhang@corp.com", keys=stamped)

    kept = add_user(tenant, tag, "kept")
    add_identity(
        kept,
        tenant,
        f"p_{tag}_a",
        email="",
        keys={"emp": {"value": "kept", "rule": EMAIL_PREFIX}},
    )
    assert resolve(tenant, user_id) == ("ok", "new.zhang")

    response = save_provider(
        client, tag, "a", tenant, key_map={"emp": EMAIL_PREFIX}, display_name="改了名字"
    )
    assert response.status_code == 200, response.text

    assert resolve(tenant, user_id) == ("ok", "new.zhang")
    assert resolve(tenant, kept) == ("ok", "kept")
    with session_scope() as session:
        identity = session.scalars(
            select(UserIdentity).where(UserIdentity.user_id == user_id)
        ).one()
        assert identity.keys == stamped


def test_restamp_honours_the_providers_own_email_claim_and_leaves_others_alone(api) -> None:
    client, tag = api
    tenant = tenant_of(tag)
    define(client, tenant, "emp")
    save_provider(client, tag, "a", tenant, claim_map={"email": "mail"})
    save_provider(client, tag, "b", tenant)
    mine = add_user(tenant, tag, "mine")
    add_identity(mine, tenant, f"p_{tag}_a", email="mine@corp.com")
    theirs = add_user(tenant, tag, "theirs")
    add_identity(theirs, tenant, f"p_{tag}_b", email="theirs@corp.com")

    save_provider(
        client, tag, "a", tenant, claim_map={"email": "mail"}, key_map={"emp": EMAIL_PREFIX}
    )
    assert resolve(tenant, mine) == ("none", None)
    save_provider(
        client,
        tag,
        "a",
        tenant,
        claim_map={"email": "mail"},
        key_map={"emp": {"claim": "mail", "take": "before_at"}},
    )
    assert resolve(tenant, mine) == ("ok", "mine")
    assert resolve(tenant, theirs) == ("none", None)


def test_restamp_from_email_counts_changed_rows_and_is_idempotent(api) -> None:
    client, tag = api
    tenant = tenant_of(tag)
    define(client, tenant, "emp")
    save_provider(client, tag, "a", tenant)
    for name in ("u1", "u2"):
        add_identity(add_user(tenant, tag, name), tenant, f"p_{tag}_a", email=f"{name}@corp.com")
    add_identity(add_user(tenant, tag, "noemail"), tenant, f"p_{tag}_a", email="")

    with session_scope() as session:
        provider = session.get(OidcProvider, f"p_{tag}_a")
        assert provider is not None
        provider.key_map = {"emp": EMAIL_PREFIX}
        assert identity_keys.restamp_from_email(session, provider) == 2
        assert identity_keys.restamp_from_email(session, provider) == 0
        provider.key_map = {"emp": EMPLOYEE_ID}
        assert identity_keys.restamp_from_email(session, provider) == 0


def define_default_tenant_key(client: TestClient, tag: str) -> str:
    key_id = f"k{tag}"
    assert define(client, "default", key_id, "测试键").status_code == 200
    return key_id


def user_keys(client: TestClient, user_id: str) -> dict[str, dict]:
    response = client.get(f"/api/v1/users/{user_id}/keys", headers=headers())
    assert response.status_code == 200, response.text
    return {row["key_id"]: row for row in response.json()}


def test_manual_value_roundtrip_and_audit(api) -> None:
    client, tag = api
    key_id = define_default_tenant_key(client, tag)
    user_id = add_user("default", tag, "u")
    assert user_keys(client, user_id)[key_id] == {
        "key_id": key_id,
        "name": "测试键",
        "state": "none",
        "value": None,
        "sources": [],
    }

    response = client.put(
        f"/api/v1/users/{user_id}/keys/{key_id}", json={"value": "  E-0042 "}, headers=headers()
    )
    assert response.status_code == 200, response.text
    expected = {
        "key_id": key_id,
        "name": "测试键",
        "state": "ok",
        "value": "E-0042",
        "sources": [{"source": "manual", "value": "E-0042"}],
    }
    assert response.json() == expected
    assert user_keys(client, user_id)[key_id] == expected

    assert (
        client.put(
            f"/api/v1/users/{user_id}/keys/{key_id}", json={"value": None}, headers=headers()
        ).status_code
        == 200
    )
    assert user_keys(client, user_id)[key_id]["sources"] == []

    with session_scope() as session:
        rows = session.scalars(
            select(AuditLog).where(
                AuditLog.action == "user.key_set", AuditLog.resource == f"u_{tag}"
            )
        ).all()
        details = sorted((row.detail["before"] or "", row.detail["after"] or "") for row in rows)
        assert details == [("", "E-0042"), ("E-0042", "")]
        assert all(row.detail["key"] == key_id for row in rows)


def test_manual_value_rejects_unknown_keys_and_too_long_values(api) -> None:
    client, tag = api
    key_id = define_default_tenant_key(client, tag)
    user_id = add_user("default", tag, "u")
    put = lambda key, value: client.put(  # noqa: E731
        f"/api/v1/users/{user_id}/keys/{key}", json={"value": value}, headers=headers()
    )
    assert put("nope", "x").status_code == 404
    assert put("code", "x").status_code == 404
    assert put(key_id, "x" * 256).status_code == 422
    assert put(key_id, "x" * 255).status_code == 200

    assert (
        client.put(
            f"/api/v1/users/{uuid.uuid4()}/keys/{key_id}", json={"value": "x"}, headers=headers()
        ).status_code
        == 404
    )


def test_user_key_routes_require_an_admin(api) -> None:
    client, tag = api
    key_id = define_default_tenant_key(client, tag)
    user_id = add_user("default", tag, "u")
    viewer = headers("viewer")
    assert client.get(f"/api/v1/users/{user_id}/keys", headers=viewer).status_code == 403
    assert (
        client.put(
            f"/api/v1/users/{user_id}/keys/{key_id}", json={"value": "x"}, headers=viewer
        ).status_code
        == 403
    )
    assert user_keys(client, user_id)[key_id]["sources"] == []


def test_user_view_shows_every_source_and_why_a_value_does_not_count(api) -> None:
    client, tag = api
    key_id = define_default_tenant_key(client, tag)
    rule = EMAIL_PREFIX
    assert save_provider(client, tag, "a", "default", key_map={key_id: rule}).status_code == 200
    stamped = {key_id: {"value": "Zhang", "rule": rule}}

    user_id = add_user("default", tag, "u")
    add_identity(user_id, "default", f"p_{tag}_a", keys=stamped)
    row = user_keys(client, user_id)[key_id]
    assert (row["state"], row["value"]) == ("ok", "Zhang")
    assert row["sources"] == [{"source": f"p_{tag}_a", "value": "Zhang"}]

    client.put(f"/api/v1/users/{user_id}/keys/{key_id}", json={"value": "E1"}, headers=headers())
    row = user_keys(client, user_id)[key_id]
    assert (row["state"], row["value"]) == ("conflict", None)
    assert row["sources"] == [
        {"source": f"p_{tag}_a", "value": "Zhang"},
        {"source": "manual", "value": "E1"},
    ]

    twin = add_user("default", tag, "twin", manual={key_id: "zhang"})
    client.put(f"/api/v1/users/{user_id}/keys/{key_id}", json={"value": None}, headers=headers())
    assert user_keys(client, user_id)[key_id]["state"] == "duplicate"
    assert user_keys(client, twin)[key_id]["state"] == "duplicate"

    with session_scope() as session:
        user = session.get(AppUser, twin)
        assert user is not None
        user.enabled = False
    row = user_keys(client, twin)[key_id]
    assert row["state"] == "none" and row["value"] is None
    assert row["sources"] == [{"source": "manual", "value": "zhang"}]
    assert user_keys(client, user_id)[key_id]["state"] == "ok"

    with session_scope() as session:
        provider = session.get(OidcProvider, f"p_{tag}_a")
        assert provider is not None
        provider.enabled = False
    assert user_keys(client, user_id)[key_id]["sources"] == []


def test_feishu_provider_saves_endpoints_and_match_and_checks_them(api) -> None:

    from contracts.oidc import PRESETS_BY_KIND

    client, tag = api
    tenant = tenant_of(tag)
    feishu = PRESETS_BY_KIND["feishu"]

    unpinned = save_provider(
        client,
        tag,
        "fs0",
        tenant,
        protocol="oauth2",
        endpoints=dict(feishu.endpoints),
        issuer="https://open.feishu.cn",
    )
    assert unpinned.status_code == 400 and "企业编号" in unpinned.text
    pinned = {**feishu.endpoints, "tenant_key": "tk_corp"}
    body = dict(protocol="oauth2", endpoints=pinned, match=dict(feishu.match))
    ok = save_provider(client, tag, "fs", tenant, **body, issuer="https://open.feishu.cn")
    assert ok.status_code == 200, ok.text
    saved = ok.json()
    assert (saved["protocol"], saved["kind"], saved["match"]) == ("oauth2", "feishu", feishu.match)
    assert saved["endpoints"]["token_body"] == "json"

    again = save_provider(
        client,
        tag,
        "fs",
        tenant,
        protocol="oauth2",
        endpoints=dict(pinned),
        issuer="https://open.feishu.cn",
    )
    assert again.json()["match"] == feishu.match

    missing = dict(pinned)
    del missing["userinfo_endpoint"]
    bad = save_provider(client, tag, "fs2", tenant, protocol="oauth2", endpoints=missing)
    assert bad.status_code == 400 and "userinfo_endpoint" in bad.text

    undefined = save_provider(
        client,
        tag,
        "fs3",
        tenant,
        protocol="oauth2",
        endpoints=dict(pinned),
        match={"claim": "employee_no", "target": "key:nope"},
    )
    assert undefined.status_code >= 400

    define(client, tenant, "emp")
    by_key = save_provider(
        client,
        tag,
        "fs4",
        tenant,
        protocol="oauth2",
        endpoints=dict(pinned),
        match={"claim": "employee_no", "target": "key:emp"},
    )
    assert by_key.status_code == 200, by_key.text


def test_saving_one_thing_keeps_the_rest_of_a_feishu_provider(api) -> None:

    from contracts.oidc import PRESETS_BY_KIND

    client, tag = api
    tenant = tenant_of(tag)
    feishu = PRESETS_BY_KIND["feishu"]
    define(client, tenant, "emp")
    full = {
        "issuer": "https://open.feishu.cn",
        "protocol": "oauth2",
        "endpoints": {**feishu.endpoints, "tenant_key": "tk_corp"},
        "match": dict(feishu.match),
        "match_linked": True,
        "scopes": "contact:user.email:readonly",
        "claim_map": dict(feishu.claim_map),
        "enabled": False,
        "auto_provision": True,
    }
    before = save_provider(client, tag, "keep", tenant, **full)
    assert before.status_code == 200, before.text

    minimal = {
        "id": f"p_{tag}_keep",
        "display_name": "登录 keep",
        "issuer": "https://open.feishu.cn",
        "client_id": "c",
        "key_map": {"emp": EMAIL_PREFIX},
    }
    url = f"/api/v1/admin/oidc-providers/{minimal['id']}"
    after = client.put(url, json=minimal, headers=headers())
    assert after.status_code == 200, after.text
    assert after.json() == {**before.json(), "key_map": {"emp": EMAIL_PREFIX}}

    changed = client.put(
        url, json={**minimal, "auto_provision": False, "match_linked": False}, headers=headers()
    ).json()
    assert (changed["auto_provision"], changed["match_linked"]) == (False, False)
    assert (changed["protocol"], changed["enabled"]) == ("oauth2", False)


def test_audit_records_the_tenant_before_and_after(api) -> None:

    client, tag = api
    old, new = tenant_of(tag), f"{tenant_of(tag)}_b"
    for tenant in (old, new, new):
        response = save_provider(client, tag, "moved", tenant)
        assert response.status_code == 200, response.text
    with session_scope() as session:
        details = session.scalars(
            select(AuditLog.detail)
            .where(AuditLog.action == "oidc_provider.save", AuditLog.resource == f"p_{tag}_moved")
            .order_by(AuditLog.id)
        ).all()
    assert [(d["previous_tenant_id"], d["tenant_id"]) for d in details] == [
        (None, old),
        (old, new),
        (new, new),
    ]


def test_match_linked_only_for_pinned_admin_assigned_presets(api) -> None:

    from contracts.oidc import PRESETS_BY_KIND

    client, tag = api
    tenant = tenant_of(tag)
    feishu = PRESETS_BY_KIND["feishu"]
    pinned = {**feishu.endpoints, "tenant_key": "tk_corp"}
    ok = save_provider(
        client,
        tag,
        "fl",
        tenant,
        protocol="oauth2",
        endpoints=pinned,
        match=dict(feishu.match),
        match_linked=True,
        issuer="https://open.feishu.cn",
    )
    assert ok.status_code == 200, ok.text
    assert (ok.json()["match_linked"], ok.json()["match_linked_eligible"]) == (True, True)

    oidc_linked = save_provider(
        client, tag, "ol", tenant, match={"claim": "email", "target": "email"}, match_linked=True
    )
    assert oidc_linked.status_code == 400

    assert client.get("/api/v1/admin/sso-pending", headers=headers()).status_code == 200
    assert client.get("/api/v1/admin/sso-pending/batch", headers=headers()).status_code == 200
    assert client.get("/api/v1/admin/sso-pending", headers=headers("viewer")).status_code == 403
