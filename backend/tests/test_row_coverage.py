from __future__ import annotations

from typing import Any

import pytest

from contracts.errors import InvalidQueryError
from modules.cube_gateway.client import CubeTransportError
from modules.semantic_models import row_coverage, service

MEMBER = "company.id"
JOIN_FAILURE = "Cube 返回 HTTP 400：Can't find join path to join '{}', 'company'"


def model(views: list[dict[str, Any]]) -> dict[str, Any]:

    return {
        "cubes": [
            {
                "name": "fact",
                "dimensions": [{"name": "id", "type": "string", "primary_key": True}],
                "measures": [{"name": "amount", "type": "sum"}],
            },
            {"name": "company", "dimensions": [{"name": "id", "type": "string"}]},
            {
                "name": "orphan",
                "dimensions": [
                    {"name": "label", "type": "string"},
                    {"name": "code", "type": "string"},
                ],
            },
            {
                "name": "region",
                "dimensions": [{"name": "name", "type": "string"}],
                "measures": [{"name": "stores", "type": "count"}],
            },
        ],
        "views": views,
    }


def meta_of(**views: dict[str, list[str]]) -> dict[str, Any]:

    return {
        "cubes": [
            {
                "name": name,
                "type": "view",
                "measures": [{"name": f"{name}.{m}"} for m in members.get("measures", [])],
                "dimensions": [{"name": f"{name}.{d}"} for d in members.get("dimensions", [])],
            }
            for name, members in views.items()
        ]
    }


class FakeCube:
    def __init__(self, broken: set[str] = frozenset(), other_error: str | None = None) -> None:  # type: ignore[assignment]
        self.broken = broken
        self.other_error = other_error
        self.queries: list[dict[str, Any]] = []

    def compile_sql(
        self, query: dict[str, Any], context: dict[str, Any], *, detail: bool = False
    ) -> tuple[str, list[Any]]:
        self.queries.append(query)
        members = [*query.get("measures", []), *query.get("dimensions", [])]
        if self.other_error:
            raise CubeTransportError(self.other_error)
        if any(m in self.broken for m in members):
            raise CubeTransportError(JOIN_FAILURE.format(members[0]))
        return "SELECT 1", []


TWO_TABLES = [
    {
        "name": "overview",
        "cubes": [
            {"join_path": "fact", "includes": ["amount", "id"]},
            {"join_path": "fact.company", "includes": []},
            {"join_path": "orphan", "includes": ["label", "code"]},
        ],
    }
]


def test_每张表各编译一次_有度量用度量否则用维度() -> None:
    client = FakeCube()
    results = row_coverage.probe_views(
        client,
        {"tenant": "t"},
        MEMBER,
        meta_of(overview={"measures": ["amount"], "dimensions": ["id", "label", "code"]}),
        model(TWO_TABLES),
        ["overview"],
    )

    assert [q.get("measures") or q.get("dimensions") for q in client.queries] == [
        ["overview.amount"],
        ["overview.label"],
    ]
    assert all(
        q["filters"]
        == [{"member": MEMBER, "operator": "equals", "values": ["__shuzi_no_access__"]}]
        for q in client.queries
    )
    assert [g.table for g in results[0].groups] == ["fact", "orphan"]
    assert results[0].unreachable_tables == []


def test_只出维度的表连不到被筛成员也要报出来() -> None:

    client = FakeCube(broken={"overview.label"})
    results = row_coverage.probe_views(
        client,
        {"tenant": "t"},
        MEMBER,
        meta_of(overview={"measures": ["amount"], "dimensions": ["id", "label", "code"]}),
        model(TWO_TABLES),
        ["overview"],
    )
    assert results[0].unreachable_tables == ["orphan"]
    assert [g.table for g in results[0].groups if g.outcome == "ok"] == ["fact"]
    assert "join path" in results[0].groups[1].message


def test_多张表连不到时全部列出() -> None:
    views = [
        {
            "name": "wide",
            "cubes": [
                {"join_path": "orphan", "includes": ["label"]},
                {"join_path": "region", "includes": ["stores"]},
                {"join_path": "fact", "includes": ["amount"]},
            ],
        }
    ]
    results = row_coverage.probe_views(
        FakeCube(broken={"wide.label", "wide.stores"}),
        {},
        MEMBER,
        meta_of(wide={"measures": ["stores", "amount"], "dimensions": ["label"]}),
        model(views),
        ["wide"],
    )
    assert results[0].unreachable_tables == ["orphan", "region"]


def test_别名和前缀按视图里的对外名映射回表() -> None:
    views = [
        {
            "name": "aliased",
            "cubes": [
                {"join_path": "fact", "includes": [{"name": "amount", "alias": "sales"}]},
                {
                    "join_path": "orphan",
                    "alias": "o",
                    "prefix": True,
                    "includes": [{"name": "label", "alias": "title"}],
                },
            ],
        }
    ]
    client = FakeCube(broken={"aliased.o_title"})
    results = row_coverage.probe_views(
        client,
        {},
        MEMBER,
        meta_of(aliased={"measures": ["sales"], "dimensions": ["o_title"]}),
        model(views),
        ["aliased"],
    )
    assert results[0].unreachable_tables == ["orphan"]


def test_星号引入时平台的快照列不当探针成员() -> None:
    views = [{"name": "all", "cubes": [{"join_path": "orphan", "includes": "*"}]}]
    client = FakeCube()
    row_coverage.probe_views(
        client,
        {},
        MEMBER,
        meta_of(all={"dimensions": ["__shuzi_snapshot_id", "label"]}),
        model(views),
        ["all"],
    )
    assert client.queries[0]["dimensions"] == ["all.label"]


def test_元数据里没有的视图跳过_没有成员的视图不编译() -> None:
    client = FakeCube()
    results = row_coverage.probe_views(
        client, {}, MEMBER, meta_of(overview={}), model(TWO_TABLES), ["overview", "ghost"]
    )
    assert client.queries == []
    assert [r.view for r in results] == ["overview", "ghost"]
    assert all(r.groups == () for r in results)


def test_映射不上的成员退回整个视图编译一次() -> None:

    client = FakeCube(broken={"overview.mystery"})
    results = row_coverage.probe_views(
        client,
        {},
        MEMBER,
        meta_of(overview={"measures": ["mystery"]}),
        model(TWO_TABLES),
        ["overview"],
    )
    assert len(results[0].groups) == 1
    assert results[0].unreachable and results[0].unreachable_tables == []


def test_部分成员映射不上也不能漏掉它们() -> None:

    client = FakeCube(broken={"overview.ghost_measure"})
    results = row_coverage.probe_views(
        client,
        {},
        MEMBER,
        meta_of(overview={"measures": ["amount", "ghost_measure"], "dimensions": ["label"]}),
        model(TWO_TABLES),
        ["overview"],
    )
    assert results[0].unreachable
    assert [(g.table, g.outcome) for g in results[0].groups] == [
        ("fact", "ok"),
        ("orphan", "ok"),
        ("", "unreachable"),
    ]

    assert client.queries[-1]["measures"] == ["overview.ghost_measure"]


def test_一组里的每个度量都要编译_不只第一个() -> None:

    views = [
        {
            "name": "wide",
            "cubes": [{"join_path": "fact", "includes": ["amount", "amount2", "id"]}],
        }
    ]
    fact_model = model(views)
    fact_model["cubes"][0]["measures"].append({"name": "amount2", "type": "sum"})
    client = FakeCube(broken={"wide.amount2"})
    results = row_coverage.probe_views(
        client,
        {},
        MEMBER,
        meta_of(wide={"measures": ["amount", "amount2"], "dimensions": ["id"]}),
        fact_model,
        ["wide"],
    )
    assert client.queries[0]["measures"] == ["wide.amount", "wide.amount2"]
    assert "dimensions" not in client.queries[0], "有度量就只取度量"
    assert results[0].unreachable_tables == ["fact"]


def test_不是连不到的编译失败单独记下() -> None:
    results = row_coverage.probe_views(
        FakeCube(other_error="Cube 返回 HTTP 500：boom"),
        {},
        MEMBER,
        meta_of(overview={"measures": ["amount"], "dimensions": ["label"]}),
        model(TWO_TABLES),
        ["overview"],
    )
    assert results[0].unreachable_tables == []
    assert results[0].error == "Cube 返回 HTTP 500：boom"


def test_部署的探针报出视图和表() -> None:
    meta = meta_of(overview={"measures": ["amount"], "dimensions": ["id", "label", "code"]})
    with pytest.raises(InvalidQueryError) as caught:
        service.probe_row_policy(
            FakeCube(broken={"overview.label"}), {}, MEMBER, meta, model(TWO_TABLES), ["overview"]
        )
    message = str(caught.value)
    assert "视图「overview」" in message and "orphan" in message and MEMBER in message
    assert "fact" not in message

    service.probe_row_policy(FakeCube(), {}, MEMBER, meta, model(TWO_TABLES), ["overview"])


def test_部署的探针对其他编译错误照旧直接拒绝() -> None:
    meta = meta_of(overview={"measures": ["amount"]})
    with pytest.raises(InvalidQueryError, match="行权限检查没有通过：.*boom"):
        service.probe_row_policy(
            FakeCube(other_error="Cube 返回 HTTP 500：boom"),
            {},
            MEMBER,
            meta,
            model(TWO_TABLES),
            ["overview"],
        )


def test_到被筛表有两条路_提示出来() -> None:

    from modules.semantic_models.row_coverage import ambiguous_paths

    model = {
        "cubes": [
            {"name": "contract", "joins": [{"name": "dim_park"}, {"name": "building"}]},
            {"name": "building", "joins": [{"name": "dim_park"}]},
            {"name": "rent", "joins": [{"name": "dim_park"}, {"name": "dim_month"}]},
            {"name": "dim_park"},
            {"name": "dim_month"},
        ],
        "views": [
            {"name": "v", "cubes": [{"join_path": "contract"}, {"join_path": "rent"},
                                    {"join_path": "dim_month"}, {"join_path": "dim_park"}]},
        ],
    }  # fmt: skip
    assert ambiguous_paths(model, "v", "dim_park.park_code") == {
        "contract": [["contract", "dim_park"], ["contract", "building", "dim_park"]]
    }
    assert ambiguous_paths(model, "nope", "dim_park.park_code") == {}
