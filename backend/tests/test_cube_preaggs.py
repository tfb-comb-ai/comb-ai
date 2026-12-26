from __future__ import annotations

import json
import os
import shutil
import subprocess
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from contracts.errors import InvalidRequestError, UpstreamError
from contracts.semantic_model import SemanticModelMetadata
from modules.codebase import preagg_tool
from modules.cube_gateway import cubestore, preaggs, registry
from modules.cube_gateway.cubestore import StoreTable

CUBE_JS = Path(__file__).resolve().parents[2] / "cube" / "cube.js"
MODEL_KEY, BASE = "a" * 64, "b" * 64

MODEL = {
    "cubes": [
        {
            "name": "orders",
            "pre_aggregations": [
                {
                    "name": "by_month",
                    "type": "rollup",
                    "measures": ["total"],
                    "dimensions": ["region", "__shuzi_snapshot_id"],
                    "time_dimension": "created",
                    "granularity": "day",
                    "partition_granularity": "month",
                    "refresh_key": {"every": "1 hour"},
                },
                {"name": "inline", "external": False},
            ],
        },
        {"name": "secret_cost", "pre_aggregations": [{"name": "daily"}]},
        {"name": "regions"},
    ],
    "views": [
        {
            "name": "sales",
            "cubes": [
                {"join_path": "orders", "includes": ["total"]},
                {"join_path": "orders.regions", "includes": ["name"]},
            ],
        },
        {"name": "costs", "public": False, "cubes": [{"join_path": "secret_cost"}]},
    ],
}


def artifact(definition: dict | None = None, model: dict | None = None) -> registry.Artifact:
    return registry.Artifact(
        id="c" * 64,
        semantic_revision="r",
        source_id="s",
        version_id="v",
        definition=definition or {},
        model=model or MODEL,
        model_key=MODEL_KEY,
    )


def t(name: str, created: str, *, ready: bool = True, rows: int | None = 10) -> StoreTable:
    return StoreTable(name, created, ready, True, None, rows)


STORE = [
    t("orders_by_month20261001_aaaa_s1_1a", "2026-11-01T00:00:00Z", rows=5),
    t("orders_by_month20261001_bbbb_s1_1b", "2026-11-02T00:00:00Z", rows=7),
    t("orders_by_month20261101_cccc_s1_1c", "2026-11-02T00:00:01Z", rows=3),
    t("orders_by_month20260901_dddd_s0_19", "2026-10-01T00:00:00Z", rows=100),
    t("orders_by_month_v2_eeee_s1_1d", "2026-11-03T00:00:00Z"),
    t("secret_cost_daily_ffff_s1_1e", "2026-11-04T00:00:00Z", ready=False),
]


def describe(*, reveal: bool, views: list[str] | None = None, model: dict | None = None) -> dict:
    shown = views if views is not None else ["sales"]
    return preaggs.describe("m1", artifact(model=model), shown, reveal=reveal)


def test_latest_table_per_partition_and_only_the_current_structure() -> None:

    by_month = preaggs._status(preaggs.table_base("orders", "by_month"), STORE)
    assert by_month["status"] == "built"
    assert by_month["partitions"] == 2
    assert by_month["rows"] == 7 + 3, "每个分区取最新一版；旧结构的表、别的预聚合的表都不算"
    assert by_month["last_built_at"] == "2026-11-02T00:00:01Z"
    daily = preaggs._status(preaggs.table_base("secret_cost", "daily"), STORE)
    assert daily["status"] == "building"
    assert preaggs._status("orders_by_month", [])["status"] == "not_built"


def test_definitions_are_listed_as_disabled_without_build_state() -> None:
    out = describe(reveal=True)
    by_month = out["pre_aggregations"][0]
    assert by_month["name"] == "orders.by_month" and by_month["cube"] == "orders"
    assert by_month["refresh_every"] == "1 hour" and by_month["partition_granularity"] == "month"
    assert by_month["dimensions"] == ["region"], "平台加的快照成员不给"
    assert by_month["views"] == ["sales"] and out["pre_aggregations"][2]["views"] == []
    assert out["hidden"] == 0
    for item in out["pre_aggregations"]:
        assert item["status"] == "disabled"
        assert not {"last_built_at", "partitions", "rows", "hint"} & set(item)
    assert out["notes"] == [
        "预聚合目前在平台上停用，定义保留但不生效，所有查询直接读源表。查询慢不是因为预聚合没建好。"
    ]


def test_without_code_access_only_view_names_and_hidden_cubes_are_counted() -> None:
    out = describe(reveal=False)
    names = [p["name"] for p in out["pre_aggregations"]]
    assert names == ["sales.by_month", "sales.inline"]
    assert out["hidden"] == 1
    text = json.dumps(out, ensure_ascii=False)
    assert "secret_cost" not in text and '"orders' not in text
    assert all("cube" not in p and "measures" not in p for p in out["pre_aggregations"])


def test_nothing_to_show_says_why() -> None:
    out = describe(reveal=True, views=[], model={"cubes": [{"name": "x"}], "views": []})
    assert out["pre_aggregations"] == [] and out["notes"]
    hidden = describe(reveal=False, views=[])
    assert hidden["pre_aggregations"] == [] and hidden["hidden"] == 3


def test_table_base_follows_cube_alias_rules() -> None:
    assert preaggs.table_base("orders", "byMonth") == "orders_by_month"
    assert preaggs.table_base("Orders", "by_month") == "orders_by_month"


@pytest.mark.skipif(shutil.which("node") is None, reason="需要 node 跑 cube.js")
@pytest.mark.parametrize("definition", [{}, {"base_model": BASE}])
def test_schema_matches_cube_js(definition: dict) -> None:
    context = {"kind": "cube-query", "model": MODEL_KEY, "tenant": "t-1"}
    if definition:
        context["pool"] = BASE
    script = (
        f"const c = require({json.dumps(str(CUBE_JS))});"
        f"process.stdout.write(c.preAggregationsSchema({{securityContext: {json.dumps(context)}}}))"
    )
    env = {"PATH": os.environ.get("PATH", ""), "CUBEJS_API_SECRET": "x" * 32}
    out = subprocess.run(
        ["node", "-e", script], capture_output=True, text=True, env=env, timeout=30, check=True
    )
    assert out.stdout == preaggs.store_schema("t-1", artifact(definition))


def test_cube_store_address_and_schema_guard() -> None:
    assert cubestore.address("mysql://cubestore:3306") == ("cubestore", 3306)
    assert cubestore.address("10.0.0.5") == ("10.0.0.5", 3306)
    with pytest.raises(UpstreamError):
        cubestore.address("http://x:1")
    with pytest.raises(ValueError):
        cubestore.tables("mysql://127.0.0.1:1", "p_x'; DROP TABLE t; --")


def test_unreachable_cube_store_is_an_upstream_error() -> None:
    with pytest.raises(UpstreamError, match="连不上 Cube Store"):
        cubestore.tables("mysql://127.0.0.1:1", "p_" + "0" * 32)


def metadata(space_id: str | None = "sp1") -> SemanticModelMetadata:
    return SemanticModelMetadata(
        id="m1",
        name="销售",
        semantic_revision="r",
        views=["sales"],
        release_id="rel",
        artifact_id="c" * 64,
        snapshot_set_id=None,
        members=[],
        space_id=space_id,
    )


@pytest.fixture
def wired(monkeypatch: pytest.MonkeyPatch) -> SimpleNamespace:
    service = Mock()
    service.native_metadata.return_value = metadata()
    service.settings = SimpleNamespace(cubestore_url="")
    monkeypatch.setattr(registry, "fetch", lambda _s, _id: artifact())
    monkeypatch.setattr(preagg_tool, "require_in_space", lambda *_a: None)
    monkeypatch.setattr(cubestore, "tables", Mock(side_effect=AssertionError("不该读 Cube Store")))
    levels = {"level": "view"}
    monkeypatch.setattr(
        preagg_tool.code, "_peek", lambda _s, _p, _sid: (None, None, levels["level"])
    )
    return SimpleNamespace(service=service, levels=levels)


def call(wired: SimpleNamespace, principal=None, arguments=None, space=None) -> dict:
    return preagg_tool.call(
        object(),
        principal or SimpleNamespace(is_admin=False),
        arguments if arguments is not None else {"model_id": "m1"},
        space,
        service=wired.service,
    )


def test_tool_authorizes_like_metadata_and_reveals_by_code_access(wired) -> None:
    out = call(wired)
    wired.service.native_metadata.assert_called_once()
    assert out["pre_aggregations"][0]["name"] == "orders.by_month"
    wired.levels["level"] = "none"
    out = call(wired)
    assert out["pre_aggregations"][0]["name"] == "sales.by_month" and out["hidden"] == 1


def test_platform_model_reveals_cubes_only_to_admins(wired) -> None:
    wired.service.native_metadata.return_value = metadata(space_id=None)
    assert call(wired)["hidden"] == 1
    assert call(wired, principal=SimpleNamespace(is_admin=True))["hidden"] == 0


@pytest.mark.parametrize("url", ["", "mysql://cs:3306"], ids=["没配", "配了"])
def test_tool_never_reads_cube_store(wired, url: str) -> None:

    wired.service.settings.cubestore_url = url
    assert {p["status"] for p in call(wired)["pre_aggregations"]} == {"disabled"}


def test_tool_refuses_unknown_arguments(wired) -> None:
    with pytest.raises(Exception, match="extra"):
        call(wired, arguments={"model_id": "m1", "build": True})


def test_tool_stays_in_the_conversation_space(wired, monkeypatch: pytest.MonkeyPatch) -> None:
    def refuse(*_a: object) -> None:
        raise InvalidRequestError("模型 m1 不在当前对话的空间里")

    monkeypatch.setattr(preagg_tool, "require_in_space", refuse)
    with pytest.raises(InvalidRequestError):
        call(wired, space="other")
    wired.service.native_metadata.assert_not_called()


@pytest.mark.skipif(not os.environ.get("CUBESTORE_LIVE_URL"), reason="opt-in：真 Cube Store")
def test_live_cube_store_system_tables() -> None:
    schema = os.environ.get("CUBESTORE_LIVE_SCHEMA", "p_" + "0" * 32)
    found = cubestore.tables(os.environ["CUBESTORE_LIVE_URL"], schema)
    assert all(isinstance(x.name, str) for x in found)
    if os.environ.get("CUBESTORE_LIVE_SCHEMA"):
        assert found and all(x.created_at for x in found)
