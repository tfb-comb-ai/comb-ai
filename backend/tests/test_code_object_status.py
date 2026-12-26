# ruff: noqa: F811  pytest


from __future__ import annotations

from datetime import datetime, timezone
from uuid import uuid4

import pytest

from db.models import SemanticModel
from tests.test_code_agents import DATASET, MODEL, deploy_main, put
from tests.test_code_repository import Env, env  # noqa: F401  pytest

pytestmark = pytest.mark.integration


def status(e: Env, objects: list[dict], user: str = "reader"):
    return e.call("POST", "/objects/status", user, json={"objects": objects})


def states(e: Env, objects: list[dict], user: str = "reader") -> dict[tuple[str, str], str]:
    got = status(e, objects, user)
    assert got.status_code == 200, got.text
    return {(o["kind"], o["code"]): o["status"] for o in got.json()}


def projection(e: Env, code: str, *, retired: bool = False) -> str:

    instance = f"{code}__{uuid4().hex[:8]}"
    with e.factory.begin() as session:
        session.info["tenant_id"] = e.tenant
        session.add(
            SemanticModel(
                id=instance,
                tenant_id=e.tenant,
                space_id=e.sid,
                revision=1,
                draft={"id": code, "name": code},
                deleted_at=datetime.now(timezone.utc) if retired else None,
            )
        )
    return instance


def ship_objects(e: Env) -> str:
    put(
        e,
        {
            "模型/live/model.yaml": MODEL,
            "模型/old/model.yaml": MODEL,
            "数据集/sales/dataset.yaml": DATASET,
        },
    )
    deploy_main(e)
    projection(e, "live")
    return projection(e, "old", retired=True)


ASKED = [
    {"kind": "model", "code": "live"},
    {"kind": "model", "code": "old"},
    {"kind": "model", "code": "gone"},
    {"kind": "dataset", "code": "sales"},
    {"kind": "chart", "code": "sales"},
]


def test_live_retired_and_missing_objects(env: Env) -> None:
    old = ship_objects(env)
    assert states(env, ASKED) == {
        ("model", "live"): "ok",
        ("model", "old"): "retired",
        ("model", "gone"): "missing",
        ("dataset", "sales"): "ok",
        ("chart", "sales"): "missing",
    }

    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        session.info["include_recycled"] = True
        session.get(SemanticModel, old).deleted_at = None
    assert states(env, [{"kind": "model", "code": "old"}]) == {("model", "old"): "ok"}


def test_no_repo_reader_sees_everything_as_missing(env: Env) -> None:

    ship_objects(env)
    assert set(states(env, ASKED, "outsider").values()) == {"missing"}


def test_objects_hidden_from_the_reader_look_missing(env: Env) -> None:

    ship_objects(env)
    created = env.client.post(
        f"/api/v1/spaces/{env.sid}/roles",
        headers=env.auth(),
        json={"name": "只看代码", "actions": ["code.view"]},
    )
    assert created.status_code == 201, created.text
    role = created.json()
    env.client.get("/api/v1/spaces", headers=env.auth("viewer2"))
    invited = env.client.put(
        f"/api/v1/spaces/{env.sid}/members/viewer2",
        headers=env.auth(),
        json={"actions": [], "role_ids": [role["id"]]},
    )
    assert invited.status_code == 200, invited.text
    got = states(env, ASKED, "viewer2")
    assert got[("dataset", "sales")] == "missing"
    assert got[("model", "live")] == "ok"


def test_other_tenant_and_unknown_space_are_not_reachable(env: Env) -> None:
    ship_objects(env)
    other = env.client.post(
        f"/api/v1/spaces/{env.sid}/code/objects/status",
        headers=env.auth("reader", other_tenant=True),
        json={"objects": ASKED},
    )
    assert other.status_code == 404 and "live" not in other.text
    nowhere = env.client.post(
        "/api/v1/spaces/no-such-space/code/objects/status",
        headers=env.auth("reader"),
        json={"objects": ASKED},
    )
    assert nowhere.status_code == 404


def test_request_is_validated_and_capped(env: Env) -> None:
    assert status(env, []).status_code == 422
    assert status(env, [{"kind": "nope", "code": "x"}]).status_code == 422
    assert status(env, [{"kind": "model", "code": ""}]).status_code == 422
    assert status(env, [{"kind": "model", "code": "x", "extra": 1}]).status_code == 422
    many = [{"kind": "model", "code": f"m{i}"} for i in range(51)]
    assert status(env, many).status_code == 422

    twice = status(env, [{"kind": "model", "code": "x"}] * 2).json()
    assert twice == [{"kind": "model", "code": "x", "status": "missing"}]
