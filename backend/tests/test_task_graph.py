from __future__ import annotations

import pytest

from contracts.dataset_collection import DatasetCollectionDraft
from contracts.errors import InvalidRequestError
from modules.data_platform.materialize import internal_asset_id
from modules.tasks import graph

SPACE, OTHER = "sp_a", "sp_b"


def table(table_id: str, reads: list[str]) -> dict:
    return {
        "id": table_id,
        "name": table_id,
        "source": {
            "kind": "sql",
            "sql": "select 1 as id",
            "inputs": [{"alias": f"t{i}", "table_asset_id": a} for i, a in enumerate(reads)],
        },
        "storage_mode": "materialized",
        "columns": [{"column": "id", "type": "integer", "nullable": False}],
    }


def out(collection_id: str, table_id: str = "t") -> str:

    return internal_asset_id(collection_id, table_id)


def world(**datasets: tuple[str, dict[str, list[str]]]) -> graph._World:

    w = graph._World()
    for cid, (space, tables) in datasets.items():
        draft = DatasetCollectionDraft.model_validate(
            {"id": cid, "name": cid, "tables": [table(t, r) for t, r in tables.items()]}
        )
        w.datasets[cid] = graph._Dataset(cid, space, draft)
        for t in tables:
            w.producer[out(cid, t)] = cid
    return w


def build(w: graph._World, root: str, *, with_upstream: bool = True, after=(), tables=None):
    planned = graph._build(
        w, [(root, tables)], space_id=SPACE, with_upstream=with_upstream, after=list(after)
    )
    return {n["key"]: n for n in planned["nodes"]}, [n["key"] for n in planned["nodes"]]


def test_上游在前_下游的after指向上游_模型最后等全部数据集() -> None:
    w = world(
        u=(SPACE, {"t": ["raw"]}),
        d=(SPACE, {"t": [out("u")]}),
    )
    nodes, order = build(w, "d")
    assert order == ["dataset:u", "dataset:d", "models"]
    assert nodes["dataset:d"]["after"] == ["dataset:u"]
    assert nodes["models"]["after"] == ["dataset:d", "dataset:u"]
    assert nodes["models"]["detail"]["collections"] == ["u", "d"]


def test_两个下游共享一个上游_上游只有一个节点() -> None:
    w = world(
        u=(SPACE, {"t": []}),
        a=(SPACE, {"t": [out("u")]}),
        b=(SPACE, {"t": [out("u")]}),
        root=(SPACE, {"t": [out("a"), out("b")]}),
    )
    nodes, order = build(w, "root")
    assert order.count("dataset:u") == 1
    assert order.index("dataset:u") < order.index("dataset:a") < order.index("dataset:root")
    assert nodes["dataset:root"]["after"] == ["dataset:a", "dataset:b"]


def test_依赖成环_报出环上的数据集() -> None:
    w = world(
        a=(SPACE, {"t": [out("c")]}),
        b=(SPACE, {"t": [out("a")]}),
        c=(SPACE, {"t": [out("b")]}),
    )
    with pytest.raises(InvalidRequestError) as caught:
        build(w, "c")
    assert "成环" in caught.value.message
    for cid in ("a", "b", "c"):
        assert cid in caught.value.message


def test_别的空间的上游只检查不替它跑() -> None:
    w = world(
        u=(OTHER, {"t": []}),
        d=(SPACE, {"t": [out("u")]}),
    )
    nodes, order = build(w, "d")
    assert order == ["check:u", "dataset:d", "models"]
    assert nodes["check:u"]["kind"] == "check"
    assert nodes["dataset:d"]["after"] == ["check:u"]
    assert nodes["models"]["after"] == ["dataset:d"], "只检查的上游不切模型"


def test_关掉连同上游_本空间的上游也只检查() -> None:
    w = world(u=(SPACE, {"t": []}), d=(SPACE, {"t": [out("u")]}))
    nodes, order = build(w, "d", with_upstream=False)
    assert order == ["check:u", "dataset:d", "models"]


def test_声明在别的计划之后_挂在没有上游的数据集节点上() -> None:
    w = world(u=(SPACE, {"t": []}), d=(SPACE, {"t": [out("u")]}))
    nodes, order = build(w, "d", after=["sch_x"])
    assert nodes["check:schedule:sch_x"]["detail"] == {"schedule": True}
    assert nodes["dataset:u"]["after"] == ["check:schedule:sch_x"]
    assert nodes["dataset:d"]["after"] == ["dataset:u"]
    assert order.index("check:schedule:sch_x") < order.index("dataset:u")


def test_只刷几张表_只按这几张表读的东西找上游() -> None:
    w = world(
        u=(SPACE, {"t": []}),
        v=(SPACE, {"t": []}),
        d=(SPACE, {"a": [out("u")], "b": [out("v")]}),
    )
    nodes, order = build(w, "d", tables=["a"])
    assert "dataset:v" not in nodes
    assert nodes["dataset:d"]["detail"]["tables"] == ["a"]


def test_读自己的表不算上游() -> None:
    w = world(d=(SPACE, {"a": [], "b": [out("d", "a")]}))
    nodes, order = build(w, "d")
    assert order == ["dataset:d", "models"]


def test_定时只能选要生成数据的表_引用表日期表保存时就拒绝() -> None:

    from db.models import DatasetCollection
    from modules.tasks.schedules import _check_dataset

    collection = DatasetCollection(
        environment_id=None,
        draft={
            "tables": [
                {"id": "made", "storage_mode": "materialized"},
                {"id": "ref", "storage_mode": "query_ref"},
            ]
        },
    )
    _check_dataset(collection, ["made"])
    with pytest.raises(InvalidRequestError, match="ref"):
        _check_dataset(collection, ["made", "ref"])


@pytest.mark.parametrize("with_upstream", [True, False])
def test_上游只有只检查的_声明的在之后照样挂上(with_upstream: bool) -> None:

    w = world(u=(OTHER if with_upstream else SPACE, {"t": []}), d=(SPACE, {"t": [out("u")]}))
    nodes, _order = build(w, "d", with_upstream=with_upstream, after=["sch_x"])
    assert nodes["dataset:d"]["after"] == ["check:schedule:sch_x", "check:u"]


def test_在之后只挂在最上游的数据集上_下游经它间接等() -> None:
    w = world(u=(SPACE, {"t": []}), d=(SPACE, {"t": [out("u")]}))
    nodes, _order = build(w, "d", after=["sch_x"])
    assert nodes["dataset:d"]["after"] == ["dataset:u"], "D 经 U 间接等，不重复挂"


def test_负责人没有上游的定时权限_上游只检查并写明原因() -> None:

    w = world(u=(SPACE, {"t": []}), v=(SPACE, {"t": []}), d=(SPACE, {"t": [out("u"), out("v")]}))
    planned = graph._build(
        w,
        [("d", None)],
        space_id=SPACE,
        with_upstream=True,
        after=[],
        may_refresh=lambda cid: cid != "u",
    )
    nodes = {n["key"]: n for n in planned["nodes"]}
    assert nodes["check:u"]["kind"] == "check"
    assert nodes["dataset:v"]["kind"] == "dataset"
    assert planned["unchecked_upstreams"] == ["u"]
    assert any("u" in note and "定时" in note for note in planned["notes"]), planned["notes"]


def _drafts(**datasets: dict[str, list[str]]) -> dict[str, DatasetCollectionDraft]:
    return {
        cid: DatasetCollectionDraft.model_validate(
            {"id": cid, "name": cid, "tables": [table(t, r) for t, r in tables.items()]}
        )
        for cid, tables in datasets.items()
    }


def test_among_只认这一组里的上游_组外产出的照旧读线上() -> None:
    ups = graph.among(_drafts(u={"t": ["raw"]}, d={"t": [out("u"), out("gone")]}, i={"t": ["raw"]}))
    assert ups == {"u": [], "d": ["u"], "i": []}


def test_among_成环报出环() -> None:
    with pytest.raises(InvalidRequestError, match="成环"):
        graph.among(_drafts(u={"t": [out("d")]}, d={"t": [out("u")]}))


def test_untangle_只有环上的退回同时构建_别的照常排先后() -> None:

    ups, cycles = graph.untangle(
        _drafts(
            a={"t": [out("b"), out("u0")]},
            b={"t": [out("a")]},
            u0={"t": ["raw"]},
            u2={"t": ["raw"]},
            d2={"t": [out("u2")]},
            e={"t": [out("a")]},
        )
    )
    assert ups == {"a": ["u0"], "b": [], "u0": [], "u2": [], "d2": ["u2"], "e": ["a"]}
    assert cycles == [["a", "b"]]


def test_followers_只跟真会变的表_经这次也构建的中间数据集一层层传() -> None:

    building = _drafts(w={"w": ["raw"]}, u={"t": [out("w", "w")], "other": ["raw"]})
    others = _drafts(d={"x": [out("u", "t")]}, e={"y": [out("u", "other")]})
    chosen = graph.followers(building, others, {out("w", "w")})
    assert chosen == {"d": {"x"}}
    assert (
        graph.followers(
            _drafts(u={"a": ["raw"], "b": ["raw"]}),
            _drafts(d={"x": [out("u", "b")]}),
            {out("u", "a")},
        )
        == {}
    )


def chained(*tables: dict) -> DatasetCollectionDraft:
    return DatasetCollectionDraft.model_validate({"id": "d", "name": "d", "tables": list(tables)})


def reading(table_id: str, upstream: str, *, generated: bool = True) -> dict:

    item = table(table_id, [])
    item["source"]["inputs"] = [{"alias": "up", "table_id": upstream}]
    if not generated:
        item["storage_mode"] = "query_ref"
    return item


def test_expand_tables_选A_读A的B带上_不相干的C不带() -> None:
    draft = chained(table("a", ["raw"]), reading("b", "a"), table("c", ["raw2"]))
    tables, added = graph.expand_tables(draft, ["a"], set())
    assert tables == ["a", "b"]
    assert added == {"b": "读了这次重算的表「a」"}


def test_expand_tables_穿过引用表_原因写最初那张表() -> None:

    draft = chained(
        table("a", ["raw"]), reading("r", "a", generated=False), reading("b", "r"), table("c", [])
    )
    tables, added = graph.expand_tables(draft, ["a"], set())
    assert tables == ["a", "b"] and added == {"b": "读了这次重算的表「a」"}


def test_expand_tables_读的表资产会被上游刷新或已经换了版本_连同下游() -> None:
    draft = chained(
        table("a", ["raw"]),
        table("sib", ["shared"]),
        reading("down", "sib"),
        table("moved", ["other"]),
        table("c", ["still"]),
    )
    moved = {"moved": "读的表资产已经出了新版本（和上一版构建时读的不同）"}
    tables, added = graph.expand_tables(draft, ["a"], {"shared"}, moved)
    assert tables == ["a", "sib", "down", "moved"]
    assert added == {
        "sib": "读的表资产 shared 这次会被上游刷新",
        "down": "读了这次重算的表「sib」",
        **moved,
    }


def test_只选几张表_多带的表读别的上游_上游也进图() -> None:

    w = world(u=(SPACE, {"t": ["raw"]}))
    down2 = reading("down2", "a")
    down2["source"]["inputs"].append({"alias": "x", "table_asset_id": out("u")})
    draft = chained(table("a", ["raw"]), down2)
    w.datasets["d"] = graph._Dataset("d", SPACE, draft)
    for t in ("a", "down2"):
        w.producer[out("d", t)] = "d"
    nodes, order = build(w, "d", tables=["a"])
    assert order == ["dataset:u", "dataset:d", "models"]
    assert nodes["dataset:d"]["detail"]["tables"] == ["a"]
    assert list(nodes["dataset:d"]["detail"]["added"]) == ["down2"]


def with_flow(w: graph._World, asset: str, space: str = SPACE, blocked: str = "") -> graph._World:
    w.workflows["wf"] = graph._Workflow("wf", space, blocked)
    w.landed[asset] = ["wf"]
    return w


def _flow_plan(w: graph._World, **kw):
    planned = graph._build(w, [("d", None)], space_id=SPACE, with_upstream=True, after=[], **kw)
    return {n["key"]: n for n in planned["nodes"]}, planned["notes"]


def test_工作流落地的表_本空间能跑就是工作流节点_否则只检查() -> None:
    nodes, _ = _flow_plan(with_flow(world(d=(SPACE, {"t": ["landed"]})), "landed"))
    assert nodes["workflow:wf"]["detail"]["assets"] == ["landed"]
    assert nodes["dataset:d"]["after"] == ["workflow:wf"]
    nodes, notes = _flow_plan(
        with_flow(world(d=(SPACE, {"t": ["landed"]})), "landed"), may_run=lambda _w: False
    )
    assert "workflow:wf" not in nodes and nodes["dataset:d"]["after"] == ["check:workflow:wf"]
    assert any("平台管理员" in n for n in notes)
    nodes, _ = _flow_plan(with_flow(world(d=(SPACE, {"t": ["landed"]})), "landed", space=OTHER))
    assert nodes["check:workflow:wf"]["detail"]["reason"].startswith("别的空间")
    nodes, _ = _flow_plan(
        with_flow(world(d=(SPACE, {"t": ["landed"]})), "landed", blocked="工作流已停用")
    )
    assert nodes["check:workflow:wf"]["detail"]["reason"].startswith("工作流已停用")
    nodes, _ = _flow_plan(
        with_flow(world(d=(SPACE, {"t": ["landed"]})), "landed"), fresh={"landed"}
    )
    assert "刚落地" in nodes["check:workflow:wf"]["detail"]["reason"], "触发它的那次落地不再重跑"


def test_上游更新后触发_刚出新版本的上游数据集只检查() -> None:
    w = world(u=(SPACE, {"t": ["raw"]}), d=(SPACE, {"t": [out("u")]}))
    planned = graph._build(
        w, [("d", None)], space_id=SPACE, with_upstream=True, after=[], fresh={out("u")}
    )
    nodes = {n["key"]: n for n in planned["nodes"]}
    assert "dataset:u" not in nodes and "刚出了新版本" in nodes["check:u"]["detail"]["reason"]


def test_watch_盯自己读的不盯自己产出的_不读表资产就是空的() -> None:
    draft = DatasetCollectionDraft.model_validate(
        {
            "id": "d",
            "name": "d",
            "tables": [table("a", ["raw", out("d", "b")]), table("b", ["other"]), table("c", [])],
        }
    )
    assert graph.watch(draft, "d", None) == {"raw", "other"}
    assert graph.watch(draft, "d", ["b"]) == {"other"}
    assert graph.watch(draft, "d", ["c"]) == set()
