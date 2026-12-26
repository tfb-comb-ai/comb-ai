from __future__ import annotations

from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from apps.api.deps import get_session
from apps.api.main import create_app
from contracts.errors import ForbiddenError
from contracts.query import QueryOverlay
from core.settings import get_settings
from db.models import AppUser, SemanticModel
from modules.cube_gateway import execution, overlay, registry
from modules.governance import row_policy
from tests import test_row_policy_values as base
from tests.test_row_policy_values import KEY, TENANT, Env, add_key, hold

env = base.env

pytestmark = pytest.mark.integration
SECRET = "row-filter-secret-at-least-32-bytes-long-xx"
MODEL = {
    "cubes": [
        {
            "name": "company",
            "sql": "SELECT 1",
            "dimensions": [
                {"name": "id", "sql": "{CUBE}.id", "type": "string", "primary_key": True}
            ],
            "measures": [{"name": "n", "type": "count"}],
        }
    ],
    "views": [{"name": "overview", "cubes": [{"join_path": "company", "includes": ["id", "n"]}]}],
}


def artifact(env: Env, choice: dict | None) -> registry.Artifact:
    model_id = f"m_{env.tag}"
    if env.s.get(SemanticModel, model_id) is None:
        env.s.add(
            SemanticModel(id=model_id, tenant_id=TENANT, draft={"name": "row-policy"}, revision=1)
        )
        env.s.flush()
    definition: dict = {"semantic_model": f"m_{env.tag}", "snapshots": {}}
    if choice is not None:
        definition["row_policy"] = choice
    key = registry.digest(
        {"model": MODEL, "revision": uuid4().hex, "engine_version": registry.COMPILE_FORMAT}
    )
    built = registry.Artifact(registry.digest({"k": key}), "r", "ds", "v1", definition, MODEL, key)
    registry.persist(env.s, built)
    return built


def decide(env: Env, built: registry.Artifact, who: str):
    return row_policy.decide(
        env.s,
        tenant=TENANT,
        actor=env.users[who].id,
        actor_type="user",
        artifact_id=built.id,
        model_key=built.compilation_key,
    )


def test_四种决定(env: Env) -> None:
    t = env.tag
    env.publish([(f"zhangsan{t}", "C1"), (f"lisi{t}", "*")])
    policy = env.policy()
    restricted = artifact(env, {"policy_id": policy.id, "member": "company.id"})
    assert decide(env, restricted, "zhang").model_dump(exclude_defaults=True) == {
        "member": "company.id",
        "values": ["C1"],
        "filters": [{"member": "company.id", "values": ["C1"]}],
    }
    assert decide(env, restricted, "li").all is True
    assert decide(env, restricted, "wang1").model_dump(exclude_defaults=True) == {
        "member": "company.id",
        "values": [],
        "filters": [{"member": "company.id", "values": []}],
    }
    assert decide(env, artifact(env, None), "zhang").none is True


def test_权限键规则的决定_重复和冲突都是空值(env: Env) -> None:
    add_key(env)
    hold(env, "li", "li.si")
    hold(env, "zhang", "twin")
    hold(env, "wang1", "twin")
    env.publish([("Li.Si", "C1"), ("twin", "C2"), (f"lisi{env.tag}", "内置工号不认")])
    built = artifact(env, {"policy_id": env.policy(KEY).id, "member": "company.id"})
    assert decide(env, built, "li").model_dump(exclude_defaults=True) == {
        "member": "company.id",
        "values": ["C1"],
        "filters": [{"member": "company.id", "values": ["C1"]}],
    }
    for who in ("zhang", "wang1", "wang2"):
        assert decide(env, built, who).values == []


def decide_as(env: Env, built: registry.Artifact, actor: str, view_as: str | None):
    return row_policy.decide(
        env.s,
        tenant=TENANT,
        actor=actor,
        actor_type="user",
        artifact_id=built.id,
        model_key=built.compilation_key,
        view_as=view_as,
    )


def test_以某人身份查看_值按被模拟的人算_本人的值不混进来(env: Env) -> None:

    t = env.tag
    env.publish([(f"zhangsan{t}", "C1"), (f"lisi{t}", "*")])
    built = artifact(env, {"policy_id": env.policy().id, "member": "company.id"})
    zhang, li = env.users["zhang"].id, env.users["li"].id
    assert decide_as(env, built, zhang, None).values == ["C1"]
    assert decide_as(env, built, zhang, li).all is True
    mirrored = decide_as(env, built, li, zhang)
    assert mirrored.all is not True and mirrored.values == ["C1"]

    assert decide_as(env, built, zhang, zhang).values == ["C1"]


def test_以某人身份查看_授权仍按发起人_被模拟的人没借到任何权限(env: Env) -> None:

    t = env.tag
    env.publish([(f"zhangsan{t}", "C1")])
    built = artifact(env, {"policy_id": env.policy().id, "member": "company.id"})
    with pytest.raises(ForbiddenError):
        decide_as(env, built, f"ghost_{t}", env.users["zhang"].id)
    with pytest.raises(ForbiddenError):
        decide_as(env, built, env.users["gone"].id, env.users["zhang"].id)
    assert decide_as(env, artifact(env, None), env.users["zhang"].id, env.users["li"].id).none


def test_以某人身份查看_算不出值的账号一律没有_不退回发起人的值(env: Env) -> None:

    t = env.tag
    env.publish([(f"zhangsan{t}", "C1"), (f"gone{t}", "C9")])
    built = artifact(env, {"policy_id": env.policy().id, "member": "company.id"})
    zhang = env.users["zhang"].id
    other_tenant = AppUser(id=str(uuid4()), tenant_id="t_other", code=f"zhangsan{t}", enabled=True)
    env.s.add(other_tenant)
    env.s.flush()
    for who in (f"ghost_{t}", env.users["gone"].id, other_tenant.id):
        assert decide_as(env, built, zhang, who).model_dump(exclude_defaults=True) == {
            "member": "company.id",
            "values": [],
            "filters": [{"member": "company.id", "values": []}],
        }, who


def test_规则被删了按没有权限(env: Env) -> None:
    gone = artifact(env, {"policy_id": "rp_deleted", "member": "company.id"})
    assert decide(env, gone, "zhang").values == []


def test_叠加产物沿用基础模型的行权限(env: Env) -> None:
    t = env.tag
    env.publish([(f"zhangsan{t}", "C1")])
    base = artifact(env, {"policy_id": env.policy().id, "member": "company.id"})
    derived = overlay.overlay_artifact(
        base,
        "overview",
        QueryOverlay.model_validate(
            {"measures": [{"name": "x_n", "aggregation": "count_distinct", "base": "id"}]}
        ),
    )
    registry.persist(env.s, derived)
    assert derived.compilation_key != base.compilation_key
    assert decide(env, derived, "zhang").values == ["C1"]


def test_换了新版本旧产物也按新版本算(env: Env) -> None:
    t = env.tag
    env.publish([(f"zhangsan{t}", "C1")])
    pinned = artifact(env, {"policy_id": env.policy().id, "member": "company.id"})
    env.publish([(f"lisi{t}", "C1")])
    assert decide(env, pinned, "zhang").values == []


def test_内部接口要服务身份_且按上下文里的租户查(env: Env, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("CUBEJS_API_SECRET", SECRET)
    get_settings.cache_clear()
    t = env.tag
    env.publish([(f"zhangsan{t}", "C1")])
    built = artifact(env, {"policy_id": env.policy().id, "member": "company.id"})
    app = create_app()
    app.dependency_overrides[get_session] = lambda: env.s
    params = {
        "tenant": TENANT,
        "actor": env.users["zhang"].id,
        "actor_type": "user",
        "model": built.compilation_key,
        "artifact": built.id,
    }
    url = "/api/v1/internal/cube/row-filter"
    with TestClient(app) as client:
        assert client.get(url, params=params).status_code == 401
        ok = client.get(url, params=params, headers={"X-Cube-Model-Secret": SECRET})
        assert ok.status_code == 200, ok.text
        assert ok.json() == {
            "member": "company.id",
            "values": ["C1"],
            "filters": [{"member": "company.id", "values": ["C1"]}],
        }
        missing = client.get(
            url, params={**params, "artifact": "f" * 64}, headers={"X-Cube-Model-Secret": SECRET}
        )
        assert missing.status_code == 404
        mismatched = client.get(
            url, params={**params, "model": "f" * 64}, headers={"X-Cube-Model-Secret": SECRET}
        )
        assert mismatched.status_code == 403
        unsigned = client.get(
            url,
            params={k: v for k, v in params.items() if k != "artifact"},
            headers={"X-Cube-Model-Secret": SECRET},
        )
        assert unsigned.status_code == 422

        li = env.users["li"].id
        viewed = client.get(
            url, params={**params, "view_as": li}, headers={"X-Cube-Model-Secret": SECRET}
        )
        assert viewed.status_code == 200, viewed.text

        assert viewed.json() == {
            "member": "company.id",
            "values": [],
            "filters": [{"member": "company.id", "values": []}],
        }
        shaped = client.get(
            url, params={**params, "view_as": "a b"}, headers={"X-Cube-Model-Secret": SECRET}
        )
        assert shaped.status_code == 422


def test_查询上下文带上调用方类型() -> None:
    identity = {
        "tenant": "t",
        "actor": "a",
        "actor_type": "client",
        "groups": ["viewer"],
        "spaces": [],
    }
    session = SimpleNamespace(info={"cube_identity": identity})
    built = registry.Artifact("i", "r", "ds", "v1", {"snapshots": {}}, MODEL, "k" * 64)
    assert execution._context(session, built)["actorType"] == "client"  # type: ignore[arg-type]


def test_查询上下文只在设了_view_as_时带_viewAs() -> None:

    def context(**extra) -> dict:
        identity = {
            "tenant": "t",
            "actor": "a",
            "actor_type": "user",
            "groups": ["viewer"],
            "spaces": [],
            **extra,
        }
        session = SimpleNamespace(info={"cube_identity": identity})
        built = registry.Artifact("i", "r", "ds", "v1", {"snapshots": {}}, MODEL, "k" * 64)
        return execution._context(session, built)  # type: ignore[arg-type]

    assert "viewAs" not in context()
    assert context(view_as="u-2")["viewAs"] == "u-2"
    assert context(view_as="u-2")["actor"] == "a"
    for bad in ("u 2", "", "x" * 37, 5, None):
        assert "viewAs" not in context(view_as=bad), bad
    assert "viewAs" not in context(actor_type="client", view_as="u-2")


def test_免登录开发模式下_开发身份照常拿到决定(env: Env, monkeypatch: pytest.MonkeyPatch) -> None:

    built = artifact(env, None)

    def ask():
        return row_policy.decide(
            env.s,
            tenant=TENANT,
            actor="dev",
            actor_type="user",
            artifact_id=built.id,
            model_key=built.compilation_key,
        )

    try:
        monkeypatch.setenv("DEV_SKIP_AUTH", "false")
        get_settings.cache_clear()
        with pytest.raises(ForbiddenError):
            ask()
        monkeypatch.setenv("DEV_SKIP_AUTH", "true")
        get_settings.cache_clear()
        assert ask().none is True
    finally:
        monkeypatch.undo()
        get_settings.cache_clear()


def _twin(env: Env, built: registry.Artifact, model_id: str, tenant: str) -> registry.Artifact:

    env.s.execute(
        SemanticModel.__table__.insert().values(
            id=model_id, tenant_id=tenant, draft={"name": "same"}, revision=1
        )
    )
    twin = registry.Artifact(
        registry.digest({"model_key": built.compilation_key, "model_id": model_id}),
        "r",
        "ds",
        "v1",
        {"semantic_model": model_id, "snapshots": {}},
        MODEL,
        built.compilation_key,
    )
    registry.persist(env.s, twin)
    return twin


def test_内容相同的两个模型_按上下文里的产物判(env: Env) -> None:

    env.publish([(f"zhangsan{env.tag}", "C1")])
    first = artifact(env, {"policy_id": env.policy().id, "member": "company.id"})
    second = _twin(env, first, f"m2_{env.tag}", TENANT)
    assert second.compilation_key == first.compilation_key and second.id != first.id
    assert decide(env, second, "zhang").none is True
    assert decide(env, first, "zhang").values == ["C1"]


def test_刷新上下文覆盖每个租户_带各自模型的产物(env: Env) -> None:

    from db.models import SemanticModelRelease

    key = registry.digest({"k": uuid4().hex})
    snapshots = {"company": {"dataset_id": "ds", "version": "v1"}}

    def published(model_id: str, tenant: str) -> registry.Artifact:
        env.s.execute(
            SemanticModel.__table__.insert().values(
                id=model_id, tenant_id=tenant, draft={"name": "same"}, revision=1
            )
        )
        built = registry.Artifact(
            registry.digest({"model_key": key, "model_id": model_id}),
            "r",
            "ds",
            "v1",
            {"semantic_model": model_id, "snapshots": snapshots},
            MODEL,
            key,
        )
        registry.persist(env.s, built)
        release = f"rel_{uuid4().hex[:12]}"
        env.s.execute(
            SemanticModelRelease.__table__.insert().values(
                id=release,
                model_id=model_id,
                artifact_id=built.id,
                semantic_revision="r",
                model_key=key,
                snapshot_set_id=built.snapshot_set_id,
                cube_metadata={},
            )
        )
        env.s.execute(
            SemanticModel.__table__.update()
            .where(SemanticModel.__table__.c.id == model_id)
            .values(published_release_id=release, current_snapshot_set_id=built.snapshot_set_id)
        )
        return built

    mine = published(f"m_{env.tag}", TENANT)
    other = published(f"m_other_{env.tag}", "t_refresh")
    contexts = {model_id: ctx for model_id, ctx in registry.published_contexts(env.s)}
    assert contexts[f"m_{env.tag}"]["artifact"] == mine.id
    assert contexts[f"m_other_{env.tag}"]["artifact"] == other.id
    assert contexts[f"m_other_{env.tag}"]["tenant"] == "t_refresh"


def _two(env: Env):
    first, second = env.policy(), env.policy()
    choice = {
        "rules": [
            {"policy_id": first.id, "member": "company.id"},
            {"policy_id": second.id, "member": "region.code"},
        ]
    }
    return first, second, choice


def test_多条规则_每条一个过滤_不带老字段(env: Env) -> None:
    t = env.tag
    env.publish([(f"zhangsan{t}", "C1"), (f"zhangsan{t}", "C2")])
    _, _, choice = _two(env)
    got = decide(env, artifact(env, choice), "zhang").model_dump(exclude_defaults=True)
    assert got == {
        "filters": [
            {"member": "company.id", "values": ["C1", "C2"]},
            {"member": "region.code", "values": ["C1", "C2"]},
        ]
    }


def test_多条规则_某条为空_整体没有数(env: Env) -> None:
    t = env.tag
    env.publish([(f"zhangsan{t}", "C1")])
    first, second, choice = _two(env)
    env.s.delete(second)
    env.s.flush()
    got = decide(env, artifact(env, choice), "zhang")
    assert got.all is False and got.member is None
    assert [(f.member, f.values) for f in got.filters] == [
        ("company.id", ["C1"]),
        ("region.code", []),
    ]


def test_多条规则_看全部的人只对那一条放行(env: Env) -> None:
    t = env.tag
    env.publish([(f"zhangsan{t}", "C1")])
    first, second, choice = _two(env)
    second.unrestricted_members = [{"kind": "user", "id": env.users["zhang"].id}]
    env.s.flush()
    got = decide(env, artifact(env, choice), "zhang")

    assert got.all is False
    assert (got.member, got.values) == ("company.id", ["C1"])
    assert [(f.member, f.values) for f in got.filters] == [("company.id", ["C1"])]


def test_多条规则_每条都看全部才是全部(env: Env) -> None:
    t = env.tag
    env.publish([(f"lisi{t}", "*")])
    _, _, choice = _two(env)
    assert decide(env, artifact(env, choice), "li").all is True


def test_多条规则_数据范围指纹按条算_单条和以前一样(env: Env) -> None:
    import hashlib

    t = env.tag
    env.publish([(f"zhangsan{t}", "C1")])
    first, _, choice = _two(env)

    def fingerprint(choice: dict) -> str | None:
        built = artifact(env, choice)
        env.s.get(SemanticModel, f"m_{t}").published_artifact_id = built.id
        env.s.flush()
        return row_policy.scope_fingerprint(
            env.s,
            tenant=TENANT,
            actor=env.users["zhang"].id,
            actor_type="user",
            model_id=f"m_{t}",
        )

    single = fingerprint({"policy_id": first.id, "member": "company.id"})

    assert single == hashlib.sha256("\n".join([first.id, "company.id", "C1"]).encode()).hexdigest()
    both = fingerprint(choice)
    assert both not in (None, "all", single)
