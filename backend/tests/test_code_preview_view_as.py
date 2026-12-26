from __future__ import annotations

import uuid

import pytest
from sqlalchemy import select

from db.models import AppUser, AuditLog
from tests.test_code_deploy import MODEL, codes, dataset, model, request, run, ship
from tests.test_code_deploy import env as deploy_env  # noqa: F401  pytest
from tests.test_code_preview import QueryCube
from tests.test_code_repository import (
    Env,
    default_env,  # noqa: F401
)
from tests.test_row_policy_bind import grant

pytestmark = pytest.mark.integration

SEEN: list[dict] = []


class RecordingCube(QueryCube):
    def load_response(self, query, context) -> dict:
        SEEN.append(dict(context))
        return super().load_response(query, context)

    def compile_sql(self, query, context) -> tuple[str, list]:
        SEEN.append(dict(context))
        return super().compile_sql(query, context)


@pytest.fixture
def env(deploy_env: Env, monkeypatch) -> Env:  # noqa: F811
    from modules.cube_gateway import execution
    from modules.semantic_models import service as models

    monkeypatch.setattr(models, "CubeClient", RecordingCube)
    monkeypatch.setattr(execution, "CubeClient", RecordingCube)
    monkeypatch.setattr(execution, "_urls", lambda _service, _session: ["http://cube.invalid"])
    SEEN.clear()
    return deploy_env


@pytest.fixture
def people(env: Env):

    tag = uuid.uuid4().hex[:8]
    rows = {
        "ok": AppUser(id=f"va_ok_{tag}", tenant_id=env.tenant, code=f"va_ok_{tag}", enabled=True),
        "off": AppUser(
            id=f"va_off_{tag}", tenant_id=env.tenant, code=f"va_off_{tag}", enabled=False
        ),
        "foreign": AppUser(
            id=f"va_far_{tag}", tenant_id=env.tenant + "_other", code=f"va_far_{tag}", enabled=True
        ),
    }
    with env.factory.begin() as session:
        session.add_all(rows.values())
    yield {key: user.id for key, user in rows.items()}
    with env.factory.begin() as session:
        for user in rows.values():
            session.delete(session.get(AppUser, user.id))


def trial(env: Env) -> tuple[str, dict]:

    sales, finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {}), ("model", finance, model(env), {})])
    assert run(env, request(env)).status == "succeeded"
    change = env.change("owner")
    current = env.ok("GET", f"/changes/{change}/resources/model/{finance}")
    widened = model(env) | {
        "native": MODEL["native"]
        | {"views": [{"name": "revenue", "cubes": [{"join_path": "orders", "includes": ["n"]}]}]}
    }
    env.ok(
        "PUT",
        f"/changes/{change}/resources/model/{finance}",
        json={"definition": widened, "base": current["files"]},
    )
    preview = env.ok("POST", f"/changes/{change}/preview/models/{finance}", "reader")
    return change, {
        "artifact_id": preview["artifact_id"],
        "model_id": finance,
        "view": "revenue",
        "query": {"measures": ["revenue.n"]},
    }


def test_without_view_as_nothing_changes_and_the_context_has_no_view_as(env: Env) -> None:
    change, body = trial(env)
    env.ok("POST", f"/changes/{change}/preview/query", "reader", json=body)
    env.ok("POST", f"/changes/{change}/preview/sql", "reader", json=body)
    assert SEEN and all("viewAs" not in context for context in SEEN), SEEN


@pytest.mark.parametrize("path", ["query", "sql"])
def test_only_people_who_may_set_data_scope_can_view_as_someone(
    env: Env, people: dict, path: str
) -> None:

    change, body = trial(env)
    grant(env, "binder", ["code.view", "rowpolicy.bind"])
    grant(env, "manager", ["code.view", "rowpolicy.manage"])
    grant(env, "nobody", ["code.view", "reports.view"])
    SEEN.clear()
    asked = {**body, "view_as": people["ok"]}
    url = f"/changes/{change}/preview/{path}"
    for refused in ("reader", "writer", "maint", "nobody"):
        response = env.call("POST", url, refused, json=asked)
        assert response.status_code == 403, (refused, response.text)
    assert SEEN == [], "被拒绝的请求不能走到 Cube"
    for allowed in ("binder", "manager", "owner"):
        env.ok("POST", url, allowed, json=asked)
    assert [c["viewAs"] for c in SEEN] == [people["ok"]] * 3

    assert [c["actor"] for c in SEEN] == ["binder", "manager", "owner"]


def test_the_chosen_account_must_exist_in_this_tenant_and_be_enabled(
    env: Env, people: dict
) -> None:
    change, body = trial(env)
    url = f"/changes/{change}/preview/query"
    SEEN.clear()
    missing = env.call("POST", url, "owner", json={**body, "view_as": "va_no_such_user"})
    assert missing.status_code == 404, missing.text
    foreign = env.call("POST", url, "owner", json={**body, "view_as": people["foreign"]})
    assert foreign.status_code == 404, foreign.text
    off = env.call("POST", url, "owner", json={**body, "view_as": people["off"]})
    assert off.status_code == 400, off.text
    for bad in ("a b", "x" * 37, "u;drop"):
        assert env.call("POST", url, "owner", json={**body, "view_as": bad}).status_code == 422
    assert SEEN == []


def test_view_as_is_audited_and_never_reaches_the_formal_query_api(env: Env, people: dict) -> None:
    change, body = trial(env)
    env.ok(
        "POST", f"/changes/{change}/preview/query", "owner", json={**body, "view_as": people["ok"]}
    )
    with env.factory() as session:
        rows = session.scalars(
            select(AuditLog).where(
                AuditLog.action == "code.preview.view_as",
                AuditLog.actor_id == "owner",
                AuditLog.resource == body["model_id"],
            )
        ).all()
    assert [(r.resource, r.detail["view_as"], r.detail["space_id"]) for r in rows] == [
        (body["model_id"], people["ok"], env.sid)
    ]

    formal = env.client.post(
        "/api/v1/query",
        headers=env.auth("owner"),
        json={
            "model_id": body["model_id"],
            "view": body["view"],
            "query": body["query"],
            "view_as": people["ok"],
        },
    )
    assert formal.status_code == 422, formal.text


def test_the_picker_lists_enabled_space_members_for_those_who_may_use_it(
    env: Env, people: dict
) -> None:

    from db.space_models import SpaceMember, SpacePerson

    grant(env, "binder", ["code.view", "rowpolicy.bind"])
    env.client.get("/api/v1/spaces", headers=env.auth(people["ok"]))
    with env.factory.begin() as session:
        for key, tenant in (("off", env.tenant), ("foreign", env.tenant + "_other")):
            session.merge(SpacePerson(tenant_id=tenant, user_id=people[key], display_name=key))
            session.merge(SpaceMember(space_id=env.sid, user_id=people[key], actions=[]))
        session.merge(SpaceMember(space_id=env.sid, user_id=people["ok"], actions=[]))
    try:
        listed = env.ok("GET", "/preview/view-as-people", "binder")
        ids = [p["user_id"] for p in listed]
        assert people["ok"] in ids
        assert people["off"] not in ids and people["foreign"] not in ids
        assert all(set(p) == {"user_id", "display_name"} for p in listed)

        found = env.ok("GET", "/preview/view-as-people", "binder", params={"q": people["ok"]})
        assert [p["user_id"] for p in found] == [people["ok"]]
        off = env.ok("GET", "/preview/view-as-people", "binder", params={"q": people["off"]})
        assert off == []
        for refused in ("reader", "writer", "maint", "outsider"):
            assert env.call("GET", "/preview/view-as-people", refused).status_code == 403, refused
    finally:
        with env.factory.begin() as session:
            for key, tenant in (
                ("ok", env.tenant),
                ("off", env.tenant),
                ("foreign", env.tenant + "_other"),
            ):
                person = session.get(SpacePerson, (tenant, people[key]))
                if person is not None:
                    session.delete(person)
