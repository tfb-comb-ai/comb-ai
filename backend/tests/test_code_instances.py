from __future__ import annotations

import hashlib
import uuid

from modules.codebase import instances
from modules.codebase.codecs import Context, Resource, discover, report_id


def test_default_production_keeps_the_code_others_get_a_suffix() -> None:
    assert instances.instance_id("default", "production", "sales") == "sales"
    digest = hashlib.sha256(b"t1\x00production").hexdigest()[:8]
    assert instances.instance_id("t1", "production", "sales") == f"sales__{digest}"
    test = instances.instance_id("default", "test", "sales")
    assert test.startswith("sales__") and test != instances.instance_id("t1", "test", "sales")


def test_report_ids_only_change_outside_production() -> None:
    namespace = uuid.UUID("6f1c2a52-9a3b-5b7e-8d0f-0c6a6f1a2b3c")
    space = "11111111-2222-3333-4444-555555555555"

    assert report_id(space, "chart", "monthly") == str(
        uuid.uuid5(namespace, f"{space}:chart:monthly")
    )
    assert report_id(space, "chart", "monthly", "production") == report_id(
        space, "chart", "monthly"
    )
    assert report_id(space, "chart", "monthly", "test") == str(
        uuid.uuid5(namespace, f"{space}:test:chart:monthly")
    )


def test_codes_cannot_take_the_suffix_shape_or_its_room() -> None:
    _resources, issues = discover(
        [
            "sales__0123abcd/dataset.yaml",
            f"{'t' * 55}/table.yaml",
            f"{'w' * 54}/workflow.yaml",
            f"{'m' * 119}/model.yaml",
            "月度__0123abcd/chart.yaml",
        ]
    )
    messages = {issue.path.partition("/")[0]: issue.message for issue in issues}
    assert "保留" in messages["sales__0123abcd"]
    assert "54" in messages["t" * 55]
    assert "118" in messages["m" * 119]
    assert "w" * 54 not in messages and "月度__0123abcd" not in messages


def _no_other_space(monkeypatch) -> None:  # type: ignore[no-untyped-def]

    monkeypatch.setattr(
        instances,
        "resolve_many",
        lambda _s, _k, tenant, env, _sp, codes: {
            c: instances.instance_id(tenant, env, c) for c in codes
        },
    )


def test_context_maps_repository_codes_to_instances(monkeypatch) -> None:  # type: ignore[no-untyped-def]
    _no_other_space(monkeypatch)
    space = "s1"
    resources = [
        Resource("dataset", "sales", "sales"),
        Resource("table", "orders", "orders"),
        Resource("chart", "monthly", "monthly"),
    ]
    files = {"sales/dataset.yaml": "", "sales/fact.sql": "SELECT 1", "orders/table.yaml": ""}
    table = instances.table(None, "t1", "production", space, resources, files)  # type: ignore[arg-type]
    ctx = Context(space_id=space, instances=table)
    sales = instances.instance_id("t1", "production", "sales")
    assert ctx.instance("dataset", "sales") == sales
    assert ctx.instance("asset", "orders") == instances.instance_id("t1", "production", "orders")
    from modules.data_platform.materialize import internal_asset_id

    assert ctx.instance("asset", internal_asset_id("sales", "fact")) == internal_asset_id(
        sales, "fact"
    )
    assert ctx.instance("chart", "monthly") == report_id(space, "chart", "monthly")

    assert ctx.instance("asset", "shared_table") == "shared_table"
    assert ctx.code_of("dataset", sales) == "sales"
    assert ctx.code_of("asset", "shared_table") == "shared_table"

    plain = Context(space_id=space)
    assert plain.instance("dataset", "sales") == "sales"
    assert plain.instance("chart", "monthly") == report_id(space, "chart", "monthly")


def test_files_in_another_environment_decode_to_its_instances_and_encode_back(monkeypatch) -> None:  # type: ignore[no-untyped-def]  # noqa: E501

    _no_other_space(monkeypatch)
    from contracts.semantic_model import PublishedSemanticModel, PublishedSemanticView
    from modules.codebase.codecs import model as model_codec
    from modules.codebase.codecs import report as report_codec
    from tests.test_code_codecs import MODEL_FILES

    space = "s1"
    resources = [
        Resource("dataset", "sales", "sales"),
        Resource("model", "finance", "finance"),
        Resource("chart", "monthly", "monthly"),
        Resource("dashboard", "overview", "overview"),
    ]
    files = {"sales/dataset.yaml": "", "sales/orders.sql": "SELECT 1"}
    table = instances.table(None, "default", "test", space, resources, files)  # type: ignore[arg-type]
    finance = table[("model", "finance")]
    assert finance.startswith("finance__")

    def published(code: str):
        view = PublishedSemanticView(name="revenue", measures=[], dimensions=[])
        return PublishedSemanticModel(
            id=table[("model", code)],
            name="财务",
            semantic_revision="r" * 64,
            views=["revenue"],
            release_id="rel",
            artifact_id="art",
            members=[view],
        )

    ctx = Context(
        space_id=space, instances=table, published_model=published, chart_codes={"monthly"}
    )
    draft, issues = model_codec.decode(Resource("model", "finance", "finance"), MODEL_FILES, ctx)
    assert draft is not None, issues
    assert draft.id == finance
    assert {b.collection_id for b in draft.bindings.values() if b.collection_id} <= {
        table[("dataset", "sales")]
    }

    plain, _ = model_codec.decode(
        Resource("model", "finance", "finance"), MODEL_FILES, Context(space_id=space)
    )
    assert plain is not None
    assert model_codec.encode(draft, MODEL_FILES, ctx) == model_codec.encode(
        plain, MODEL_FILES, Context(space_id=space)
    )
    assert "asset:ta_orders" in model_codec.encode(draft, MODEL_FILES, ctx)["cubes/raw.yml"]

    chart_files = {
        "chart.yaml": (
            "model: finance\nview: revenue\nconfig:\n  tableName: finance__revenue\n"
            "  metricQuery:\n    exploreName: finance__revenue\n    dimensions:\n"
            "    - finance__revenue_name\n    limit: 500\n  chartConfig:\n    type: table\n"
        )
    }
    _name, document, issues = report_codec.decode(
        Resource("chart", "monthly", "monthly"), chart_files, ctx
    )
    assert document is not None, issues
    assert document.config["tableName"] == f"{finance}__revenue"
    assert document.config["metricQuery"]["dimensions"] == [f"{finance}__revenue_name"]
    assert report_codec.encode("chart", "monthly", "monthly", document, chart_files, ctx) == (
        chart_files
    )

    board_files = {
        "dashboard.yaml": (
            "tiles:\n- type: saved_chart\n  properties:\n    chart: monthly\nsettings: {}\n"
        )
    }
    _name, board, issues = report_codec.decode(
        Resource("dashboard", "overview", "overview"), board_files, ctx
    )
    assert board is not None, issues
    assert board.config["tiles"][0]["properties"]["savedChartUuid"] == report_id(
        space, "chart", "monthly", "test"
    )
    assert report_codec.encode("dashboard", "overview", "overview", board, board_files, ctx) == (
        board_files
    )
