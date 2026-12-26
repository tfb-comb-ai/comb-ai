









import assert from "node:assert/strict";
import { chromium } from "playwright";

import { createCodeFixture } from "./code-fixtures.mjs";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const SPACE = "visual-space";
const EXPLORE = "finance__revenue";
const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-gpu"],
  ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
});
const errors = [];

const chart = () => ({
  kind: "chart",
  binding: { kind: "cube", model: { id: "finance" }, view_name: "revenue" },
  config: {
    tableName: EXPLORE,
    metricQuery: {
      exploreName: EXPLORE,
      dimensions: ["revenue_region"],
      metrics: ["revenue_amount"],
      filters: {},
      sorts: [{ fieldId: "revenue_amount", descending: true }],
      tableCalculations: [],
      limit: 500,
    },
    chartConfig: { type: "table" },
  },
});
const problem = (code, name, over = {}) => ({
  kind: "chart",
  code,
  name,
  error_type: "metric",
  location: "指标",
  field: "revenue_amount",
  message: "指标「revenue_amount」在模型里找不到",
  explore: EXPLORE,
  suggestion: "revenue_sales",
  suggestion_label: "销售金额",
  ...over,
});
const PUBLISHED = [
  {
    id: "finance",
    name: "财务",
    semantic_revision: "r",
    views: ["revenue"],
    release_id: "rel",
    artifact_id: "art",
    members: [
      {
        name: "revenue",
        title: "收入",
        description: "",
        dimensions: [{ name: "region", label: "地区", type: "string", description: "" }],
        measures: [
          { name: "sales", label: "销售金额", type: "number", description: "" },
          { name: "n", label: "笔数", type: "number", description: "" },
        ],
      },
    ],
  },
];

async function session({ ready }) {
  const code = createCodeFixture({
    spaceId: SPACE,
    datasets: {},
    charts: { alpha: chart(), beta: chart() },
  });
  code.setApplyReady(ready);
  code.setProblems([
    problem("alpha", "甲"),
    problem("beta", "乙", { error_type: "sorting", location: "排序" }),
    {
      kind: "model",
      code: "finance",
      name: "财务",
      error_type: "binding",
      location: "表「orders」",
      table: "gone",
      message: "绑定的数据集里没有表「gone」",
    },
  ]);
  const context = await browser.newContext({
    viewport: { width: 1440, height: 950 },
    locale: "zh-CN",
  });
  await installVisualFixtures(context, { code, permissions: ["code.view", "code.edit"] });
  await context.route("**/api/v1/semantic-models/published", (route) =>
    route.fulfill({ json: PUBLISHED }),
  );
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  await page.goto(`${base}/admin/collections/edit?id=sales_prep`, {
    waitUntil: "domcontentloaded",
    timeout: 180_000,
  });
  await page.getByTestId("nav-history").waitFor({ timeout: 120_000 });
  await page.waitForTimeout(3000);
  await page.getByTestId("nav-problems").click();
  const dialog = page.getByTestId("problems-dialog");
  await dialog.waitFor();
  return { code, context, page, dialog };
}

async function fixAll(page, dialog) {
  assert.equal(
    await dialog.getByTestId("problem-fix").count(),
    2,
    "两条字段问题能修，模型的问题不能",
  );
  assert.match(
    await dialog.getByTestId("problem-suggestion").first().innerText(),
    /可能已改名为「销售金额」/,
  );
  await dialog.getByTestId("problem-fix").first().click();
  const fix = page.getByTestId("fix-dialog");
  await fix.waitFor();

  await fix
    .getByTestId("fix-target")
    .getByText(/revenue_sales/)
    .waitFor({ timeout: 30_000 });
  assert.match(await fix.getByTestId("fix-suggestion").innerText(), /销售金额/);
  assert.match(
    await fix.getByTestId("fix-target").innerText(),
    /销售金额 · revenue_sales/,
    "默认选中建议",
  );
  await fix.getByText("修复所有同样的引用（2 处）").click();
  await fix.getByTestId("fix-preview-button").click();
  const previews = fix.getByTestId("fix-preview");
  await previews.nth(1).waitFor({ timeout: 30_000 });
  assert.deepEqual(
    await previews.evaluateAll((els) => els.map((e) => [e.dataset.code, e.dataset.changed])),
    [
      ["alpha", "true"],
      ["beta", "true"],
    ],
  );
  await fix.locator(".cm-content").first().waitFor({ timeout: 30_000 });
  await fix.getByTestId("fix-apply").click();
  await fix.waitFor({ state: "detached", timeout: 30_000 });
}


{
  const { code, context, page, dialog } = await session({ ready: true });
  await fixAll(page, dialog);
  const applied = code.writes.filter((w) => w.kind === "apply");
  assert.equal(applied.length, 1, "一次应用");
  const items = applied[0].body.items;
  assert.deepEqual(
    items.map((i) => i.code),
    ["alpha", "beta"],
  );
  for (const item of items) {
    assert.deepEqual(item.definition.config.metricQuery.metrics, ["revenue_sales"]);
    assert.deepEqual(item.definition.config.metricQuery.sorts, [
      { fieldId: "revenue_sales", descending: true },
    ]);
    assert.deepEqual(
      item.definition.config.metricQuery.dimensions,
      ["revenue_region"],
      "别的字段不动",
    );
    assert.ok(Object.keys(item.base).length > 0, "基线是线上文件");
  }
  assert.equal(code.writes.filter((w) => w.method === "PUT").length, 0, "不写草稿");
  await context.close();
}


{
  const { code, context, page, dialog } = await session({ ready: false });
  await fixAll(page, dialog);
  assert.equal(code.writes.filter((w) => w.kind === "apply").length, 0, "不走应用");
  const puts = code.writes.filter(
    (w) => w.method === "PUT" && /\/changes\/[^/]+\/resources\/chart\//.test(w.path),
  );
  assert.deepEqual(
    puts.map((w) => w.path.split("/").pop()),
    ["alpha", "beta"],
  );
  assert.deepEqual(puts[0].body.definition.config.metricQuery.metrics, ["revenue_sales"]);
  await page.getByText("已修复，存进了你的草稿，发布后生效").waitFor({ timeout: 10_000 });
  await context.close();
}

assert.deepEqual(errors, []);
await browser.close();
console.log("✅ problem-fix-smoke 通过");
