from __future__ import annotations

import os
import statistics
import time
import uuid
from datetime import datetime, timezone

import pytest
from sqlalchemy import delete, text
from sqlalchemy.dialects import postgresql

from db.report_models import LibraryEntry
from db.session import get_session_factory
from db.space_models import Space
from modules.codebase import impact

pytestmark = pytest.mark.integration


def chart(model_id: str, view: str = "orders") -> dict:
    return {
        "kind": "chart",
        "binding": {"kind": "semantic_view", "model": {"id": model_id}, "view_name": view},
        "config": {"metricQuery": {"dimensions": [f"{view}_city"]}},
    }


def dashboard(*models: str) -> dict:
    return {
        "kind": "dashboard",
        "config": {
            "tiles": [],
            "charts": {f"c{i}": chart(m) for i, m in enumerate(models)},
        },
    }


class Library:
    def __init__(self) -> None:
        self.factory = get_session_factory()
        self.spaces: list[str] = []

    def space(self, tenant: str) -> str:
        sid = str(uuid.uuid4())
        with self.factory.begin() as session:
            session.add(Space(id=sid, tenant_id=tenant, name=sid, kind="team", owner_id="u"))
        self.spaces.append(sid)
        return sid

    def add(self, sid: str, kind: str, name: str, document: dict, **extra) -> str:
        fid = str(uuid.uuid4())
        with self.factory.begin() as session:
            session.add(
                LibraryEntry(
                    id=fid,
                    space_id=sid,
                    name=name,
                    kind=kind,
                    document=document,
                    created_by="u",
                    updated_by="u",
                    **extra,
                )
            )
        return fid

    def close(self) -> None:
        with self.factory.begin() as session:
            session.execute(delete(LibraryEntry).where(LibraryEntry.space_id.in_(self.spaces)))
            session.execute(delete(Space).where(Space.id.in_(self.spaces)))


@pytest.fixture
def library():
    lib = Library()
    yield lib
    lib.close()


def test_finds_charts_and_dashboard_embeds_across_spaces(library: Library) -> None:
    tenant = "impact_" + uuid.uuid4().hex[:8]
    mine, theirs = library.space(tenant), library.space(tenant)
    other_tenant = library.space("impact_other_" + uuid.uuid4().hex[:8])
    fin, other = f"fin_{uuid.uuid4().hex[:6]}", f"oth_{uuid.uuid4().hex[:6]}"
    a = library.add(mine, "chart", "甲", chart(fin))
    p = library.add(theirs, "perspective", "透视", chart(fin) | {"kind": "perspective"})
    d = library.add(theirs, "dashboard", "看板", dashboard(other, fin, fin))
    library.add(mine, "chart", "别的模型", chart(other))
    library.add(mine, "dashboard", "空看板", dashboard())
    library.add(mine, "chart", "删了的", chart(fin), deleted_at=datetime.now(timezone.utc))
    library.add(other_tenant, "chart", "别的租户", chart(fin))
    t = library.add(mine, "chart", "测试环境", chart(fin), environment_id=str(uuid.uuid4()))

    with library.factory() as session:
        found = impact.reports_using(session, tenant, [fin])
    by_id = {r.id: r for r in found}
    assert set(by_id) == {a, p, d, t}, [r.name for r in found]
    assert [c.key for c in by_id[a].charts] == [None]
    assert by_id[a].charts[0].document["binding"]["model"]["id"] == fin
    assert sorted(c.key for c in by_id[d].charts) == ["c1", "c2"], "只列用到这个模型的内嵌图表"
    assert by_id[t].environment_id is not None
    with library.factory() as session:
        both = impact.reports_using(session, tenant, [fin, other])
        assert len(both) == 5
        assert impact.reports_using(session, tenant, []) == []


def test_the_lookup_uses_the_indexes(library: Library) -> None:

    tenant = "impact_" + uuid.uuid4().hex[:8]
    seed(library, tenant, spaces=5, per_space=400, models=50)
    query = impact.using_query(tenant, ["m3", "m4"]).compile(
        dialect=postgresql.dialect(), compile_kwargs={"render_postcompile": True}
    )
    with library.factory() as session:
        rows = session.connection().exec_driver_sql(f"EXPLAIN {query}", query.params)
        plan = "\n".join(r[0] for r in rows)
    assert "ix_workspace_file_model" in plan, plan
    assert "ix_workspace_file_dashboard_models" in plan, plan


def seed(library: Library, tenant: str, *, spaces: int, per_space: int, models: int) -> list[str]:

    names = [f"m{i}" for i in range(models)]
    rows = []
    for s in range(spaces):
        sid = library.space(tenant)
        for r in range(per_space):
            if r % 5 == 0:
                doc = dashboard(*(names[(s + r + k) % models] for k in range(6)))
            else:
                doc = chart(names[(s * per_space + r) % models])
            rows.append(
                {
                    "id": str(uuid.uuid4()),
                    "space_id": sid,
                    "name": f"r{r}",
                    "kind": doc["kind"],
                    "document": doc,
                    "created_by": "u",
                    "updated_by": "u",
                }
            )
    with library.factory.begin() as session:
        session.execute(LibraryEntry.__table__.insert(), rows)
        session.execute(text("ANALYZE workspace_file"))
    return names


@pytest.mark.skipif(not os.environ.get("IMPACT_BENCH"), reason="压测：IMPACT_BENCH=1 打开")
def test_bench_5000_reports_in_50_spaces(library: Library) -> None:
    tenant = "impact_bench_" + uuid.uuid4().hex[:8]
    models = seed(library, tenant, spaces=50, per_space=100, models=40)
    times = []
    for i in range(60):
        started = time.perf_counter()
        with library.factory() as session:
            found = impact.reports_using(session, tenant, [models[i % len(models)]])
        times.append((time.perf_counter() - started) * 1000)
        assert found
    p95 = statistics.quantiles(times[10:], n=20)[-1]
    print(
        f"\nreports_using：命中约 {len(found)} 份，"
        f"P50 {statistics.median(times):.1f} ms，P95 {p95:.1f} ms"
    )
    assert p95 <= 200, p95


NATIVE = {
    "cubes": [
        {
            "name": "orders",
            "dimensions": [
                {"name": "id", "type": "number"},
                {"name": "city", "type": "string"},
                {"name": "day", "type": "time"},
                {"name": "secret", "type": "string", "public": False},
            ],
            "measures": [{"name": "n", "type": "count"}, {"name": "amount", "type": "sum"}],
        },
        {"name": "users", "dimensions": [{"name": "name", "type": "string"}], "measures": []},
    ],
    "views": [
        {
            "name": "sales",
            "cubes": [
                {"join_path": "orders", "includes": "*", "excludes": ["id"]},
                {"join_path": "orders.users", "includes": [{"name": "name", "alias": "buyer"}]},
                {"join_path": "orders.users", "includes": ["name"], "prefix": True, "alias": "u"},
            ],
        },
        {"name": "hidden", "public": False, "cubes": [{"join_path": "orders", "includes": ["n"]}]},
    ],
}


def test_exposed_follows_includes_excludes_alias_and_prefix() -> None:
    assert impact.exposed(NATIVE) == {
        "sales": {
            "city": ("dimensions", "string", "orders.city"),
            "day": ("dimensions", "time", "orders.day"),
            "n": ("measures", "count", "orders.n"),
            "amount": ("measures", "sum", "orders.amount"),
            "buyer": ("dimensions", "string", "users.name"),
            "u_name": ("dimensions", "string", "users.name"),
        }
    }
    assert impact.recreated_fields(NATIVE, ["users.name"]) == {"sales_buyer", "sales_u_name"}


def published(*members: tuple[str, str, str]):
    from contracts.semantic_model import (
        PublishedSemanticMember,
        PublishedSemanticModel,
        PublishedSemanticView,
    )

    def one(name: str, type_: str) -> PublishedSemanticMember:
        return PublishedSemanticMember(name=name, label=name, type=type_)

    view = PublishedSemanticView(
        name="sales",
        dimensions=[one(n, t) for n, t, k in members if k == "d"],
        measures=[one(n, t) for n, t, k in members if k == "m"],
    )
    return PublishedSemanticModel(
        id="m",
        name="m",
        semantic_revision="r",
        views=["sales"],
        release_id="rel",
        artifact_id="art",
        members=[view],
    )


def test_after_change_removes_only_what_the_definition_dropped() -> None:
    import copy

    live = published(
        ("city", "string", "d"),
        ("day", "time", "d"),
        ("cube_added", "string", "d"),
        ("n", "number", "m"),
    )
    new = copy.deepcopy(NATIVE)
    new["views"][0]["cubes"][0]["excludes"] = ["id", "n"]
    new["cubes"][0]["dimensions"][2]["type"] = "string"
    after = impact.after_change(live, NATIVE, new)
    view = after.members[0]
    assert [m.name for m in view.measures] == []
    assert {m.name: m.type for m in view.dimensions} == {
        "city": "string",
        "day": "string",
        "cube_added": "string",
    }
    assert impact.after_change(live, NATIVE, None) is None, "删除模型"
    gone = copy.deepcopy(NATIVE)
    gone["views"][0]["name"] = "renamed"

    assert [v.name for v in impact.after_change(live, NATIVE, gone).members] == ["renamed"]
    dropped = impact.after_change(live, NATIVE, NATIVE, drop={"orders.city"})
    assert "city" not in {m.name for m in dropped.members[0].dimensions}


def test_dashboard_embeds_and_filters_are_checked() -> None:

    from contracts.errors import InvalidRequestError
    from contracts.report_library import DashboardConfig
    from modules.codebase import validation
    from modules.governance import report_library

    doc = {
        "kind": "dashboard",
        "config": {
            "charts": {
                "c0": {
                    "binding": {"model": {"id": "m"}, "view_name": "sales"},
                    "config": {
                        "metricQuery": {"exploreName": "m__sales", "dimensions": ["sales_city"]}
                    },
                }
            },
            "filters": {
                "dimensions": [
                    {"target": {"fieldId": "sales_day", "tableName": "sales"}},
                    {"target": {"fieldId": "x_y", "tableName": "elsewhere"}},
                ]
            },
        },
    }
    full = published(("city", "string", "d"), ("day", "time", "d"))
    assert validation.check_document("dashboard", "d1", "看板", doc, lambda _m: full) == []
    thin = published(("other", "string", "d"))
    found = validation.check_document("dashboard", "d1", "看板", doc, lambda _m: thin)
    assert sorted((p.error_type, p.field) for p in found) == [
        ("dimension", "sales_city"),
        ("filter", "sales_day"),
    ]
    assert found[0].location.startswith("图块 c0") or found[1].location.startswith("图块 c0")

    config = DashboardConfig.model_validate({"filters": doc["config"]["filters"]})
    report_library._dashboard_filters(config, {"sales": {"sales_day"}})
    with pytest.raises(InvalidRequestError, match="sales_day"):
        report_library._dashboard_filters(config, {"sales": {"sales_city"}})
