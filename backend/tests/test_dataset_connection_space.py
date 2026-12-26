from __future__ import annotations

import uuid

import pytest
from sqlalchemy import delete, update

from core.settings import get_settings
from db.code_models import CodeEnvironment
from db.models import CollectionJob, DataConnection
from db.space_models import Space
from modules.data_platform import collection_jobs
from modules.governance.collection_execution import bind_runtime
from tests.test_code_deploy import (
    codes,
    dataset,
    env,  # noqa: F401  pytest
    request,
    run,
    ship,
)
from tests.test_code_repository import (
    Env,
    default_env,  # noqa: F401  pytest
)

pytestmark = pytest.mark.integration


@pytest.fixture
def connections(env: Env):  # noqa: F811

    tag = uuid.uuid4().hex[:8]
    other = str(uuid.uuid4())
    ids = {"mine": f"c_mine_{tag}", "other": f"c_other_{tag}", "platform": f"c_platform_{tag}"}
    spaces = {"mine": env.sid, "other": other, "platform": None}
    with env.factory.begin() as session:
        session.add(
            Space(id=other, tenant_id=env.tenant, name=f"别的组{tag}", kind="team", owner_id="else")
        )
        session.flush()
        for key, cid in ids.items():
            session.add(
                DataConnection(
                    id=cid,
                    tenant_id=env.tenant,
                    space_id=spaces[key],
                    name=cid,
                    kind="postgresql",
                    dsn=get_settings().database_url,
                )
            )
    yield ids | {"space": other}
    with env.factory.begin() as session:
        session.execute(delete(DataConnection).where(DataConnection.id.in_(ids.values())))
        session.execute(delete(Space).where(Space.id == other))


def on(env: Env, connection: str) -> dict:  # noqa: F811
    built = dataset(env)
    built["tables"][0]["source"]["query_context"] = {"connection_id": connection}
    return built


def preview(env: Env, connection: str):  # noqa: F811
    sales, _ = codes(env)
    change = env.change("owner")
    saved = env.call(
        "PUT",
        f"/changes/{change}/resources/dataset/{sales}",
        json={"definition": on(env, connection), "base": {}},
    )
    assert saved.status_code == 200, saved.text
    path = f"/changes/{change}/preview/datasets/{sales}/tables/orders"
    return env.call("POST", path, admin=True)


def execute(env: Env, job_id: str) -> CollectionJob:  # noqa: F811

    with env.factory.begin() as session:
        session.get(CollectionJob, job_id).status = "running"
    collection_jobs.execute(
        job_id,
        env.factory,
        data_root=get_settings().data_root,
        reachable_space_ids={env.sid},
        bind_execution=bind_runtime,
    )
    with env.factory() as session:
        return session.get(CollectionJob, job_id)


def test_preview_refuses_a_connection_of_another_space(env: Env, connections) -> None:  # noqa: F811
    refused = preview(env, connections["other"])
    assert refused.status_code == 400, refused.text
    assert "不属于本空间" in refused.text and connections["space"] not in refused.text


def test_deployment_refuses_a_connection_of_another_space(env: Env, connections) -> None:  # noqa: F811
    sales, _ = codes(env)
    ship(env, [("dataset", sales, on(env, connections["other"]), {})])
    done = run(env, request(env))
    assert done.status == "failed"
    assert "不属于本空间" in done.error and connections["space"] not in done.error


@pytest.mark.parametrize("kind", ["mine", "platform"])
def test_job_rechecks_where_the_connection_lives(env: Env, connections, kind) -> None:  # noqa: F811

    queued = preview(env, connections[kind])
    assert queued.status_code in (200, 202), queued.text
    done = execute(env, queued.json()["job_id"])
    assert done.status == "success", done.error

    queued = preview(env, connections[kind])
    assert queued.status_code in (200, 202), queued.text
    with env.factory.begin() as session:
        session.execute(
            update(DataConnection)
            .where(DataConnection.id == connections[kind])
            .values(space_id=connections["space"])
        )
    refused = execute(env, queued.json()["job_id"])
    assert refused.status == "failed"
    assert "不属于本空间" in refused.error


def test_environment_mapping_refuses_new_cross_space_connections(env: Env, connections) -> None:  # noqa: F811

    production = env.ok("GET", "/environments")[0]["id"]
    with env.factory.begin() as session:
        session.get(CodeEnvironment, production).connections = {"old": connections["other"]}

    def save(mapping: dict[str, str], **extra):
        now = env.ok("GET", "/environments")[0]
        body = {
            "auto_deploy": now["auto_deploy"],
            "connections": mapping,
            "uploads": now["uploads"],
            "row_policies": now["row_policies"],
            "expected_revision": now["revision"],
        }
        return env.call("PUT", "/environments/production", json=body | extra)

    old = {"old": connections["other"]}
    kept = save(old, auto_deploy=True)
    assert kept.status_code == 200, kept.text
    assert kept.json()["auto_deploy"] and kept.json()["connections"] == old

    said = []
    for target in (connections["other"], "c_gone"):
        refused = save(old | {"new": target})
        assert refused.status_code == 400, refused.text
        assert connections["space"] not in refused.text
        said.append(refused.json()["error"]["message"].replace(target, "X"))
    assert "不属于本空间" in said[0] and said[0] == said[1]
    assert env.ok("GET", "/environments")[0]["connections"] == old

    fixed = {"old": connections["mine"], "new": connections["platform"]}
    changed = save(fixed)
    assert changed.status_code == 200, changed.text
    assert changed.json()["connections"] == fixed

    assert save(old).status_code == 400
