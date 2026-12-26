from __future__ import annotations

from contracts.dataset_collection import DatasetCollectionDraft
from modules.data_platform.collection_plan import Base, order, plan_build, source_reads


def _entry(
    table_id: str,
    *,
    sql: str = "",
    inputs: tuple[str, ...] = (),
    mode: str = "materialized",
    label: str = "",
) -> dict:
    source = (
        {
            "kind": "sql",
            "sql": sql or "SELECT 'x' AS id",
            "inputs": [{"alias": f"in_{i}", "table_id": i} for i in inputs],
            "externals": [],
        }
        if sql or inputs
        else {"kind": "table_asset", "table_asset_id": "src"}
    )
    return {
        "id": table_id,
        "name": label or table_id,
        "source": source,
        "storage_mode": mode,
        "columns": [{"column": "id", "type": "string", "nullable": False}],
        "grain": ["id"],
    }


def _draft(*entries: dict) -> DatasetCollectionDraft:
    return DatasetCollectionDraft.model_validate({"id": "c", "name": "c", "tables": list(entries)})


A = _entry("a")
B = _entry("b", sql="SELECT id FROM in_a", inputs=("a",))
C = _entry("c", sql="SELECT 'y' AS id")
REF = _entry("r", mode="query_ref")


def _base(draft: DatasetCollectionDraft, number: int = 1) -> Base:
    return Base(
        number=number,
        definition=draft,
        tables={
            e.id: {"asset_id": f"ta_{e.id}", "version_id": f"v{number}", "rows": 1}
            for e in draft.tables
            if e.storage_mode == "materialized"
        },
    )


def _summary(plans) -> dict[str, str]:
    return {p.table_id: p.origin + ("" if p.data is None else ":data") for p in plans}


def test_顺序是上游在前且不含引用表() -> None:
    assert [e.id for e in order(_draft(B, REF, C, A))] == ["a", "b", "c"]


def test_首次发布全部生成() -> None:
    plans = plan_build(_draft(A, B, C), kind="publish", base=None, requested=None)
    assert _summary(plans) == {"a": "built", "b": "built", "c": "built"}


def test_发布只重算改动的表和它的下游() -> None:
    old = _draft(A, B, C)
    changed_a = _entry("a", sql="SELECT 'z' AS id")
    plans = plan_build(_draft(changed_a, B, C), kind="publish", base=_base(old), requested=None)
    assert _summary(plans) == {"a": "built", "b": "cascade", "c": "reused:data"}
    reused = next(p for p in plans if p.table_id == "c")
    assert reused.from_number == 1 and reused.data["version_id"] == "v1"
    assert next(p for p in plans if p.table_id == "b").cause == "a"


def test_只改显示名不算改定义() -> None:
    old = _draft(A, B, C)
    renamed = {**C, "name": "改了名字", "description": "说明"}
    plans = plan_build(_draft(A, B, renamed), kind="publish", base=_base(old), requested=None)
    assert _summary(plans) == {"a": "reused:data", "b": "reused:data", "c": "reused:data"}


def test_只改列的显示名和说明不算改定义() -> None:
    old = _draft(A, B, C)
    column = {**C["columns"][0], "label": "编号", "description": "说明", "localizations": {}}
    relabeled = {**C, "columns": [column]}
    plans = plan_build(_draft(A, B, relabeled), kind="publish", base=_base(old), requested=None)
    assert _summary(plans)["c"] == "reused:data"

    retyped = {**C, "columns": [{**C["columns"][0], "type": "integer"}]}
    plans = plan_build(_draft(A, B, retyped), kind="publish", base=_base(old), requested=None)
    assert _summary(plans)["c"] == "built"


def test_刷新按勾选_勾了上游下游自动带上() -> None:
    draft = _draft(A, B, C)
    plans = plan_build(draft, kind="refresh", base=_base(draft), requested={"a"})
    assert _summary(plans) == {"a": "built", "b": "cascade", "c": "reused:data"}


def test_刷新只勾下游时上游沿用() -> None:
    draft = _draft(A, B, C)
    plans = plan_build(draft, kind="refresh", base=_base(draft), requested={"b"})
    assert _summary(plans) == {"a": "reused:data", "b": "built", "c": "reused:data"}


def test_重试沿用失败版本里已成功的表() -> None:
    draft = _draft(A, B, C)
    carried = {"a": {"asset_id": "ta_a", "version_id": "v9", "rows": 3}}
    plans = plan_build(draft, kind="publish", base=None, requested=None, carried=carried)
    assert _summary(plans) == {"a": "built:data", "b": "built", "c": "built"}
    assert next(p for p in plans if p.table_id == "a").data["version_id"] == "v9"


def test_重试里上游已重算而下游失败_下游跟着重算而不是沿用旧版() -> None:
    draft = _draft(A, B, C)
    carried = {"a": {"asset_id": "ta_a", "version_id": "v9", "rows": 3, "origin": "built"}}
    plans = plan_build(draft, kind="publish", base=_base(draft), requested=None, carried=carried)
    assert _summary(plans) == {"a": "built:data", "b": "cascade", "c": "reused:data"}
    assert next(p for p in plans if p.table_id == "a").data["version_id"] == "v9"
    assert next(p for p in plans if p.table_id == "b").cause == "a"


def test_重试里沿用的表保持原来的来源() -> None:
    draft = _draft(A, B)
    carried = {
        "a": {
            "asset_id": "ta_a",
            "version_id": "v1",
            "rows": 1,
            "origin": "reused",
            "from_number": 1,
        }
    }
    plans = plan_build(draft, kind="publish", base=_base(draft), requested=None, carried=carried)
    a = next(p for p in plans if p.table_id == "a")
    assert (a.origin, a.from_number) == ("reused", 1)
    assert next(p for p in plans if p.table_id == "b").origin == "reused"


def test_上一版里没有的表要生成() -> None:
    old = _draft(A, B)
    plans = plan_build(_draft(A, B, C), kind="refresh", base=_base(old), requested=set())
    assert _summary(plans)["c"] == "built"


def test_发布只改引用表的准备步骤_读它的物化表跟着重算() -> None:

    ref = _entry("r", mode="query_ref")
    fact = _entry("f", sql="SELECT id FROM in_r", inputs=("r",))
    old = _draft(ref, fact)
    trimmed = {
        **ref,
        "prep_steps": [{"id": "t", "kind": "clean_column", "column": "id", "trim": True}],
    }
    plans = plan_build(_draft(trimmed, fact), kind="publish", base=_base(old), requested=None)
    assert _summary(plans) == {"f": "cascade"}
    assert plans[0].cause == "r"


def test_刷新时级联穿过引用表() -> None:

    m = _entry("m", sql="SELECT id FROM in_a", inputs=("a",), mode="query_ref")
    c = _entry("c", sql="SELECT id FROM in_m", inputs=("m",))
    draft = _draft(A, m, c)
    plans = plan_build(draft, kind="refresh", base=_base(draft), requested={"a"})
    assert _summary(plans) == {"a": "built", "c": "cascade"}
    assert next(p for p in plans if p.table_id == "c").cause == "a"


def test_引用表没变时读它的物化表照常沿用() -> None:
    ref = _entry("r", mode="query_ref")
    fact = _entry("f", sql="SELECT id FROM in_r", inputs=("r",))
    draft = _draft(ref, fact)
    assert _summary(plan_build(draft, kind="publish", base=_base(draft), requested=None)) == {
        "f": "reused:data"
    }
    assert _summary(plan_build(draft, kind="refresh", base=_base(draft), requested=set())) == {
        "f": "reused:data"
    }


def test_重试时上游要重算_经引用表读它的表不从失败版本沿用() -> None:

    m = _entry("m", sql="SELECT id FROM in_a", inputs=("a",), mode="query_ref")
    c = _entry("c", sql="SELECT id FROM in_m", inputs=("m",))
    base = _base(_draft(A, m, c))
    draft = _draft(_entry("a", sql="SELECT 'z' AS id"), m, c)
    carried = {"c": {"asset_id": "ta_c", "version_id": "v9", "rows": 1, "origin": "cascade"}}
    plans = plan_build(draft, kind="publish", base=base, requested=None, carried=carried)
    assert _summary(plans) == {"a": "built", "c": "cascade"}
    assert next(p for p in plans if p.table_id == "c").cause == "a"

    both = {**carried, "a": {"asset_id": "ta_a", "version_id": "v9", "rows": 1, "origin": "built"}}
    plans = plan_build(draft, kind="publish", base=base, requested=None, carried=both)
    assert _summary(plans) == {"a": "built:data", "c": "cascade:data"}


def test_只为这次真要读来源的表授权_沿用上一版的表不读来源() -> None:

    before = _draft(A, B, C)
    after = _draft(A, B, C, _entry("cal", mode="query_ref"))
    plans = plan_build(after, kind="publish", base=_base(before), requested=None)
    assert [t.id for t in source_reads(after, plans).tables] == ["cal"]

    changed = _draft(_entry("a", sql="SELECT 'z' AS id"), B, C, REF)
    plans = plan_build(changed, kind="publish", base=_base(_draft(A, B, C, REF)), requested=None)
    assert sorted(t.id for t in source_reads(changed, plans).tables) == ["a", "b", "r"]


def test_数据源在这个环境里没有的表_发布时沿用上一版数据_不阻塞发布() -> None:

    changed = _draft(_entry("a", sql="SELECT 'z' AS id"), B, C, REF)
    gone = {"a": "数据源连接 ds_gone 在这个环境里没有", "r": "数据源连接 ds_gone 在这个环境里没有"}
    plans = plan_build(
        changed,
        kind="publish",
        base=_base(_draft(A, B, C, REF)),
        requested=None,
        unreachable=gone,
    )
    assert _summary(plans) == {"a": "reused:data", "b": "reused:data", "c": "reused:data"}
    kept = next(p for p in plans if p.table_id == "a")
    assert "ds_gone" in kept.note and "第 1 版" in kept.note

    assert source_reads(changed, plans, unreachable=gone).tables == []


def test_数据源没有_又没有上一版数据的新表_还是要读来源() -> None:

    after = _draft(A, _entry("n", sql="SELECT 'n' AS id"))
    gone = {"n": "数据源连接 ds_gone 在这个环境里没有"}
    plans = plan_build(
        after, kind="publish", base=_base(_draft(A)), requested=None, unreachable=gone
    )
    assert _summary(plans) == {"a": "reused:data", "n": "built"}
    assert [t.id for t in source_reads(after, plans, unreachable=gone).tables] == ["n"]


def test_刷新不沿用_数据源没有就刷新不了() -> None:

    gone = {"a": "数据源连接 ds_gone 在这个环境里没有"}
    plans = plan_build(
        _draft(A), kind="refresh", base=_base(_draft(A)), requested={"a"}, unreachable=gone
    )
    assert _summary(plans) == {"a": "built"}


def test_有导入数据的表_从导入数据构建_不管定义变没变_数据源有没有() -> None:

    changed = _draft(_entry("a", sql="SELECT 'z' AS id"), B, C)
    gone = {"a": "数据源连接 ds_gone 在这个环境里没有"}
    plans = plan_build(
        changed,
        kind="publish",
        base=_base(_draft(A, B, C)),
        requested=None,
        unreachable=gone,
        seeded={"a"},
    )
    assert _summary(plans) == {"a": "built", "b": "cascade", "c": "reused:data"}
    assert next(p for p in plans if p.table_id == "a").note == ""

    same = plan_build(
        _draft(A, B, C), kind="publish", base=_base(_draft(A, B, C)), requested=None, seeded={"a"}
    )
    assert _summary(same) == {"a": "built", "b": "cascade", "c": "reused:data"}

    assert "a" not in {t.id for t in source_reads(changed, plans, unreachable=gone).tables}
