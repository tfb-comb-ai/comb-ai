from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from typing import Literal

from contracts.dataset_collection import (
    DatasetCollectionDraft,
    DatasetTableEntry,
    PythonSource,
    SqlSource,
)
from modules.data_platform.collection_revisions import calculation


@dataclass(frozen=True)
class Base:
    number: int
    tables: dict[str, dict]
    definition: DatasetCollectionDraft


@dataclass(frozen=True)
class TablePlan:
    table_id: str
    origin: Literal["built", "cascade", "reused"]

    data: dict | None = None
    from_number: int | None = None

    cause: str = ""

    note: str = ""

    imported: bool = False


def upstreams(entry: DatasetTableEntry) -> list[str]:
    if not isinstance(entry.source, (SqlSource, PythonSource)):
        return []
    return [item.table_id for item in entry.source.inputs if item.table_id]


def order(draft: DatasetCollectionDraft, *, include_refs: bool = False) -> list[DatasetTableEntry]:

    by_id = {e.id: e for e in draft.tables}
    seen: set[str] = set()
    result: list[DatasetTableEntry] = []

    def visit(entry: DatasetTableEntry) -> None:
        if entry.id in seen:
            return
        seen.add(entry.id)
        for upstream in upstreams(entry):
            if upstream in by_id:
                visit(by_id[upstream])
        if include_refs or entry.storage_mode == "materialized":
            result.append(entry)

    for entry in draft.tables:
        visit(entry)
    return result


def plan_build(
    draft: DatasetCollectionDraft,
    *,
    kind: Literal["publish", "refresh"],
    base: Base | None,
    requested: set[str] | None,
    carried: dict[str, dict] | None = None,
    unreachable: Mapping[str, str] | None = None,
    seeded: set[str] | None = None,
    moved: set[str] | None = None,
) -> list[TablePlan]:

    carried = carried or {}
    seeded = seeded or set()
    moved = moved or set()

    gone = unreachable if kind == "publish" and unreachable else {}
    previous = {e.id: e for e in base.definition.tables} if base else {}

    def redefined(entry: DatasetTableEntry) -> bool:
        return entry.id not in previous or calculation(entry) != calculation(previous[entry.id])

    changed: dict[str, str] = {}

    fresh: set[str] = set()
    plans: list[TablePlan] = []
    for entry in order(draft, include_refs=True):
        cause = next((changed[u] for u in upstreams(entry) if u in changed), "")
        recomputed = next((changed[u] for u in upstreams(entry) if u in fresh), "")
        if entry.storage_mode != "materialized":
            if entry.id in gone:
                continue
            if (kind == "publish" and redefined(entry)) or entry.id in moved:
                changed[entry.id] = entry.id
                if entry.id in moved:
                    fresh.add(entry.id)
            elif cause:
                changed[entry.id] = cause
            if recomputed:
                fresh.add(entry.id)
            continue
        if entry.id in carried and recomputed:
            plans.append(TablePlan(entry.id, "cascade", cause=recomputed))
            changed[entry.id] = entry.id
            fresh.add(entry.id)
            continue
        if entry.id in carried:
            row = dict(carried[entry.id])
            origin = row.pop("origin", "built")
            from_number = row.pop("from_number", None)
            plans.append(TablePlan(entry.id, origin, data=row, from_number=from_number))
            if origin != "reused":
                changed[entry.id] = entry.id
            continue
        if entry.id in seeded:
            plans.append(TablePlan(entry.id, "built", imported=True))
            changed[entry.id] = entry.id
            fresh.add(entry.id)
            continue
        in_base = base is not None and entry.id in base.tables
        if kind == "publish":
            build = not in_base or redefined(entry) or entry.id in moved
        else:
            build = not in_base or entry.id in (requested or set()) or entry.id in moved
        if (build or cause) and in_base and entry.id in gone:
            assert base is not None
            note = f"{gone[entry.id]}：沿用第 {base.number} 版的数据，没按新定义刷新"
            plans.append(
                TablePlan(
                    entry.id,
                    "reused",
                    data=base.tables[entry.id],
                    from_number=base.number,
                    note=note,
                )
            )
            continue
        if build:
            plans.append(TablePlan(entry.id, "built"))
            changed[entry.id] = entry.id
            fresh.add(entry.id)
        elif cause:
            plans.append(TablePlan(entry.id, "cascade", cause=cause))
            changed[entry.id] = entry.id
            fresh.add(entry.id)
        else:
            assert base is not None
            plans.append(
                TablePlan(entry.id, "reused", data=base.tables[entry.id], from_number=base.number)
            )
    return plans


__all__ = ["Base", "TablePlan", "order", "plan_build", "source_reads", "upstreams"]


def source_reads(
    draft: DatasetCollectionDraft,
    plans: list[TablePlan],
    unreachable: Mapping[str, str] | None = None,
) -> DatasetCollectionDraft:

    rebuilt = {plan.table_id for plan in plans if plan.data is None and not plan.imported}
    gone = unreachable or {}
    return draft.model_copy(
        update={
            "tables": [
                t
                for t in draft.tables
                if t.id in rebuilt or (t.storage_mode != "materialized" and t.id not in gone)
            ]
        }
    )
