# ruff: noqa: F811  pytest


from __future__ import annotations

from pathlib import Path

import pytest
import yaml

from modules.codebase.merging import Merger
from modules.repository import engine
from modules.repository.store import open_store
from tests.test_code_preflight import seed_main
from tests.test_code_publish import publish
from tests.test_code_repository import Env, env  # noqa: F401  pytest

pytestmark = pytest.mark.integration


def tile(uuid: str, chart: str, **over: object) -> dict:
    return {
        "uuid": uuid,
        "type": "saved_chart",
        "x": 0,
        "y": 0,
        "w": 18,
        "h": 6,
        "tabUuid": None,
        "properties": {"title": "", "hideTitle": False, "chart": chart},
    } | over


def board_text(*tiles: dict) -> str:
    doc = {"name": "总览", "tiles": list(tiles), "settings": {"filters": {}, "tabs": []}}
    return yaml.safe_dump(doc, allow_unicode=True, sort_keys=False)


CHART = (
    "name: 月度\n"
    "model: finance\n"
    "view: revenue\n"
    "config:\n"
    "  tableName: finance__revenue\n"
    "  metricQuery:\n"
    "    exploreName: finance__revenue\n"
    "    limit: 10\n"
    "  chartConfig:\n"
    "    type: table\n"
)
BOARD = board_text(tile("t1", "monthly"), tile("t2", "monthly", y=6))
FILES = {
    "charts/monthly/chart.yaml": CHART,
    "board/dashboard.yaml": BOARD,
    "notes.md": "第一段\n\n中间一段\n\n最后一段\n",
}


def edit(env: Env, user: str, path: str, content: str) -> str:
    change = env.ok("POST", "/draft", user)["id"]
    env.write(change, path, content, user)
    return change


def main_yaml(env: Env, path: str) -> dict:
    return yaml.safe_load(env.main_text(path))


def test_two_people_editing_different_tiles_publish_without_conflict(env: Env) -> None:
    seed_main(env, FILES)
    first = edit(
        env,
        "maint",
        "board/dashboard.yaml",
        board_text(tile("t1", "monthly", w=12), tile("t2", "monthly", y=6)),
    )
    second = edit(
        env,
        "maint2",
        "board/dashboard.yaml",
        board_text(tile("t1", "monthly"), tile("t2", "monthly", y=6, h=3)),
    )
    assert publish(env, first, "maint")["state"] == "published"
    result = publish(env, second, "maint2")
    assert result["state"] == "published", result
    tiles = {t["uuid"]: t for t in main_yaml(env, "board/dashboard.yaml")["tiles"]}
    assert tiles["t1"]["w"] == 12 and tiles["t2"]["h"] == 3


def test_two_people_each_adding_a_tile_both_survive(env: Env) -> None:
    seed_main(env, FILES)
    first = edit(
        env,
        "maint",
        "board/dashboard.yaml",
        board_text(tile("t1", "monthly"), tile("t2", "monthly", y=6), tile("t3", "monthly", y=12)),
    )
    second = edit(
        env,
        "maint2",
        "board/dashboard.yaml",
        board_text(tile("t1", "monthly"), tile("t2", "monthly", y=6), tile("t4", "monthly", y=18)),
    )
    assert publish(env, first, "maint")["state"] == "published"
    assert publish(env, second, "maint2")["state"] == "published"

    assert [t["uuid"] for t in main_yaml(env, "board/dashboard.yaml")["tiles"]] == [
        "t1",
        "t2",
        "t4",
        "t3",
    ]


def test_adjacent_line_edits_in_a_chart_no_longer_conflict(env: Env) -> None:
    seed_main(env, FILES)
    first = edit(env, "maint", "charts/monthly/chart.yaml", CHART.replace("limit: 10", "limit: 20"))
    second = edit(
        env,
        "maint2",
        "charts/monthly/chart.yaml",
        CHART.replace("exploreName: finance__revenue", "exploreName: finance__cost"),
    )
    assert publish(env, first, "maint")["state"] == "published"
    result = publish(env, second, "maint2")
    assert result["state"] == "published", result
    merged = main_yaml(env, "charts/monthly/chart.yaml")["config"]["metricQuery"]
    assert merged["limit"] == 20 and merged["exploreName"] == "finance__cost"


def test_same_property_changed_differently_blocks_and_names_the_file(env: Env) -> None:
    seed_main(env, FILES)
    first = edit(env, "maint", "charts/monthly/chart.yaml", CHART.replace("limit: 10", "limit: 20"))
    second = edit(
        env, "maint2", "charts/monthly/chart.yaml", CHART.replace("limit: 10", "limit: 30")
    )
    assert publish(env, first, "maint")["state"] == "published"
    result = publish(env, second, "maint2")
    assert result["state"] == "blocked"
    assert [(b["kind"], b["paths"]) for b in result["blockers"]] == [
        ("conflict", ["charts/monthly/chart.yaml"])
    ]


def test_text_files_still_merge_by_line(env: Env) -> None:
    seed_main(env, FILES)
    first = edit(env, "maint", "notes.md", FILES["notes.md"].replace("第一段", "第一段（改）"))
    second = edit(
        env, "maint2", "notes.md", FILES["notes.md"].replace("最后一段", "最后一段（改）")
    )
    assert publish(env, first, "maint")["state"] == "published"
    assert publish(env, second, "maint2")["state"] == "published"
    assert env.main_text("notes.md") == "第一段（改）\n\n中间一段\n\n最后一段（改）\n"
    third = edit(
        env, "maint", "notes.md", env.main_text("notes.md").replace("中间一段", "中间（甲）")
    )
    fourth = edit(
        env, "maint2", "notes.md", env.main_text("notes.md").replace("中间一段", "中间（乙）")
    )
    assert publish(env, third, "maint")["state"] == "published"
    assert publish(env, fourth, "maint2")["state"] == "blocked"


def test_merged_yaml_keeps_the_comments_and_order_of_the_draft_side(env: Env) -> None:
    commented = "# 重要：口径见财务说明\n" + CHART
    seed_main(env, {**FILES, "charts/monthly/chart.yaml": commented})
    first = edit(
        env, "maint", "charts/monthly/chart.yaml", commented.replace("limit: 10", "limit: 20")
    )
    second = edit(
        env, "maint2", "charts/monthly/chart.yaml", commented.replace("type: table", "type: bar")
    )
    assert publish(env, first, "maint")["state"] == "published"
    assert publish(env, second, "maint2")["state"] == "published"
    text = env.main_text("charts/monthly/chart.yaml")
    assert text.startswith("# 重要：口径见财务说明\n")
    assert "limit: 20" in text and "type: bar" in text
    assert text.index("tableName") < text.index("limit") < text.index("chartConfig")


def test_dataset_yaml_files_merge_structurally(env: Env) -> None:

    table = "inputs:\n  r: asset:raw\ngrain:\n- id\nstorage: materialized\n"
    seed = {
        "raw/table.yaml": "name: 原始订单\nprimary_key:\n- id\ncolumns:\n  id:\n    type: string\n    nullable: false\n",
        "sales/dataset.yaml": "name: 销售\n",
        "sales/orders.sql": "select * from r\n",
        "sales/orders.yaml": table,
    }
    seed_main(env, seed)
    first = edit(
        env,
        "maint",
        "sales/orders.yaml",
        table.replace("storage: materialized", "storage: query_ref"),
    )
    second = edit(
        env, "maint2", "sales/orders.yaml", table.replace("grain:\n- id", "grain:\n- id\n- day")
    )
    done = env.call("POST", f"/changes/{first}/publish", "maint", admin=True, json={}).json()
    assert done["state"] == "published", done
    kinds = [b["kind"] for b in env.ok("GET", f"/changes/{second}/preflight", "maint2")["blockers"]]
    assert "conflict" not in kinds


def blob(store, text: str | None) -> str | None:
    return None if text is None else engine.put_blob(store, text.encode())


def run(tmp_path: Path, path: str, base: str | None, ours: str | None, theirs: str | None, **kw):
    store = open_store(tmp_path, "t1", "r1")
    b, o, t = (blob(store, x) for x in (base, ours, theirs))
    trees = [{path: sha} for sha in (b, o, t) if sha] + [{"board/dashboard.yaml": "x" * 40}]
    merger = Merger(store, [p for tree in trees for p in tree], **kw)
    return store, merger, merger(path, b, o, t)


def test_merger_leaves_files_outside_structured_resources_to_text_merge(tmp_path: Path) -> None:
    store, merger, result = run(tmp_path, "notes.yaml", "a: 1\n", "a: 2\n", "a: 3\n")
    assert result is not None and result[1] is True
    assert [c.type for c in merger.conflicts] == ["text"]


def test_merger_falls_back_when_the_yaml_is_broken_or_new(tmp_path: Path) -> None:
    path = "board/dashboard.yaml"
    ok = "name: 总览\ntiles: []\n"
    _, merger, _ = run(tmp_path, path, ok, "name: [没写完\n", ok.replace("总览", "概览"))
    assert [c.type for c in merger.conflicts] in ([], ["text"])
    _, merger, result = run(tmp_path, path, None, "name: 甲\n", "name: 乙\n")
    assert result is not None and result[1] is True and merger.conflicts[0].type == "text"


def test_merger_choices_resolve_value_conflicts_and_whole_files(tmp_path: Path) -> None:
    path = "board/dashboard.yaml"
    base, mine, latest = "name: 甲\n", "name: 乙\n", "name: 丙\n"
    store, merger, result = run(tmp_path, path, base, mine, latest, mine_is_ours=True)
    [item] = merger.conflicts
    assert (item.key, item.type, item.mine, item.latest) == (
        f"{path}::name",
        "value",
        '"乙"',
        '"丙"',
    )
    store, merger, result = run(
        tmp_path, path, base, mine, latest, mine_is_ours=True, choices={f"{path}::name": "latest"}
    )
    assert merger.conflicts == [] and result is not None and result[1] is False
    assert engine.get_blob(store, result[0]).decode() == "name: 丙\n"

    store, merger, result = run(tmp_path, path, base, mine, None, mine_is_ours=True)
    assert [c.type for c in merger.conflicts] == ["file_deleted"] and merger.conflicts[
        0
    ].latest is None
    _, merger, result = run(
        tmp_path, path, base, mine, None, mine_is_ours=True, choices={f"{path}::": "latest"}
    )
    assert merger.conflicts == [] and result == (None, False)
