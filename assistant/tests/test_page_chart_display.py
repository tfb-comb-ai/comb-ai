from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

from tests.support.needs import requires

CORE = (
    Path(__file__).resolve().parents[1] / "shuzi_assistant" / "page_kit" / "components" / "core.js"
)
NODE = shutil.which("node")

SCRIPT = """
const vm = require("vm");
const ctx = {
  window: { shuzi: { format: { amount: String, percent: String } } },
  document: { readyState: "complete", querySelector: () => null },
  getComputedStyle: () => ({ getPropertyValue: () => "" }),
};
vm.createContext(ctx);
vm.runInContext(require("fs").readFileSync(process.argv[process.argv.length - 1], "utf8"), ctx);
const t = ctx.window.shuzi.components._test;
const out = {};

const combo = { xAxis: { type: "category" }, yAxis: [{ name: "元" }, { name: "元" }] };
t.tidyAxes(combo, { "y-title": "元" });
out.combo = combo;

const multiples = { yAxis: [0, 1, 2].map((g) => ({ name: "元", gridIndex: g })) };
t.tidyAxes(multiples, { "y-title": "元" });
out.multiples = multiples.yAxis.map((a) => a.name);

const spark = { grid: { left: 2 }, xAxis: { show: false }, yAxis: { show: false } };
t.tidyAxes(spark, {});
out.spark = spark.grid.containLabel;
const shown = { grid: { left: 2 }, xAxis: { show: false }, yAxis: {} };
t.tidyAxes(shown, {});
out.shown = shown.grid.containLabel;

const annotation = { measures: {
  "orders.gmv": { title: "销售额" }, "returns.gmv": { shortTitle: "销售额" }, "orders.n": { title: "订单数" } } };
const kit = t.chartKit({ props: {}, host: {} }, { annotation });
out.labels = ["orders.gmv", "returns.gmv", "orders.n"].map(kit.label);
console.log(JSON.stringify(out));
"""


@requires(NODE is None, "没有 Node")
def test_chart_display() -> None:
    run = subprocess.run(
        [NODE, "-e", SCRIPT, str(CORE)], capture_output=True, text=True, check=True
    )
    out = json.loads(run.stdout)
    assert out["combo"]["yAxis"][0]["name"] == "元"
    assert "name" not in out["combo"]["yAxis"][1]
    assert out["multiples"] == ["元", "元", "元"]
    assert out["spark"] is False
    assert out.get("shown") is None
    assert out["labels"] == ["销售额（orders.gmv）", "销售额（returns.gmv）", "订单数"]
