from __future__ import annotations

import json
import re
from datetime import date
from pathlib import Path

import pytest

from modules.codebase.impact import exposed
from modules.demo import code as demo_code
from modules.demo import pages
from modules.demo.scenarios import SCENARIOS

TODAY = date(2026, 10, 15)
SCENES = {scene.key: scene for scene in SCENARIOS}
PAGE_KIT = Path(__file__).resolve().parents[2] / "assistant/shuzi_assistant/page_kit/index.json"
STYLES = set(json.loads(PAGE_KIT.read_text())["styles"])

COLUMNS = set(re.findall(r"\.sz-col-(\d+)\{", (PAGE_KIT.parent / "styles/base.css").read_text()))
CASES = [(key, page) for key, listed in pages.PAGES.items() for page in listed]


def _refs(query: dict) -> list[str]:
    order = query.get("order") or []
    keys = list(order) if isinstance(order, dict) else [item[0] for item in order]
    return [
        *query.get("measures", []),
        *query.get("dimensions", []),
        *[t["dimension"] for t in query.get("timeDimensions", [])],
        *[f["member"] for f in query.get("filters", [])],
        *keys,
    ]


@pytest.mark.parametrize(("key", "page"), CASES, ids=lambda v: getattr(v, "code", v))
def test_每页用页面套件的风格_图卡有标题_脚本在图卡里(key: str, page: pages.DemoPage) -> None:
    html = pages.html(key, page)
    style = re.search(r'<html[^>]*data-style="([^"]+)"', html)
    assert style and style[1] in STYLES
    used = set(re.findall(r"\bsz-col-(\d+)\b", html))
    assert used <= COLUMNS, f"{page.name}：套件没有这些列宽 {sorted(used - COLUMNS)}"
    sections = re.findall(r"<section[^>]*data-card=.*?</section>", html, re.DOTALL)
    assert len(sections) >= 3
    for section in sections:
        head = section.split(">", 1)[0]
        assert 'data-card-title="' in head, head

        assert "<script>" in section or "data-sz=" in head, head


@pytest.mark.parametrize(("key", "page"), CASES, ids=lambda v: getattr(v, "code", v))
def test_页面里没有写死的日期(key: str, page: pages.DemoPage) -> None:

    html = pages.html(key, page)
    assert not re.search(r"\d{4}-\d{2}-\d{2}", html)
    assert "parseFloat" not in html


@pytest.mark.parametrize("key", list(pages.PAGES))
def test_有页面的场景各有2到3页_README的报表链接都指得到(key: str) -> None:
    assert 2 <= len(pages.PAGES[key]) <= 3
    readme = pages.readme(key)
    assert readme and readme.lstrip().startswith("# ")
    files = demo_code.files(SCENES[key], TODAY, "space-x")
    assert files["README.md"] == readme
    links = re.findall(r"\]\(report:([a-z]+)/([^)\s]+)\)", readme)
    assert links, "README 的“从这里开始”要有报表链接"
    for kind, code in links:
        assert any(p.endswith(f"/{code}/{kind}.yaml") for p in files), f"{kind}/{code} 不存在"


def test_占位按基准日换成月份() -> None:
    text = "{{最新月-11}}~{{最新月}}|{{最新季}}|{{最新季-7}}|{{最新年}}-01|{{最新年-1}}"
    assert pages.resolve(text, date(2026, 11, 15)) == "2025-11~2026-10|2026Q3|2024Q4|2026-01|2025"

    assert pages.resolve("{{最新月}}|{{最新季}}", date(2026, 10, 31)) == "2026-10|2026Q3"
    assert pages.resolve("{{最新月}}|{{最新季}}", date(2026, 12, 31)) == "2026-12|2026Q4"
    assert pages.resolve("{{最新月-1}}", date(2026, 2, 10)) == "2025-12"
    with pytest.raises(ValueError, match="下个月"):
        pages.resolve("{{下个月}}", date(2026, 11, 15))


COMPONENT_PAGES: set[str] = {page.code for _key, page in CASES}
_SZ_QUERIES = re.compile(
    r'<script type="application/json" id="sz-queries">(.*?)</script>', re.DOTALL
)


def _component_page_problems(key: str, source: str, today: date) -> list[str]:

    problems = []
    if re.search(r"\d{4}-\d{2}|\d{4}Q\d", source):
        problems.append("源文件里写了字面日期（要写占位 {{最新月}} 之类）")
    if "demo-kit.js" in source or "demoKit" in source:
        problems.append("还在用 demo-kit")
    try:
        html = pages.resolve(source, today)
    except ValueError as error:
        return [*problems, str(error)]
    found = _SZ_QUERIES.search(html)
    if not found:
        return [*problems, "没有 sz-queries"]
    models = {model.id: model for model in SCENES[key].models}
    for name, declaration in json.loads(found[1]).items():
        request = declaration["request"]
        if request["model_id"] not in models:
            problems.append(f"{name}：不是本空间的模型")
            continue
        views = exposed(models[request["model_id"]].native)
        if request["view"] not in views:
            problems.append(f"{name}：没有视图 {request['view']}")
            continue
        for ref in _refs(request["query"]):
            view, _, member = ref.partition(".")
            if view != request["view"] or member not in views[view]:
                problems.append(f"{name}：{ref}")
    return problems


def test_组件写法的检查本身会红() -> None:
    model = SCENES["leasing"].models[0]
    view = next(iter(exposed(model.native)))
    good = (
        '<script type="application/json" id="sz-queries">'
        + json.dumps(
            {
                "q": {
                    "source": "model",
                    "request": {
                        "model_id": model.id,
                        "view": view,
                        "query": {
                            "measures": [],
                            "filters": [
                                {
                                    "member": f"{view}.region",
                                    "operator": "equals",
                                    "values": {"$param": "r"},
                                }
                            ],
                        },
                    },
                }
            }
        )
        + '</script><section data-sz="date-range@1" data-range="{{最新月-11}}~{{最新月}}"></section>'
    )
    assert _component_page_problems("leasing", good, TODAY) == []
    assert _component_page_problems("leasing", good.replace("{{最新月}}", "2026-10"), TODAY)
    assert _component_page_problems("leasing", good.replace(".region", ".no_such"), TODAY)
    assert _component_page_problems("leasing", good.replace("{{最新月}}", "{{明天}}"), TODAY)


@pytest.mark.parametrize(("key", "page"), CASES, ids=lambda v: getattr(v, "code", v))
def test_组件写法的页面_查询成员都在本空间模型里_占位都换掉了(
    key: str, page: pages.DemoPage
) -> None:
    source = pages.html(key, page)
    assert _component_page_problems(key, source, TODAY) == []
    files = pages.files(key, TODAY)
    index = next(text for path, text in files.items() if path.endswith(f"/{page.code}/index.html"))
    assert "{{" not in index
    assert not any(path.endswith(f"/{page.code}/demo-kit.js") for path in files)


def test_演示页面全部是组件写法_不再带demo_kit() -> None:
    assert not (Path(pages.__file__).parent / "kit.js").exists(), "demo-kit 已经没人用了"
    for key in pages.PAGES:
        files = pages.files(key, TODAY)
        assert not any(path.endswith("/demo-kit.js") for path in files), key
        for path, text in files.items():
            if path.endswith("/index.html"):
                assert 'id="sz-queries"' in text and "demoKit" not in text, path


def test_预算执行月报_跟着月份区间的查询只算已结账月份() -> None:

    page = next(p for p in pages.PAGES["budget"] if p.code == "预算执行月报")
    declared = json.loads(_SZ_QUERIES.search(pages.html("budget", page))[1])
    following = {
        name: d["request"]["query"]
        for name, d in declared.items()
        if d["request"]["view"] == "budget_overview" and '"period"' in json.dumps(d)
    }
    assert set(following) >= {"q_ytd", "q_by_region", "q_accounts"}
    for name, query in following.items():
        closed = {"member": "budget_overview.closed", "operator": "equals", "values": ["是"]}
        assert closed in query.get("filters", []), name
