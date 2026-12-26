from __future__ import annotations

from typing import Any

import pytest

from contracts.code import CodeRowCoverageView
from db.row_policy_models import RowPolicy
from modules.codebase import preview as code_preview
from modules.cube_gateway.client import CubeTransportError
from modules.semantic_models import row_coverage
from modules.semantic_models import service as models
from tests.test_code_deploy import (
    MODEL,
    codes,
    dataset,
    model,
    request,
    run,
    ship,
)
from tests.test_code_deploy import env as deploy_env  # noqa: F401  pytest
from tests.test_code_preview import QueryCube
from tests.test_code_repository import (
    Env,
    default_env,  # noqa: F401
)

pytestmark = pytest.mark.integration

PATH = "/environments/production/row-policies"


class CoverageCube(QueryCube):
    join_failure = False
    queries: list[dict[str, Any]] = []

    def compile_sql(self, query, context, detail: bool = False):  # type: ignore[override]
        CoverageCube.queries.append(query)
        if CoverageCube.join_failure:
            raise CubeTransportError("Cube 返回 HTTP 400：Can't find join path to join 'orders'")
        return "SELECT 1", []


@pytest.fixture
def env(deploy_env: Env, monkeypatch) -> Env:  # noqa: F811
    CoverageCube.join_failure = False
    CoverageCube.queries = []
    monkeypatch.setattr(models, "CubeClient", CoverageCube)

    monkeypatch.setattr(models, "check_row_policy", lambda *_a, **_k: None)
    return deploy_env


def choose(env: Env, choices: dict) -> None:
    revision = env.ok("GET", "/environments")[0]["revision"]
    env.ok("PUT", PATH, json={"row_policies": choices, "expected_revision": revision})


def shipped(env: Env) -> str:
    sales, finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {}), ("model", finance, model(env), {})])
    assert run(env, request(env)).status == "succeeded"
    return finance


def test_unrestricted_and_unset_need_no_cube(env: Env) -> None:
    finance = shipped(env)
    path = f"/changes/stash/preview/models/{finance}/row-coverage"

    body = env.ok("POST", path)
    assert body["model"] == finance
    assert body["views"] == [
        {
            "view": "revenue",
            "status": "unrestricted",
            "policy_name": None,
            "member": None,
            "unreachable_tables": [],
            "message": None,
            "ambiguous": {},
        }
    ]
    choose(env, {})
    assert env.ok("POST", path)["views"][0]["status"] == "unset"
    assert CoverageCube.queries == [], "没有选规则时不用问 Cube"


def test_covered_view_reports_policy_and_member(env: Env) -> None:
    finance = shipped(env)
    with env.factory.begin() as session:
        session.add(
            RowPolicy(
                id="rp_cover",
                tenant_id=env.tenant,
                space_id=env.sid,
                name="按园区",
                dataset_id="perm",
                user_column="u",
                value_column="v",
                created_by="owner",
                updated_by="owner",
            )
        )
    try:
        choose(env, {finance: {"policy_id": "rp_cover", "member": "orders.id"}})
        path = f"/changes/stash/preview/models/{finance}/row-coverage"
        covered = env.ok("POST", path)["views"][0]
        assert covered["status"] == "ok"
        assert covered["policy_name"] == "按园区" and covered["member"] == "orders.id"
        assert CoverageCube.queries, "探针按部署的写法编译：带行权限筛选"
        assert CoverageCube.queries[0]["filters"][0]["member"] == "orders.id"

        CoverageCube.join_failure = True
        broken = env.ok("POST", path)["views"][0]
        assert broken["status"] == "unreachable"
        assert broken["unreachable_tables"] == ["orders"]
        assert "join path" in broken["message"]

        change = env.change("owner")
        by_change = f"/changes/{change}/preview/models/{finance}/row-coverage"
        assert env.ok("POST", by_change, "reader")["views"][0]["status"] == "unreachable"
        assert env.call("POST", by_change, "outsider").status_code == 403
    finally:
        with env.factory.begin() as session:
            session.delete(session.get(RowPolicy, "rp_cover"))


def test_view_parameter_limits_the_check_to_that_view(env: Env) -> None:

    finance = shipped(env)
    path = f"/changes/stash/preview/models/{finance}/row-coverage"
    choose(env, {})
    only = env.ok("POST", f"{path}?view=revenue")
    assert [v["view"] for v in only["views"]] == ["revenue"]
    assert env.ok("POST", f"{path}?view=nope")["views"] == []
    assert env.call("POST", f"{path}?view=bad-name!").status_code == 422


def test_a_model_not_yet_online_is_reported_like_the_preview(env: Env) -> None:

    sales, finance = codes(env)
    change = env.change("owner")
    env.ok(
        "PUT",
        f"/changes/{change}/resources/dataset/{sales}",
        json={"definition": dataset(env), "base": {}},
    )
    env.ok(
        "PUT",
        f"/changes/{change}/resources/model/{finance}",
        json={"definition": model(env) | {"native": MODEL["native"]}, "base": {}},
    )
    choose(env, {finance: {"policy_id": "rp_x", "member": "orders.id"}})
    response = env.call("POST", f"/changes/{change}/preview/models/{finance}/row-coverage")
    preview = env.call("POST", f"/changes/{change}/preview/models/{finance}")
    assert response.status_code == preview.status_code == 400, response.text
    assert response.json()["error"]["message"] == preview.json()["error"]["message"]
    assert "还没部署到生产" in response.text


def view(result: row_coverage.ViewCoverage) -> CodeRowCoverageView:
    return code_preview.coverage_view(result, "orders.id", "按园区")


def test_each_view_gets_its_tables_and_first_error() -> None:

    group = row_coverage.GroupCoverage
    ok = group("fact", "fact", "ok")
    dim_only = group("orphan", "orphan", "unreachable", "Can't find join path to join 'orphan'")
    other = group("region", "region", "unreachable", "Can't find join path to join 'region'")
    boom = group("x", "x", "error", "Cube 返回 HTTP 500：boom")

    covered = view(row_coverage.ViewCoverage("v", (ok,)))
    assert (covered.status, covered.unreachable_tables) == ("ok", [])
    assert (covered.policy_name, covered.member) == ("按园区", "orders.id")

    gaps = view(row_coverage.ViewCoverage("v", (ok, dim_only, other)))
    assert gaps.status == "unreachable"
    assert gaps.unreachable_tables == ["orphan", "region"]
    assert gaps.message == "Can't find join path to join 'orphan'"

    failed = view(row_coverage.ViewCoverage("v", (ok, boom)))
    assert (failed.status, failed.message) == ("error", "Cube 返回 HTTP 500：boom")
    assert failed.unreachable_tables == []

    empty = view(row_coverage.ViewCoverage("v", ()))
    assert empty.status == "nothing_to_check"
    assert empty.unreachable_tables == []
