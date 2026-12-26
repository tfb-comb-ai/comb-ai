from __future__ import annotations

from types import SimpleNamespace
from typing import Any

import pytest

from apps.api import mcp_fast
from contracts.errors import InvalidRequestError
from contracts.semantic_model import PublishedSemanticMember, PublishedSemanticView


def _member(name: str, label: str, kind: str = "number") -> PublishedSemanticMember:
    return PublishedSemanticMember(name=name, label=label, type=kind)


VIEW = PublishedSemanticView(
    name="sales",
    title="销售经营",
    measures=[_member("net_revenue", "净销售收入"), _member("cost_total", "净销售成本")],
    dimensions=[
        _member("region", "区域", "string"),
        _member("store_name", "门店", "string"),
        _member("event_date", "交易日期", "time"),
    ],
)


def test_reordered_words_still_match_and_unrelated_ones_do_not() -> None:

    net, cost = VIEW.measures
    assert mcp_fast._score("销售净收入", net) > mcp_fast._score("销售净收入", cost)
    assert mcp_fast._score("净销售收入", net) == 3
    assert mcp_fast._score("出租率", net) == -1


def _measures(sure: bool = True) -> list[dict[str, Any]]:
    return [
        {
            "word": "销售净收入",
            "member": "sales.net_revenue",
            "label": "净销售收入",
            "certified": False,
            "catalog": "not in the metric catalog",
            "sure": sure,
        }
    ]


LATEST = [{"name": "sales.event_date", "label": "交易日期", "latest": "2026-09-30T00:00:00.000"}]


def test_plan_runs_only_when_every_name_resolves() -> None:
    exact = [
        {
            "word": "华东",
            "matches": [
                {"dimension": "sales.region", "values": ["华东"], "exact": True},
                {"dimension": "sales.store_name", "values": ["华东体验店"], "exact": False},
            ],
        }
    ]
    args = {"group_by": ["门店"], "date_range": ["2026-09-01", "2026-09-30"]}
    query, why = mcp_fast._plan(args, VIEW, _measures(), [], exact, LATEST, "2026-12-09")
    assert why == []
    assert query == {
        "measures": ["sales.net_revenue"],
        "limit": 100,
        "dimensions": ["sales.store_name"],
        "filters": [{"member": "sales.region", "operator": "equals", "values": ["华东"]}],
        "timeDimensions": [
            {"dimension": "sales.event_date", "dateRange": ["2026-09-01", "2026-09-30"]}
        ],
    }

    vague = [
        {
            "word": "华东区",
            "matches": [
                {"dimension": "sales.region", "values": ["华东一区"], "exact": False},
                {"dimension": "sales.store_name", "values": ["华东区店"], "exact": False},
            ],
        }
    ]
    query, why = mcp_fast._plan(args, VIEW, _measures(), [], vague, LATEST, "2026-12-09")
    assert query is None and any("华东区" in w for w in why)

    query, why = mcp_fast._plan(
        {"group_by": ["客户"], "run": True}, VIEW, _measures(sure=False), [], [], LATEST, "x"
    )
    assert query is None and len(why) == 2

    assert mcp_fast._plan({}, VIEW, _measures(), [], [], LATEST, "x") == (None, [])


def test_empty_month_points_to_the_latest_full_month() -> None:
    planned = {
        "measures": ["sales.net_revenue"],
        "timeDimensions": [
            {"dimension": "sales.event_date", "dateRange": ["2026-11-01", "2026-11-30"]}
        ],
    }

    empty = {"data": [{"sales.net_revenue": None}]}
    assert mcp_fast._latest_month_instead(planned, empty, LATEST) == (
        ["2026-09-01", "2026-09-30"],
        "2026-09-30T00:00:00.000",
    )
    assert (
        mcp_fast._latest_month_instead(planned, {"data": [{"sales.net_revenue": "1"}]}, LATEST)
        is None
    )

    partial = {
        **planned,
        "timeDimensions": [
            {**planned["timeDimensions"][0], "dateRange": ["2026-11-03", "2026-11-30"]}
        ],
    }
    assert mcp_fast._latest_month_instead(partial, empty, LATEST) is None
    early = {
        **planned,
        "timeDimensions": [
            {**planned["timeDimensions"][0], "dateRange": ["2026-09-01", "2026-09-30"]}
        ],
    }
    assert mcp_fast._latest_month_instead(early, empty, LATEST) is None


def test_freshness_says_today_in_the_model_time_zone_and_ignores_future_dates(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    model = SimpleNamespace(
        id="leasing",
        name="租赁",
        space_name="园区",
        timezone="Asia/Shanghai",
        release_id="r1",
        members=[SimpleNamespace(name="lease", title="租约", description="", synonyms=None)],
    )
    monkeypatch.setattr(mcp_fast, "_models", lambda session, space_id: [model])
    monkeypatch.setattr(mcp_fast, "get_query_service", lambda: None)
    monkeypatch.setattr(mcp_fast, "_today", lambda tz: "2026-12-09")
    monkeypatch.setattr(mcp_fast.freshness, "for_query", lambda session, model_id: None)
    monkeypatch.setattr(
        mcp_fast,
        "view_latest",
        lambda *a: {
            "view": "lease",
            "title": "租约",
            "time_dimensions": [
                {"name": "lease.start", "label": "起租日", "latest": "2026-12-09T00:00:00.000"},
                {"name": "lease.end", "label": "到期日", "latest": "2031-09-30T00:00:00.000"},
            ],
        },
    )
    mcp_fast._CACHE.clear()
    principal = SimpleNamespace(tenant_id="t", actor_id="u")
    body = mcp_fast.freshness_tool(None, principal, {"search": "租赁"}, space_id=None)  # type: ignore[arg-type]
    [view] = body["views"]
    assert view["has_today"] is True
    assert "latest 起租日 = 2026-12-09" in body["answer"]
    assert "future-dated" in body["answer"] and "2031-09-30" in body["answer"]
    with pytest.raises(InvalidRequestError):
        mcp_fast.freshness_tool(None, principal, {}, space_id=None)  # type: ignore[arg-type]


def test_fast_tools_are_for_external_clients_only() -> None:

    from apps.api.routers import mcp as router

    names = {mcp_fast.OVERVIEW, mcp_fast.FRESHNESS, mcp_fast.FIND}
    assert names <= router.ASSISTANT_HIDDEN
    assert names <= set(router.TOOL_SCOPES)
    assert router.client_instructions().startswith(router.FAST_PATHS)
    assert all(n in router.FAST_PATHS for n in names)


def test_overview_answers_in_chinese_for_chinese_requests(monkeypatch: pytest.MonkeyPatch) -> None:

    model = SimpleNamespace(
        id="sales", name="销售", space_id="s1", space_name="门店", timezone="UTC", members=[VIEW]
    )
    space = {"id": "s1", "display_name": "门店", "access": "owner"}
    monkeypatch.setattr(mcp_fast, "_models", lambda session, space_id: [model])
    monkeypatch.setattr(mcp_fast.mcp_spaces, "call", lambda *a, **k: {"spaces": [space]})
    monkeypatch.setattr(mcp_fast.freshness, "for_query", lambda session, model_id: None)
    monkeypatch.setattr(
        mcp_fast, "_access", lambda s, p, m, zh=False: "全部行" if zh else "all rows"
    )
    monkeypatch.setattr(mcp_fast, "_certified", lambda *a: [])
    user_principal = SimpleNamespace(tenant_id="t", actor_id="u", actor_type="user")

    def answer(lang: str, locale: str | None = None, principal: Any = user_principal) -> str:
        mcp_fast._CACHE.clear()
        looked: list[str] = []

        def get(cls: Any, key: str) -> Any:
            looked.append(key)
            return SimpleNamespace(locale=locale)

        session = SimpleNamespace(info={mcp_fast.LANG: lang}, get=get)
        text = mcp_fast.overview(session, principal, {}, space_id=None)["answer"]  # type: ignore[arg-type]
        assert not (looked and principal.actor_type != "user"), "只有真人账号才查账号语言"
        return text

    zh = answer("zh-CN,zh;q=0.9")
    assert zh.startswith("你能用 1 个空间里的 1 个语义模型") and "上个月按区域看净销售收入" in zh
    assert "门店（所有者）" in zh and "还没刷新过" in zh and "[owner]" not in zh
    assert answer("", "zh-CN").startswith("你能用")
    assert answer("*", "en").startswith("You can use")
    assert answer("").startswith("你能用"), "没选过语言的账号按平台默认中文"
    assert answer("*").startswith("你能用")
    assert answer("en-US,zh;q=0.9", "zh-CN").startswith("You can use 1 semantic models")
    machine = SimpleNamespace(tenant_id="t", actor_id="svc", actor_type="service")
    assert answer("", "en", machine).startswith("你能用")


def test_chinese_freshness_and_row_access_texts(monkeypatch: pytest.MonkeyPatch) -> None:
    assert mcp_fast._fresh_text(None, zh=True) == "还没刷新过"
    assert mcp_fast._fresh_text({"live": True}, zh=True) == "实时（直接读数仓）"
    text = mcp_fast._fresh_text(
        {"data_as_of": "2026-12-01T00:00:00+00:00", "refresh": {"state": "failed"}, "stale": True},
        "Asia/Shanghai",
        zh=True,
    )
    assert (
        text
        == "最近刷新 2026-12-01 08:00 Asia/Shanghai；刷新出了问题：最近一次刷新失败；数据已过期"
    )
    assert "refresh problem: blocked" in mcp_fast._fresh_text(
        {"data_as_of": "2026-12-01T00:00:00+00:00", "refresh": {"state": "blocked"}}
    )

    def report(rules: list[Any], mode: str = "rules", hidden: tuple[str, ...] = ()) -> Any:
        views = [SimpleNamespace(view=v, visible=False) for v in hidden]
        return SimpleNamespace(
            rows=SimpleNamespace(mode=mode, rules=rules), views=SimpleNamespace(views=views)
        )

    rule = SimpleNamespace(scope="values", member="sales.region", values=2)
    cases = [
        (report([], "unrestricted"), "全部行"),
        (report([SimpleNamespace(scope="none")]), "你没有任何行（不在行权限表里，请找空间管理员）"),
        (report([rule], hidden=("cost",)), "按 sales.region（2 个值） 过滤；没有授权的视图：cost"),
    ]
    for got, want in cases:
        monkeypatch.setattr(mcp_fast.model_access, "report", lambda *a, got=got: got)
        assert mcp_fast._access(None, None, "m", zh=True) == want  # type: ignore[arg-type]
