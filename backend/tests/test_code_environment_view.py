from __future__ import annotations

import pytest

from modules.codebase import instances
from modules.codebase.codecs import report_id
from tests.test_code_deploy import (  # noqa: F401  pytest
    chart,
    codes,
    dataset,
    default_env,
    env,
    model,
    request,
    run,
    ship,
)
from tests.test_code_repository import Env

pytestmark = pytest.mark.integration


def _get(env: Env, path: str, user: str = "owner", environment: str | None = None):  # noqa: F811
    headers = env.auth(user) | ({"X-Shuzi-Environment": environment} if environment else {})
    return env.client.get(f"/api/v1{path}", headers=headers)


@pytest.fixture
def staged(env: Env) -> tuple[Env, str]:  # noqa: F811

    sales, finance = codes(env)
    ship(
        env,
        [
            ("dataset", sales, dataset(env), {}),
            ("model", finance, model(env), {}),
            ("chart", "monthly", chart(env), {"name": "月度成交"}),
        ],
    )
    assert run(env, request(env)).status == "succeeded"
    test = env.ok("POST", "/environments", json={"name": "test"})["id"]
    ship(env, [("dataset", sales, dataset(env, "select 5 as id, 'e' as name"), {})])
    deployment = env.ok("POST", "/environments/test/deployments", admin=True, json={})
    assert run(env, deployment["id"]).status == "succeeded"
    return env, test


def test_listings_hide_other_environments(staged: tuple[Env, str]) -> None:
    env, test = staged  # noqa: F811
    sales, finance = codes(env)
    mine = {code: instances.instance_id(env.tenant, "test", code) for code in (sales, finance)}

    def ids(path: str, environment: str | None = None) -> set[str]:
        response = _get(env, path, environment=environment)
        assert response.status_code == 200, response.text
        body = response.json()
        items = body["items"] if isinstance(body, dict) else body
        return {item["draft"]["id"] if "draft" in item else item["id"] for item in items}

    production = ids("/dataset-collections")
    assert sales in production and mine[sales] not in production
    viewing = ids("/dataset-collections", test)
    assert mine[sales] in viewing and sales not in viewing
    models = ids("/semantic-models")
    assert finance in models and mine[finance] not in models
    assert mine[finance] in ids("/semantic-models", test) and finance not in ids(
        "/semantic-models", test
    )
    files = f"/spaces/{env.sid}/files?recursive=true"
    production_report = report_id(env.sid, "chart", "monthly")
    test_report = report_id(env.sid, "chart", "monthly", "test")
    assert production_report in ids(files) and test_report not in ids(files)
    assert test_report in ids(files, test) and production_report not in ids(files, test)


def test_non_production_instances_need_repo_reader(staged: tuple[Env, str]) -> None:
    env, test = staged  # noqa: F811
    _sales, finance = codes(env)
    model_path = f"/semantic-models/{instances.instance_id(env.tenant, 'test', finance)}"
    report_path = f"/spaces/{env.sid}/files/{report_id(env.sid, 'chart', 'monthly', 'test')}"

    assert _get(env, model_path).status_code == 404
    assert _get(env, report_path).status_code == 404

    assert _get(env, model_path, "outsider", test).status_code == 403

    assert _get(env, model_path, "reader", test).status_code == 200
    assert _get(env, report_path, "reader", test).status_code == 200

    assert _get(env, model_path, "reader", "no-such-environment").status_code == 404
    production = env.ok("GET", "/environments")[0]["id"]
    assert _get(env, model_path, "reader", production).status_code == 404
