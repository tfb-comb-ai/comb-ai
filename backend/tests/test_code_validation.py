from __future__ import annotations

import yaml

from contracts.semantic_model import PublishedSemanticModel
from modules.codebase.codecs import Issue
from modules.codebase.validation import validate
from tests.test_code_repository import Env, env  # noqa: F401  pytest

FINANCE = PublishedSemanticModel.model_validate(
    {
        "id": "finance_instance",
        "name": "财务",
        "semantic_revision": "r",
        "views": ["revenue"],
        "release_id": "rel",
        "artifact_id": "art",
        "members": [
            {
                "name": "revenue",
                "measures": [
                    {"name": "total", "label": "收入", "type": "number"},
                    {"name": "n", "label": "笔数", "type": "number"},
                ],
                "dimensions": [
                    {"name": "region", "label": "地区", "type": "string"},
                    {"name": "day", "label": "日期", "type": "time"},
                ],
            }
        ],
    }
)


def published(code: str) -> PublishedSemanticModel | None:
    return FINANCE if code == "finance" else None


def chart(name: str, query: dict, *, model: str = "finance", view: str = "revenue") -> str:
    return yaml.safe_dump(
        {
            "name": name,
            "model": model,
            "view": view,
            "config": {
                "tableName": f"{model}__{view}",
                "metricQuery": {"exploreName": f"{model}__{view}", "limit": 10} | query,
                "chartConfig": {"type": "table"},
            },
        },
        allow_unicode=True,
    )


GOOD_QUERY = {
    "dimensions": ["revenue_region", "revenue_day_month", "cd1"],
    "metrics": ["revenue_total", "revenue_my_avg"],
    "filters": {
        "dimensions": {
            "id": "g",
            "and": [
                {"id": "r1", "target": {"fieldId": "revenue_region"}, "values": ["华东"]},
                {"id": "g2", "or": [{"id": "r2", "target": {"fieldId": "revenue_day_day"}}]},
            ],
        },
        "metrics": {"id": "m", "and": [{"id": "r3", "target": {"fieldId": "revenue_total"}}]},
    },
    "sorts": [{"fieldId": "calc1", "descending": True}, {"fieldId": "revenue_total"}],
    "customDimensions": [{"id": "cd1", "name": "分组", "table": "revenue"}],
    "additionalMetrics": [
        {
            "name": "my_avg",
            "table": "revenue",
            "baseDimensionName": "region",
            "filters": [{"target": {"fieldRef": "revenue.region"}}],
        }
    ],
    "tableCalculations": [{"name": "calc1", "sql": "1"}],
}

BAD_QUERY = {
    "dimensions": ["revenue_gone"],
    "metrics": ["revenue_missing"],
    "filters": {"dimensions": {"id": "g", "or": [{"id": "r", "target": {"fieldId": "revenue_x"}}]}},
    "sorts": [{"fieldId": "revenue_y"}],
    "additionalMetrics": [
        {
            "name": "bad_avg",
            "label": "坏的平均",
            "table": "revenue",
            "baseDimensionName": "nope",
            "filters": [{"target": {"fieldRef": "revenue.zz"}}],
        }
    ],
}

FILES = {
    "reports/good/chart.yaml": chart("好图", GOOD_QUERY),
    "reports/bad/chart.yaml": chart("坏图", BAD_QUERY),
    "reports/lost/chart.yaml": chart("模型没了", {}, model="gone_model"),
    "reports/noview/chart.yaml": chart("视图没了", {}, view="gone_view"),
    "reports/board/dashboard.yaml": yaml.safe_dump(
        {
            "name": "总览",
            "tiles": [
                {"type": "saved_chart", "properties": {"chart": "good"}},
                {"type": "saved_chart", "properties": {"chart": "bad"}},
                {"type": "saved_chart", "properties": {"chart": "nowhere"}},
                {"type": "saved_chart", "properties": {"chart_key": "k1"}},
                {"type": "markdown", "properties": {"content": "说明"}},
            ],
            "settings": {
                "filters": {
                    "dimensions": [
                        {"target": {"fieldId": "revenue_region", "tableName": "revenue"}},
                        {"target": {"fieldId": "revenue_zzz", "tableName": "revenue"}},
                        {"target": {"fieldId": "x_a", "tableName": "x"}},
                    ],
                    "metrics": [],
                }
            },
        },
        allow_unicode=True,
    ),
    "reports/board/charts/k1.yaml": yaml.safe_dump(
        {
            "model": "finance",
            "view": "revenue",
            "config": {
                "metricQuery": {"exploreName": "finance__revenue", "metrics": ["revenue_q"]}
            },
        }
    ),
    "reports/pv/perspective.yaml": "name: 透视\nmodel: finance\nview: nope\n",
    "reports/gw/graphic.yaml": "name: 明细\ndataset: sales\ntable: gone\n",
    "reports/gw_ok/graphic.yaml": "name: 明细好\ndataset: sales\ntable: orders\n",
    "reports/gw_asset/graphic.yaml": "name: 平台表\ntable: platform_asset\n",
    "sales/dataset.yaml": "name: 销售\n",
    "sales/orders.sql": "select 1 as id\n",
    "fin/model.yaml": "name: 财务\n",
    "fin/cubes/orders.yml": "name: orders\nsql_table: sales.orders\n",
    "fin/cubes/lost.yml": "name: lost\nsql_table: sales.gone\n",
    "fin/cubes/other.yml": "name: other\nsql_table: nods.t\n",
    "fin/cubes/asset.yml": "name: asset\nsql_table: asset:platform_asset\n",
}


def problems(files=FILES, **kwargs):
    return validate(files, published, **kwargs)


def of(code: str, files=FILES):
    return {(p.error_type, p.field or p.table) for p in problems(files) if p.code == code}


def test_good_chart_has_no_problems():

    assert of("good") == set()


def test_bad_chart_reports_every_missing_reference():
    assert of("bad") == {
        ("dimension", "revenue_gone"),
        ("metric", "revenue_missing"),
        ("filter", "revenue_x"),
        ("sorting", "revenue_y"),
        ("custom_metric", "revenue_nope"),
        ("custom_metric", "revenue_zz"),
    }


def test_problem_carries_location_and_message():
    [metric] = [p for p in problems() if p.code == "bad" and p.error_type == "metric"]
    assert (metric.kind, metric.name, metric.location) == ("chart", "坏图", "指标")
    assert "revenue_missing" in metric.message and metric.severity == "error"


def test_missing_model_or_view():
    assert of("lost") == {("model", "gone_model")}
    assert of("noview") == {("model", "gone_view")}


def test_dashboard_checks_tiles_inline_charts_and_filters():
    found = {
        (p.error_type, p.location, p.field or p.table) for p in problems() if p.code == "board"
    }
    assert found == {
        ("chart", "图块", "bad"),
        ("chart", "图块", "nowhere"),
        ("metric", "图块 k1 · 指标", "revenue_q"),
        ("filter", "看板筛选", "revenue_zzz"),
        ("filter", "看板筛选", "x_a"),
    }


def test_explore_reports_check_their_binding():
    assert of("pv") == {("binding", "nope")}
    assert of("gw") == {("binding", "gone")}
    assert of("gw_ok") == set()
    assert of("gw_asset") == set()


def test_model_checks_bound_dataset_tables():
    assert of("fin") == {("binding", "gone"), ("binding", "nods")}


def test_decode_errors_become_definition_problems():
    found = problems(
        decode_issues={
            ("dataset", "sales"): [
                Issue("sales/orders.yaml", "grain 指向未声明的列"),
                Issue("sales/dataset.yaml", "只是提醒", "warning"),
            ]
        }
    )
    [item] = [p for p in found if p.error_type == "definition"]
    assert (item.kind, item.code, item.location) == ("dataset", "sales", "orders.yaml")


def test_results_are_sorted_stably():
    found = problems()
    assert found == sorted(found, key=lambda p: (p.kind, p.code, p.file, p.pointer, p.field or ""))
    assert problems() == found


def test_every_problem_points_at_its_file_and_json_pointer():

    where = {(p.code, p.field or p.table): (p.file, p.pointer) for p in problems()}
    q = "/config/metricQuery"
    assert where[("bad", "revenue_gone")] == ("chart.yaml", f"{q}/dimensions/0")
    assert where[("bad", "revenue_missing")] == ("chart.yaml", f"{q}/metrics/0")
    assert where[("bad", "revenue_x")] == (
        "chart.yaml",
        f"{q}/filters/dimensions/or/0/target/fieldId",
    )
    assert where[("bad", "revenue_y")] == ("chart.yaml", f"{q}/sorts/0/fieldId")
    assert where[("bad", "revenue_nope")] == (
        "chart.yaml",
        f"{q}/additionalMetrics/0/baseDimensionName",
    )
    assert where[("bad", "revenue_zz")] == (
        "chart.yaml",
        f"{q}/additionalMetrics/0/filters/0/target/fieldRef",
    )
    assert where[("lost", "gone_model")] == ("chart.yaml", "/model")
    assert where[("noview", "gone_view")] == ("chart.yaml", "/view")
    assert where[("board", "nowhere")] == ("dashboard.yaml", "/tiles/2/properties/chart")
    assert where[("board", "revenue_q")] == ("charts/k1.yaml", f"{q}/metrics/0")
    assert where[("board", "revenue_zzz")] == (
        "dashboard.yaml",
        "/settings/filters/dimensions/1/target/fieldId",
    )
    assert where[("board", "x_a")] == (
        "dashboard.yaml",
        "/settings/filters/dimensions/2/target/tableName",
    )
    assert where[("pv", "nope")] == ("perspective.yaml", "/view")
    assert where[("gw", "gone")] == ("graphic.yaml", "/table")
    assert where[("fin", "gone")] == ("cubes/lost.yml", "/sql_table")


def test_nested_filter_pointer_walks_and_or_groups():
    query = {
        "filters": {
            "dimensions": {
                "and": [
                    {"target": {"fieldId": "revenue_region"}},
                    {"or": [{"target": {"fieldId": "revenue_bad"}}]},
                ]
            }
        }
    }
    found = validate({"r/c/chart.yaml": chart("嵌套", query)}, published)
    assert [p.pointer for p in found] == [
        "/config/metricQuery/filters/dimensions/and/1/or/0/target/fieldId"
    ]


def test_problem_ids_are_stable_and_distinct():
    first, again = problems(), problems()
    assert [p.problem_id for p in first] == [p.problem_id for p in again]
    assert all(p.problem_id for p in first)
    assert len({p.problem_id for p in first}) == len(first)


def test_duplicate_field_ids_in_a_view_are_reported_on_the_model():

    clash = FINANCE.model_copy(deep=True)
    clash.members[0].dimensions.append(
        clash.members[0].dimensions[0].model_copy(update={"name": "day_month"})
    )
    found = validate(FILES, lambda code: clash if code == "fin" else published(code))
    [dup] = [p for p in found if p.error_type == "duplicate_field"]
    assert (dup.kind, dup.code, dup.field, dup.table) == (
        "model",
        "fin",
        "revenue_day_month",
        "revenue",
    )
    assert "day_month" in dup.message and "month" in dup.message


def test_problems_endpoint_does_not_create_a_repo_and_needs_view_access(env: Env) -> None:  # noqa: F811
    from sqlalchemy import func, select

    from db.code_models import CodeRepo

    created = env.client.post(
        "/api/v1/spaces",
        json={"kind": "team", "name": "还没有代码仓库的空间"},
        headers=env.auth(scopes=("spaces.create",)),
    )
    assert created.status_code == 201, created.text
    space = created.json()["id"]
    response = env.client.get(f"/api/v1/spaces/{space}/code/problems", headers=env.auth())
    assert response.status_code == 200, response.text
    assert response.json()["problems"] == []
    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        count = session.scalar(
            select(func.count()).select_from(CodeRepo).where(CodeRepo.space_id == space)
        )
    assert not count

    assert env.call("GET", "/problems", "reader").status_code == 200
    outsider = env.client.get(
        f"/api/v1/spaces/{env.sid}/code/problems", headers=env.auth(other_tenant=True)
    )
    assert outsider.status_code in (403, 404)


def test_problems_endpoint_never_runs_sql_dry_runs(env: Env, monkeypatch) -> None:  # noqa: F811

    from modules.codebase import dryrun

    def boom(*_args, **_kwargs):
        raise AssertionError("问题清单不该跑 SQL 干跑")

    monkeypatch.setattr(dryrun, "sql_issues", boom)
    assert env.call("GET", "/problems", "reader").status_code == 200


def test_field_problems_carry_their_explore_for_fixing():

    found = {(p.code, p.field or p.table): p.explore for p in problems()}
    assert found[("bad", "revenue_missing")] == "finance__revenue"
    assert found[("board", "revenue_q")] == "finance__revenue"
    assert found[("board", "revenue_zzz")] == "finance__revenue"
    assert found[("board", "x_a")] is None
    assert found[("lost", "gone_model")] is None


def test_problems_survive_a_deployed_commit_that_cannot_be_read(env: Env) -> None:  # noqa: F811

    from sqlalchemy import select

    from db.code_models import CodeEnvironment, CodeRepo
    from modules.codebase import deploy

    assert env.client.get(f"/api/v1/spaces/{env.sid}/code", headers=env.auth()).status_code == 200
    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        repo = session.scalar(select(CodeRepo).where(CodeRepo.space_id == env.sid))
        assert repo is not None
        production = deploy.ensure_environment(session, repo)
        before = production.deployed_commit
        production.deployed_commit = "0" * 40
    try:
        response = env.client.get(f"/api/v1/spaces/{env.sid}/code/problems", headers=env.auth())
        assert response.status_code == 200, response.text
        assert response.json()["problems"] == []
        assert response.json()["checked_commit"] is None
    finally:
        with env.factory.begin() as session:
            session.info["tenant_id"] = env.tenant
            row = session.scalar(
                select(CodeEnvironment).where(
                    CodeEnvironment.repo_id == repo.id, CodeEnvironment.name == "production"
                )
            )
            assert row is not None
            row.deployed_commit = before
