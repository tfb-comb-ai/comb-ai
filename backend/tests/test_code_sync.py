# ruff: noqa: F811  pytest


from __future__ import annotations

import pytest
import yaml

from tests.test_code_merging import CHART, FILES, board_text, edit, main_yaml, tile
from tests.test_code_preflight import remove, seed_main
from tests.test_code_publish import my_draft, publish, status_of
from tests.test_code_repository import Env, env  # noqa: F401  pytest

pytestmark = pytest.mark.integration

LIMIT_KEY = "charts/monthly/chart.yaml::config/metricQuery/limit"


def draft(env: Env, user: str) -> str:
    return env.ok("POST", "/draft", user)["id"]


def staleness(env: Env, change: str, user: str = "maint") -> dict:
    return env.ok("GET", f"/changes/{change}/staleness", user)


def sync(env: Env, change: str, user: str = "maint", **body: object) -> dict:
    return env.ok("POST", f"/changes/{change}/sync", user, json=body)


def read_yaml(env: Env, change: str, path: str, user: str = "maint") -> dict:
    return yaml.safe_load(
        env.ok("GET", "/file", user, params={"path": path, "change": change})["content"]
    )


def publish_other(env: Env, path: str, content: str, user: str = "maint2") -> None:
    change = edit(env, user, path, content)
    assert publish(env, change, user)["state"] == "published"


def committed(env: Env, change: str, user: str = "maint") -> None:
    env.ok("POST", f"/changes/{change}/commit", user, json={"message": "保存"})


def test_staleness_lists_resources_changed_on_main_since_the_base(env: Env) -> None:
    seed_main(env, FILES)
    mine = draft(env, "maint")
    publish_other(
        env,
        "board/dashboard.yaml",
        board_text(tile("t1", "monthly", w=12), tile("t2", "monthly", y=6)),
    )
    result = staleness(env, mine)
    [item] = result["stale"]
    assert (item["kind"], item["code"], item["name"], item["status"]) == (
        "dashboard",
        "board",
        "总览",
        "modified",
    )
    assert item["changed_by"] == "maint2" and item["changed_by_name"] and item["changed_at"]
    assert item["also_edited"] is False and result["main"]
    env.write(
        mine,
        "board/dashboard.yaml",
        board_text(tile("t1", "monthly"), tile("t2", "monthly", y=6, h=3)),
        "maint",
    )
    assert staleness(env, mine)["stale"][0]["also_edited"] is True


def test_staleness_is_empty_for_a_draft_made_from_the_latest_main(env: Env) -> None:
    seed_main(env, FILES)
    publish_other(env, "notes.md", "新的\n")
    assert staleness(env, draft(env, "maint"))["stale"] == []


def test_staleness_is_only_for_the_author_or_a_reviewer(env: Env) -> None:
    seed_main(env, FILES)
    mine = draft(env, "writer")
    assert env.call("GET", f"/changes/{mine}/staleness", "writer2").status_code == 403
    assert env.call("GET", f"/changes/{mine}/staleness", "reader").status_code == 403
    assert env.call("GET", f"/changes/{mine}/staleness", "maint").status_code == 200


def test_sync_without_conflicts_brings_main_in_and_keeps_my_work(env: Env) -> None:
    seed_main(env, FILES)
    mine = edit(
        env,
        "maint",
        "board/dashboard.yaml",
        board_text(tile("t1", "monthly", w=12), tile("t2", "monthly", y=6)),
    )
    publish_other(
        env,
        "board/dashboard.yaml",
        board_text(tile("t1", "monthly"), tile("t2", "monthly", y=6, h=3)),
    )
    result = sync(env, mine)
    assert result["state"] == "merged" and result["conflicts"] == []
    assert [(c["kind"], c["code"]) for c in result["brought_in"]] == [("dashboard", "board")]
    assert result["draft"]["changed"] == 1
    tiles = {t["uuid"]: t for t in read_yaml(env, mine, "board/dashboard.yaml")["tiles"]}
    assert tiles["t1"]["w"] == 12 and tiles["t2"]["h"] == 3
    assert env.ok("GET", f"/changes/{mine}", "maint")["pending_files"] == 0
    assert staleness(env, mine)["stale"] == []
    assert publish(env, mine, "maint")["state"] == "published"
    final = {t["uuid"]: t for t in main_yaml(env, "board/dashboard.yaml")["tiles"]}
    assert final["t1"]["w"] == 12 and final["t2"]["h"] == 3


def test_sync_reports_conflicts_without_touching_the_draft(env: Env) -> None:
    seed_main(env, FILES)
    mine = edit(env, "maint", "charts/monthly/chart.yaml", CHART.replace("limit: 10", "limit: 20"))
    committed(env, mine)
    publish_other(env, "charts/monthly/chart.yaml", CHART.replace("limit: 10", "limit: 30"))
    head = env.ok("GET", "/draft", "maint")["head"]
    result = sync(env, mine)
    assert result["state"] == "conflicts" and result["brought_in"] == []
    [item] = result["conflicts"]
    assert item["key"] == LIMIT_KEY and item["type"] == "value"
    assert item["label"] == "config › metricQuery › limit"
    assert (item["kind"], item["code"], item["name"]) == ("chart", "monthly", "月度")
    assert (item["mine"], item["latest"]) == ("20", "30")
    assert result["main"] and env.ok("GET", "/draft", "maint")["head"] == head
    assert read_yaml(env, mine, "charts/monthly/chart.yaml")["config"]["metricQuery"]["limit"] == 20


def conflicting_pair(env: Env) -> str:

    seed_main(env, FILES)
    mine = edit(env, "maint", "charts/monthly/chart.yaml", CHART.replace("limit: 10", "limit: 20"))
    publish_other(env, "charts/monthly/chart.yaml", CHART.replace("limit: 10", "limit: 30"))
    return mine


def limit_of(env: Env, change: str) -> int:
    return read_yaml(env, change, "charts/monthly/chart.yaml")["config"]["metricQuery"]["limit"]


def test_sync_with_choices_takes_the_latest_value(env: Env) -> None:
    mine = conflicting_pair(env)
    first = sync(env, mine)
    done = sync(env, mine, choices={LIMIT_KEY: "latest"}, main=first["main"])
    assert done["state"] == "merged" and done["conflicts"] == []
    assert limit_of(env, mine) == 30
    result = publish(env, mine, "maint")
    assert result["state"] == "blocked" and result["blockers"][0]["kind"] == "empty"


def test_sync_with_choices_keeps_my_value(env: Env) -> None:
    mine = conflicting_pair(env)
    done = sync(env, mine, choices={LIMIT_KEY: "mine"})
    assert done["state"] == "merged" and limit_of(env, mine) == 20
    assert publish(env, mine, "maint")["state"] == "published"
    assert main_yaml(env, "charts/monthly/chart.yaml")["config"]["metricQuery"]["limit"] == 20


def test_sync_ignores_choices_when_main_moved_since(env: Env) -> None:
    seed_main(env, FILES)
    mine = edit(env, "maint", "charts/monthly/chart.yaml", CHART.replace("limit: 10", "limit: 20"))
    publish_other(env, "charts/monthly/chart.yaml", CHART.replace("limit: 10", "limit: 30"))
    seen = sync(env, mine)
    publish_other(env, "notes.md", "主线又前进了\n")
    again = sync(env, mine, choices={LIMIT_KEY: "latest"}, main=seen["main"])
    assert again["state"] == "conflicts" and again["main"] != seen["main"]
    assert [c["key"] for c in again["conflicts"]] == [LIMIT_KEY]


def test_sync_delete_vs_modify_asks_for_a_file_level_choice(env: Env) -> None:
    seed_main(env, FILES)
    mine = edit(
        env,
        "maint",
        "board/dashboard.yaml",
        board_text(tile("t1", "monthly", w=12), tile("t2", "monthly", y=6)),
    )
    removal = env.ok("POST", "/draft", "maint2")["id"]
    remove(env, removal, "board/dashboard.yaml", "maint2")
    assert publish(env, removal, "maint2")["state"] == "published"
    result = sync(env, mine)
    [item] = result["conflicts"]
    assert item["type"] == "file_deleted" and item["key"] == "board/dashboard.yaml::"
    assert item["mine"] and item["latest"] is None
    kept = sync(env, mine, choices={item["key"]: "mine"})
    assert kept["state"] == "merged"
    assert read_yaml(env, mine, "board/dashboard.yaml")["tiles"][0]["w"] == 12


def test_sync_delete_vs_modify_can_take_the_deletion(env: Env) -> None:
    seed_main(env, FILES)
    mine = edit(
        env,
        "maint",
        "board/dashboard.yaml",
        board_text(tile("t1", "monthly", w=12), tile("t2", "monthly", y=6)),
    )
    removal = env.ok("POST", "/draft", "maint2")["id"]
    remove(env, removal, "board/dashboard.yaml", "maint2")
    publish(env, removal, "maint2")
    done = sync(env, mine, choices={"board/dashboard.yaml::": "latest"})
    assert done["state"] == "merged"
    assert (
        env.call(
            "GET", "/file", "maint", params={"path": "board/dashboard.yaml", "change": mine}
        ).status_code
        == 404
    )


def test_sync_when_already_up_to_date(env: Env) -> None:
    seed_main(env, FILES)
    publish_other(env, "notes.md", "新的\n")
    mine = draft(env, "maint")
    result = sync(env, mine)
    assert (
        result["state"] == "up_to_date" and result["conflicts"] == [] and result["brought_in"] == []
    )


def test_sync_rejects_unknown_choice_values(env: Env) -> None:
    mine = my_draft(env, "maint")
    response = env.call("POST", f"/changes/{mine}/sync", "maint", json={"choices": {"k": "both"}})
    assert response.status_code == 422


def test_sync_requires_edit_access_and_an_open_draft(env: Env) -> None:
    mine = my_draft(env, "maint")
    assert env.call("POST", f"/changes/{mine}/sync", "reader", json={}).status_code == 403
    assert publish(env, mine, "maint")["state"] == "published"
    assert status_of(env, mine) == "merged"
    assert env.call("POST", f"/changes/{mine}/sync", "maint", json={}).status_code == 409
