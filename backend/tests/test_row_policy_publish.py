from __future__ import annotations

from datetime import datetime, timezone
from types import SimpleNamespace
from typing import Any
from uuid import uuid4

import pytest

from contracts.errors import ForbiddenError, InvalidQueryError
from contracts.semantic_model import SemanticModelDraft, SemanticModelRecord
from core.settings import Settings
from modules.cube_gateway import registry
from modules.cube_gateway.client import CubeTransportError
from modules.semantic_models import service
from modules.semantic_models.checks import check_native
from tests import test_row_policy_values as base
from tests.test_row_policy_values import Env

env = base.env


def native(dim_type: str = "string") -> dict:
    return {
        "cubes": [
            {
                "name": "fact",
                "sql_table": "x",
                "dimensions": [
                    {"name": "id", "sql": "{CUBE}.id", "type": "string", "primary_key": True}
                ],
                "measures": [{"name": "amount", "sql": "{CUBE}.amount", "type": "sum"}],
                "joins": [
                    {
                        "name": "company",
                        "relationship": "many_to_one",
                        "sql": "{CUBE}.company_id = {company}.id",
                    }
                ],
            },
            {
                "name": "company",
                "sql_table": "y",
                "dimensions": [
                    {"name": "id", "sql": "{CUBE}.id", "type": dim_type, "primary_key": True}
                ],
            },
        ],
        "views": [{"name": "overview", "cubes": [{"join_path": "fact", "includes": ["amount"]}]}],
    }


def draft(env: Env, choice: dict | None, dim_type: str = "string") -> SemanticModelDraft:
    return SemanticModelDraft(
        id=f"m_{uuid4().hex[:8]}",
        name="m",
        space_id=env.space.id,
        native=native(dim_type),
        row_policy=choice,
    )


@pytest.mark.integration
def test_必须二选一(env: Env) -> None:
    with pytest.raises(InvalidQueryError, match="请为模型选择行权限规则"):
        service.check_row_policy(env.s, draft(env, None), set())


@pytest.mark.integration
def test_规则要在同一个空间_且权限表有数据(env: Env) -> None:
    policy = env.policy()
    choice = {"policy_id": policy.id, "member": "company.id"}
    with pytest.raises(InvalidQueryError, match="还没有可用的数据版本"):
        service.check_row_policy(env.s, draft(env, choice), set())
    env.publish([("x", "C1")])
    other = draft(env, choice)
    other.space_id = None
    with pytest.raises(InvalidQueryError, match="不在模型所在的空间"):
        service.check_row_policy(env.s, other, set())
    service.check_row_policy(env.s, draft(env, choice), set())


@pytest.mark.integration
def test_被筛成员要存在且是文本或数字维度(env: Env) -> None:
    env.publish([("x", "C1")])
    policy = env.policy()
    with pytest.raises(InvalidQueryError, match="找不到"):
        service.check_row_policy(
            env.s, draft(env, {"policy_id": policy.id, "member": "company.code"}), set()
        )
    with pytest.raises(InvalidQueryError, match="文本或数字"):
        service.check_row_policy(
            env.s, draft(env, {"policy_id": policy.id, "member": "company.id"}, "time"), set()
        )
    service.check_row_policy(
        env.s, draft(env, {"policy_id": policy.id, "member": "company.id"}, "number"), set()
    )


@pytest.mark.integration
def test_权限表不能进模型(env: Env) -> None:
    env.publish([("x", "C1")])
    env.policy()
    with pytest.raises(InvalidQueryError, match="权限表请在行权限规则里使用"):
        service.check_row_policy(env.s, draft(env, {"unrestricted": True}), {env.table.id})


def test_选了规则才进语义哈希() -> None:
    plain = SemanticModelDraft(
        id="m1", name="m", native=native(), row_policy={"unrestricted": True}
    )
    assert service.semantic_extras(plain) == {}
    ruled = SemanticModelDraft(
        id="m1",
        name="m",
        native=native(),
        row_policy={"policy_id": "rp1", "member": "company.id"},
    )
    assert service.semantic_extras(ruled) == {
        "row_policy": {"policy_id": "rp1", "member": "company.id"}
    }


def test_严格绑定会做行权限检查_带上绑定的数据集(monkeypatch: pytest.MonkeyPatch) -> None:
    seen: list[set[str]] = []

    class StopError(Exception):
        pass

    def check(session: Any, d: SemanticModelDraft, bound: set[str]) -> None:
        seen.append(bound)
        raise StopError

    monkeypatch.setattr(
        service,
        "_resolve_binding",
        lambda session, b, *_: (SimpleNamespace(id=f"ds_{b.dataset_id}"), b),
    )
    monkeypatch.setattr(service, "validate_native", lambda *_: None)
    monkeypatch.setattr(service, "check_native", lambda *_, **__: [])
    monkeypatch.setattr(service, "check_row_policy", check)
    d = SemanticModelDraft(
        id="m1", name="m", native=native(), bindings={"fact": {"dataset_id": "f"}}
    )
    with pytest.raises(StopError):
        service.bind_model(SimpleNamespace(info={}), d, SimpleNamespace(), strict=True)  # type: ignore[arg-type]
    assert seen == [{"ds_f"}]


class FakeClient:
    def __init__(self, fail: str | None = None) -> None:
        self.fail = fail
        self.queries: list[dict] = []

    def compile_sql(
        self, query: dict, context: dict, *, detail: bool = False
    ) -> tuple[str, list[Any]]:
        self.queries.append(query)
        if self.fail:
            raise CubeTransportError(f"Cube 返回 HTTP 400：{self.fail}")
        return "SELECT 1", []


def test_可达性探针_每个视图带上被筛成员编译一次() -> None:
    meta = {
        "cubes": [
            {
                "name": "overview",
                "type": "view",
                "measures": [{"name": "overview.amount"}],
                "dimensions": [],
            }
        ]
    }
    client = FakeClient()
    service.probe_row_policy(client, {"tenant": "t"}, "company.id", meta, native(), ["overview"])
    assert client.queries[0]["filters"] == [
        {"member": "company.id", "operator": "equals", "values": ["__shuzi_no_access__"]}
    ]
    with pytest.raises(InvalidQueryError, match="视图「overview」里有数据连不到"):
        service.probe_row_policy(
            FakeClient("Can't find join path to join 'company', 'orphan'"),
            {"tenant": "t"},
            "company.id",
            meta,
            native(),
            ["overview"],
        )


def test_模型里引用当前用户给警告() -> None:
    model = native()
    model["cubes"][0]["sql"] = "SELECT * FROM t WHERE owner = {SECURITY_CONTEXT.actor}"
    issues = check_native(model, set(), {})
    assert any(i.code == "model.current_user" and i.severity == "warning" for i in issues)


def _publication(monkeypatch: pytest.MonkeyPatch, *, actor_type: str = "user"):
    from datetime import datetime, timezone

    model = SemanticModelDraft(
        id="m1",
        name="行权限模型",
        native=native(),
        row_policy={"policy_id": "rp1", "member": "company.id"},
    )
    record = SemanticModelRecord(draft=model, revision=2, updated_at=datetime.now(timezone.utc))
    artifact = registry.Artifact(
        id="candidate",
        semantic_revision="semantic-revision",
        source_id="fact",
        version_id="v1",
        definition={"snapshots": {}},
        model=model.native,
    )
    monkeypatch.setattr(service, "get_model", lambda *_: record)
    monkeypatch.setattr(service, "bind_model", lambda *_, **__: artifact)
    monkeypatch.setattr(registry, "persist", lambda *_: None)

    monkeypatch.setattr(service.runtime_config, "platform_timeout", lambda _, fallback: fallback)
    monkeypatch.setattr(service.cluster, "query_urls", lambda _, fallback: fallback)

    class AuthorizedClient:
        def __init__(self, *_, **__):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *_):
            pass

        def meta(self, context, *, detail=False):
            return {"cubes": [{"name": "overview", "measures": [{"name": "overview.amount"}]}]}

        def compile_sql(self, query, context, *, detail=False):
            if (
                context.get("tenant") != "publisher-tenant"
                or context.get("actor") != "publisher"
                or context.get("actorType") != actor_type
            ):
                raise CubeTransportError("Cube 返回 HTTP 403：查询调用者身份已失效")
            assert query["filters"] == [
                {"member": "company.id", "operator": "equals", "values": ["__shuzi_no_access__"]}
            ]
            return "SELECT 1", []

    monkeypatch.setattr(service, "CubeClient", AuthorizedClient)
    return Settings(_env_file=None, jwt_signing_keys="k" * 40)


@pytest.mark.parametrize("actor_type", ["user", "client"])
def test_发布可达性探针传递真实发布者身份(monkeypatch, actor_type):
    settings = _publication(monkeypatch, actor_type=actor_type)
    session = SimpleNamespace(
        info={
            "tenant_id": "stale-tenant",
            "cube_identity": {
                "tenant": "publisher-tenant",
                "actor": "publisher",
                "actor_type": actor_type,
                "groups": ["admin"],
                "spaces": [],
            },
        }
    )
    result = service.validate_model(session, "m1", 2, settings)
    assert result.artifact_id == "candidate"


def test_发布时只出维度的表连不到行权限筛选也拒绝(monkeypatch):

    settings = _publication(monkeypatch)
    model = native()
    model["cubes"].append(
        {"name": "orphan", "sql_table": "z", "dimensions": [{"name": "label", "type": "string"}]}
    )
    model["views"] = [
        {
            "name": "overview",
            "cubes": [
                {"join_path": "fact", "includes": ["amount"]},
                {"join_path": "orphan", "includes": ["label"]},
            ],
        }
    ]
    artifact = registry.Artifact(
        id="candidate",
        semantic_revision="semantic-revision",
        source_id="fact",
        version_id="v1",
        definition={"snapshots": {}},
        model=model,
    )
    monkeypatch.setattr(service, "bind_model", lambda *_, **__: artifact)

    class OrphanClient:
        def __init__(self, *_, **__):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *_):
            pass

        def meta(self, context, *, detail=False):
            return {
                "cubes": [
                    {
                        "name": "overview",
                        "measures": [{"name": "overview.amount"}],
                        "dimensions": [{"name": "overview.label"}],
                    }
                ]
            }

        def compile_sql(self, query, context, *, detail=False):
            if "overview.label" in query.get("dimensions", []):
                raise CubeTransportError(
                    "Cube 返回 HTTP 400：Can't find join path to join 'orphan'"
                )
            return "SELECT 1", []

    monkeypatch.setattr(service, "CubeClient", OrphanClient)
    session = SimpleNamespace(
        info={
            "tenant_id": "publisher-tenant",
            "cube_identity": {
                "tenant": "publisher-tenant",
                "actor": "publisher",
                "actor_type": "user",
                "groups": ["admin"],
                "spaces": [],
            },
        }
    )
    with pytest.raises(InvalidQueryError, match=r"视图「overview」.*表：orphan"):
        service.validate_model(session, "m1", 2, settings)


@pytest.mark.parametrize(
    "identity",
    [
        None,
        {},
        {"tenant": "publisher-tenant", "actor": "publisher", "actor_type": "unknown"},
        {"tenant": "", "actor": "publisher", "actor_type": "user"},
        {"tenant": "publisher-tenant", "actor": "", "actor_type": "user"},
    ],
)
def test_受限模型发布缺少可信身份须拒绝(monkeypatch, identity):
    settings = _publication(monkeypatch)
    session = SimpleNamespace(info={"tenant_id": "publisher-tenant", "cube_identity": identity})
    with pytest.raises(ForbiddenError, match="可信身份"):
        service.validate_model(session, "m1", 2, settings)


def _deploying(monkeypatch, env: Env, deployer: str):

    from contracts.errors import AppError
    from modules.governance import row_policy

    env.publish([(f"zhangsan{env.tag}", "C1")])
    policy = env.policy()
    choice = {"policy_id": policy.id, "member": "company.id"}
    model = draft(env, choice)
    record = SemanticModelRecord(draft=model, revision=1, updated_at=datetime.now(timezone.utc))
    artifact = registry.Artifact(
        id=uuid4().hex,
        semantic_revision="r",
        source_id="fact",
        version_id="v1",
        definition={"semantic_model": model.id, "row_policy": choice, "snapshots": {}},
        model=model.native,
        model_key=registry.digest({"model": model.id}),
    )
    monkeypatch.setattr(service, "get_model", lambda *_: record)
    monkeypatch.setattr(service, "bind_model", lambda *_, **__: artifact)
    monkeypatch.setattr(service.runtime_config, "platform_timeout", lambda _, fallback: fallback)
    monkeypatch.setattr(service.cluster, "query_urls", lambda _, fallback: fallback)

    class CallbackClient:
        def __init__(self, *_, **__):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *_):
            pass

        def meta(self, context, *, detail=False):
            return {"cubes": [{"name": "overview", "measures": [{"name": "overview.amount"}]}]}

        def compile_sql(self, query, context, *, detail=False):
            try:
                row_policy.decide(
                    env.s,
                    tenant=context["tenant"],
                    actor=context["actor"],
                    actor_type=context["actorType"],
                    artifact_id=context["artifact"],
                    model_key=context["model"],
                )
            except AppError as exc:
                raise CubeTransportError(f"查询引擎返回 HTTP 500：Error: {exc.message}") from None
            return "SELECT 1", []

    monkeypatch.setattr(service, "CubeClient", CallbackClient)
    env.s.info["cube_identity"] = {
        "tenant": base.TENANT,
        "actor": env.users[deployer].id,
        "actor_type": "user",
        "groups": ["user"],
        "spaces": [env.space.id],
    }
    return artifact, Settings(_env_file=None, jwt_signing_keys="k" * 40)


@pytest.mark.integration
def test_部署时第一次上线的模型_行权限探针按所在空间授权(monkeypatch, env: Env) -> None:

    env.space.owner_id = env.users["zhang"].id
    env.s.flush()
    artifact, settings = _deploying(monkeypatch, env, "zhang")
    result = service.validate_model(env.s, artifact.definition["semantic_model"], 1, settings)
    assert result.artifact_id == artifact.id


@pytest.mark.integration
def test_部署探针不因此放开_读不了空间代码仓库的人照样被拒(monkeypatch, env: Env) -> None:
    artifact, settings = _deploying(monkeypatch, env, "li")
    with pytest.raises(InvalidQueryError, match="没有这个空间代码仓库的读取权限"):
        service.validate_model(env.s, artifact.definition["semantic_model"], 1, settings)


@pytest.mark.integration
def test_不按行权限过滤的表_只能是模型里没有度量的表(env: Env) -> None:
    env.publish([("x", "C1")])
    policy = env.policy()

    def choice(public: list[str]) -> dict:
        return {"policy_id": policy.id, "member": "company.id", "public_cubes": public}

    with pytest.raises(InvalidQueryError, match="不在模型里"):
        service.check_row_policy(env.s, draft(env, choice(["calendar"])), set())
    with pytest.raises(InvalidQueryError, match="有度量"):
        service.check_row_policy(env.s, draft(env, choice(["fact"])), set())
    model = draft(env, choice(["calendar"]))
    model.native["cubes"].append(
        {"name": "calendar", "sql_table": "c", "dimensions": [
            {"name": "month", "sql": "{CUBE}.month", "type": "string", "primary_key": True}
        ]}
    )  # fmt: skip
    service.check_row_policy(env.s, model, set())


def test_不按行权限过滤的表_被筛的表不能选_不受限时不能配() -> None:
    with pytest.raises(ValueError, match="被筛的那张表"):
        SemanticModelDraft(
            id="m1",
            name="m",
            native=native(),
            row_policy={"policy_id": "rp1", "member": "company.id", "public_cubes": ["company"]},
        )
    with pytest.raises(ValueError, match="选了规则"):
        SemanticModelDraft(
            id="m1",
            name="m",
            native=native(),
            row_policy={"unrestricted": True, "public_cubes": ["calendar"]},
        )


def test_不按行权限过滤的表_配了才进语义哈希() -> None:
    ruled = SemanticModelDraft(
        id="m1",
        name="m",
        native=native(),
        row_policy={"policy_id": "rp1", "member": "company.id", "public_cubes": ["b", "a", "a"]},
    )
    assert service.semantic_extras(ruled) == {
        "row_policy": {"policy_id": "rp1", "member": "company.id", "public_cubes": ["a", "b"]}
    }
