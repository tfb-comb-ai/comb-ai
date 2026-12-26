from __future__ import annotations

import uuid
from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient

pytestmark = pytest.mark.integration


@pytest.fixture
def api() -> Iterator[tuple[TestClient, str]]:

    from sqlalchemy import text

    from apps.api.main import create_app
    from db.session import session_scope

    tag = uuid.uuid4().hex[:8]
    with TestClient(create_app()) as client:
        yield client, tag
    with session_scope() as session:
        session.execute(
            text(
                "DELETE FROM user_token WHERE user_id IN "
                "(SELECT id FROM app_user WHERE code LIKE :p)"
            ),
            {"p": f"%{tag}%"},
        )
        session.execute(
            text(
                "DELETE FROM user_identity WHERE user_id IN "
                "(SELECT id FROM app_user WHERE code LIKE :p)"
            ),
            {"p": f"%{tag}%"},
        )
        session.execute(text("DELETE FROM app_user WHERE code LIKE :p"), {"p": f"%{tag}%"})
        session.execute(
            text("DELETE FROM workspace_person WHERE user_id IN (SELECT id FROM app_user)")
        )


def _admin_headers(user_id: str = "boss", auth_version: int = 0) -> dict[str, str]:
    from modules.governance.tokens import issue_token

    token = issue_token(
        actor_type="user", actor_id=user_id, role="admin", auth_version=auth_version
    )
    return {"Authorization": f"Bearer {token}"}


def _password_login(client: TestClient, code: str) -> dict[str, str]:
    token = client.post(
        "/api/v1/auth/password", data={"username": code, "password": "hunter2hunter2"}
    ).json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


def _make_admin(client: TestClient, code: str) -> str:
    created = client.post(
        "/api/v1/users",
        json={"code": code, "email": f"{code}@corp.com", "role": "admin"},
        headers=_admin_headers(),
    )
    assert created.status_code == 201, created.text
    return str(created.json()["id"])


def test_preset_account_is_claimed_by_sso_not_duplicated(api) -> None:

    from db.session import session_scope
    from modules.governance import users

    client, tag = api
    email = f"pre{tag}@corp.com"
    created = client.post(
        "/api/v1/users",
        json={"code": f"pre{tag}", "email": email, "display_name": "预置的人", "role": "admin"},
        headers=_admin_headers(),
    )
    assert created.status_code == 201, created.text
    user_id = created.json()["id"]

    with session_scope() as session:
        claimed = users.upsert_from_claims(
            session,
            issuer="https://idp.example.com",
            subject=f"sub-{tag}",
            email=email,
            email_verified=True,
            display_name="预置的人",
        )
        assert claimed.id == user_id, "SSO 登录新建了一个账号，预置的那行被孤立了"
        assert claimed.role == "admin", "认领之后角色被降回了默认值"


def test_unverified_email_cannot_take_over_a_real_account(api) -> None:

    from sqlalchemy import func, select

    from contracts.errors import ConflictError
    from db.models import AppUser
    from db.session import session_scope
    from modules.governance import users

    client, tag = api
    email = f"real{tag}@corp.com"
    with session_scope() as session:
        original = users.upsert_from_claims(
            session,
            issuer="https://idp-a.example.com",
            subject=f"a-{tag}",
            email=email,
            email_verified=True,
            display_name="正主",
        )
        original_id = original.id
    with session_scope() as session, pytest.raises(ConflictError) as refused:
        users.upsert_from_claims(
            session,
            issuer="https://idp-b.example.com",
            subject=f"b-{tag}",
            email=email,
            email_verified=False,
            display_name="冒名的",
        )
    assert "绑定" in refused.value.message and email in refused.value.message
    with session_scope() as session:
        same_email = session.scalar(select(func.count()).where(AppUser.email == email))
        assert same_email == 1, "又建了一个同邮箱的空账号"
        assert session.get(AppUser, original_id) is not None
    assert client


def test_creating_a_user_puts_them_on_the_space_roster(api) -> None:

    from sqlalchemy import text

    from db.session import session_scope

    client, tag = api
    body = {"code": f"roster{tag}", "email": f"roster{tag}@corp.com", "display_name": f"名册{tag}"}
    user_id = client.post("/api/v1/users", json=body, headers=_admin_headers()).json()["id"]
    with session_scope() as session:
        found = session.execute(
            text("SELECT display_name FROM workspace_person WHERE user_id = :u"), {"u": user_id}
        ).scalar_one_or_none()
    assert found == f"名册{tag}", "建了账号却没进名册，管理员加不了这个成员"


def test_demotion_takes_effect_before_the_token_expires(api) -> None:

    client, tag = api

    keeper = _make_admin(client, f"keep{tag}")
    target = _make_admin(client, f"demo{tag}")
    headers = _admin_headers(target, auth_version=1)
    assert client.get("/api/v1/users", headers=headers).status_code == 200

    patched = client.patch(
        f"/api/v1/users/{target}",
        json={"role": "viewer"},
        headers=_admin_headers(keeper, auth_version=1),
    )
    assert patched.status_code == 200, patched.text

    assert client.get("/api/v1/users", headers=headers).status_code == 401


def test_resetting_the_password_invalidates_tokens_already_out_there(api) -> None:

    client, tag = api
    target = _make_admin(client, f"reset{tag}")
    headers = _admin_headers(target, auth_version=1)
    assert client.get("/api/v1/users", headers=headers).status_code == 200

    reset = client.put(
        f"/api/v1/users/{target}/password",
        json={"password": "brand-new-passphrase"},
        headers=_admin_headers(),
    )
    assert reset.status_code == 204, reset.text
    assert client.get("/api/v1/users", headers=headers).status_code == 401


def test_password_login_and_api_tokens(api) -> None:
    client, tag = api
    code = f"login{tag}"
    client.post(
        "/api/v1/users",
        json={"code": code, "email": f"{code}@corp.com", "password": "hunter2hunter2"},
        headers=_admin_headers(),
    )
    ok = client.post("/api/v1/auth/password", data={"username": code, "password": "hunter2hunter2"})
    assert ok.status_code == 200, ok.text
    bearer = {"Authorization": f"Bearer {ok.json()['access_token']}"}

    first = client.post("/api/v1/users/me/tokens", json={"name": "CI"}, headers=bearer)
    assert first.status_code == 200, first.text
    token = first.json()["token"]
    assert token.startswith("pat_")

    mine = client.get("/api/v1/users/me", headers={"Authorization": f"Bearer {token}"})
    assert mine.status_code == 200, mine.text
    assert mine.json()["code"] == code


def test_the_name_survives_a_token_refresh(api) -> None:

    client, tag = api
    code = f"rename{tag}"
    created = client.post(
        "/api/v1/users",
        json={"code": code, "display_name": "钟某", "password": "hunter2hunter2"},
        headers=_admin_headers(),
    )
    assert created.status_code == 201, created.text
    user_id = created.json()["id"]
    login = client.post(
        "/api/v1/auth/password", data={"username": code, "password": "hunter2hunter2"}
    ).json()

    def name_after_refresh() -> str:
        access = client.post(
            "/api/v1/auth/refresh", data={"refresh_token": login["refresh_token"]}
        ).json()["access_token"]
        me = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {access}"})
        return str(me.json()["display_name"])

    assert name_after_refresh() == "钟某"
    renamed = client.patch(
        f"/api/v1/users/{user_id}", json={"display_name": "钟某某"}, headers=_admin_headers()
    )
    assert renamed.status_code == 200, renamed.text
    assert name_after_refresh() == "钟某某"


def test_a_second_token_does_not_kill_the_first(api) -> None:

    client, tag = api
    code = f"two{tag}"
    client.post(
        "/api/v1/users",
        json={"code": code, "password": "hunter2hunter2"},
        headers=_admin_headers(),
    )
    bearer = _password_login(client, code)
    ci = client.post("/api/v1/users/me/tokens", json={"name": "CI"}, headers=bearer).json()["token"]
    local = client.post("/api/v1/users/me/tokens", json={"name": "本机"}, headers=bearer).json()[
        "token"
    ]

    for token in (ci, local):
        probe = client.get("/api/v1/users/me", headers={"Authorization": f"Bearer {token}"})
        assert probe.status_code == 200, "建第二把把第一把打掉了"

    listed = client.get("/api/v1/users/me/tokens", headers=bearer).json()
    assert {t["name"] for t in listed} == {"CI", "本机"}

    ci_id = next(t["id"] for t in listed if t["name"] == "CI")
    assert client.delete(f"/api/v1/users/me/tokens/{ci_id}", headers=bearer).status_code == 204
    assert (
        client.get("/api/v1/users/me", headers={"Authorization": f"Bearer {ci}"}).status_code == 401
    )
    assert (
        client.get("/api/v1/users/me", headers={"Authorization": f"Bearer {local}"}).status_code
        == 200
    )


def test_an_expired_token_is_refused(api) -> None:

    from datetime import datetime, timedelta, timezone

    from db.session import session_scope

    client, tag = api
    code = f"exp{tag}"
    client.post(
        "/api/v1/users", json={"code": code, "password": "hunter2hunter2"}, headers=_admin_headers()
    )
    bearer = _password_login(client, code)
    issued = client.post(
        "/api/v1/users/me/tokens", json={"name": "短命", "expires_in_days": 1}, headers=bearer
    ).json()
    token = issued["token"]
    assert (
        client.get("/api/v1/users/me", headers={"Authorization": f"Bearer {token}"}).status_code
        == 200
    )

    with session_scope() as session:
        from sqlalchemy import text

        session.execute(
            text("UPDATE user_token SET expires_at = :t WHERE id = :i"),
            {"t": datetime.now(timezone.utc) - timedelta(minutes=1), "i": issued["record"]["id"]},
        )
    assert (
        client.get("/api/v1/users/me", headers={"Authorization": f"Bearer {token}"}).status_code
        == 401
    )


def test_an_admin_can_revoke_someone_elses_token_but_never_see_it(api) -> None:

    client, tag = api
    code = f"other{tag}"
    created = client.post(
        "/api/v1/users", json={"code": code, "password": "hunter2hunter2"}, headers=_admin_headers()
    ).json()
    bearer = _password_login(client, code)
    token = client.post("/api/v1/users/me/tokens", json={"name": "CI"}, headers=bearer).json()[
        "token"
    ]

    listed = client.get(f"/api/v1/users/{created['id']}/tokens", headers=_admin_headers())
    assert listed.status_code == 200, listed.text
    assert "token" not in listed.json()[0], "管理员那条路把明文回出去了"

    token_id = listed.json()[0]["id"]
    assert (
        client.delete(
            f"/api/v1/users/{created['id']}/tokens/{token_id}", headers=_admin_headers()
        ).status_code
        == 204
    )
    assert (
        client.get("/api/v1/users/me", headers={"Authorization": f"Bearer {token}"}).status_code
        == 401
    )

    after = client.get(f"/api/v1/users/{created['id']}/tokens", headers=_admin_headers()).json()
    assert len(after) == 1 and after[0]["enabled"] is False


def test_wrong_password_and_unknown_account_say_the_same_thing(api) -> None:

    client, tag = api
    code = f"same{tag}"
    client.post(
        "/api/v1/users",
        json={"code": code, "password": "hunter2hunter2"},
        headers=_admin_headers(),
    )
    wrong = client.post("/api/v1/auth/password", data={"username": code, "password": "nope"})
    missing = client.post(
        "/api/v1/auth/password", data={"username": f"ghost{tag}", "password": "nope"}
    )
    assert wrong.status_code == missing.status_code == 401
    assert wrong.json()["error"]["message"] == missing.json()["error"]["message"]


def test_unknown_account_still_pays_for_a_password_hash(api, monkeypatch) -> None:

    from modules.governance import users

    client, tag = api
    calls: list[str] = []
    real = users.verify_password
    monkeypatch.setattr(
        users, "verify_password", lambda pw, stored: calls.append(stored) or real(pw, stored)
    )
    missing = client.post(
        "/api/v1/auth/password", data={"username": f"ghost{tag}", "password": "nope"}
    )
    assert missing.status_code == 401
    assert calls and calls[0].startswith("pbkdf2_sha256$")


def test_password_login_is_rate_limited_per_account_and_per_address(api) -> None:

    client, tag = api
    codes = [
        client.post(
            "/api/v1/auth/password", data={"username": f"brute{tag}", "password": "x"}
        ).status_code
        for _ in range(6)
    ]
    assert codes == [401] * 5 + [429]

    codes = [
        client.post(
            "/api/v1/auth/password", data={"username": f"spray{i}{tag}", "password": "x"}
        ).status_code
        for i in range(26)
    ]
    assert codes == [401] * 25 + [429]


def test_successful_password_logins_do_not_count_toward_the_limit(api) -> None:

    client, tag = api
    code = f"often{tag}"
    created = client.post(
        "/api/v1/users",
        json={"code": code, "email": f"{code}@corp.com", "password": "hunter2hunter2"},
        headers=_admin_headers(),
    )
    assert created.status_code == 201, created.text
    for _ in range(40):
        ok = client.post(
            "/api/v1/auth/password", data={"username": code, "password": "hunter2hunter2"}
        )
        assert ok.status_code == 200, ok.text


def test_failed_logins_are_counted_in_the_database_not_per_process(api) -> None:

    from apps.api.routers import auth
    from db.session import session_scope

    client, tag = api
    code = f"shared{tag}"
    created = client.post(
        "/api/v1/users",
        json={"code": code, "password": "hunter2hunter2"},
        headers=_admin_headers(),
    )
    assert created.status_code == 201, created.text
    codes = [
        client.post("/api/v1/auth/password", data={"username": code, "password": "x"}).status_code
        for _ in range(5)
    ]
    assert codes == [401] * 5
    with session_scope() as session:
        assert auth.SharedThrottle("pw-acct", 5).full(session, code)
    right = client.post(
        "/api/v1/auth/password", data={"username": code, "password": "hunter2hunter2"}
    )
    assert right.status_code == 429


def test_client_credentials_failures_are_rate_limited_per_client(api) -> None:
    client, tag = api
    codes = [
        client.post(
            "/api/v1/auth/token",
            data={"grant_type": "client_credentials", "client_id": f"c{tag}", "client_secret": "x"},
        ).status_code
        for _ in range(6)
    ]
    assert codes == [401] * 5 + [429]


def test_the_last_admin_cannot_be_locked_out(api) -> None:

    from sqlalchemy import text

    from db.session import session_scope

    client, tag = api
    only = _make_admin(client, f"last{tag}")

    with session_scope() as session:
        others = list(
            session.scalars(
                text(
                    "UPDATE app_user SET enabled = false WHERE tenant_id = 'default' "
                    "AND role = 'admin' AND enabled AND id <> :me RETURNING id"
                ),
                {"me": only},
            )
        )
    try:
        refused = client.patch(
            f"/api/v1/users/{only}", json={"role": "viewer"}, headers=_admin_headers()
        )
        assert refused.status_code == 403, refused.text

        mine = _admin_headers(only, auth_version=1)
        assert (
            client.patch(f"/api/v1/users/{only}", json={"enabled": False}, headers=mine).status_code
            == 403
        )
    finally:
        if others:
            with session_scope() as session:
                session.execute(
                    text("UPDATE app_user SET enabled = true WHERE id = ANY(:ids)"),
                    {"ids": others},
                )


def test_codes_are_unique_and_normalized(api) -> None:
    client, tag = api
    body = {"code": f"Dup{tag}", "email": f"dup{tag}@corp.com"}
    first = client.post("/api/v1/users", json=body, headers=_admin_headers())
    assert first.json()["code"] == f"dup{tag}", "登录码没有统一成小写"
    again = client.post("/api/v1/users", json=body, headers=_admin_headers())
    assert again.status_code == 409, "同一个登录码建出了两行"


def test_tokens_issued_before_this_feature_still_follow_the_live_role(api) -> None:

    client, tag = api
    keeper = _make_admin(client, f"old{tag}")
    target = _make_admin(client, f"legacy{tag}")
    stale = _admin_headers(target)
    assert client.get("/api/v1/users", headers=stale).status_code == 200

    client.patch(
        f"/api/v1/users/{target}",
        json={"role": "viewer"},
        headers=_admin_headers(keeper, auth_version=1),
    )
    assert client.get("/api/v1/users", headers=stale).status_code == 403


def test_a_second_idp_binds_to_the_same_account_instead_of_making_a_new_one(api) -> None:

    from db.session import session_scope
    from modules.governance import users

    client, tag = api
    code = f"bind{tag}"
    created = client.post(
        "/api/v1/users", json={"code": code, "password": "hunter2hunter2"}, headers=_admin_headers()
    ).json()

    with session_scope() as session:
        user = users.get_user(session, "default", created["id"])
        users.link_identity(
            session,
            user,
            provider_id="entra",
            issuer="https://a.example",
            subject=f"a-{tag}",
            email=f"{code}@corp.com",
        )
        users.link_identity(
            session,
            user,
            provider_id="google",
            issuer="https://b.example",
            subject=f"b-{tag}",
            email=f"{code}@corp.com",
        )

    bearer = _password_login(client, code)
    bound = client.get("/api/v1/users/me/identities", headers=bearer).json()
    assert {i["provider_id"] for i in bound} == {"entra", "google"}

    with session_scope() as session:
        same = users.upsert_from_claims(
            session,
            issuer="https://b.example",
            subject=f"b-{tag}",
            email=f"{code}@corp.com",
            email_verified=True,
            display_name="同一个人",
        )
        assert same.id == created["id"], "第二个 IdP 登进来又建了一个账号"


def test_binding_someone_elses_identity_is_refused(api) -> None:

    from contracts.errors import ConflictError
    from db.session import session_scope
    from modules.governance import users

    client, tag = api
    victim = client.post(
        "/api/v1/users", json={"code": f"victim{tag}"}, headers=_admin_headers()
    ).json()
    attacker = client.post(
        "/api/v1/users", json={"code": f"attacker{tag}"}, headers=_admin_headers()
    ).json()

    with session_scope() as session:
        users.link_identity(
            session,
            users.get_user(session, "default", victim["id"]),
            provider_id="entra",
            issuer="https://a.example",
            subject=f"victim-{tag}",
            email="",
        )
    with session_scope() as session, pytest.raises(ConflictError):
        users.link_identity(
            session,
            users.get_user(session, "default", attacker["id"]),
            provider_id="entra",
            issuer="https://a.example",
            subject=f"victim-{tag}",
            email="",
        )


def test_you_cannot_unlink_your_way_out_of_the_building(api) -> None:

    from contracts.errors import ForbiddenError
    from db.session import session_scope
    from modules.governance import users

    client, tag = api
    created = client.post(
        "/api/v1/users", json={"code": f"lonely{tag}"}, headers=_admin_headers()
    ).json()
    with session_scope() as session:
        user = users.get_user(session, "default", created["id"])
        identity = users.link_identity(
            session,
            user,
            provider_id="entra",
            issuer="https://a.example",
            subject=f"lonely-{tag}",
            email="",
        )
        identity_id = identity.id
    with session_scope() as session:
        user = users.get_user(session, "default", created["id"])
        with pytest.raises(ForbiddenError):
            users.unlink_identity(session, user, identity_id)

        users.set_password(session, user, "hunter2hunter2")
        users.unlink_identity(session, user, identity_id)


def test_language_preferences_are_self_only_persisted_and_clearable(api) -> None:
    client, tag = api
    ids = []
    for suffix in ("a", "b"):
        response = client.post(
            "/api/v1/users",
            headers=_admin_headers(),
            json={
                "code": f"locale{suffix}{tag}",
                "password": "hunter2hunter2",
            },
        )
        assert response.status_code == 201, response.text
        ids.append(response.json()["id"])
    first = _password_login(client, f"localea{tag}")
    second = _password_login(client, f"localeb{tag}")
    path = "/api/v1/users/me/preferences"
    assert client.get(path, headers=first).json() == {"locale": None, "page_open_mode": "app_tabs"}
    changed = client.put(path, headers=first, json={"locale": "en"})
    assert changed.status_code == 200, changed.text
    assert changed.json() == {"locale": "en", "page_open_mode": "app_tabs"}
    assert client.get(path, headers=first).json() == {"locale": "en", "page_open_mode": "app_tabs"}
    assert client.get(path, headers=second).json() == {"locale": None, "page_open_mode": "app_tabs"}
    assert client.put(path, headers=first, json={"locale": "xx"}).status_code == 422
    assert (
        client.put(path, headers=first, json={"locale": "en", "user_id": ids[1]}).status_code == 422
    )
    for locale in ("ja", "ko", "fr", "de", "es", "pt-BR"):
        changed = client.put(path, headers=first, json={"locale": locale})
        assert changed.status_code == 200, changed.text
        assert client.get(path, headers=first).json() == {
            "locale": locale,
            "page_open_mode": "app_tabs",
        }
        assert client.get(path, headers=second).json() == {
            "locale": None,
            "page_open_mode": "app_tabs",
        }
    assert client.put(path, headers=first, json={"locale": None}).json() == {
        "locale": None,
        "page_open_mode": "app_tabs",
    }
    assert client.get(path, headers=first).json() == {"locale": None, "page_open_mode": "app_tabs"}
    assert client.get(path).status_code == 401


def test_page_opening_preference_persists_without_overwriting_language(api) -> None:

    from db.models import AppUser
    from db.session import session_scope

    client, tag = api
    code = f"pageopen{tag}"
    created = client.post(
        "/api/v1/users",
        headers=_admin_headers(),
        json={"code": code, "password": "hunter2hunter2"},
    )
    assert created.status_code == 201, created.text
    user_id = created.json()["id"]
    headers = _password_login(client, code)
    path = "/api/v1/users/me/preferences"
    assert client.get(path, headers=headers).json() == {
        "locale": None,
        "page_open_mode": "app_tabs",
    }
    response = client.put(
        path, headers=headers, json={"locale": "en", "page_open_mode": "browser_tabs"}
    )
    assert response.status_code == 200, response.text
    assert response.json() == {"locale": "en", "page_open_mode": "browser_tabs"}
    with session_scope() as session:
        user = session.get(AppUser, user_id)
        assert user is not None
        assert user.locale == "en"
        assert user.page_open_mode == "browser_tabs"

    fresh_headers = _password_login(client, code)
    assert client.get(path, headers=fresh_headers).json() == {
        "locale": "en",
        "page_open_mode": "browser_tabs",
    }
    assert client.put(path, headers=headers, json={"locale": "ja"}).json() == {
        "locale": "ja",
        "page_open_mode": "browser_tabs",
    }
    assert client.put(path, headers=headers, json={"page_open_mode": "app_tabs"}).json() == {
        "locale": "ja",
        "page_open_mode": "app_tabs",
    }
    assert client.put(path, headers=headers, json={}).json() == {
        "locale": "ja",
        "page_open_mode": "app_tabs",
    }
    assert client.put(path, headers=headers, json={"locale": None}).json() == {
        "locale": None,
        "page_open_mode": "app_tabs",
    }


def test_page_opening_preference_cannot_change_another_account(api) -> None:
    from modules.governance.tokens import issue_token

    client, tag = api
    ids = []
    for suffix in ("a", "b"):
        created = client.post(
            "/api/v1/users",
            headers=_admin_headers(),
            json={"code": f"pages{suffix}{tag}", "password": "hunter2hunter2"},
        )
        assert created.status_code == 201, created.text
        ids.append(created.json()["id"])
    first = _password_login(client, f"pagesa{tag}")
    second = _password_login(client, f"pagesb{tag}")
    path = "/api/v1/users/me/preferences"
    assert (
        client.put(path, headers=first, json={"page_open_mode": "browser_tabs"}).status_code == 200
    )
    assert client.get(path, headers=second).json() == {
        "locale": None,
        "page_open_mode": "app_tabs",
    }
    assert (
        client.put(
            path,
            headers=first,
            json={"page_open_mode": "browser_tabs", "user_id": ids[1]},
        ).status_code
        == 422
    )
    foreign = {
        "Authorization": "Bearer "
        + issue_token(actor_type="user", actor_id=ids[1], role="viewer", tenant_id="another")
    }
    assert client.get(path, headers=foreign).status_code == 403
    assert (
        client.put(path, headers=foreign, json={"page_open_mode": "browser_tabs"}).status_code
        == 403
    )
    assert client.get(path, headers=second).json()["page_open_mode"] == "app_tabs"
    assert client.get(path, headers=first).json()["page_open_mode"] == "browser_tabs"


@pytest.mark.parametrize("value", ["new_window", "APP_TABS", "", None, 1, []])
def test_page_opening_preference_rejects_invalid_values_without_changing_account(
    api, value
) -> None:
    client, tag = api
    code = f"badpages{tag}"
    created = client.post(
        "/api/v1/users",
        headers=_admin_headers(),
        json={"code": code, "password": "hunter2hunter2"},
    )
    assert created.status_code == 201, created.text
    headers = _password_login(client, code)
    path = "/api/v1/users/me/preferences"
    assert (
        client.put(path, headers=headers, json={"page_open_mode": "browser_tabs"}).status_code
        == 200
    )
    assert (
        client.put(
            path, headers=headers, json={"locale": "en", "page_open_mode": value}
        ).status_code
        == 422
    )
    assert client.get(path, headers=headers).json() == {
        "locale": None,
        "page_open_mode": "browser_tabs",
    }


def test_missing_authentication_error_has_stable_translation_key(api) -> None:
    client, _ = api
    response = client.get("/api/v1/users/me/preferences")
    assert response.status_code == 401
    error = response.json()["error"]
    assert error["code"] == "UNAUTHENTICATED"
    assert error["message"] == "缺少 Bearer 令牌"
    assert error["message_key"] == "errors.missingBearerToken"


def test_a_busy_token_does_not_queue_its_own_requests(api) -> None:

    import threading

    from sqlalchemy import text

    from db.session import session_scope
    from modules.governance import users

    client, tag = api
    code = f"busy{tag}"
    client.post(
        "/api/v1/users", json={"code": code, "password": "hunter2hunter2"}, headers=_admin_headers()
    )
    token = client.post(
        "/api/v1/users/me/tokens", json={"name": "BI"}, headers=_password_login(client, code)
    ).json()["token"]

    with session_scope() as session:
        assert users.by_access_token(session, token) is not None
    with session_scope() as session:
        record = users.access_token_record(session, token)
        first = record.last_used_at
        token_id = record.id
    assert first is not None

    with session_scope() as session:
        session.execute(
            text("UPDATE user_token SET last_used_at = now() - interval '1 hour' WHERE id = :id"),
            {"id": token_id},
        )
    with session_scope() as holder:
        holder.execute(text("SELECT 1 FROM user_token WHERE id = :id FOR UPDATE"), {"id": token_id})
        result: list[object] = []

        def authenticate() -> None:
            with session_scope() as session:
                result.append(users.by_access_token(session, token))

        worker = threading.Thread(target=authenticate, daemon=True)
        worker.start()
        worker.join(timeout=3)
        assert result and result[0] is not None, "认证排在了令牌那一行的锁上"
    worker.join(timeout=10)

    with session_scope() as session:
        users.by_access_token(session, token)
    with session_scope() as session:
        again = users.access_token_record(session, token).last_used_at
    assert again is not None and again >= first
    with session_scope() as session:
        users.by_access_token(session, token)
    with session_scope() as session:
        assert users.access_token_record(session, token).last_used_at == again


def _link_sso(user_id: str, tag: str) -> None:
    from db.session import session_scope
    from modules.governance import users

    with session_scope() as session:
        user = users.get_user(session, "default", user_id)
        users.link_identity(
            session,
            user,
            provider_id="entra",
            issuer="https://a.example",
            subject=f"sso-{user_id}-{tag}",
            email="",
        )


def test_sso_only_account_cannot_set_its_own_password(api) -> None:

    from modules.governance.tokens import issue_token

    client, tag = api
    created = client.post(
        "/api/v1/users", json={"code": f"ssoonly{tag}"}, headers=_admin_headers()
    ).json()
    _link_sso(created["id"], tag)
    token = issue_token(actor_type="user", actor_id=created["id"], role="viewer", auth_version=0)
    bearer = {"Authorization": f"Bearer {token}"}

    me = client.get("/api/v1/users/me", headers=bearer).json()
    assert me["can_change_password"] is False
    refused = client.put(
        "/api/v1/users/me/password", json={"password": "sneaky-passphrase"}, headers=bearer
    )
    assert refused.status_code == 403, refused.text
    assert refused.json()["error"]["code"] == "PASSWORD_MANAGED_BY_SSO"

    login = client.post(
        "/api/v1/auth/password",
        data={"username": f"ssoonly{tag}", "password": "sneaky-passphrase"},
    )
    assert login.status_code == 401

    reset = client.put(
        f"/api/v1/users/{created['id']}/password",
        json={"password": "admin-chosen-pass"},
        headers=_admin_headers(),
    )
    assert reset.status_code == 204, reset.text


@pytest.mark.parametrize("with_sso", [False, True], ids=["password-only", "mixed"])
def test_password_accounts_can_change_their_own_password(api, with_sso: bool) -> None:

    client, tag = api
    code = f"pwself{tag}"
    created = client.post(
        "/api/v1/users", json={"code": code, "password": "hunter2hunter2"}, headers=_admin_headers()
    ).json()
    if with_sso:
        _link_sso(created["id"], tag)
    bearer = _password_login(client, code)
    assert client.get("/api/v1/users/me", headers=bearer).json()["can_change_password"] is True
    changed = client.put(
        "/api/v1/users/me/password", json={"password": "brand-new-passphrase"}, headers=bearer
    )
    assert changed.status_code == 204, changed.text
    login = client.post(
        "/api/v1/auth/password", data={"username": code, "password": "brand-new-passphrase"}
    )
    assert login.status_code == 200


def test_logout_revokes_the_refresh_token(api) -> None:

    client, tag = api
    code = f"logout{tag}"
    created = client.post(
        "/api/v1/users",
        json={"code": code, "display_name": "退出", "password": "hunter2hunter2"},
        headers=_admin_headers(),
    )
    assert created.status_code == 201, created.text
    login = client.post(
        "/api/v1/auth/password", data={"username": code, "password": "hunter2hunter2"}
    ).json()
    token = {"refresh_token": login["refresh_token"]}
    assert client.post("/api/v1/auth/refresh", data=token).status_code == 200

    assert client.post("/api/v1/auth/logout", data=token).status_code == 204
    assert client.post("/api/v1/auth/refresh", data=token).status_code == 401

    assert client.post("/api/v1/auth/logout", data=token).status_code == 204
    assert client.post("/api/v1/auth/logout", data={"refresh_token": "x"}).status_code == 204
    assert client.post("/api/v1/auth/logout").status_code == 204
