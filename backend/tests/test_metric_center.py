from __future__ import annotations

import copy
import json
from pathlib import Path
from typing import Any
from uuid import uuid4

import pytest
import yaml
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, delete, select, text, update
from sqlalchemy.orm import sessionmaker

from apps.api.deps import get_session
from apps.api.main import create_app
from core.settings import get_settings
from db.models import (
    AppUser,
    CubeModelArtifact,
    Metric,
    MetricCertifier,
    MetricDomain,
    MetricRevision,
    SemanticModel,
    SemanticModelRelease,
)
from db.space_models import Space
from modules.codebase import impact
from modules.codebase.impact import ReportUse, UsedChart
from modules.governance import metric_center
from modules.governance.spaces import list_spaces
from modules.governance.tokens import Principal, issue_token

pytestmark = pytest.mark.integration
CASES = json.loads((Path(__file__).parent / "metric_definition.cases.json").read_text())
NATIVE = CASES["base"]["native"]
BINDINGS = CASES["base"]["bindings"]


class Env:
    def __init__(self, factory: Any, tenant: str, client: TestClient) -> None:
        self.factory, self.tenant, self.client = factory, tenant, client
        self.models: list[str] = []
        self.artifacts: list[str] = []

    def uid(self, user: str) -> str:
        return f"{self.tenant}_{user}"

    def token(self, user: str, role: str = "viewer", tenant: str | None = None) -> dict[str, str]:
        return {
            "Authorization": "Bearer "
            + issue_token(
                actor_type="user",
                actor_id=self.uid(user),
                role=role,
                tenant_id=tenant or self.tenant,
            )
        }

    def publish(
        self,
        native: dict[str, Any],
        *,
        model_id: str | None = None,
        lineage: dict[str, str] | None = None,
        space_id: str | None = None,
        bindings: dict[str, Any] | None = None,
    ) -> str:

        artifact = uuid4().hex
        model_id = model_id or "mm_" + uuid4().hex[:12]
        self.artifacts.append(artifact)
        with self.factory.begin() as s:
            s.info["tenant_id"] = self.tenant
            s.add(
                CubeModelArtifact(
                    id=artifact,
                    model_key=artifact,
                    source_id=model_id,
                    version_id="v",
                    semantic_revision=artifact,
                    definition={
                        "native": native,
                        "bindings": bindings or BINDINGS,
                        "snapshots": {},
                    },
                    model={},
                )
            )
            row = s.get(SemanticModel, model_id)
            if row is None:
                self.models.append(model_id)
                row = SemanticModel(
                    id=model_id, tenant_id=self.tenant, draft={}, revision=1, space_id=space_id
                )
                s.add(row)
            row.draft = {"name": "租赁", "lineage": lineage or {}}
            s.flush()
            s.add(
                SemanticModelRelease(
                    id="rel_" + artifact,
                    model_id=model_id,
                    artifact_id=artifact,
                    semantic_revision=artifact,
                    cube_metadata={},
                )
            )
            s.flush()
            row.published_revision = artifact
            row.published_artifact_id = artifact
            row.published_release_id = "rel_" + artifact
        return model_id

    def register(self, model_id: str, path: str, name: str, **extra: Any) -> dict[str, Any]:
        r = self.client.post(
            "/api/v1/metrics",
            json={"items": [{"model_id": model_id, "member_lineage": path, "name": name, **extra}]},
            headers=self.token("admin", "admin"),
        )
        assert r.status_code == 200, r.text
        return r.json()[0]

    def status(self, metric_id: str, to: str, user: str = "admin", role: str = "admin") -> Any:
        return self.client.post(
            f"/api/v1/metrics/{metric_id}/status", json={"to": to}, headers=self.token(user, role)
        )

    def review(self) -> None:
        with self.factory() as s:
            metric_center.review_changed(s)

    def get(self, metric_id: str, user: str = "admin", role: str = "admin") -> dict[str, Any]:
        r = self.client.get(f"/api/v1/metrics/{metric_id}", headers=self.token(user, role))
        assert r.status_code == 200, r.text
        return r.json()


def _changed(fn: Any) -> dict[str, Any]:
    native = copy.deepcopy(NATIVE)
    fn(native)
    return native


def _measure(native: dict[str, Any], name: str) -> dict[str, Any]:
    return next(m for m in native["cubes"][0]["measures"] if m["name"] == name)


@pytest.fixture
def env(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("DEV_SKIP_AUTH", "false")
    get_settings.cache_clear()
    engine = create_engine(get_settings().database_url)
    factory = sessionmaker(engine, expire_on_commit=False)
    tenant = "metrics_" + uuid4().hex[:12]
    with factory.begin() as s:
        s.info["tenant_id"] = tenant
        for uid, name, role in (
            ("admin", "管理员", "admin"),
            ("alice", "周敏", "viewer"),
            ("bob", "林晓", "viewer"),
            ("carol", "陈卡", "viewer"),
            ("dave", "戴维", "viewer"),
            ("frank", "范可", "viewer"),
        ):
            s.add(
                AppUser(
                    id=f"{tenant}_{uid}", tenant_id=tenant, code=uid, display_name=name, role=role
                )
            )
    app = create_app()

    def dependency():
        with factory.begin() as s:
            yield s

    app.dependency_overrides[get_session] = dependency
    with TestClient(app) as client:
        yield (env := Env(factory, tenant, client))
    with factory.begin() as s:
        s.info["tenant_id"] = tenant
        s.execute(delete(MetricRevision).where(MetricRevision.tenant_id == tenant))
        s.execute(delete(Metric).where(Metric.tenant_id == tenant))
        s.execute(delete(MetricCertifier).where(MetricCertifier.tenant_id == tenant))
        s.execute(delete(MetricDomain).where(MetricDomain.tenant_id == tenant))
        models = SemanticModel.__table__
        s.execute(
            update(models).where(models.c.id.in_(env.models)).values(published_release_id=None)
        )
        s.execute(delete(SemanticModelRelease).where(SemanticModelRelease.model_id.in_(env.models)))
        s.execute(delete(SemanticModel).where(SemanticModel.id.in_(env.models)))
        s.execute(delete(CubeModelArtifact).where(CubeModelArtifact.id.in_(env.artifacts)))
        s.execute(delete(Space).where(Space.tenant_id == tenant))
        s.execute(delete(AppUser).where(AppUser.tenant_id == tenant))
    engine.dispose()
    get_settings.cache_clear()


def test_register_and_read_the_derived_view(env: Env) -> None:
    model = env.publish(NATIVE)
    rent = env.register(model, "leases.rent", "合同租金", alias=["租金"])
    occupancy = env.register(model, "leases.occupancy", "出租率")
    new_rent = env.register(model, "leases.new_rent", "新签租金")
    assert rent["status"] == "draft" and rent["kind"] == "atomic"
    assert rent["binding"]["view"] == "leasing" and rent["binding"]["field"] == "rent"
    assert rent["owner_id"] == env.uid("admin") and rent["owner_name"] == "管理员"
    rent = env.get(rent["id"])
    assert {c["member"] for c in rent["children"]} >= {"leases.new_rent"}
    assert (
        next(c for c in rent["children"] if c["member"] == "leases.new_rent")["metric_id"]
        == (new_rent["id"])
    )
    assert occupancy["kind"] == "composite"
    assert [p["member"] for p in occupancy["parents"]] == [
        "leases.leased_area",
        "leases.leasable_area",
    ]
    assert occupancy["formula"] == "[已出租面积] / NULLIF([可出租面积], 0)"
    assert new_rent["parents"][0]["name"] == "合同租金"

    left = env.client.get(
        "/api/v1/metrics/unregistered", params={"model": model}, headers=env.token("admin", "admin")
    ).json()
    assert "leases.rent" not in {m["member"] for m in left}
    assert "leases.tenants" in {m["member"] for m in left}

    again = env.client.post(
        "/api/v1/metrics",
        json={"items": [{"model_id": model, "member_lineage": "leases.rent", "name": "x"}]},
        headers=env.token("admin", "admin"),
    )
    assert again.status_code == 409


def test_registering_needs_model_edit(env: Env) -> None:
    model = env.publish(NATIVE)
    r = env.client.post(
        "/api/v1/metrics",
        json={"items": [{"model_id": model, "member_lineage": "leases.rent", "name": "租金"}]},
        headers=env.token("bob"),
    )
    assert r.status_code == 403


def test_certification_is_by_domain(env: Env) -> None:
    model = env.publish(NATIVE)
    saved = env.client.put(
        "/api/v1/metric-domains",
        json={
            "domains": [
                {"name": "运营", "certifiers": [env.uid("alice")]},
            ]
        },
        headers=env.token("admin", "admin"),
    )
    assert saved.status_code == 200, saved.text
    domain = saved.json()[0]["id"]
    in_domain = env.register(model, "leases.rent", "合同租金", domain_id=domain)
    no_domain = env.register(model, "leases.tenants", "租户数")

    assert env.status(in_domain["id"], "certified", "bob", "viewer").status_code == 403
    assert env.status(no_domain["id"], "certified", "alice", "viewer").status_code == 403
    ok = env.status(in_domain["id"], "certified", "alice", "viewer")
    assert ok.status_code == 200, ok.text
    assert ok.json()["status"] == "certified" and ok.json()["certified_by_name"] == "周敏"
    assert env.status(no_domain["id"], "certified").status_code == 200

    assert env.status(in_domain["id"], "draft", "alice", "viewer").json()["status"] == "draft"

    assert (
        env.client.put(
            "/api/v1/metric-domains", json={"domains": []}, headers=env.token("alice")
        ).status_code
        == 403
    )

    assert (
        env.client.patch(
            f"/api/v1/metrics/{no_domain['id']}",
            json={"definition": "x"},
            headers=env.token("bob"),
        ).status_code
        == 403
    )


def test_second_level_domain_can_be_added_under_existing_root(env: Env) -> None:

    admin = env.token("admin", "admin")
    roots = env.client.put(
        "/api/v1/metric-domains", json={"domains": [{"name": "运营"}]}, headers=admin
    )
    assert roots.status_code == 200, roots.text
    root = roots.json()[0]
    saved = env.client.put(
        "/api/v1/metric-domains",
        json={
            "domains": [
                {"id": root["id"], "name": "运营"},
                {"name": "出租与入住", "parent_id": root["id"]},
            ]
        },
        headers=admin,
    )
    assert saved.status_code == 200, saved.text
    assert {(d["name"], d["parent_id"]) for d in saved.json()} == {
        ("运营", None),
        ("出租与入住", root["id"]),
    }


def test_duplicate_standard_names_are_rejected(env: Env) -> None:
    model = env.publish(NATIVE)
    first = env.register(model, "leases.rent", "合同租金", alias=["ＧＭＶ"])
    same_name = env.register(model, "leases.leased_area", "合同 租金")
    same_alias = env.register(model, "leases.leasable_area", "可租面积", alias=["gmv"])
    assert env.status(first["id"], "certified").status_code == 200
    clash = env.status(same_name["id"], "certified")
    assert clash.status_code == 409
    assert clash.json()["error"]["params"]["metric_id"] == first["id"]
    assert env.status(same_alias["id"], "certified").status_code == 409

    assert env.status(first["id"], "deprecated").status_code == 200
    assert env.status(same_name["id"], "certified").status_code == 200


def test_same_standard_name_in_two_spaces_both_certify(env: Env) -> None:

    spaces = [str(uuid4()), str(uuid4())]
    with env.factory.begin() as s:
        for sid in spaces:
            s.execute(
                text(
                    "INSERT INTO workspace (id, tenant_id, name, kind, owner_id) "
                    "VALUES (:id, :t, :id, 'team', 'someone')"
                ),
                {"id": sid, "t": env.tenant},
            )
    first, second = (env.publish(NATIVE, space_id=sid) for sid in spaces)
    a = env.register(first, "leases.rent", "合同租金")
    b = env.register(second, "leases.rent", "合同租金")
    same_space = env.register(first, "leases.leased_area", "合同租金")
    assert env.status(a["id"], "certified").status_code == 200
    assert env.status(b["id"], "certified").status_code == 200, "别的空间同名不算撞"
    clash = env.status(same_space["id"], "certified")
    assert clash.status_code == 409 and clash.json()["error"]["params"]["metric_id"] == a["id"]
    with env.factory() as s:
        s.info["tenant_id"] = env.tenant
        assert {s.get(Metric, a["id"]).space_id, s.get(Metric, b["id"]).space_id} == set(spaces)


def _spaces(env: Env, n: int = 2) -> list[str]:
    spaces = [str(uuid4()) for _ in range(n)]
    with env.factory.begin() as s:
        for sid in spaces:
            s.execute(
                text(
                    "INSERT INTO workspace (id, tenant_id, name, kind, owner_id) "
                    "VALUES (:id, :t, :id, 'team', 'someone')"
                ),
                {"id": sid, "t": env.tenant},
            )
    return spaces


def test_same_code_in_two_spaces(env: Env) -> None:

    a_space, b_space = _spaces(env)
    first, second = env.publish(NATIVE, space_id=a_space), env.publish(NATIVE, space_id=b_space)
    code = "rent_" + uuid4().hex[:8]
    a = env.register(first, "leases.rent", "合同租金", id=code)
    b = env.register(second, "leases.rent", "合同租金", id=code)
    assert a["code"] == b["code"] == code
    assert a["id"] == code and b["id"].startswith(code + "__") and b["id"] != a["id"]
    assert env.status(b["id"], "certified").status_code == 200
    again = env.client.post(
        "/api/v1/metrics",
        json={
            "items": [
                {"model_id": first, "member_lineage": "leases.leased_area", "name": "x", "id": code}
            ]
        },
        headers=env.token("admin", "admin"),
    )
    assert again.status_code == 409, again.text

    listed = {m["id"]: m["code"] for m in _list(env, space_id=b_space)}
    assert listed[b["id"]] == code

    from modules.governance import metric_code

    area = "area_" + uuid4().hex[:8]
    text_ = yaml.safe_dump(
        {
            "metrics": [
                {"id": area, "member": "leases.leased_area", "name": "已租面积"},
                {
                    "id": area + "_yoy",
                    "member": "leases.occupancy",
                    "name": "出租率同比",
                    "compare_type": "yoy",
                    "base": area,
                },
            ]
        },
        allow_unicode=True,
    )
    models = [env.publish(NATIVE, space_id=sid) for sid in (a_space, b_space)]
    for model in models:
        with env.factory.begin() as s:
            s.info["tenant_id"] = env.tenant
            problems = metric_code.project(s, env.uid("admin"), env.tenant, model, text_)
            assert not [p for p in problems if p.severity == "error"], problems
    with env.factory() as s:
        s.info["tenant_id"] = env.tenant
        got = {
            (r.model_id, r.code): r
            for r in s.scalars(select(Metric).where(Metric.model_id.in_(models)))
        }
        for model in models:
            yoy, base = got[(model, area + "_yoy")], got[(model, area)]
            assert yoy.base_metric_id == base.id, "base 按本空间的编码解析"
        assert got[(models[0], area)].id != got[(models[1], area)].id

        dumped = yaml.safe_load(metric_code.dump(s, env.tenant, models[1]))["metrics"]
        assert {m["id"] for m in dumped} == {area, area + "_yoy"}
        assert next(m for m in dumped if m["id"] == area + "_yoy")["base"] == area


@pytest.mark.parametrize("platform_first", [True, False], ids=["平台先认证", "空间先认证"])
def test_platform_and_space_standard_names_clash(env: Env, platform_first: bool) -> None:

    sid = str(uuid4())
    with env.factory.begin() as s:
        s.execute(
            text(
                "INSERT INTO workspace (id, tenant_id, name, kind, owner_id) "
                "VALUES (:id, :t, '销售空间', 'team', 'someone')"
            ),
            {"id": sid, "t": env.tenant},
        )
    plat = env.register(env.publish(NATIVE), "leases.rent", "合同租金")
    own = env.register(env.publish(NATIVE, space_id=sid), "leases.rent", "合同 租金")
    first, second = (plat, own) if platform_first else (own, plat)
    assert env.status(first["id"], "certified").status_code == 200
    clash = env.status(second["id"], "certified")
    assert clash.status_code == 409, clash.text
    error = clash.json()["error"]
    assert error["params"]["metric_id"] == first["id"]
    assert ("平台级" if platform_first else "空间「销售空间」") in error["message"]
    assert env.status(first["id"], "deprecated").status_code == 200
    assert env.status(second["id"], "certified").status_code == 200


def test_definition_change_flags_review_and_cascades(env: Env) -> None:
    model = env.publish(NATIVE)
    rent = env.register(model, "leases.rent", "合同租金")
    new_rent = env.register(model, "leases.new_rent", "新签租金")
    occupancy = env.register(model, "leases.occupancy", "出租率")
    for m in (rent, new_rent, occupancy):
        assert env.status(m["id"], "certified").status_code == 200

    env.publish(
        _changed(lambda n: _measure(n, "rent").update(title="租金", format="number")),
        model_id=model,
    )
    env.review()
    assert env.get(rent["id"])["status"] == "certified"

    env.publish(
        _changed(lambda n: _measure(n, "rent").update(sql="{CUBE}.amount * 1.06")), model_id=model
    )
    env.review()
    assert env.get(rent["id"])["status"] == "review"
    assert env.get(new_rent["id"])["status"] == "review"
    assert env.get(occupancy["id"])["status"] == "certified"
    assert env.get(rent["id"])["fingerprint_changed"] is True
    diff = env.client.get(
        f"/api/v1/metrics/{rent['id']}/definition", headers=env.token("admin", "admin")
    ).json()
    key = "leases.rent"
    assert diff["certified"]["members"][key]["sql"] == "{CUBE}.amount"
    assert diff["current"]["members"][key]["sql"] == "{CUBE}.amount * 1.06"

    confirmed = env.status(rent["id"], "certified").json()
    assert confirmed["status"] == "certified" and confirmed["fingerprint_changed"] is False


def test_composite_follows_its_parents(env: Env) -> None:
    model = env.publish(NATIVE)
    occupancy = env.register(model, "leases.occupancy", "出租率")
    assert env.status(occupancy["id"], "certified").status_code == 200
    env.publish(
        _changed(lambda n: _measure(n, "leased_area").update(sql="area * 0.9")), model_id=model
    )
    env.review()
    assert env.get(occupancy["id"])["status"] == "review"


def test_renamed_member_stays_bound(env: Env) -> None:
    model = env.publish(NATIVE)
    rent = env.register(model, "leases.rent", "合同租金")
    assert env.status(rent["id"], "certified").status_code == 200

    def rename(n: dict[str, Any]) -> None:
        _measure(n, "rent")["name"] = "contract_rent"
        _measure(n, "rent_last_year")["sql"] = "{contract_rent}"

    env.publish(_changed(rename), model_id=model, lineage={"leases.contract_rent": "leases.rent"})
    env.review()
    after = env.get(rent["id"])
    assert after["lost"] is False
    assert after["binding"]["field"] == "contract_rent"
    assert after["status"] == "certified"

    env.publish(
        _changed(lambda n: n["cubes"][0]["measures"].remove(_measure(n, "rent"))), model_id=model
    )
    env.review()
    gone = env.get(rent["id"])
    assert gone["lost"] is True and gone["status"] == "review"


def test_confidential_metrics_need_model_use(env: Env, monkeypatch: pytest.MonkeyPatch) -> None:
    with env.factory.begin() as s:
        s.info["tenant_id"] = env.tenant
        owner = Principal(
            actor_type="user", actor_id=env.uid("alice"), role="viewer", tenant_id=env.tenant
        )
        space = list_spaces(s, owner)[0].id
    private = env.publish(NATIVE, space_id=space)
    hidden = env.register(private, "leases.rent", "机密租金", sensitivity="confidential")
    shown = env.register(private, "leases.tenants", "租户数")

    assert env.client.get("/api/v1/metrics", headers=env.token("bob")).json() == []
    for metric in (hidden, shown):
        assert (
            env.client.get(f"/api/v1/metrics/{metric['id']}", headers=env.token("bob")).status_code
            == 404
        )
    listed = env.client.get("/api/v1/metrics", headers=env.token("alice")).json()
    assert {m["id"] for m in listed} == {hidden["id"], shown["id"]}

    real = metric_center.Access.model
    monkeypatch.setattr(
        metric_center.Access,
        "model",
        lambda self, model_id, action: action != "use" and real(self, model_id, action),
    )
    listed = env.client.get("/api/v1/metrics", headers=env.token("alice")).json()
    assert {m["id"] for m in listed} == {shown["id"]}


def test_private_model_details_hidden_from_non_members(
    env: Env, monkeypatch: pytest.MonkeyPatch
) -> None:

    model = env.publish(NATIVE)
    rent = env.register(model, "leases.rent", "合同租金", definition="口径说明")
    assert env.status(rent["id"], "certified").status_code == 200
    real = metric_center.Access.model
    monkeypatch.setattr(
        metric_center.Access,
        "model",
        lambda self, model_id, action: (
            self.principal.actor_id != env.uid("bob") and real(self, model_id, action)
        ),
    )

    outsider = env.get(rent["id"], "bob", "viewer")
    assert outsider["name"] == "合同租金" and outsider["definition"] == "口径说明"
    assert outsider["binding"] is None and outsider["formula"] == ""
    assert outsider["dimensions"] == [] and outsider["parents"] == [] and outsider["children"] == []
    listed = env.client.get("/api/v1/metrics", headers=env.token("bob")).json()
    row = next(m for m in listed if m["id"] == rent["id"])
    assert row["model_name"] == "" and row["view"] is None and row["field"] is None
    diff = env.client.get(
        f"/api/v1/metrics/{rent['id']}/definition", headers=env.token("bob")
    ).json()
    assert diff["certified"] is None and diff["current"] is None
    history = env.client.get(
        f"/api/v1/metrics/{rent['id']}/revisions", headers=env.token("bob")
    ).json()
    assert history and not any(isinstance(h["snapshot"].get("definition"), dict) for h in history)

    member = env.get(rent["id"], "alice", "viewer")
    assert member["binding"]["sql"] and member["dimensions"]
    diff = env.client.get(
        f"/api/v1/metrics/{rent['id']}/definition", headers=env.token("alice")
    ).json()
    assert diff["certified"] and diff["current"]


def test_another_tenant_sees_no_metrics(env: Env) -> None:
    model = env.publish(NATIVE)
    rent = env.register(model, "leases.rent", "合同租金")
    other = env.tenant + "_x"
    assert (
        env.client.get("/api/v1/metrics", headers=env.token("admin", "admin", other)).json() == []
    )
    assert (
        env.client.get(
            f"/api/v1/metrics/{rent['id']}", headers=env.token("admin", "admin", other)
        ).status_code
        == 404
    )
    assert (
        env.client.post(
            f"/api/v1/metrics/{rent['id']}/status",
            json={"to": "certified"},
            headers=env.token("admin", "admin", other),
        ).status_code
        == 404
    )


def test_usage_lists_only_charts_using_the_member(
    env: Env, monkeypatch: pytest.MonkeyPatch
) -> None:
    model = env.publish(NATIVE)
    rent = env.register(model, "leases.rent", "合同租金")

    def chart(metrics: list[str]) -> UsedChart:
        return UsedChart(None, model, {"config": {"metricQuery": {"metrics": metrics}}})

    uses = [
        ReportUse("r1", "s1", None, "chart", "租金看板", [chart(["leasing_rent"])]),
        ReportUse("r2", "s1", None, "chart", "面积", [chart(["leasing_leased_area"])]),
        ReportUse("r3", "s2", None, "dashboard", "别人的", [chart(["leasing_rent"])]),
        ReportUse("r4", "s1", "env-test", "chart", "测试环境", [chart(["leasing_rent"])]),
    ]
    monkeypatch.setattr(impact, "reports_using", lambda *a, **k: uses)
    monkeypatch.setattr(
        metric_center, "has_resource", lambda s, p, kind, rid, action="view": rid != "r3"
    )
    got = env.client.get(f"/api/v1/metrics/{rent['id']}/usage", headers=env.token("bob")).json()
    assert [r["id"] for r in got["reports"]] == ["r1"]
    assert got["hidden"] == 1


def test_schema_members_carry_metric_badges(env: Env, monkeypatch: pytest.MonkeyPatch) -> None:
    from contracts.semantic_model import SemanticModelMetadata
    from modules.cube_gateway.service import CubeQueryService

    model = env.publish(NATIVE)
    rent = env.register(model, "leases.rent", "合同租金")
    assert env.status(rent["id"], "certified").status_code == 200
    metadata = SemanticModelMetadata(
        id=model,
        name="租赁",
        semantic_revision="r",
        views=["leasing"],
        release_id="r",
        artifact_id="a",
        snapshot_set_id=None,
        members=[
            {
                "name": "leasing",
                "measures": [
                    {"name": "rent", "label": "合同租金", "type": "number"},
                    {"name": "tenants", "label": "租户数", "type": "number"},
                ],
                "dimensions": [],
            }
        ],
    )
    monkeypatch.setattr(
        CubeQueryService, "native_metadata", lambda self, session, model_id, **kw: metadata
    )
    got = env.client.get("/api/v1/schema", params={"model_id": model}, headers=env.token("bob"))
    assert got.status_code == 200, got.text
    measures = {m["name"]: m for m in got.json()["members"][0]["measures"]}
    assert measures["rent"]["metric"] == {
        "id": rent["id"],
        "code": rent["code"],
        "name": "合同租金",
        "status": "certified",
        "featured": False,
    }
    assert measures["tenants"]["metric"] is None

    a = _team(env, "空间A", "alice")
    with env.factory.begin() as s:
        s.info["tenant_id"] = env.tenant
        s.get(Metric, rent["id"]).space_id = a
    got = env.client.get("/api/v1/schema", params={"model_id": model}, headers=env.token("bob"))
    assert got.json()["members"][0]["measures"][0]["metric"] is None


def _search(env: Env, user: str, role: str = "viewer", **arguments: Any) -> dict[str, Any]:
    r = env.client.post(
        "/api/v1/mcp",
        json={
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/call",
            "params": {"name": "metric_search", "arguments": arguments},
        },
        headers=env.token(user, role),
    )
    assert r.status_code == 200, r.text
    body = r.json()
    if "error" in body:
        return {"error": body["error"]["message"]}
    result = body["result"]
    text = result["content"][0]["text"]
    return {"error": text} if result.get("isError") else json.loads(text)


def test_metric_search_only_sees_usable_models(env: Env, monkeypatch: pytest.MonkeyPatch) -> None:
    from modules.governance import ai_agent

    monkeypatch.setattr(ai_agent, "require_tenant_enabled", lambda *a: None)
    with env.factory.begin() as s:
        s.info["tenant_id"] = env.tenant
        alice = Principal(
            actor_type="user", actor_id=env.uid("alice"), role="viewer", tenant_id=env.tenant
        )
        space = list_spaces(s, alice)[0].id
    public = env.publish(NATIVE)
    private = env.publish(NATIVE, space_id=space)
    gmv = env.register(public, "leases.rent", "GMV", alias=["成交额"])
    draft = env.register(public, "leases.new_rent", "新签成交额")
    env.register(private, "leases.rent", "私有成交额")
    assert env.status(gmv["id"], "certified").status_code == 200

    found = _search(env, "bob", query="成交额")

    assert [m["id"] for m in found["items"]] == [gmv["id"], draft["id"]]
    top = found["items"][0]
    assert top["status"] == "certified" and top["member"] == "leasing.rent"
    assert top["model_id"] == public and "rows" not in json.dumps(found)
    assert {m["name"] for m in _search(env, "alice", query="成交额")["items"]} == {
        "GMV",
        "新签成交额",
        "私有成交额",
    }

    assert top["space"] is None and "space_id" not in top

    own = _search(env, "alice", query="私有成交额")["items"][0]
    assert own["name"] == "私有成交额"
    assert own["space"]["id"] == space
    assert own["space"]["display_name"] == "我的个人空间" and own["space"]["mine"] is True

    fixed = _search(env, "bob", query="成交额", status="已认证")
    assert [m["id"] for m in fixed["items"]] == [gmv["id"]] and fixed["notes"]
    assert "No subject named '财物'" in _search(env, "bob", subject="财物")["error"]
    assert "ambiguous" not in found


def test_metric_search_flags_two_equally_matching_certified_metrics(
    env: Env, monkeypatch: pytest.MonkeyPatch
) -> None:

    from modules.governance import ai_agent

    monkeypatch.setattr(ai_agent, "require_tenant_enabled", lambda *a: None)
    model = env.publish(NATIVE)
    amount = env.register(model, "leases.rent", "租金折扣金额")
    rate = env.register(model, "leases.new_rent", "租金折扣率")
    assert env.status(amount["id"], "certified").status_code == 200
    assert "ambiguous" not in _search(env, "admin", "admin", query="租金折扣")
    assert env.status(rate["id"], "certified").status_code == 200
    assert _search(env, "admin", "admin", query="租金折扣")["ambiguous"] is True
    assert "ambiguous" not in _search(env, "admin", "admin", query="租金折扣率")


def _list(
    env: Env, user: str = "admin", role: str = "admin", **params: Any
) -> list[dict[str, Any]]:
    r = env.client.get("/api/v1/metrics", params=params, headers=env.token(user, role))
    assert r.status_code == 200, r.text
    return r.json()


def _feature(env: Env, metric_id: str, on: bool, user: str = "admin", role: str = "admin") -> Any:
    return env.client.post(
        f"/api/v1/metrics/{metric_id}/featured",
        json={"featured": on},
        headers=env.token(user, role),
    )


def _patch(env: Env, metric_id: str, **body: Any) -> Any:
    return env.client.patch(
        f"/api/v1/metrics/{metric_id}", json=body, headers=env.token("admin", "admin")
    )


def test_featured_is_for_standard_metrics_and_certifiers(env: Env) -> None:
    model = env.publish(NATIVE)
    rent = env.register(model, "leases.rent", "合同租金")
    area = env.register(model, "leases.leased_area", "已租面积")
    occupancy = env.register(model, "leases.occupancy", "出租率")
    assert env.status(rent["id"], "certified").status_code == 200
    assert env.status(area["id"], "certified").status_code == 200

    assert _feature(env, occupancy["id"], True).status_code == 400
    assert _feature(env, rent["id"], True, "alice", "viewer").status_code == 403
    on = _feature(env, rent["id"], True)
    assert on.status_code == 200 and on.json()["featured"] is True

    assert [m["id"] for m in _list(env, featured="true")] == [rent["id"]]
    standard = [m["id"] for m in _list(env, status="certified")]
    assert standard == [rent["id"], area["id"]]
    revisions = env.client.get(
        f"/api/v1/metrics/{rent['id']}/revisions", headers=env.token("admin", "admin")
    ).json()
    assert revisions[0]["action"] == "featured" and revisions[0]["snapshot"]["featured"] is True

    assert env.status(rent["id"], "deprecated").status_code == 200
    assert env.get(rent["id"])["featured"] is False
    assert _list(env, featured="true") == []

    from sqlalchemy.exc import IntegrityError

    with pytest.raises(IntegrityError), env.factory.begin() as s:
        s.info["tenant_id"] = env.tenant
        s.execute(update(Metric).where(Metric.id == occupancy["id"]).values(featured=True))


def test_english_name_is_searchable_and_unique_among_standard(env: Env) -> None:
    model = env.publish(NATIVE)
    bad = env.client.post(
        "/api/v1/metrics",
        json={
            "items": [
                {"model_id": model, "member_lineage": "leases.rent", "name": "x", "name_en": "租金"}
            ]
        },
        headers=env.token("admin", "admin"),
    )
    assert bad.status_code == 422
    rent = env.register(model, "leases.rent", "合同租金", name_en="Contract Rent ")
    assert rent["name_en"] == "Contract Rent"
    same = env.register(model, "leases.new_rent", "签约租金", name_en="contract  rent")
    by_alias = env.register(model, "leases.leased_area", "已租面积", alias=["CONTRACT RENT"])
    assert env.status(rent["id"], "certified").status_code == 200
    clash = env.status(same["id"], "certified")
    assert clash.status_code == 409 and clash.json()["error"]["params"]["metric_id"] == rent["id"]
    assert env.status(by_alias["id"], "certified").status_code == 409

    area = env.register(model, "leases.leasable_area", "可租面积", name_en="Leasable Area")
    assert env.status(area["id"], "certified").status_code == 200
    assert _patch(env, area["id"], name_en="Contract rent").status_code == 409
    assert {m["id"] for m in _list(env, q="contract")} == {rent["id"], same["id"], by_alias["id"]}
    assert [m["id"] for m in _list(env, q="leasable")] == [area["id"]]


def test_compare_type_points_to_a_normal_base_and_filters(env: Env) -> None:
    model = env.publish(NATIVE)
    rent = env.register(model, "leases.rent", "合同租金")
    occupancy = env.register(model, "leases.occupancy", "出租率")

    def create(path: str, **extra: Any) -> Any:
        return env.client.post(
            "/api/v1/metrics",
            json={"items": [{"model_id": model, "member_lineage": path, "name": path, **extra}]},
            headers=env.token("admin", "admin"),
        )

    assert create("leases.rent_last_year", compare_type="yoy").status_code == 400
    assert create("leases.rent_last_year", base_metric_id=rent["id"]).status_code == 400
    assert (
        create("leases.rent_last_year", compare_type="yoy", base_metric_id="nope").status_code
        == 404
    )
    yoy = create(
        "leases.rent_last_year", compare_type="yoy", base_metric_id=rent["id"], value_type="percent"
    )
    assert yoy.status_code == 200, yoy.text
    yoy_id = yoy.json()[0]["id"]
    assert yoy.json()[0]["base_metric_name"] == "合同租金"

    assert create("leases.rent_12m", compare_type="mom", base_metric_id=yoy_id).status_code == 400
    assert _patch(env, rent["id"], compare_type="mom", base_metric_id=rent["id"]).status_code == 400

    assert occupancy["value_type"] is None and occupancy["value_type_inferred"] == "percent"
    assert [m["id"] for m in _list(env, compare_type="yoy")] == [yoy_id]
    assert {m["id"] for m in _list(env, value_type="percent")} == {occupancy["id"], yoy_id}
    assert [m["id"] for m in _list(env, value_type="number")] == [rent["id"]]

    assert _patch(env, occupancy["id"], value_type="number").status_code == 200
    assert {m["id"] for m in _list(env, value_type="percent")} == {yoy_id}

    back = _patch(env, yoy_id, compare_type="normal")
    assert back.status_code == 200 and back.json()["base_metric_id"] is None


def test_metric_search_carries_new_attributes(env: Env, monkeypatch: pytest.MonkeyPatch) -> None:
    from modules.governance import ai_agent

    monkeypatch.setattr(ai_agent, "require_tenant_enabled", lambda *a: None)
    model = env.publish(NATIVE)
    rent = env.register(model, "leases.rent", "合同租金", name_en="Contract Rent")
    assert env.status(rent["id"], "certified").status_code == 200
    assert _feature(env, rent["id"], True).status_code == 200
    [hit] = _search(env, "bob", query="contract rent")["items"]
    assert hit["id"] == rent["id"] and hit["featured"] is True

    detail = _search(env, "bob", id=rent["id"])["metric"]
    assert detail["name_en"] == "Contract Rent" and detail["featured"] is True
    assert detail["compare_type"] == "normal" and detail["value_type"] == "number"


def test_metric_search_summary_first_then_detail_by_id(
    env: Env, monkeypatch: pytest.MonkeyPatch
) -> None:

    from modules.governance import ai_agent

    monkeypatch.setattr(ai_agent, "require_tenant_enabled", lambda *a: None)
    model = env.publish(NATIVE)
    long_definition = "按合同口径。" + "合同租金按月折算，" * 60
    rent = env.register(
        model,
        "leases.rent",
        "合同租金",
        description="已签合同的月租金。不含物业费。",
        definition=long_definition,
    )
    env.register(model, "leases.new_rent", "新签租金", description="当月新签合同的租金")
    assert env.status(rent["id"], "certified").status_code == 200

    found = _search(env, "bob", query="华东合同租金")
    assert [m["id"] for m in found["items"]] == [rent["id"]] and found["total"] == 1
    top = found["items"][0]
    assert top["summary"] == "已签合同的月租金。" and top["member"] == "leasing.rent"

    assert not {"definition", "description", "usage_notes", "alias", "name_en"} & set(top)
    assert [m["id"] for m in _search(env, "bob", query="合同租金 同比")["items"]] == [rent["id"]]

    both = _search(env, "bob", query="租金", limit=1)
    assert both["total"] == 2 and len(both["items"]) == 1 and "first 1 listed" in both["note"]

    detail = _search(env, "bob", id=rent["id"])["metric"]
    assert detail["definition"] == long_definition
    assert detail["status"] == "certified" and detail["certified_by"]
    assert detail["member"] == "leasing.rent" and detail["used_by_reports"] == 0
    assert detail["formula"] and detail["aggregation"]
    assert "sql" not in json.dumps(detail).lower()

    assert _search(env, "bob", id=rent["code"])["metric"]["id"] == rent["id"]
    assert "search with metric_search" in _search(env, "bob", id="nope")["error"]


def test_metric_search_detail_respects_space(env: Env, monkeypatch: pytest.MonkeyPatch) -> None:

    from modules.governance import ai_agent

    monkeypatch.setattr(ai_agent, "require_tenant_enabled", lambda *a: None)
    a = _team(env, "空间A", "alice")
    secret = env.register(env.publish(NATIVE, space_id=a), "leases.rent", "A的租金")
    assert _search(env, "alice", id=secret["id"])["metric"]["name"] == "A的租金"
    assert "not found" in _search(env, "bob", id=secret["id"])["error"]


def test_mcp_metadata_measures_carry_metric_badges(
    env: Env, monkeypatch: pytest.MonkeyPatch
) -> None:

    from contracts.semantic_model import SemanticModelMetadata
    from modules.cube_gateway.service import CubeQueryService
    from modules.governance import ai_agent

    monkeypatch.setattr(ai_agent, "require_tenant_enabled", lambda *a: None)
    model = env.publish(NATIVE)
    rent = env.register(model, "leases.rent", "合同租金")
    assert env.status(rent["id"], "certified").status_code == 200
    metadata = SemanticModelMetadata(
        id=model,
        name="租赁",
        semantic_revision="r",
        views=["leasing"],
        release_id="r",
        artifact_id="a",
        snapshot_set_id=None,
        members=[
            {
                "name": "leasing",
                "measures": [
                    {"name": "rent", "label": "合同租金", "type": "number"},
                    {"name": "tenants", "label": "租户数", "type": "number"},
                ],
                "dimensions": [],
            }
        ],
    )
    monkeypatch.setattr(
        CubeQueryService, "native_metadata", lambda self, session, model_id, **kw: metadata
    )

    def measures(outline: bool = False) -> dict[str, Any]:
        r = env.client.post(
            "/api/v1/mcp",
            json={
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/call",
                "params": {
                    "name": "cube_get_metadata",
                    "arguments": {"model_id": model, "outline": outline},
                },
            },
            headers=env.token("bob"),
        )
        assert r.status_code == 200, r.text
        result = r.json()["result"]
        assert json.loads(result["content"][0]["text"]) == result["structuredContent"]
        body = result["structuredContent"]
        if outline:
            return {m["name"]: m for v in body["views"] for m in v["members"]}
        return {f"leasing.{m['name']}": m for m in body["members"][0]["measures"]}

    badge = {"id": rent["id"], "code": rent["code"], "name": "合同租金", "status": "certified"}
    for outline in (False, True):
        got = measures(outline)
        assert got["leasing.rent"]["metric"] == badge, outline
        assert "metric" not in got["leasing.tenants"], outline

    a = _team(env, "空间A", "alice")
    with env.factory.begin() as s:
        s.info["tenant_id"] = env.tenant
        s.get(Metric, rent["id"]).space_id = a
    assert "metric" not in measures()["leasing.rent"]


def _team(env: Env, name: str, owner: str, members: tuple[str, ...] = ()) -> str:
    sid = str(uuid4())
    with env.factory.begin() as s:
        s.execute(
            text(
                "INSERT INTO workspace (id, tenant_id, name, kind, owner_id) "
                "VALUES (:id, :t, :name, 'team', :owner)"
            ),
            {"id": sid, "t": env.tenant, "name": name, "owner": env.uid(owner)},
        )
        for user in members:
            s.execute(
                text(
                    "INSERT INTO workspace_member (space_id, user_id, actions) "
                    "VALUES (:s, :u, '[]'::jsonb)"
                ),
                {"s": sid, "u": env.uid(user)},
            )
    return sid


def _domains(env: Env, nodes: list[dict[str, Any]], space: str | None, user: str = "admin") -> Any:
    return env.client.put(
        "/api/v1/metric-domains",
        params={"space_id": space} if space else None,
        json={"domains": nodes},
        headers=env.token(user, "admin" if user == "admin" else "viewer"),
    )


def test_space_metrics_are_invisible_outside_the_space(
    env: Env, monkeypatch: pytest.MonkeyPatch
) -> None:

    from modules.governance import ai_agent

    monkeypatch.setattr(ai_agent, "require_tenant_enabled", lambda *a: None)
    a = _team(env, "空间A", "alice")
    b = _team(env, "空间B", "bob")
    in_a = env.register(env.publish(NATIVE, space_id=a), "leases.rent", "A的成交额")
    env.register(env.publish(NATIVE, space_id=b), "leases.rent", "B的成交额")
    plat_model = env.publish(NATIVE)
    plat = env.register(plat_model, "leases.tenants", "平台成交额")
    assert env.status(in_a["id"], "certified").status_code == 200
    assert _feature(env, in_a["id"], True).status_code == 200

    names = lambda rows: {m["name"] for m in rows}  # noqa: E731
    assert names(_list(env, "bob", "viewer")) == {"B的成交额", "平台成交额"}
    assert names(_list(env, "bob", "viewer", space_id=b)) == {"B的成交额", "平台成交额"}
    assert names(_list(env, "bob", "viewer", q="成交额")) == {"B的成交额", "平台成交额"}
    assert _list(env, "bob", "viewer", featured="true") == []
    assert names(_list(env, "alice", "viewer", featured="true")) == {"A的成交额"}
    assert names(_list(env, "alice", "viewer", space_id=a)) == {"A的成交额", "平台成交额"}

    assert names(_list(env, space_id=b)) == {"B的成交额", "平台成交额"}
    outside = env.client.get("/api/v1/metrics", params={"space_id": a}, headers=env.token("bob"))
    assert outside.status_code == 404
    for suffix in ("", "/usage", "/revisions", "/definition"):
        r = env.client.get(f"/api/v1/metrics/{in_a['id']}{suffix}", headers=env.token("bob"))
        assert r.status_code == 404, (suffix, r.text)
    assert env.get(plat["id"], "bob", "viewer")["space_id"] is None

    pending = env.client.get(
        "/api/v1/metrics/unregistered", params={"space_id": b}, headers=env.token("admin", "admin")
    ).json()
    assert {m["model_id"] for m in pending} <= {plat_model} | {
        m["model_id"] for m in _list(env, space_id=b)
    }
    assert a not in {m.get("space_id") for m in pending}
    assert not any(m["model_id"] == in_a["model_id"] for m in pending)

    with env.factory.begin() as s:
        s.info["tenant_id"] = env.tenant
        s.get(Metric, plat["id"]).space_id = a
    assert names(_list(env, "bob", "viewer")) == {"B的成交额"}
    assert _search(env, "bob", query="平台成交额")["items"] == []
    assert [m["name"] for m in _search(env, "alice", query="平台成交额")["items"]] == ["平台成交额"]


def test_space_domains_and_certifiers(env: Env) -> None:

    a = _team(env, "空间A", "alice", members=("bob",))
    b = _team(env, "空间B", "bob")
    platform = _domains(env, [{"name": "财务", "certifiers": [env.uid("bob")]}], None)
    assert platform.status_code == 200, platform.text
    plat_domain = platform.json()[0]["id"]
    assert _domains(env, [], None, "alice").status_code == 403

    saved = _domains(
        env, [{"name": "运营", "certifiers": [env.uid("bob")]}, {"name": "财务A"}], a, "alice"
    )
    assert saved.status_code == 200, saved.text
    domain_a = next(d for d in saved.json() if d["name"] == "运营")["id"]
    finance_a = next(d for d in saved.json() if d["name"] == "财务A")["id"]

    assert any(d["id"] == plat_domain for d in saved.json())
    outsider = _domains(env, [{"name": "运营", "certifiers": [env.uid("admin")]}], a, "alice")
    assert outsider.status_code == 400 and "不是这个空间的成员" in outsider.text

    assert _domains(env, [], a, "bob").status_code == 403
    domain_b = _domains(env, [{"name": "B运营", "certifiers": [env.uid("bob")]}], b, "bob")
    domain_b = next(d for d in domain_b.json() if d["space_id"] == b)["id"]

    assert _domains(env, [], b, "alice").status_code == 404
    listed = env.client.get(
        "/api/v1/metric-domains", params={"space_id": a}, headers=env.token("alice")
    ).json()
    assert {d["id"] for d in listed} == {plat_domain, domain_a, finance_a}

    model_a = env.publish(NATIVE, space_id=a)
    plat_model = env.publish(NATIVE)
    for domain in (plat_domain, domain_b):
        r = env.client.post(
            "/api/v1/metrics",
            json={
                "items": [
                    {
                        "model_id": model_a,
                        "member_lineage": "leases.rent",
                        "name": "租金",
                        "domain_id": domain,
                    }
                ]
            },
            headers=env.token("admin", "admin"),
        )
        assert r.status_code == 400, r.text
    r = env.client.post(
        "/api/v1/metrics",
        json={
            "items": [
                {
                    "model_id": plat_model,
                    "member_lineage": "leases.rent",
                    "name": "x",
                    "domain_id": domain_a,
                }
            ]
        },
        headers=env.token("admin", "admin"),
    )
    assert r.status_code == 400 and "平台级指标只能挂平台级主题" in r.text
    rent = env.register(model_a, "leases.rent", "租金", domain_id=domain_a)
    assert _patch(env, rent["id"], domain_id=plat_domain).status_code == 400

    tenants = env.register(model_a, "leases.tenants", "租户数", domain_id=finance_a)
    assert env.status(tenants["id"], "certified", "bob", "viewer").status_code == 403
    assert env.status(rent["id"], "certified", "bob", "viewer").status_code == 200

    people = env.client.get(
        "/api/v1/metrics/people", params={"q": "管理员", "space_id": a}, headers=env.token("alice")
    ).json()
    assert people == []
    people = env.client.get(
        "/api/v1/metrics/people", params={"q": "林", "space_id": a}, headers=env.token("alice")
    ).json()
    assert [p["user_id"] for p in people] == [env.uid("bob")]


def _as(env: Env, user: str, method: str, path: str, body: dict[str, Any]) -> Any:
    return env.client.request(
        method, f"/api/v1/metrics/{path}", json=body, headers=env.token(user, "viewer")
    )


def _leave(env: Env, space: str, user: str) -> None:
    with env.factory.begin() as s:
        s.execute(
            text("DELETE FROM workspace_member WHERE space_id = :s AND user_id = :u"),
            {"s": space, "u": env.uid(user)},
        )


def test_space_managers_certify_metrics_without_a_domain(env: Env) -> None:

    a = _team(env, "空间A", "alice", members=("bob",))
    in_a = env.register(env.publish(NATIVE, space_id=a), "leases.rent", "A的成交额")
    plat = env.register(env.publish(NATIVE), "leases.tenants", "平台成交额")
    assert env.status(in_a["id"], "certified", "bob", "viewer").status_code == 403
    assert env.get(in_a["id"], "alice", "viewer")["can_certify"] is True
    assert env.status(in_a["id"], "certified", "alice", "viewer").status_code == 200
    assert _feature(env, in_a["id"], True, "alice", "viewer").status_code == 200
    denied = env.status(plat["id"], "certified", "alice", "viewer")
    assert denied.status_code == 403 and "租户管理员" in denied.text


def _boss(env: Env, user: str, boss: str) -> None:

    from modules.governance import org_chart

    with env.factory.begin() as s:
        s.info["tenant_id"] = env.tenant
        org_chart.set_manual(s, s.get(AppUser, env.uid(user)), env.uid(boss))


def test_owner_hands_over_up_the_org_chart(env: Env) -> None:

    a = _team(env, "空间A", "alice", members=("bob", "carol", "dave", "frank"))
    top = _domains(env, [{"name": "运营", "certifiers": [env.uid("frank")]}], a, "alice")
    leaf = next(d for d in top.json() if d["space_id"] == a)["id"]
    model = env.publish(NATIVE, space_id=a)

    bad = env.client.post(
        "/api/v1/metrics",
        json={
            "items": [
                {
                    "model_id": model,
                    "member_lineage": "leases.rent",
                    "name": "成交额",
                    "owner_id": env.uid("erin"),
                }
            ]
        },
        headers=env.token("admin", "admin"),
    )
    assert bad.status_code == 400 and "不是这个空间的成员" in bad.text
    m = env.register(model, "leases.rent", "成交额", domain_id=leaf, owner_id=env.uid("bob"))
    assert env.status(m["id"], "certified").status_code == 200

    _boss(env, "bob", "dave")
    _boss(env, "dave", "carol")
    view = env.get(m["id"], "bob", "viewer")
    assert view["owner_left"] is False and view["effective_owner_ids"] == [env.uid("bob")]

    _leave(env, a, "bob")
    view = env.get(m["id"], "dave", "viewer")
    assert view["owner_id"] == env.uid("bob")
    assert view["owner_left"] is True and view["acting_level"] == "manager"
    assert view["acting_depth"] == 1
    assert view["effective_owner_ids"] == [env.uid("dave")] and view["can_handover"] is True

    assert env.get(m["id"], "frank", "viewer")["can_handover"] is False
    assert env.get(m["id"], "frank", "viewer")["effective_owner_ids"] == [env.uid("dave")]

    assert env.get(m["id"], "carol", "viewer")["can_handover"] is True

    _leave(env, a, "dave")
    view = env.get(m["id"], "carol", "viewer")
    assert view["acting_level"] == "manager" and view["acting_depth"] == 2
    assert view["effective_owner_ids"] == [env.uid("carol")]

    with env.factory.begin() as s:
        s.execute(
            text("UPDATE app_user SET manager_id = :b WHERE id = :c"),
            {"b": env.uid("bob"), "c": env.uid("carol")},
        )
    _leave(env, a, "carol")
    view = env.get(m["id"], "alice", "viewer")
    assert view["acting_level"] == "space" and view["acting_depth"] is None
    assert view["effective_owner_ids"] == [env.uid("alice")]

    edited = _as(env, "alice", "PATCH", m["id"], {"description": "代管时改的"})
    assert edited.status_code == 200, edited.text
    assert env.get(m["id"])["owner_id"] == env.uid("bob")

    assert (
        _as(env, "frank", "POST", f"{m['id']}/owner", {"owner_id": env.uid("frank")}).status_code
        == 403
    )
    outside = _as(env, "alice", "POST", f"{m['id']}/owner", {"owner_id": env.uid("bob")})
    assert outside.status_code == 400 and "空间的成员" in outside.text
    done = _as(env, "alice", "POST", f"{m['id']}/owner", {"owner_id": env.uid("frank")})
    assert done.status_code == 200, done.text
    assert done.json()["owner_id"] == env.uid("frank") and done.json()["owner_left"] is False
    revs = env.client.get(f"/api/v1/metrics/{m['id']}/revisions", headers=env.token("admin")).json()
    assert any("交接负责人" in (r.get("reason") or "") for r in revs)

    assert _as(env, "alice", "PATCH", m["id"], {"description": "再改"}).status_code == 403
