from __future__ import annotations

import pytest

from contracts.dataset_collection import (
    DatasetCollectionDraft,
    DatasetTableEntry,
    SqlInput,
    SqlSource,
)
from contracts.prep_steps import RenameColumn
from contracts.semantic_model import PublishedSemanticModel, PublishedSemanticView
from modules.codebase.codecs import CodecError, Context, Resource, discover, report_id
from modules.codebase.codecs import dataset as dataset_codec
from modules.codebase.codecs import model as model_codec
from modules.codebase.codecs import report as report_codec

SPACE = "space-1"


def ctx(**kwargs) -> Context:
    return Context(space_id=SPACE, **kwargs)


DATASET_FILES = {
    "dataset.yaml": "name: 销售数据\ntags:\n- 销售\nlocalizations:\n  en:\n    name: Sales\n",
    "orders.sql": "select o.order_id, o.amount\nfrom raw o\n",
    "orders.yaml": (
        "inputs:\n  o: raw\n"
        "grain:\n- order_id\n"
        "storage: materialized\n"
        "columns:\n"
        "  order_id:\n    label: 订单号\n    type: string\n    nullable: false\n"
        "  amount:\n    type: decimal\n    precision: 18\n    scale: 2\n"
    ),
    "raw.yaml": "source: asset\nasset: ta_orders\n",
    "remote.sql": "select * from dbo.orders\n",
    "remote.yaml": "connection: erp\nschema: dbo\n",
    "fx.yaml": "source: upload\nsheet: Sheet1\n",
    "calendar.yaml": "source: calendar\nstart: '2024-01-01'\nend: '2024-12-31'\nperiod: month\n",
    "joined.sql": "select * from orders join calendar on true\n",
    "joined.yaml": "inputs:\n- orders\n- calendar\n",
}


def test_dataset_files_decode_into_the_existing_contract() -> None:
    draft, issues = dataset_codec.decode(
        Resource("dataset", "sales", "sales"), DATASET_FILES, ctx()
    )
    assert draft is not None, issues
    assert [i.message for i in issues] == ["表 fx 还没有上传文件，请先上传文件"]
    tables = {t.id: t for t in draft.tables}
    assert draft.name == "销售数据" and draft.space_id == SPACE
    orders = tables["orders"]
    assert isinstance(orders.source, SqlSource)
    assert [(i.alias, i.table_id) for i in orders.source.inputs] == [("o", "raw")]
    assert orders.grain == ["order_id"] and orders.storage_mode == "materialized"
    assert orders.columns[1].precision == 18
    remote = tables["remote"].source
    assert remote.query_context.connection_id == "erp" and remote.query_context.schema_name == "dbo"
    assert tables["fx"].availability == "unavailable"
    assert tables["calendar"].source.grain == "month"
    assert tables["raw"].source.table_asset_id == "ta_orders"
    assert [i.alias for i in tables["joined"].source.inputs] == ["orders", "calendar"]


def test_dataset_round_trip_is_stable_both_ways() -> None:
    resource = Resource("dataset", "sales", "sales")
    draft, _ = dataset_codec.decode(resource, DATASET_FILES, ctx(upload=lambda d, t: "up-1"))
    written = dataset_codec.encode(draft, DATASET_FILES, ctx())
    again, issues = dataset_codec.decode(
        resource,
        {k: v for k, v in written.items() if v is not None},
        ctx(upload=lambda d, t: "up-1"),
    )
    assert again == draft, issues

    assert dataset_codec.encode(again, written, ctx()) == written

    reordered = draft.model_copy(update={"tables": list(reversed(draft.tables))})
    files = dataset_codec.encode(reordered, written, ctx())
    back, _ = dataset_codec.decode(
        resource, {k: v for k, v in files.items() if v}, ctx(upload=lambda d, t: "up-1")
    )
    assert [t.id for t in back.tables] == [t.id for t in reordered.tables]


def test_editor_saves_keep_hand_written_comments_and_order() -> None:

    resource = Resource("dataset", "sales", "sales")
    files = DATASET_FILES | {
        "dataset.yaml": "# 给财务看板用\nname: 销售数据  # 显示名\ntags:\n  - 销售   # 主题\n"
        "localizations:\n  en:\n    name: Sales\n",
        "orders.yaml": "# 订单明细，按订单号去重\n" + DATASET_FILES["orders.yaml"],
    }
    draft, _ = dataset_codec.decode(resource, files, ctx(upload=lambda d, t: "up-1"))
    assert dataset_codec.encode(draft, files, ctx())["dataset.yaml"] == files["dataset.yaml"]
    renamed = draft.model_copy(update={"name": "销售数据（新）"})
    written = dataset_codec.encode(renamed, files, ctx())
    assert written["dataset.yaml"] == files["dataset.yaml"].replace(
        "销售数据  #", "销售数据（新） #"
    )
    assert written["orders.yaml"].startswith("# 订单明细，按订单号去重\n")


def test_dataset_encode_deletes_removed_tables_and_rejects_legacy_shapes() -> None:
    draft, _ = dataset_codec.decode(Resource("dataset", "sales", "sales"), DATASET_FILES, ctx())
    smaller = draft.model_copy(
        update={"tables": [t for t in draft.tables if t.id in ("raw", "orders")]}
    )
    out = dataset_codec.encode(smaller, DATASET_FILES, ctx())
    assert out["remote.sql"] is None and out["remote.yaml"] is None and out["fx.yaml"] is None
    with_steps = DatasetTableEntry(
        id="raw2",
        name="raw2",
        source=SqlSource(sql="select 1 as a"),
        prep_steps=[RenameColumn(id="s1", column="a", to="b")],
    )
    with pytest.raises(CodecError, match="图形化准备步骤"):
        dataset_codec.encode(
            DatasetCollectionDraft(id="x", name="x", tables=[with_steps]), {}, ctx()
        )


@pytest.mark.parametrize(
    ("files", "message"),
    [
        ({"a.sql": "select 1", "a.yaml": "source: upload\n"}, "已经有 .sql 文件"),
        ({"a.yaml": "source: magic\n"}, "要写 source"),
        ({"a.sql": "select 1", "a.yaml": "colour: red\n"}, "不认识的字段：colour"),
        ({"a.sql": "select 1", "a.yaml": "inputs: [missing]\n"}, "SQL 引用的表不存在"),
        (
            {"a.sql": "select 1", "a.yaml": "grain: [id]\ncolumns:\n  id: {type: string}\n"},
            "粒度列不能可空",
        ),
        ({"a.py": "print(1)"}, "handle(inputs)"),
        ({"a.sql": "select 1", "a.yaml": "x: [unclosed\n"}, "YAML 语法错误"),
    ],
)
def test_dataset_problems_are_reported_with_the_file(files, message) -> None:
    draft, issues = dataset_codec.decode(
        Resource("dataset", "d", "d"), {"dataset.yaml": "", **files}, ctx()
    )
    assert draft is None
    assert any(message in i.message for i in issues), issues


MODEL_FILES = {
    "model.yaml": "name: 财务模型\ntimezone: Asia/Shanghai\n",
    "cubes/orders.yml": (
        "name: orders\nsql_table: sales.orders\n"
        "dimensions:\n- name: order_id\n  sql: order_id\n  type: string\n  primary_key: true\n"
        "measures:\n- name: amount\n  sql: amount\n  type: sum\n"
    ),
    "cubes/raw.yml": "name: raw\nsql_table: asset:ta_orders\nmeasures:\n- name: n\n  type: count\n",
    "views/revenue.yml": "name: revenue\ncubes:\n- join_path: orders\n  includes: '*'\n",
    "locales.yaml": "views:\n  revenue:\n    en:\n      title: Revenue\n",
    "layout.json": '{\n  "collections": ["sales"],\n  "layout": {"orders": {"x": 10, "y": 20, "role": ""}}\n}\n',
}


def test_model_files_decode_with_bindings_taken_out_of_native() -> None:
    model, issues = model_codec.decode(
        Resource("model", "finance", "finance"), MODEL_FILES, ctx(revision=lambda d: 7)
    )
    assert model is not None, issues
    cubes = {c["name"]: c for c in model.native["cubes"]}
    assert "sql_table" not in cubes["orders"]
    binding = model.bindings["orders"]
    assert (binding.collection_id, binding.table_id, binding.definition_revision) == (
        "sales",
        "orders",
        7,
    )
    assert model.bindings["raw"].dataset_id == "ta_orders"
    assert (
        model.timezone == "Asia/Shanghai"
        and model.view_localizations["revenue"]["en"].title == "Revenue"
    )
    assert model.layout["orders"].x == 10 and model.collections == ["sales"]
    written = model_codec.encode(model, MODEL_FILES, ctx())
    again, _ = model_codec.decode(
        Resource("model", "finance", "finance"),
        {k: v for k, v in written.items() if v},
        ctx(revision=lambda d: 7),
    )
    assert again == model
    assert model_codec.encode(again, written, ctx()) == written


def test_model_layout_keeps_dragged_table_size_and_old_files_unchanged() -> None:

    model, _ = model_codec.decode(
        Resource("model", "finance", "finance"), MODEL_FILES, ctx(revision=lambda d: 7)
    )
    assert model is not None
    unchanged = model_codec.encode(model, MODEL_FILES, ctx())["layout.json"]
    assert "width" not in unchanged and "height" not in unchanged
    sized = model.model_copy(
        update={
            "layout": {
                "orders": model.layout["orders"].model_copy(update={"width": 320, "height": 280})
            }
        }
    )
    written = model_codec.encode(sized, MODEL_FILES, ctx())
    again, _ = model_codec.decode(
        Resource("model", "finance", "finance"),
        {k: v for k, v in written.items() if v},
        ctx(revision=lambda d: 7),
    )
    assert again is not None
    assert (again.layout["orders"].width, again.layout["orders"].height) == (320, 280)


@pytest.mark.parametrize(
    ("name", "text", "message"),
    [
        ("cubes/x.yml", "name: y\nsql_table: a.b\n", "和文件名 x 不一致"),
        ("cubes/x.yml", "name: x\nsql: select 1\n", "cube 不能写 sql"),
        ("cubes/x.yml", "name: x\nsql_table: nodot\n", "数据集编码.表编码"),
    ],
)
def test_model_problems(name, text, message) -> None:
    model, issues = model_codec.decode(
        Resource("model", "m", "m"), {"model.yaml": "", name: text}, ctx()
    )
    assert model is None and any(message in i.message for i in issues), issues


def test_unbound_cube_is_only_a_warning() -> None:
    model, issues = model_codec.decode(
        Resource("model", "m", "m"), {"model.yaml": "", "cubes/x.yml": "name: x\n"}, ctx()
    )
    assert model is not None and [i.severity for i in issues] == ["warning"]


def published(code: str) -> PublishedSemanticModel | None:
    if code != "finance":
        return None
    view = PublishedSemanticView(name="revenue", measures=[], dimensions=[])
    return PublishedSemanticModel(
        id="finance",
        name="财务模型",
        semantic_revision="r" * 64,
        views=["revenue"],
        release_id="rel",
        artifact_id="art",
        members=[view],
    )


def chart_config(limit: int = 500) -> dict:
    return {
        "tableName": "finance__revenue",
        "metricQuery": {"exploreName": "finance__revenue", "limit": limit},
        "chartConfig": {"type": "table"},
    }


def test_reports_round_trip_and_resolve_model_bindings_from_the_deployment() -> None:
    chart_files = {
        "chart.yaml": (
            "name: 月度成交\nlocalizations:\n  en:\n    name: Monthly\nmodel: finance\nview: revenue\n"
            "config:\n  tableName: finance__revenue\n  metricQuery:\n    exploreName: finance__revenue\n"
            "    limit: 500\n  chartConfig:\n    type: table\n"
        )
    }
    resource = Resource("chart", "monthly", "reports/monthly")
    name, document, issues = report_codec.decode(
        resource, chart_files, ctx(published_model=published)
    )
    assert name == "月度成交" and document is not None, issues
    assert document.binding.model.release_id == "rel"
    assert (
        report_codec.encode("chart", name, "monthly", document, chart_files, ctx()) == chart_files
    )

    _, missing, issues = report_codec.decode(resource, chart_files, ctx())
    assert missing is None and issues[0].severity == "warning"

    dashboard_files = {
        "dashboard.yaml": (
            "name: 交易总览\ntiles:\n"
            "- type: saved_chart\n  properties:\n    chart: monthly\n"
            "- type: saved_chart\n  properties:\n    chart_key: k1\n"
            "settings:\n  filters: {}\n  tabs: []\n"
        ),
        "charts/k1.yaml": (
            "model: finance\nview: revenue\nconfig:\n  tableName: finance__revenue\n  metricQuery:\n"
            "    exploreName: finance__revenue\n    limit: 10\n  chartConfig:\n    type: table\n"
        ),
    }
    board = Resource("dashboard", "overview", "overview")
    name, document, issues = report_codec.decode(
        board, dashboard_files, ctx(published_model=published)
    )
    assert document is not None, issues
    tiles = document.config["tiles"]
    assert tiles[0]["properties"]["savedChartUuid"] == report_id(SPACE, "chart", "monthly")
    assert tiles[1]["properties"]["savedChartUuid"] == "~k1"
    written = report_codec.encode(
        "dashboard", name, "overview", document, dashboard_files, ctx(chart_codes={"monthly"})
    )
    assert written == dashboard_files
    with pytest.raises(CodecError, match="不在这个仓库里"):
        report_codec.encode("dashboard", name, "overview", document, dashboard_files, ctx())

    app_files = {"dataapp.yaml": "name: 看板应用\n", "index.html": "<html></html>\n"}
    name, document, _ = report_codec.decode(Resource("dataapp", "app", "app"), app_files, ctx())
    assert document.config["html"] == "<html></html>\n"
    assert report_codec.encode("dataapp", name, "app", document, app_files, ctx()) == app_files


def test_explore_reports_round_trip_with_config_in_its_own_file() -> None:

    from modules.data_platform.materialize import internal_asset_id

    graphic_files = {
        "graphic.yaml": "name: 销售明细\ndataset: sales\ntable: orders\n",
        "config.json": '[\n  {\n    "name": "图 1"\n  }\n]\n',
    }
    resource = Resource("graphic", "明细", "reports/明细")
    name, document, issues = report_codec.decode(resource, graphic_files, ctx())
    assert name == "销售明细" and document is not None, issues
    assert document.binding.dataset_id == internal_asset_id("sales", "orders")
    assert document.config == [{"name": "图 1"}]
    tables = ctx(dataset_tables={("sales", "orders"), ("sales", "refunds")})
    assert report_codec.encode("graphic", name, "明细", document, graphic_files, tables) == (
        graphic_files
    )

    assert report_codec.encode("graphic", name, "明细", document, {}, ctx())["graphic.yaml"] == (
        f"name: 销售明细\ntable: {internal_asset_id('sales', 'orders')}\n"
    )

    perspective_files = {
        "perspective.yaml": "model: finance\nview: revenue\n",
        "config.json": '{\n  "plugin": "Datagrid"\n}\n',
    }
    pivot = Resource("perspective", "pivot", "pivot")
    name, document, issues = report_codec.decode(
        pivot, perspective_files, ctx(published_model=published)
    )
    assert document is not None and document.binding.model.release_id == "rel", issues
    assert report_codec.encode("perspective", name, "pivot", document, {}, ctx()) == (
        perspective_files
    )

    name, document, _ = report_codec.decode(pivot, {"perspective.yaml": "table: ta_x\n"}, ctx())
    assert document is not None and document.config == {}
    _, document, issues = report_codec.decode(pivot, {"perspective.yaml": "name: 空\n"}, ctx())
    assert document is None and issues[0].severity == "error"


@pytest.mark.parametrize(
    ("files", "message"),
    [
        ({"graphic.yaml": "model: finance\nview: revenue\n"}, "只能绑定数据表"),
        ({"graphic.yaml": "dataset: sales\n"}, "还要写 table"),
        ({"graphic.yaml": "table: t\n", "config.json": "{}"}, "JSON 数组"),
        ({"graphic.yaml": "table: t\n", "config.json": "[1,"}, "JSON 语法错误"),
        ({"graphic.yaml": "table: t\ndescription: x\n"}, "不认识的字段：description"),
    ],
)
def test_explore_report_problems(files, message) -> None:
    _, document, issues = report_codec.decode(Resource("graphic", "g", "g"), files, ctx())
    assert document is None and any(message in i.message for i in issues), issues


def test_table_asset_files_round_trip_and_keep_only_structure() -> None:

    from modules.codebase.codecs import table as table_codec

    files = {
        "table.yaml": (
            "name: 原始订单\ntags:\n- 销售\nowner: u1\ntable: ods_orders\n"
            "primary_key:\n- order_id\n"
            "columns:\n  order_id:\n    type: string\n    nullable: false\n"
            "  amount:\n    type: decimal\n    precision: 18\n    scale: 2\n"
            "retention:\n  keep_monthly_months: 6\n"
        )
    }
    resource = Resource("table", "raw_orders", "data/raw_orders")
    spec, issues = table_codec.decode(resource, files, ctx())
    assert spec is not None, issues
    assert (spec.id, spec.table, spec.space_id) == ("raw_orders", "ods_orders", SPACE)
    assert spec.retention.keep_monthly_months == 6 and spec.columns[1].scale == 2
    assert table_codec.encode(spec, files, ctx()) == files
    assert spec.owner_id == "u1"

    legacy = {"table.yaml": files["table.yaml"].replace("owner: u1", "domain: sales\nowner: u1")}
    old, problems = table_codec.decode(resource, legacy, ctx())
    assert old is not None and not problems
    assert table_codec.encode(old, legacy, ctx()) == files
    moved = spec.model_copy(update={"folder_id": "f1", "enabled": False})
    assert table_codec.encode(moved, files, ctx()) == files


def test_table_asset_knowledge_and_value_labels_round_trip() -> None:

    from modules.codebase.codecs import table as table_codec

    text = (
        "name: 门店\nknowledge: 门店主数据，status 0 是已关店\n"
        "value_labels:\n  status:\n    0: 已关店\n    1: 营业\n"
        "columns:\n  status:\n    type: integer\n"
    )
    resource = Resource("table", "shops", "data/shops")
    spec, issues = table_codec.decode(resource, {"table.yaml": text}, ctx())
    assert spec is not None, issues
    assert spec.knowledge == "门店主数据，status 0 是已关店"
    assert spec.value_labels == {"status": {"0": "已关店", "1": "营业"}}
    again, _ = table_codec.decode(resource, table_codec.encode(spec, {}, ctx()), ctx())
    assert again == spec
    plain = spec.model_copy(update={"knowledge": "", "value_labels": {}})
    assert "knowledge" not in plain.model_dump() and "value_labels" not in plain.model_dump()
    assert "knowledge" not in table_codec.encode(plain, {}, ctx())["table.yaml"]
    bad, problems = table_codec.decode(
        resource, {"table.yaml": text.replace("  status:\n    0", "  nope:\n    0")}, ctx()
    )
    assert bad is None and any("value_labels" in i.message for i in problems), problems


@pytest.mark.parametrize(
    ("text", "message"),
    [
        (
            "primary_key:\n- id\ncolumns:\n  id:\n    type: string\n    nullable: true\n",
            "主键列不能可空",
        ),
        ("primary_key:\n- id\ncolumns:\n  id:\n    type: string\nkind: fact\n", "kind"),
    ],
)
def test_table_asset_problems(text, message) -> None:
    from modules.codebase.codecs import table as table_codec

    spec, issues = table_codec.decode(Resource("table", "t", "t"), {"table.yaml": text}, ctx())
    assert spec is None and any(message in i.message for i in issues), issues


def test_a_dataset_table_named_table_is_not_a_table_asset() -> None:
    resources, issues = discover(["sales/dataset.yaml", "sales/table.yaml", "raw/table.yaml"])
    assert issues == []
    assert [(r.kind, r.code) for r in resources] == [("table", "raw"), ("dataset", "sales")]


def test_workflow_files_round_trip_with_code_in_side_files_and_scripts_inlined() -> None:

    from modules.codebase.codecs import script as script_codec
    from modules.codebase.codecs import workflow as workflow_codec

    script_files = {
        "script.yaml": "name: 清洗\ntimeout_seconds: 60\n",
        "main.py": "def handle(rows):\n    return rows\n",
    }
    files = {
        "workflow.yaml": (
            "name: 每日取数\nschedule: 0 2 * * *\nnodes:\n"
            "- id: s\n  kind: start\n  label: 开始\n"
            "- id: t\n  kind: transform\n  label: 汇总\n  config:\n    sql_file: t.sql\n"
            "- id: m\n  kind: template\n  label: 请求体\n  config:\n    template_file: m.jinja\n"
            "- id: p\n  kind: script\n  label: 清洗\n  config:\n    script: clean\n"
            "edges:\n- source: s\n  target: t\n"
        ),
        "t.sql": "select *\nfrom input",
        "m.jinja": '{"a": {{ start.x }}}',
        "layout.json": '{\n  "s": {\n    "x": 1.0,\n    "y": 2.0\n  }\n}\n',
    }
    repo = {f"jobs/clean/{k}": v for k, v in script_files.items()} | {
        f"jobs/daily/{k}": v for k, v in files.items()
    }
    resources, issues = discover(repo)
    assert issues == [] and {(r.kind, r.code) for r in resources} == {
        ("script", "clean"),
        ("workflow", "daily"),
    }
    context = ctx(script=script_codec.lookup(resources, repo))
    definition, issues = workflow_codec.decode(
        Resource("workflow", "daily", "jobs/daily"), files, context
    )
    assert definition is not None, issues
    nodes = {n.id: n for n in definition.spec.nodes}
    assert nodes["t"].config["sql"] == "select *\nfrom input"
    assert nodes["m"].config["template"] == '{"a": {{ start.x }}}'
    assert nodes["p"].config["source"].startswith("def handle")
    assert nodes["p"].config["timeout_seconds"] == 60
    assert nodes["s"].position.x == 1.0 and definition.schedule == "0 2 * * *"
    assert workflow_codec.encode("daily", definition, files, context) == files

    broken = files | {
        "workflow.yaml": files["workflow.yaml"].replace("0 2 * * *", "每天两点"),
        "t.sql": None,
    }
    broken = {k: v for k, v in broken.items() if v is not None}
    _, issues = workflow_codec.decode(Resource("workflow", "daily", "daily"), broken, ctx())
    messages = " ".join(i.message for i in issues)
    assert "cron" in messages and "t.sql 不存在" in messages and "脚本 clean 不在仓库里" in messages
    script, _ = script_codec.decode(Resource("script", "clean", "clean"), script_files, ctx())
    assert script_codec.encode("clean", script, script_files, ctx()) == script_files


def test_python_tables_round_trip_and_are_always_materialized() -> None:

    from contracts.dataset_collection import PythonSource

    files = {
        "dataset.yaml": "",
        "raw.yaml": "source: asset\nasset: ta_orders\n",
        "doubled.py": "def handle(inputs):\n    return inputs['raw']\n",
        "doubled.yaml": "inputs:\n- raw\nstorage: materialized\ntimeout_seconds: 60\n",
    }
    draft, issues = dataset_codec.decode(Resource("dataset", "sales", "sales"), files, ctx())
    assert draft is not None, issues
    table = next(t for t in draft.tables if t.id == "doubled")
    assert isinstance(table.source, PythonSource) and table.storage_mode == "materialized"
    assert table.source.inputs[0].table_id == "raw" and table.source.timeout_seconds == 60
    assert dataset_codec.encode(draft, files, ctx()) == files
    for broken, message in (
        (files | {"doubled.sql": "select 1"}, "只能留一个"),
        (files | {"doubled.yaml": "storage: query_ref\n"}, "materialized"),
        (files | {"doubled.py": "print(1)\n"}, "handle"),
    ):
        _, issues = dataset_codec.decode(Resource("dataset", "sales", "sales"), broken, ctx())
        assert any(message in i.message for i in issues), issues


def test_discover_rejects_nested_resources_duplicates_and_bad_codes() -> None:
    resources, issues = discover(
        [
            "shuzi.yaml",
            "a/sales/dataset.yaml",
            "b/sales/dataset.yaml",
            "a/sales/inner/model.yaml",
            "月度/chart.yaml",
            "坏编码/dataset.yaml",
            "dataset.yaml",
        ]
    )
    assert [(r.kind, r.code, r.directory) for r in resources] == [
        ("dataset", "sales", "a/sales"),
        ("chart", "月度", "月度"),
    ]
    messages = " | ".join(i.message for i in issues)
    assert "重复" in messages and "不能放在另一个资源目录里" in messages
    assert "坏编码" in messages and "仓库根目录" in messages


def test_sql_inputs_with_plain_aliases_are_written_as_a_list() -> None:
    draft = DatasetCollectionDraft(
        id="d",
        name="d",
        tables=[
            DatasetTableEntry(id="a", name="a", source=SqlSource(sql="select 1 as x")),
            DatasetTableEntry(
                id="b",
                name="b",
                source=SqlSource(
                    sql="select * from a",
                    inputs=[
                        SqlInput(alias="a", table_id="a"),
                        SqlInput(alias="t", table_asset_id="ta_x"),
                    ],
                ),
            ),
        ],
    )
    out = dataset_codec.encode(draft, {}, ctx())
    assert out["b.yaml"] == "inputs:\n  a: a\n  t: asset:ta_x\n"
    plain = draft.model_copy(deep=True)
    plain.tables[1].source.inputs[1] = SqlInput(alias="ta_x", table_asset_id="ta_x")
    assert dataset_codec.encode(plain, {}, ctx())["b.yaml"] == "inputs:\n- a\n- asset:ta_x\n"


def test_warehouse_cubes_name_the_connection_and_round_trip() -> None:
    resource = Resource("model", "wh", "wh")
    files = {
        "model.yaml": "name: 直连\n",
        "cubes/fact.yml": (
            "name: fact\nwarehouse:\n  connection: dw\n  schema: sales\n  table: fact\n  primary_key: [id]\n"
            "  columns:\n    id:\n      type: integer\n"
            "dimensions:\n- name: id\n  sql: '{CUBE}.id'\n  type: number\n  primary_key: true\n"
        ),
    }
    mapped = ctx(
        connection=lambda name: {"dw": "conn-1"}.get(name, name),
        connection_name=lambda cid: {"conn-1": "dw"}.get(cid, cid),
        registrations={"reg-1": "conn-1"},
    )
    model, issues = model_codec.decode(resource, files, mapped)
    assert model is not None, issues
    binding = model.bindings["fact"]
    assert (binding.registration_id, binding.schema_name, binding.table) == (
        "reg-1",
        "sales",
        "fact",
    )
    assert "warehouse" not in model.native["cubes"][0]
    written = model_codec.encode(model, files, mapped)
    assert written["cubes/fact.yml"] == files["cubes/fact.yml"]

    _model, issues = model_codec.decode(resource, files, ctx())
    assert any("没有登记连接「dw」" in i.message for i in issues)


def test_warehouse_sql_cubes_keep_their_sql_in_a_sql_file() -> None:

    resource = Resource("model", "wh", "wh")
    yml = (
        "name: fact\nwarehouse:\n  connection: dw\n  primary_key: [id]\n"
        "  columns:\n    id:\n      type: integer\n"
        "dimensions:\n- name: id\n  sql: '{CUBE}.id'\n  type: number\n  primary_key: true\n"
    )
    sql = "SELECT id\nFROM sales.fact\nWHERE dt >= '2026-01-01'\n"
    files = {"model.yaml": "name: 直连\n", "cubes/fact.yml": yml, "cubes/fact.sql": sql}
    mapped = ctx(
        connection=lambda name: {"dw": "conn-1"}.get(name, name),
        connection_name=lambda cid: {"conn-1": "dw"}.get(cid, cid),
        registrations={"reg-1": "conn-1"},
    )
    model, issues = model_codec.decode(resource, files, mapped)
    assert model is not None, issues
    binding = model.bindings["fact"]
    assert (binding.table, binding.sql) == (None, sql.rstrip())
    written = model_codec.encode(model, files, mapped)
    assert (written["cubes/fact.yml"], written["cubes/fact.sql"]) == (yml, sql)

    as_table = model.model_copy(deep=True)
    as_table.bindings["fact"] = binding.model_copy(update={"sql": None, "table": "fact"})
    assert model_codec.encode(as_table, files, mapped)["cubes/fact.sql"] is None

    both = files | {"cubes/fact.yml": yml.replace("  primary_key", "  table: fact\n  primary_key")}
    _model, issues = model_codec.decode(resource, both, mapped)
    assert any("table 和 cubes/fact.sql 只能有一个" in i.message for i in issues)
    local = files | {"cubes/fact.yml": "name: fact\nsql_table: d.t\n"}
    _model, issues = model_codec.decode(resource, local, mapped)
    assert any(".sql 只给数仓直连" in i.message for i in issues)


def test_dataapps_can_be_several_files_and_are_inlined_for_the_sandbox() -> None:

    resource = Resource("dataapp", "kpi", "kpi")
    files = {
        "dataapp.yaml": "name: 指标\n",
        "index.html": (
            '<link rel="stylesheet" href="style.css">'
            '<script src="https://cdn.example/x.js"></script>'
            '<script type="module" src="./js/app.js?v=2"></script>'
        ),
        "style.css": "b{color:red}",
        "js/app.js": "console.log('</script>')",
    }
    name, document, issues = report_codec.decode(resource, files, ctx())
    assert document is not None, issues
    html = document.config["html"]
    assert "<style>b{color:red}</style>" in html
    assert "<script type=\"module\">console.log('<\\/script>')</script>" in html
    assert '<script src="https://cdn.example/x.js"></script>' in html

    written = report_codec.encode(
        "dataapp",
        name,
        "kpi",
        document.model_copy(update={"config": {"html": files["index.html"]}}),
        files,
        ctx(),
    )
    assert "style.css" not in written and "js/app.js" not in written

    replaced = report_codec.encode(
        "dataapp",
        name,
        "kpi",
        document.model_copy(update={"config": {"html": "<p>新</p>"}}),
        files,
        ctx(),
    )
    assert replaced["style.css"] is None and replaced["js/app.js"] is None


def test_amounts_stay_decimal_strings_through_files() -> None:

    from modules.codebase.codecs import dump_yaml, load_yaml

    value = {"customDisplay": {"amount": "123456789012345678.12", "rate": "1234.50"}}
    text = dump_yaml(value)
    assert load_yaml(text, "x.yaml", []) == value

    edited = dump_yaml({"customDisplay": {**value["customDisplay"], "rate": "99.10"}}, text)
    assert load_yaml(edited, "x.yaml", [])["customDisplay"] == {
        "amount": "123456789012345678.12",
        "rate": "99.10",
    }


def test_a_measure_referencing_a_missing_member_is_an_error_on_the_cube_file() -> None:

    cube = (
        "name: orders\nsql_table: sales.orders\n"
        "measures:\n  - name: gross_profit\n    type: sum\n    sql: amount\n"
        "  - name: margin\n    type: number\n    sql: '{gross_proft} / {revenue}'\n"
        "  - name: revenue\n    type: sum\n    sql: amount\n"
    )
    model, issues = model_codec.decode(
        Resource("model", "m", "m"), {"model.yaml": "", "cubes/orders.yaml": cube}, ctx()
    )
    assert model is None
    [issue] = [i for i in issues if i.severity == "error"]
    assert "gross_proft" in issue.message and issue.path.endswith("cubes/orders.yaml")


def test_an_agents_md_inside_a_resource_directory_is_ignored_by_the_codecs() -> None:

    note = {"AGENTS.md": "# 这个模型的口径\n毛利含税"}
    model, issues = model_codec.decode(
        Resource("model", "finance", "finance"), MODEL_FILES | note, ctx(revision=lambda d: 7)
    )
    assert model is not None and not [i for i in issues if "AGENTS" in i.path], issues
    dataset, issues = dataset_codec.decode(
        Resource("dataset", "sales", "sales"), DATASET_FILES | note, ctx()
    )
    assert dataset is not None and not [i for i in issues if "AGENTS" in i.path], issues
    app = {"dataapp.yaml": "name: 指标\n", "index.html": "<p>hi</p>"} | note
    _name, document, issues = report_codec.decode(Resource("dataapp", "kpi", "kpi"), app, ctx())
    assert document is not None and "口径" not in document.config["html"], issues
