from __future__ import annotations

import sys
import uuid
from pathlib import Path

import pytest

pytestmark = pytest.mark.integration

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))


def test_merge_moves_everything_but_the_personal_space_and_disables_the_other() -> None:
    import merge_users
    from sqlalchemy import text

    from db.authorization_models import SpaceMemberRole, SpaceRole
    from db.models import AppUser
    from db.session import session_scope
    from db.space_models import Space, SpaceMember

    tag = uuid.uuid4().hex[:8]
    keep, drop = f"k{tag}", f"d{tag}"
    team, shared, mine = (str(uuid.uuid4()) for _ in range(3))
    with session_scope() as s:
        s.add(AppUser(id=keep, tenant_id="default", code=keep, display_name="老", role="viewer"))
        s.add(
            AppUser(
                id=drop,
                tenant_id="default",
                code=drop,
                display_name="新",
                role="admin",
                email=f"{tag}@x.example",
            )
        )
        s.flush()
        s.add(Space(id=team, tenant_id="default", name=f"团队{tag}", kind="team", owner_id=drop))
        s.add(Space(id=shared, tenant_id="default", name=f"共{tag}", kind="team", owner_id=keep))
        s.add(
            Space(id=mine, tenant_id="default", name=f"个人{tag}", kind="personal", owner_id=drop)
        )
        s.flush()
        s.add_all(
            [
                SpaceMember(space_id=team, user_id=drop, actions=[]),
                SpaceMember(space_id=shared, user_id=drop, actions=[]),
                SpaceMember(space_id=shared, user_id=keep, actions=[]),
            ]
        )
        s.flush()
        role = str(uuid.uuid4())
        s.add(SpaceRole(space_id=team, id=role, name=f"角色{tag}", actions=[]))
        s.flush()

        s.add(SpaceMemberRole(space_id=team, user_id=drop, role_id=role))

    assert merge_users.main(["--keep", keep, "--drop", drop]) == 0
    with session_scope() as s:
        assert s.get(Space, team).owner_id == drop

    assert merge_users.main(["--keep", keep, "--drop", drop, "--commit"]) == 0
    with session_scope() as s:
        assert s.get(Space, team).owner_id == keep
        assert s.get(Space, mine).owner_id == drop, "个人空间每人一个，留给被停用的账号"
        members = s.execute(
            text("SELECT space_id, user_id FROM workspace_member WHERE space_id IN (:a, :b)"),
            {"a": team, "b": shared},
        ).all()
        assert sorted(members) == sorted([(team, keep), (shared, keep)])
        assert s.execute(
            text("SELECT user_id FROM workspace_member_role WHERE space_id = :a"), {"a": team}
        ).scalars().all() == [keep], "角色分配跟着人走"
        kept, gone = s.get(AppUser, keep), s.get(AppUser, drop)
        assert kept.email == f"{tag}@x.example" and kept.role == "admin"
        assert not gone.enabled and gone.email is None
        for table, column in (
            ("workspace_member_role", "space_id"),
            ("workspace_role", "space_id"),
            ("workspace_member", "space_id"),
            ("workspace", "id"),
        ):
            s.execute(
                text(f"DELETE FROM {table} WHERE {column} IN (:a, :b, :c)"),
                {"a": team, "b": shared, "c": mine},
            )
        s.execute(text("DELETE FROM app_user WHERE id IN (:a, :b)"), {"a": keep, "b": drop})
