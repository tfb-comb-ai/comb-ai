from __future__ import annotations

import pytest

from contracts.authorization import GroupSave
from contracts.errors import LicenseRequiredError
from contracts.space import DirectoryPick, SpaceMembersAdd
from db.authorization_models import DirectoryGroup
from db.models import AppUser, OidcProvider
from db.space_models import SpaceMember
from modules.governance import authorization, directory_sync, spaces, users
from modules.governance.tokens import Principal
from tests import test_row_policy_values as base
from tests.test_row_policy_values import TENANT, Env

env = base.env
pytestmark = pytest.mark.integration


@pytest.fixture(autouse=True)
def _absent(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(directory_sync, "_hooks", directory_sync.Hooks())


def _owner(env: Env) -> Principal:
    return Principal(
        actor_type="user", actor_id=env.space.owner_id, role="viewer", tenant_id=TENANT
    )


def _provider(env: Env) -> str:
    pid = f"entra{env.tag}"
    env.s.add(
        OidcProvider(
            id=pid,
            tenant_id=TENANT,
            display_name="公司 SSO",
            issuer="https://login.microsoftonline.com/11111111-2222-3333-4444-555555555555/v2.0",
            client_id="c",
            client_secret_enc="",
        )
    )
    env.s.flush()
    return pid


def test_要用目录的地方403_手动加成员和普通用户组照常(env: Env) -> None:
    pid = _provider(env)
    group = DirectoryGroup(tenant_id=TENANT, provider_id=pid, external_id="g", name="财务")
    newcomer = AppUser(tenant_id=TENANT, code=f"new{env.tag}", role="viewer")
    env.s.add_all([group, newcomer])
    env.s.flush()
    owner, space = _owner(env), env.space.id
    for body in (
        SpaceMembersAdd(directory_groups=[group.id]),
        SpaceMembersAdd(directory_people=[DirectoryPick(provider_id=pid, id="x")]),
    ):
        with pytest.raises(LicenseRequiredError) as refused:
            spaces.add_members(env.s, owner, space, body)
        assert refused.value.params["feature"] == "directory_sync"
    with pytest.raises(LicenseRequiredError):
        authorization.save_group(
            env.s, owner, space, GroupSave(name="财务", directory_group_id=group.id)
        )

    added = spaces.add_members(env.s, owner, space, SpaceMembersAdd(people=[newcomer.code]))
    assert [m.user_id for m in added.added] == [newcomer.id]
    out = authorization.save_group(
        env.s, owner, space, GroupSave(name="财务", member_ids=[newcomer.id])
    )
    assert out.member_ids == [newcomer.id]


def test_预建的账号照样能用SSO登录(env: Env) -> None:
    pid = _provider(env)
    user = AppUser(
        tenant_id=TENANT, code=f"sso{env.tag}", email=f"sso{env.tag}@corp.example", role="viewer"
    )
    env.s.add(user)
    env.s.flush()
    claimed = users.upsert_from_claims(
        env.s,
        tenant_id=TENANT,
        provider_id=pid,
        issuer="https://login.microsoftonline.com/x/v2.0",
        subject=f"sub-{env.tag}",
        email=user.email,
        email_verified=False,
        display_name="某人",
        external_id="0" * 8,
        auto_provision=False,
    )
    assert claimed.id == user.id and claimed.external_id == "0" * 8
    assert users.summary(env.s, claimed).directory_groups == []
    assert env.s.get(SpaceMember, (env.space.id, user.id)) is None
