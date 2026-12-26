# ruff: noqa: F811  pytest


from __future__ import annotations

from uuid import uuid4

import pytest
import yaml
from sqlalchemy import delete, select, text, update

from db.code_models import CodeRepo
from db.models import (
    AppUser,
    CubeModelArtifact,
    Metric,
    MetricDomain,
    MetricRevision,
    SemanticModel,
    SemanticModelRelease,
)
from db.space_models import Space, SpaceMember
from modules.codebase import deploy
from modules.codebase.instances import instance_id
from modules.governance import metric_code
from tests.test_code_agents import deploy_main, put
from tests.test_code_publish import LOOSE
from tests.test_code_repository import Env, env  # noqa: F401
from tests.test_metric_center import NATIVE
from tests.test_metric_center import Env as MetricEnv

pytestmark = pytest.mark.integration
MODEL = "name: 租赁\n"


@pytest.fixture
def m(env: Env):

    put(env, {"模型/mm/model.yaml": MODEL})
    deploy_main(env)
    published = MetricEnv(env.factory, env.tenant, env.client)
    model_id = instance_id(env.tenant, "production", "mm")
    published.publish(NATIVE, model_id=model_id, space_id=env.sid)
    with env.factory.begin() as s:
        s.info["tenant_id"] = env.tenant
        s.add(
            AppUser(
                id=f"{env.tenant}_maint", tenant_id=env.tenant, code="maint", display_name="维护者"
            )
        )

        s.add(SpaceMember(space_id=env.sid, user_id=f"{env.tenant}_maint", actions=[]))
    yield env, model_id
    with env.factory.begin() as s:
        s.info["tenant_id"] = env.tenant
        s.execute(delete(AppUser).where(AppUser.id == f"{env.tenant}_maint"))
        s.execute(update(Metric).where(Metric.tenant_id == env.tenant).values(base_metric_id=None))
        s.execute(delete(MetricRevision).where(MetricRevision.tenant_id == env.tenant))
        s.execute(delete(Metric).where(Metric.tenant_id == env.tenant))
        models = SemanticModel.__table__
        s.execute(update(models).where(models.c.id == model_id).values(published_release_id=None))
        s.execute(delete(SemanticModelRelease).where(SemanticModelRelease.model_id == model_id))
        s.execute(delete(SemanticModel).where(SemanticModel.id == model_id))
        s.execute(delete(CubeModelArtifact).where(CubeModelArtifact.id.in_(published.artifacts)))


def direct(env: Env) -> None:

    env.ok("PUT", "/settings", json={"required_approvals": 0, "require_code_owner_review": False})


def api(env: Env, method: str, path: str, user: str = "owner", **kwargs):
    return env.client.request(
        method, f"/api/v1/metrics{path}", headers=env.auth(user, admin=user == "admin"), **kwargs
    )


def code_api(env: Env, method: str, path: str, user: str = "owner", **kwargs):
    return env.client.request(
        method,
        f"/api/v1/metric-code{path}",
        headers=env.auth(user, admin=user == "admin"),
        **kwargs,
    )


def register(env: Env, model_id: str, member: str, name: str, **extra) -> str:
    r = api(
        env,
        "POST",
        "",
        "admin",
        json={"items": [{"model_id": model_id, "member_lineage": member, "name": name, **extra}]},
    )
    assert r.status_code == 200, r.text
    return r.json()[0]["id"]


def rows(env: Env, model_id: str) -> dict[str, Metric]:
    with env.factory() as s:
        s.info["tenant_id"] = env.tenant
        return {r.id: r for r in s.scalars(select(Metric).where(Metric.model_id == model_id))}


def save(env: Env, model_id: str, text: str, user: str = "owner", key: str = "k1"):
    current = code_api(env, "GET", f"/{model_id}", user).json()
    return code_api(
        env,
        "POST",
        f"/{model_id}",
        user,
        json={"text": text, "base": current["base"], "idempotency_key": key},
    )


def doc(entries: list[dict]) -> str:
    return yaml.safe_dump({"metrics": entries}, allow_unicode=True, sort_keys=False)


def test_export_then_edit_the_file_and_the_catalog_follows(m) -> None:
    env, model_id = m
    direct(env)
    rent = register(env, model_id, "leases.rent", "合同租金", alias=["租金"], name_en="Rent")
    area = register(env, model_id, "leases.leased_area", "已出租面积")

    exported = code_api(env, "POST", f"/{model_id}/export", "owner")
    assert exported.status_code == 200 and exported.json()["state"] == "applied", exported.text
    assert code_api(env, "POST", f"/{model_id}/export", "owner").json() is None
    current = code_api(env, "GET", f"/{model_id}").json()
    assert current["exists"] and current["path"] == "模型/mm/metrics.yaml"
    assert current["mode"] == "apply" and current["problems"] == []
    parsed = yaml.safe_load(env.main_text("模型/mm/metrics.yaml"))["metrics"]
    assert {e["id"]: e["member"] for e in parsed} == {
        rent: "leases.rent",
        area: "leases.leased_area",
    }
    assert next(e for e in parsed if e["id"] == rent)["name_en"] == "Rent"
    assert all(r.code_managed for r in rows(env, model_id).values())

    blocked = api(env, "PATCH", f"/{rent}", "admin", json={"name": "租金2"})
    assert blocked.status_code == 409 and blocked.json()["error"]["code"] == "METRIC_CODE_MANAGED"
    again = api(
        env,
        "POST",
        "",
        "admin",
        json={"items": [{"model_id": model_id, "member_lineage": "leases.tenants", "name": "x"}]},
    )
    assert again.status_code == 409 and again.json()["error"]["code"] == "METRIC_CODE_MANAGED"

    text = doc(
        [
            {"id": rent, "member": "leases.rent", "name": "合同租金（含税）", "owner": "maint"},
            {
                "id": "rent_yoy",
                "member": "leases.rent_last_year",
                "name": "合同租金_同比",
                "compare_type": "yoy",
                "base": rent,
                "value_type": "percent",
            },
        ]
    )
    saved = save(env, model_id, text, key="k2")
    assert saved.status_code == 200 and saved.json()["state"] == "applied", saved.text
    got = rows(env, model_id)
    assert got[rent].name == "合同租金（含税）" and got[rent].owner_id == f"{env.tenant}_maint"
    assert got["rent_yoy"].base_metric_id == rent and got["rent_yoy"].code_managed
    assert got["rent_yoy"].value_type == "percent" and got["rent_yoy"].status == "draft"
    assert got[area].status == "deprecated"
    with env.factory() as s:
        s.info["tenant_id"] = env.tenant
        reasons = list(
            s.scalars(select(MetricRevision.reason).where(MetricRevision.metric_id == rent))
        )
    assert "代码仓库" in reasons


def test_strict_check_rejects_and_writes_nothing(m) -> None:
    env, model_id = m
    direct(env)
    bad = doc(
        [
            {"id": "a", "member": "leases.nope", "name": "不存在"},
            {"id": "b", "member": "leases.rent", "name": "租金", "compare_type": "mom"},
            {"id": "c", "member": "leases.tenants", "name": "租户数", "domain": "没有/这个"},
            {"id": "d", "member": "leases.occupancy", "name": "出租率", "owner": "nobody"},
            {"id": "e", "member": "leases.new_rent", "name": "新签", "colour": "red"},
        ]
    )
    problems = code_api(env, "POST", f"/{model_id}/check", json={"text": bad}).json()
    by_id = {p["metric_id"]: p["message"] for p in problems}
    assert "leases.nope" in by_id["a"] and "base" in by_id["b"]
    assert "主题不在这个空间" in by_id["c"] and "负责人不存在" in by_id["d"]
    assert "不认识的字段" in by_id["e"]
    saved = save(env, model_id, bad)
    assert saved.status_code == 400, saved.text
    assert rows(env, model_id) == {}
    assert code_api(env, "GET", f"/{model_id}").json()["exists"] is False

    ok = doc([{"id": "rent", "member": "leases.rent", "name": "租金"}])
    assert save(env, model_id, ok, key="k3").status_code == 200
    stale = code_api(
        env,
        "POST",
        f"/{model_id}",
        json={"text": ok, "base": {}, "idempotency_key": "k4"},
    )
    assert stale.status_code == 409 and stale.json()["error"]["code"] == "EDIT_CONFLICT"


def test_review_space_projects_only_after_approval(m) -> None:
    env, model_id = m
    assert code_api(env, "GET", f"/{model_id}").json()["mode"] == "review"
    text = doc([{"id": "rent", "member": "leases.rent", "name": "租金"}])
    sent = save(env, model_id, text, user="writer")
    assert sent.status_code == 200 and sent.json()["state"] == "pending_review", sent.text
    assert rows(env, model_id) == {}
    approved = env.call("POST", f"/applies/{sent.json()['id']}/approve", "maint", json={})
    assert approved.status_code == 200, approved.text
    assert rows(env, model_id)["rent"].code_managed


def test_only_owner_or_certifier_changes_a_certified_metric_through_the_repo(m) -> None:
    env, model_id = m
    direct(env)
    text = doc([{"id": "rent", "member": "leases.rent", "name": "租金"}])
    assert save(env, model_id, text, user="writer").status_code == 200
    certified = api(env, "POST", "/rent/status", "admin", json={"to": "certified"})
    assert certified.status_code == 200, certified.text
    changed = doc([{"id": "rent", "member": "leases.rent", "name": "租金（改）"}])
    denied = save(env, model_id, changed, user="writer2", key="k2")
    assert denied.status_code == 403, denied.text
    assert rows(env, model_id)["rent"].name == "租金"

    assert save(env, model_id, changed, user="writer", key="k3").status_code == 200
    assert rows(env, model_id)["rent"].name == "租金（改）"

    assert code_api(env, "GET", f"/{model_id}", "outsider").status_code in (403, 404)


def test_deploy_projection_skips_bad_entries_and_keeps_the_rest(m) -> None:
    env, model_id = m
    files = {
        "模型/mm/model.yaml": MODEL,
        "模型/mm/metrics.yaml": doc(
            [
                {"id": "rent", "member": "leases.rent", "name": "租金"},
                {"id": "ghost", "member": "leases.gone", "name": "幽灵"},
            ]
        ),
    }
    with env.factory.begin() as s:
        s.info["tenant_id"] = env.tenant
        notes = metric_code.project_tree(
            s, "maint", env.tenant, files, lambda code: instance_id(env.tenant, "production", code)
        )
        issues = metric_code.tree_issues(s, env.tenant, files)
    assert notes == []
    assert any("leases.gone" in i.message and i.severity == "warning" for i in issues)
    assert set(rows(env, model_id)) == {"rent"}

    with env.factory.begin() as s:
        s.info["tenant_id"] = env.tenant
        metric_code.project_tree(
            s,
            "maint",
            env.tenant,
            {"模型/mm/model.yaml": MODEL},
            lambda code: instance_id(env.tenant, "production", code),
        )
    assert rows(env, model_id)["rent"].status == "deprecated"


def test_platform_model_has_no_code_file(m) -> None:
    env, model_id = m
    with env.factory.begin() as s:
        s.info["tenant_id"] = env.tenant
        s.get(SemanticModel, model_id).space_id = None
    r = code_api(env, "GET", f"/{model_id}", "admin")
    assert r.status_code == 400 and "平台级模型" in r.json()["error"]["message"]


def test_draft_publish_and_code_page_merge_also_guard_certified_metrics(m) -> None:

    env, model_id = m
    env.ok("PUT", "/settings", json={**LOOSE})
    with env.factory.begin() as s:
        s.info["tenant_id"] = env.tenant
        repo = s.scalar(select(CodeRepo).where(CodeRepo.space_id == env.sid))
        deploy.ensure_environment(s, repo).row_policies = {"mm": {"unrestricted": True}}
    text = doc([{"id": "rent", "member": "leases.rent", "name": "租金"}])
    assert save(env, model_id, text, user="writer").status_code == 200
    assert api(env, "POST", "/rent/status", "admin", json={"to": "certified"}).status_code == 200
    changed = doc([{"id": "rent", "member": "leases.rent", "name": "租金（改）"}])

    draft = env.ok("POST", "/draft", "writer2")["id"]
    env.write(draft, "模型/mm/metrics.yaml", changed, "writer2")
    result = env.ok("POST", f"/changes/{draft}/publish", "writer2", json={})
    assert result["state"] == "blocked", result
    assert "已认证" in str(result), result
    assert env.main_text("模型/mm/metrics.yaml") == text

    change = env.change("maint")
    env.write(change, "模型/mm/metrics.yaml", changed, "maint")
    env.ok("POST", f"/changes/{change}/submit", "maint")
    merged = env.call("POST", f"/changes/{change}/merge", "maint")
    assert merged.status_code == 403 and "已认证" in merged.text, merged.text

    gone = env.change("maint")
    env.write(gone, "模型/mm/metrics.yaml", doc([]), "maint")
    env.ok("POST", f"/changes/{gone}/submit", "maint")
    assert env.call("POST", f"/changes/{gone}/merge", "maint").status_code == 403
    assert rows(env, model_id)["rent"].name == "租金"


def test_a_metric_coded_code_keeps_its_own_routes(m) -> None:

    env, model_id = m
    direct(env)
    assert (
        save(
            env, model_id, doc([{"id": "code", "member": "leases.rent", "name": "租金"}])
        ).status_code
        == 200
    )
    assert api(env, "GET", "/code").json()["id"] == "code"
    usage = api(env, "GET", "/code/usage")
    assert usage.status_code == 200 and "reports" in usage.json(), usage.text
    certified = api(env, "POST", "/code/status", "admin", json={"to": "certified"})
    assert certified.status_code == 200 and certified.json()["status"] == "certified", (
        certified.text
    )


def _draft(measure: str, lineage: dict[str, str] | None = None) -> dict:
    return {
        "id": "mm",
        "name": "租赁",
        "native": {
            "cubes": [
                {
                    "name": "leases",
                    "dimensions": [
                        {"name": "id", "sql": '"id"', "type": "number", "primary_key": True}
                    ],
                    "measures": [
                        {"name": measure, "sql": '"rent"', "type": "sum"},
                        {"name": "area", "sql": '"area"', "type": "sum"},
                    ],
                }
            ],
            "views": [],
        },
        "lineage": lineage or {},
    }


def test_a_member_renamed_by_model_apply_follows_into_metrics_yaml(m) -> None:

    from contracts.code import CodeApplyItem
    from modules.codebase import applying, service
    from modules.governance.tokens import Principal

    env, _model_id = m
    owner = Principal(actor_type="user", actor_id="owner", role="viewer", tenant_id=env.tenant)
    base = env.ok("GET", "/resources/model/mm")["files"]
    metrics = "# 口径\nmetrics:\n  - id: rent\n    member: leases.rent  # 含税\n    name: 租金\n"
    with env.factory.begin() as s:
        s.info["tenant_id"] = env.tenant
        repo = s.scalar(select(CodeRepo).where(CodeRepo.space_id == env.sid))
        space = s.get(Space, env.sid)
        item = CodeApplyItem(
            kind="model", code="mm", op="save", definition=_draft("rent"), base=base
        )
        _files, after, _moves = applying._plan(s, owner, space, repo, [item])
        service.commit_to_main(s, repo, {**after, "模型/mm/metrics.yaml": metrics}, owner, "种子")
    with env.factory.begin() as s:
        s.info["tenant_id"] = env.tenant
        repo = s.scalar(select(CodeRepo).where(CodeRepo.space_id == env.sid))
        space = s.get(Space, env.sid)
        renamed = CodeApplyItem(
            kind="model",
            code="mm",
            op="save",
            definition=_draft("rent_tax", {"leases.rent_tax": "leases.rent"}),
            base=env.ok("GET", "/resources/model/mm")["files"],
        )
        _files, after, _moves = applying._plan(s, owner, space, repo, [renamed])
    assert after["模型/mm/metrics.yaml"] == metrics.replace("leases.rent ", "leases.rent_tax ")


def test_repo_name_check_follows_space_scope(m) -> None:

    env, model_id = m
    direct(env)
    other_sid = str(uuid4())
    with env.factory.begin() as s:
        s.execute(
            text(
                "INSERT INTO workspace (id, tenant_id, name, kind, owner_id) "
                "VALUES (:id, :t, '别的空间', 'team', 'someone')"
            ),
            {"id": other_sid, "t": env.tenant},
        )
    others = MetricEnv(env.factory, env.tenant, env.client)
    try:
        elsewhere = register(
            env, others.publish(NATIVE, space_id=other_sid), "leases.rent", "合同租金"
        )
        platform = register(env, others.publish(NATIVE), "leases.rent", "平台租金")
        for mid in (elsewhere, platform):
            assert (
                api(env, "POST", f"/{mid}/status", "admin", json={"to": "certified"}).status_code
                == 200
            )
        assert (
            save(
                env, model_id, doc([{"id": "rent", "member": "leases.rent", "name": "租金"}])
            ).status_code
            == 200
        )
        assert rows(env, model_id)["rent"].space_id == env.sid
        assert (
            api(env, "POST", "/rent/status", "admin", json={"to": "certified"}).status_code == 200
        )
        same = doc([{"id": "rent", "member": "leases.rent", "name": "合同租金"}])
        assert save(env, model_id, same, key="k2").status_code == 200, "别的空间同名不算撞"
        clash = doc([{"id": "rent", "member": "leases.rent", "name": "平台租金"}])
        problems = code_api(env, "POST", f"/{model_id}/check", json={"text": clash}).json()

        assert any("平台租金" in p["message"] for p in problems), problems
    finally:
        with env.factory.begin() as s:
            s.info["tenant_id"] = env.tenant
            s.execute(
                update(Metric).where(Metric.tenant_id == env.tenant).values(base_metric_id=None)
            )
            s.execute(delete(MetricRevision).where(MetricRevision.tenant_id == env.tenant))
            s.execute(delete(Metric).where(Metric.tenant_id == env.tenant))
            models = SemanticModel.__table__
            s.execute(
                update(models)
                .where(models.c.id.in_(others.models))
                .values(published_release_id=None)
            )
            s.execute(
                delete(SemanticModelRelease).where(SemanticModelRelease.model_id.in_(others.models))
            )
            s.execute(delete(SemanticModel).where(SemanticModel.id.in_(others.models)))
            s.execute(delete(CubeModelArtifact).where(CubeModelArtifact.id.in_(others.artifacts)))


def test_domain_resolves_in_the_models_space(m) -> None:

    env, model_id = m
    direct(env)
    admin = env.auth("admin", admin=True)
    platform = env.client.put(
        "/api/v1/metric-domains", json={"domains": [{"name": "运营"}]}, headers=admin
    )
    assert platform.status_code == 200, platform.text
    try:
        entry = doc([{"id": "rent", "member": "leases.rent", "name": "租金", "domain": "运营"}])
        [problem] = code_api(env, "POST", f"/{model_id}/check", json={"text": entry}).json()
        assert "主题不在这个空间" in problem["message"]
        mine = env.client.put(
            "/api/v1/metric-domains",
            params={"space_id": env.sid},
            json={"domains": [{"name": "运营"}]},
            headers=admin,
        )
        assert mine.status_code == 200, mine.text
        space_domain = next(d["id"] for d in mine.json() if d["space_id"] == env.sid)
        assert code_api(env, "POST", f"/{model_id}/check", json={"text": entry}).json() == []
        assert save(env, model_id, entry).status_code == 200

        with env.factory.begin() as s:
            s.info["tenant_id"] = env.tenant
            s.add(
                AppUser(
                    id=f"{env.tenant}_gone", tenant_id=env.tenant, code="gone", display_name="外人"
                )
            )
        stranger = doc(
            [
                {
                    "id": "rent",
                    "member": "leases.rent",
                    "name": "租金",
                    "domain": "运营",
                    "owner": "gone",
                }
            ]
        )
        [problem] = code_api(env, "POST", f"/{model_id}/check", json={"text": stranger}).json()
        assert "负责人不是这个空间的成员：gone" in problem["message"]
        assert rows(env, model_id)["rent"].domain_id == space_domain
    finally:
        with env.factory.begin() as s:
            s.info["tenant_id"] = env.tenant
            s.execute(update(Metric).where(Metric.tenant_id == env.tenant).values(domain_id=None))
            s.execute(delete(MetricDomain).where(MetricDomain.tenant_id == env.tenant))
            s.execute(delete(AppUser).where(AppUser.id == f"{env.tenant}_gone"))
