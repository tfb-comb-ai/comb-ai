from datetime import date

import yaml

from modules.demo import code, en
from modules.demo.scenarios import SCENARIOS

TODAY = date(2026, 12, 1)


def _files(key: str) -> dict[str, str]:
    return code.files(next(s for s in SCENARIOS if s.key == key), TODAY, "space")


def test_sales_dashboard_and_key_metrics_are_english() -> None:
    files = _files("sales")
    board = yaml.safe_load(files["报表/销售经营总览/dashboard.yaml"])
    assert board["name"] == "销售经营总览"
    assert board["localizations"]["en"]["name"] == "Sales Overview"
    chart = yaml.safe_load(files["报表/经营分析/净销售收入/chart.yaml"])
    assert chart["localizations"]["en"]["name"] == "Net Sales Revenue"
    dataset = yaml.safe_load(files["数据/demo_sales_preparation/dataset.yaml"])
    assert dataset["localizations"]["en"]["name"] == "Product Sales Dataset"

    manifest = yaml.safe_load(files["模型/demo_sales_operations/model.yaml"])
    assert manifest["localizations"]["en"]["name"] == "Demo · Product Sales & Returns"
    locales = yaml.safe_load(files["模型/demo_sales_operations/locales.yaml"])
    assert locales["views"]["sales_overview"]["en"]["title"] == "Sales Operations"
    members = locales["members"]
    assert members["sales_event.net_revenue"]["en"]["label"] == "Net Sales Revenue"
    assert members["sales_event.gross_margin"]["en"]["label"] == "Gross Margin"
    assert members["sales_store.store_name"]["en"]["label"] == "Store"


def test_dashboard_text_and_space_name_are_english() -> None:
    board = yaml.safe_load(_files("sales")["报表/销售经营总览/dashboard.yaml"])

    assert board["localizations"]["en"]["description"].startswith(
        "Demo product sales data · 2025-12–2026-11 · CNY."
    )

    assert all("label" not in f for f in board["settings"]["filters"]["dimensions"])
    assert en.text(name="演示 · 商品销售")["en"].name == "Demo · Product Sales"


def test_every_demo_name_has_an_english_translation() -> None:

    missing: list[str] = []
    for scenario in SCENARIOS:
        for draft in scenario.models:
            labels = [draft.name]
            labels += [v.get("title") for v in draft.native.get("views", [])]
            labels += [
                m.get("title")
                for c in draft.native.get("cubes", [])
                for m in [*c.get("dimensions", []), *c.get("measures", [])]
            ]
            missing += [f"{scenario.key}: {t}" for t in labels if t and t not in en.EN]
        for path, text in code.files(scenario, TODAY, "space").items():
            if path.endswith(("chart.yaml", "dashboard.yaml", "dataapp.yaml")):
                body = yaml.safe_load(text)
                if not (body.get("localizations") or {}).get("en", {}).get("name"):
                    missing.append(f"{scenario.key}: {path}")
    assert missing == []
