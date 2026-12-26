from __future__ import annotations

from modules.codebase.structmerge import merge


def tile(uuid: str, chart: str, x: int = 0, y: int = 0, w: int = 18, h: int = 6) -> dict:
    return {
        "uuid": uuid,
        "type": "saved_chart",
        "x": x,
        "y": y,
        "w": w,
        "h": h,
        "properties": {"chart": chart},
    }


def board(*tiles: dict) -> dict:
    return {"name": "看板", "tiles": list(tiles), "settings": {"filters": {}}}


def test_only_one_side_changed_takes_that_side() -> None:
    base = {"a": 1, "b": [1, 2]}
    assert merge(base, base, {"a": 2, "b": [1, 2]}) == ({"a": 2, "b": [1, 2]}, [])
    assert merge(base, {"a": 3, "b": [1, 2]}, base) == ({"a": 3, "b": [1, 2]}, [])
    assert merge(base, {"a": 5, "b": [1, 2]}, {"a": 5, "b": [1, 2]}) == ({"a": 5, "b": [1, 2]}, [])


def test_dicts_merge_key_by_key() -> None:
    base = {"name": "图", "config": {"limit": 10, "type": "table"}}
    mine = {"name": "图", "config": {"limit": 20, "type": "table"}}
    latest = {"name": "新名字", "config": {"limit": 10, "type": "bar"}}
    merged, conflicts = merge(base, mine, latest)
    assert conflicts == []
    assert merged == {"name": "新名字", "config": {"limit": 20, "type": "bar"}}


def test_added_and_removed_keys_follow_the_side_that_did_it() -> None:
    base = {"a": 1, "b": 2}
    merged, conflicts = merge(base, {"a": 1, "b": 2, "c": 3}, {"a": 1})
    assert conflicts == [] and merged == {"a": 1, "c": 3}


def test_same_key_different_values_is_one_conflict_at_that_key() -> None:
    base = {"config": {"limit": 10, "type": "table"}}
    merged, conflicts = merge(
        base, {"config": {"limit": 20, "type": "table"}}, {"config": {"limit": 30, "type": "bar"}}
    )
    [conflict] = conflicts
    assert conflict.key == "config/limit" and conflict.label == "config › limit"
    assert (conflict.mine, conflict.latest) == (20, 30)
    assert not conflict.mine_missing and not conflict.latest_missing
    assert merged == {"config": {"limit": 20, "type": "bar"}}


def test_choices_resolve_a_conflict_either_way() -> None:
    base = {"config": {"limit": 10}}
    mine, latest = {"config": {"limit": 20}}, {"config": {"limit": 30}}
    assert merge(base, mine, latest, {"config/limit": "latest"}) == ({"config": {"limit": 30}}, [])
    assert merge(base, mine, latest, {"config/limit": "mine"}) == ({"config": {"limit": 20}}, [])

    _, conflicts = merge(base, mine, latest, {"config/other": "latest"})
    assert [c.key for c in conflicts] == ["config/limit"]


def test_lists_with_ids_merge_per_item() -> None:
    base = board(tile("u1", "收入", x=0), tile("u2", "成本", x=18))
    mine = board(tile("u1", "收入", x=6), tile("u2", "成本", x=18), tile("u3", "我加的"))
    latest = board(tile("u1", "收入", x=0), tile("u2", "成本", x=18, w=12), tile("u4", "别人加的"))
    merged, conflicts = merge(base, mine, latest)
    assert conflicts == []
    tiles = {t["uuid"]: t for t in merged["tiles"]}
    assert tiles["u1"]["x"] == 6 and tiles["u2"]["w"] == 12
    assert [t["uuid"] for t in merged["tiles"]] == [
        "u1",
        "u2",
        "u3",
        "u4",
    ]


def test_same_tile_property_changed_differently_conflicts_only_there() -> None:
    base = board(tile("u1", "收入", x=0, y=0))
    mine = board(tile("u1", "收入", x=6, y=2))
    latest = board(tile("u1", "收入", x=12, y=0))
    merged, conflicts = merge(base, mine, latest)
    [conflict] = conflicts
    assert conflict.key == "tiles/[uuid=u1]/x"
    assert conflict.label == "tiles › 收入 › x"
    assert merged["tiles"][0]["x"] == 6 and merged["tiles"][0]["y"] == 2


def test_delete_vs_modify_of_a_list_item_is_a_conflict() -> None:
    base = board(tile("u1", "收入"), tile("u2", "成本"))
    mine = board(tile("u1", "收入"))
    latest = board(tile("u1", "收入"), tile("u2", "成本", x=9))
    merged, [conflict] = merge(base, mine, latest)
    assert (
        conflict.key == "tiles/[uuid=u2]" and conflict.mine_missing and not conflict.latest_missing
    )
    assert [t["uuid"] for t in merged["tiles"]] == ["u1"]
    kept, none = merge(base, mine, latest, {conflict.key: "latest"})
    assert none == [] and [t["uuid"] for t in kept["tiles"]] == ["u1", "u2"]
    assert kept["tiles"][1]["x"] == 9

    merged, [conflict] = merge(base, latest, mine)
    assert conflict.latest_missing and not conflict.mine_missing


def test_one_side_deleting_an_untouched_item_just_deletes_it() -> None:
    base = board(tile("u1", "收入"), tile("u2", "成本"))
    merged, conflicts = merge(
        base, board(tile("u1", "收入"), tile("u2", "成本")), board(tile("u1", "收入"))
    )
    assert conflicts == [] and [t["uuid"] for t in merged["tiles"]] == ["u1"]


def test_scalar_lists_merge_only_when_changes_are_independent_adds_and_removes() -> None:
    base = {"inputs": ["a", "b", "c"]}
    merged, conflicts = merge(base, {"inputs": ["a", "b", "c", "x"]}, {"inputs": ["a", "c", "y"]})
    assert conflicts == [] and merged == {"inputs": ["a", "c", "x", "y"]}

    _, conflicts = merge(base, {"inputs": ["c", "b", "a"]}, {"inputs": ["a", "c", "b"]})
    assert [c.key for c in conflicts] == ["inputs"]
    _, conflicts = merge({"g": ["a"]}, {"g": ["b"]}, {"g": ["c"]})
    assert [c.key for c in conflicts] == ["g"]


def test_lists_without_ids_are_atomic() -> None:
    base = {"sorts": [{"fieldId": "a"}]}
    _, conflicts = merge(base, {"sorts": [{"fieldId": "b"}]}, {"sorts": [{"fieldId": "c"}]})
    assert [c.key for c in conflicts] == ["sorts"]

    dup = {"t": [{"id": 1, "v": 1}, {"id": 1, "v": 2}]}
    _, conflicts = merge(
        dup,
        {"t": [{"id": 1, "v": 5}, {"id": 1, "v": 2}]},
        {"t": [{"id": 1, "v": 1}, {"id": 1, "v": 9}]},
    )
    assert [c.key for c in conflicts] == ["t"]


def test_type_change_is_a_conflict() -> None:
    _, conflicts = merge({"a": {"x": 1}}, {"a": [1]}, {"a": {"x": 2}})
    assert [c.key for c in conflicts] == ["a"]


def test_keys_are_stable_and_escaped() -> None:
    base = {"a/b": {"c[1]": 1}}
    _, [conflict] = merge(base, {"a/b": {"c[1]": 2}}, {"a/b": {"c[1]": 3}})
    assert conflict.key == "a%2Fb/c%5B1]" and conflict.label == "a/b › c[1]"

    _, again = merge(base, {"a/b": {"c[1]": 2}}, {"a/b": {"c[1]": 3}})
    assert [c.key for c in again] == [conflict.key]


def test_both_added_the_same_key_with_different_values_conflicts() -> None:
    _, [conflict] = merge({}, {"n": 1}, {"n": 2})
    assert conflict.key == "n"
    merged, none = merge({}, {"n": 1}, {"n": 1})
    assert none == [] and merged == {"n": 1}
