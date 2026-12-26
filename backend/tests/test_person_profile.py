from __future__ import annotations

from collections.abc import Iterator
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from apps.api.deps import get_session
from apps.api.main import create_app
from core.settings import get_settings
from db.authorization_models import (
    DirectoryGroup,
    DirectoryGroupMember,
    SpaceGroup,
    SpaceGroupMember,
    SpaceMemberRole,
    SpaceRole,
)
from db.models import AppUser, OidcProvider
from db.row_policy_models import DataAccessGroup
from db.space_models import SpaceMember
from modules.governance.tokens import issue_token
from tests import test_row_policy_values as base
from tests.test_row_policy_values import KEY, Env, add_key, hold, sso_value

env = base.env

pytestmark = pytest.mark.integration


@pytest.fixture
def api(env: Env, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    monkeypatch.setenv("DEV_SKIP_AUTH", "false")
    get_settings.cache_clear()
    app = create_app()
    app.dependency_overrides[get_session] = lambda: env.s
    with TestClient(app) as client:
        yield client
    get_settings.cache_clear()


def _headers(actor: str) -> dict[str, str]:
    token = issue_token(actor_type="user", actor_id=actor, role="viewer", tenant_id="default")
    return {"Authorization": "Bearer " + token}


def _group(env: Env, who: str) -> SpaceGroup:

    group = SpaceGroup(space_id=env.space.id, id=str(uuid4()), name=f"组{uuid4().hex[:6]}")
    env.s.add(group)
    env.s.flush()
    env.s.add(SpaceGroupMember(space_id=env.space.id, group_id=group.id, user_id=env.users[who].id))
    env.s.flush()
    return group


def _sso_group(env: Env, who: str) -> str:

    tag = uuid4().hex[:6]
    env.s.add(
        OidcProvider(
            id=f"sso-{tag}",
            tenant_id="default",
            display_name="公司 SSO",
            issuer="https://login.microsoftonline.com/x/v2.0",
            client_id="c",
            client_secret_enc="",
        )
    )
    user = env.users[who]
    user.source_provider_id, user.external_id = f"sso-{tag}", f"oid-{tag}"
    group = DirectoryGroup(
        tenant_id="default", provider_id=f"sso-{tag}", external_id=f"g-{tag}", name=f"财务{tag}"
    )
    env.s.add(group)
    env.s.flush()
    env.s.add(DirectoryGroupMember(group_id=group.id, member_id=f"oid-{tag}"))
    env.s.flush()
    return group.name


def _url(env: Env, who: str) -> str:
    return f"/api/v1/spaces/{env.space.id}/people/{env.users[who].id}"


def _roster_reader(env: Env) -> str:

    env.s.add(
        SpaceMember(space_id=env.space.id, user_id=env.users["li"].id, actions=["members.manage"])
    )
    env.s.flush()
    return env.users["li"].id


def _role(env: Env, who: str, name: str) -> None:
    role = SpaceRole(space_id=env.space.id, id=str(uuid4()), name=name, actions=[])
    env.s.add(role)
    env.s.flush()
    env.s.add(SpaceMemberRole(space_id=env.space.id, user_id=env.users[who].id, role_id=role.id))
    env.s.flush()


def test_名册读者看到角色用户组_没有数据权限段(env: Env, api: TestClient) -> None:
    reader = _roster_reader(env)
    _role(env, "zhang", "数据分析师")
    group = _group(env, "zhang")
    sso = _sso_group(env, "zhang")
    res = api.get(_url(env, "zhang"), headers=_headers(reader))
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["member"] is True and body["owner"] is False
    assert body["email"] == env.users["zhang"].email
    assert [r["name"] for r in body["roles"]] == ["数据分析师"]
    assert body["groups"] == [{"id": group.id, "name": group.name}]
    assert body["sso_groups"] == [sso]
    assert body["data"] is None


def test_管理行权限的人多看到访问组和看全部和权限键(env: Env, api: TestClient) -> None:
    zhang = env.users["zhang"]
    group = _group(env, "zhang")
    add_key(env)
    hold(env, "zhang", "z001")
    direct = DataAccessGroup(
        id=f"dag_{uuid4().hex[:16]}",
        tenant_id="default",
        space_id=env.space.id,
        name="园区经理",
        members=[{"kind": "user", "id": zhang.id}],
        views=[],
        created_by="t",
        updated_by="t",
    )
    via = DataAccessGroup(
        id=f"dag_{uuid4().hex[:16]}",
        tenant_id="default",
        space_id=env.space.id,
        name="租务",
        members=[{"kind": "group", "id": group.id}],
        views=[],
        created_by="t",
        updated_by="t",
    )
    other = DataAccessGroup(
        id=f"dag_{uuid4().hex[:16]}",
        tenant_id="default",
        space_id=env.space.id,
        name="别人的",
        members=[{"kind": "user", "id": env.users["li"].id}],
        views=[],
        created_by="t",
        updated_by="t",
    )
    env.s.add_all([direct, via, other])
    rule = env.policy()
    rule.name = "园区权限"
    rule.unrestricted_members = [{"kind": "group", "id": group.id}]
    env.s.flush()
    env.policy()

    res = api.get(_url(env, "zhang"), headers=_headers(env.space.owner_id))
    assert res.status_code == 200, res.text
    data = res.json()["data"]
    assert sorted(g["name"] for g in data["access_groups"]) == ["园区经理", "租务"]
    assert data["unrestricted_rules"] == [{"id": rule.id, "name": rule.name}]
    keys = {k["key"]: k for k in data["keys"]}
    assert keys["code"]["value"] == zhang.code and keys["email"]["value"] == zhang.email
    assert (keys[KEY]["name"], keys[KEY]["value"]) == ("工号", "z001")


def test_权限键冲突时值为空(env: Env, api: TestClient) -> None:
    add_key(env)
    hold(env, "zhang", "z001")
    sso_value(env, "zhang", "someone-else")
    res = api.get(_url(env, "zhang"), headers=_headers(env.space.owner_id))
    keys = {k["key"]: k for k in res.json()["data"]["keys"]}
    assert keys[KEY]["value"] is None


def test_所有者标记为所有者(env: Env, api: TestClient) -> None:
    env.s.add(
        AppUser(id=env.space.owner_id, tenant_id="default", code=f"o{env.tag}", email="owner@x.com")
    )
    env.s.flush()
    res = api.get(
        f"/api/v1/spaces/{env.space.id}/people/{env.space.owner_id}",
        headers=_headers(env.space.owner_id),
    )
    assert res.status_code == 200, res.text
    assert res.json()["member"] is True and res.json()["owner"] is True
    assert res.json()["email"] == "owner@x.com", "所有者按成员算，没有 workspace_member 行"


def test_不是成员_200且member为假_邮箱和权限键不给(env: Env, api: TestClient) -> None:

    add_key(env)
    hold(env, "li", "l001")
    assert env.users["li"].email
    _sso_group(env, "li")
    res = api.get(_url(env, "li"), headers=_headers(env.space.owner_id))
    assert res.status_code == 200, res.text
    body = res.json()
    assert (body["member"], body["roles"], body["groups"]) == (False, [], [])
    assert body["email"] == ""
    assert body["sso_groups"] == []
    assert body["data"]["keys"] == []


def test_别的租户的账号_404(env: Env, api: TestClient) -> None:
    stranger = AppUser(id=str(uuid4()), tenant_id="other", code="x")
    env.s.add(stranger)
    env.s.flush()
    res = api.get(
        f"/api/v1/spaces/{env.space.id}/people/{stranger.id}", headers=_headers(env.space.owner_id)
    )
    assert res.status_code == 404
    gone = api.get(
        f"/api/v1/spaces/{env.space.id}/people/{uuid4()}", headers=_headers(env.space.owner_id)
    )
    assert gone.status_code == 404


def test_没有名册权限_403(env: Env, api: TestClient) -> None:

    res = api.get(_url(env, "li"), headers=_headers(env.users["zhang"].id))
    assert res.status_code == 403
