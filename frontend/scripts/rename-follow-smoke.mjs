








import assert from "node:assert/strict";
import { chromium } from "playwright";

import { installModelFixtures } from "./semantic-model-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const ID = "rename_smoke";
const EXPLORE = `${ID}__sales`;
const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-gpu"],
  ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
});
const problems = [];
const context = await browser.newContext({
  locale: "zh-CN",
  viewport: { width: 1440, height: 950 },
});
const state = await installModelFixtures(context, ID);
const code = state.code;
code.setApplyReady(true);
code.setModelApplyReady(true);
const chart = {
  kind: "chart",
  binding: { kind: "cube", model: { id: ID }, view_name: "sales" },
  config: {
    tableName: EXPLORE,
    metricQuery: {
      exploreName: EXPLORE,
      dimensions: ["sales_region"],
      metrics: ["sales_count"],
      filters: {},
      sorts: [{ fieldId: "sales_count", descending: true }],
      tableCalculations: [],
      limit: 500,
    },
    chartConfig: { type: "table" },
    tableConfig: { columnOrder: ["sales_region", "sales_count"] },
  },
};
code.resources.set("chart/c1", { definition: chart, name: "订单数图", version: 1 });
const RENAMES = [{ explore: EXPLORE, type: "field", old: "sales_count", new: "sales_orders" }];
const follow = (included) => [
  { kind: "chart", code: "c1", name: "订单数图", included, auto: false, changes: [] },
];
code.setCheck({ renames: RENAMES, follow: follow(true) });
const checks = [];
await context.route("**/api/v1/spaces/*/code/apply/check", async (route) => {
  const body = route.request().postDataJSON();
  checks.push(body);
  if (body.followers?.length) return route.fallback();
  return route.fulfill({
    json: {
      check_id: "first",
      base_commit: "0".repeat(40),
      blockers: [
        { kind: "breaks_reports", message: "这次改动会让 1 份报表打不开或缺字段", paths: ["c1"] },
      ],
      broken: [],
      hidden_broken: 0,
      recreated: [],
      hidden_recreated: 0,
      using: 1,
      renames: RENAMES,
      follow: follow(false),
    },
  });
});

const page = await context.newPage();
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
await page.goto(`${base}/models/edit?id=${ID}`, {
  waitUntil: "domcontentloaded",
  timeout: 180_000,
});
await page.locator('.react-flow__node[data-id="orders"]').waitFor({ timeout: 120_000 });
await page.waitForTimeout(3000);

await page.locator('.react-flow__node[data-id="orders"]').click();
await page.keyboard.press("ControlOrMeta+c");
await page.keyboard.press("ControlOrMeta+v");
await page.locator('.react-flow__node[data-id="orders_2"]').waitFor();
await page.getByRole("button", { name: "应用", exact: true }).click();

const dialog = page.getByTestId("apply-dialog");
const followBox = dialog.getByTestId("apply-follow");
await followBox.waitFor({ timeout: 30_000 });
assert.equal(checks.length, 2, "先检查一次，带上改写好的图表再检查一次");
const sent = checks[1].followers;
assert.equal(sent.length, 1);
assert.equal(sent[0].code, "c1");
assert.deepEqual(
  sent[0].base,
  code.handle("GET", `/spaces/visual-space/code/resources/chart/c1`).body.files,
);
const query = sent[0].definition.config.metricQuery;
assert.deepEqual(query.metrics, ["sales_orders"], "度量跟着改名");
assert.deepEqual(query.sorts, [{ fieldId: "sales_orders", descending: true }], "排序跟着改");
assert.deepEqual(query.dimensions, ["sales_region"], "没改名的不动");
assert.deepEqual(sent[0].definition.config.tableConfig.columnOrder, [
  "sales_region",
  "sales_orders",
]);
assert.match(await followBox.innerText(), /会自动跟着改/);
assert.match(await followBox.innerText(), /sales_count → sales_orders/);
assert.match(await followBox.innerText(), /订单数图/);
assert.equal(await dialog.getByTestId("apply-blocker").count(), 0, "带上之后没有阻断");

await dialog.getByTestId("apply-submit").click();
await dialog.waitFor({ state: "detached", timeout: 10_000 });
const applied = code.writes.filter((w) => w.kind === "apply");
assert.equal(applied.length, 1);
assert.deepEqual(applied[0].body.followers, sent, "应用请求带着同一份改写结果");

assert.deepEqual(problems, []);
await browser.close();
console.log("✅ rename-follow-smoke 通过");
