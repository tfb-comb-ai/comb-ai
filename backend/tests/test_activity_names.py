# ruff: noqa: F811  pytest


from __future__ import annotations

from datetime import timedelta

import pytest

from db.authorization_models import ResourceGrant, ResourcePolicy
from db.models import DatasetCollection
from modules.codebase import instances, visibility
from modules.codebase.codecs import PRODUCTION
from tests.test_code_repository import Env, env  # noqa: F401  pytest
from tests.test_inbox import add_apply, invite, writing

pytestmark = pytest.mark.integration

RESOURCES = [
    {"kind": "dataset", "code": "salary", "op": "save", "name": "工资"},
    {"kind": "dataset", "code": "gone", "op": "delete", "name": "已删的数据集"},
    {"kind": "chart", "code": "old_chart", "op": "delete", "name": "旧图"},
]


def _viewer(e: Env) -> None:

    e.client.get("/api/v1/spaces", headers=e.auth("viewer2"))
    invite(e, "viewer2", ["code.view"])


def _dataset(e: Env, code: str) -> str:

    with writing(e) as session:
        rid = instances.resolve(session, "dataset", e.tenant, PRODUCTION, e.sid, code)
        session.add(
            DatasetCollection(
                id=rid, tenant_id=e.tenant, space_id=e.sid, draft={"id": code, "name": code}
            )
        )
    return rid


def _shown(e: Env, user: str) -> tuple[str, list[str]]:
    items = [i for i in e.ok("GET", "/activity", user) if i["type"] == "apply"]
    assert len(items) == 1, items
    return items[0]["title"], [c["name"] for c in items[0]["changes"]]


def test_activity_names_follow_what_the_viewer_may_see(env: Env, monkeypatch) -> None:
    env.change("owner")
    rid = _dataset(env, "salary")
    add_apply(env, "owner", "applied", RESOURCES)
    _viewer(env)

    assert _shown(env, "owner") == ("工资、已删的数据集、旧图", ["工资", "已删的数据集", "旧图"])

    asked: list[set] = []
    real = visibility.visible

    def counted(session, principal, space, pairs):
        asked.append(set(pairs))
        return real(session, principal, space, pairs)

    monkeypatch.setattr(visibility, "visible", counted)
    assert _shown(env, "viewer2") == ("salary、gone、旧图", ["salary", "gone", "旧图"])
    assert len(asked) == 1, "一页只批量判断一次"

    with writing(env) as session:
        session.add(ResourcePolicy(space_id=env.sid, kind="collection", resource_id=rid))
        session.flush()
        session.add(
            ResourceGrant(
                space_id=env.sid,
                kind="collection",
                resource_id=rid,
                subject_type="user",
                subject_id="viewer2",
                actions=["view"],
            )
        )
    assert _shown(env, "viewer2") == ("工资、gone、旧图", ["工资", "gone", "旧图"])


def test_whoever_is_ahead_is_named_by_what_the_viewer_may_see(env: Env) -> None:
    env.change("owner")
    add_apply(env, "owner", "queued", RESOURCES[:1], ago=timedelta(minutes=5))
    mine = add_apply(env, "owner", "queued", RESOURCES[2:])
    _viewer(env)

    def ahead(user: str) -> list[str]:
        record = env.ok("GET", f"/applies/{mine}", user)
        return [a["title"] for a in record["progress"]["ahead"]]

    assert ahead("owner") == ["工资"]
    assert ahead("viewer2") == ["salary"]
