from __future__ import annotations

import uuid

import pytest
from sqlalchemy import select

from db.authorization_models import SpaceMemberRole
from db.models import AppUser
from tests import test_space_authorization as base
from tests.editions import DIRECTORY_SYNC

pytestmark = pytest.mark.integration
authorization_api = base.authorization_api


def _account(sessions, tenant: str, code: str, email: str | None = None) -> str:
    with sessions() as session:
        session.info["tenant_id"] = tenant
        user = AppUser(
            id=str(uuid.uuid4()),
            tenant_id=tenant,
            code=code,
            email=email,
            display_name=f"名-{code}",
            role="viewer",
        )
        session.add(user)
        session.flush()
        return user.id


def _viewer_role(client, auth, sid: str) -> str:
    roles = client.get(f"/api/v1/spaces/{sid}/roles", headers=auth()).json()
    return next(r["id"] for r in roles if r["system"] == "report_viewer")


def test_一批人一组角色_选中的编号和粘贴的账号邮箱都认_已在的跳过_认不出的列出来(authorization_api):
    client, auth, sid, _mid, sessions, tenant = authorization_api
    suffix = uuid.uuid4().hex[:6]
    picked = _account(sessions, tenant, f"zhang_{suffix}")
    by_code = _account(sessions, tenant, f"Li_{suffix}")
    by_mail = _account(sessions, tenant, f"wang_{suffix}", email=f"Wang.{suffix}@Example.com")
    _account(sessions, tenant, f"twin_a_{suffix}", email=f"same.{suffix}@example.com")
    _account(sessions, tenant, f"twin_b_{suffix}", email=f"same.{suffix}@example.com")
    role = _viewer_role(client, auth, sid)
    body = {
        "people": [
            picked,
            f"li_{suffix}",
            f"wang.{suffix}@example.com",
            "reader",
            f"nobody_{suffix}",
            f"same.{suffix}@example.com",
            picked,
            "  ",
        ],
        "role_ids": [role],
    }
    got = client.post(f"/api/v1/spaces/{sid}/members/batch", json=body, headers=auth())
    assert got.status_code == 200, got.text
    result = got.json()
    assert sorted(m["user_id"] for m in result["added"]) == sorted([picked, by_code, by_mail])
    assert result["existing"] == ["reader"]
    assert result["not_found"] == [f"nobody_{suffix}"]
    assert result["ambiguous"] == [f"same.{suffix}@example.com"]
    with sessions() as session:
        session.info["tenant_id"] = tenant
        assigned = set(
            session.scalars(
                select(SpaceMemberRole.user_id).where(
                    SpaceMemberRole.space_id == sid, SpaceMemberRole.role_id == role
                )
            )
        )
    assert {picked, by_code, by_mail} <= assigned
    assert "reader" not in assigned, "已经在空间里的人：跳过，不改他们的角色"

    again = client.post(f"/api/v1/spaces/{sid}/members/batch", json=body, headers=auth()).json()
    assert again["added"] == [] and set(again["existing"]) == {picked, by_code, by_mail, "reader"}


def test_没有管理成员权限的不能批量加_也不能给出超出自己的权限(authorization_api):
    client, auth, sid, _mid, sessions, tenant = authorization_api
    someone = _account(sessions, tenant, f"x_{uuid.uuid4().hex[:6]}")
    url = f"/api/v1/spaces/{sid}/members/batch"
    denied = client.post(url, json={"people": [someone]}, headers=auth("reader"))
    assert denied.status_code in (403, 404)

    client.put(
        f"/api/v1/spaces/{sid}/members/delegate",
        json={"actions": ["members.manage"]},
        headers=auth(),
    )
    widened = client.post(
        url, json={"people": [someone], "actions": ["rowpolicy.manage"]}, headers=auth("delegate")
    )
    assert widened.status_code == 403, widened.text
    with sessions() as session:
        session.info["tenant_id"] = tenant
        from db.space_models import SpaceMember

        assert session.get(SpaceMember, (sid, someone)) is None, "整批拒绝，不留半截"


@pytest.mark.skipif(not DIRECTORY_SYNC, reason="这份构建没有目录同步")
def test_按SSO组批量加_展开成有平台账号的人_一次性_别的租户的组不认(authorization_api):

    from db.authorization_models import DirectoryGroup, DirectoryGroupMember
    from db.models import OidcProvider
    from db.space_models import SpaceMember

    client, auth, sid, _mid, sessions, tenant = authorization_api
    tag = uuid.uuid4().hex[:6]
    provider = f"sso-{tag}"
    in_group = _account(sessions, tenant, f"fin_a_{tag}")
    in_group2 = _account(sessions, tenant, f"fin_b_{tag}")
    other_provider = _account(sessions, tenant, f"fin_c_{tag}")
    with sessions() as session:
        session.info["tenant_id"] = tenant
        session.add(
            OidcProvider(
                id=provider,
                tenant_id=tenant,
                display_name="公司 SSO",
                issuer="https://login.microsoftonline.com/x/v2.0",
                client_id="c",
                client_secret_enc="",
            )
        )
        session.flush()
        for n, uid in enumerate([in_group, in_group2, other_provider]):
            user = session.get(AppUser, uid)
            user.external_id = f"oid-{tag}-{n}"
            user.source_provider_id = provider if uid != other_provider else None
        group = DirectoryGroup(
            tenant_id=tenant, provider_id=provider, external_id=f"g-{tag}", name=f"财务{tag}"
        )
        foreign = DirectoryGroup(
            tenant_id="other-tenant", provider_id=provider, external_id=f"x-{tag}", name="外"
        )
        session.add_all([group, foreign])
        session.flush()
        session.add_all(
            DirectoryGroupMember(group_id=group.id, member_id=m)
            for m in [f"oid-{tag}-0", f"oid-{tag}-1", f"oid-{tag}-2", f"oid-{tag}-nobody"]
        )
        session.commit()
        gid, foreign_id = group.id, foreign.id

    url = f"/api/v1/spaces/{sid}/members/batch"
    role = _viewer_role(client, auth, sid)
    got = client.post(url, json={"directory_groups": [gid], "role_ids": [role]}, headers=auth())
    assert got.status_code == 200, got.text
    result = got.json()
    assert sorted(m["user_id"] for m in result["added"]) == sorted([in_group, in_group2])

    assert result["without_account"] == 2
    with sessions() as session:
        session.info["tenant_id"] = tenant
        assert session.get(SpaceMember, (sid, other_provider)) is None
        row = session.get(SpaceMember, (sid, in_group))
        assert row is not None and row.source != "directory", (
            "一次性加：算手动成员，不随 SSO 组移出"
        )

    again = client.post(url, json={"directory_groups": [gid]}, headers=auth()).json()
    assert again["added"] == [] and set(again["existing"]) == {in_group, in_group2}

    assert (
        client.post(url, json={"directory_groups": [foreign_id]}, headers=auth()).status_code == 400
    )
    assert client.post(url, json={}, headers=auth()).status_code == 422
    denied = client.post(url, json={"directory_groups": [gid]}, headers=auth("reader"))
    assert denied.status_code in (403, 404)

    client.put(
        f"/api/v1/spaces/{sid}/members/delegate",
        json={"actions": ["members.manage"]},
        headers=auth(),
    )
    listed = client.get(f"/api/v1/spaces/{sid}/directory-groups", headers=auth("delegate"))
    assert listed.status_code == 200 and gid in [g["id"] for g in listed.json()]
