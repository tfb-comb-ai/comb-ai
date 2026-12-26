








import assert from "node:assert/strict";
import { chromium } from "playwright";

import { createCodeFixture, reportIdOf } from "./code-fixtures.mjs";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const SPACE = "visual-space";

const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-gpu"],
  ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
});
const errors = [];

async function session(code) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 950 },
    locale: "zh-CN",
  });
  await installVisualFixtures(context, { code, permissions: ["code.view", "code.edit"] });
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  await page.goto(`${base}/admin/collections/edit?id=sales_prep`, {
    waitUntil: "domcontentloaded",
    timeout: 180_000,
  });

  await page.getByTestId("nav-history").waitFor({ timeout: 120_000 });
  await page.waitForTimeout(3000);
  return { page, context };
}


{
  const code = createCodeFixture({ spaceId: SPACE, datasets: {} });
  const { page, context } = await session(code);
  assert.equal(await page.getByTestId("nav-problems").count(), 0, "没有问题时不出现入口");
  await context.close();
}


const code = createCodeFixture({ spaceId: SPACE, datasets: {} });
code.setProblems([
  {
    kind: "chart",
    code: "monthly",
    name: "月度收入",
    error_type: "metric",
    location: "指标",
    field: "revenue_total",
    message: "指标「revenue_total」在模型里找不到",
    file: "chart.yaml",
    pointer: "/config/metricQuery/metrics/0",
  },
  {
    kind: "chart",
    code: "monthly",
    name: "月度收入",
    error_type: "filter",
    location: "筛选",
    field: "revenue_region",
    message: "筛选用的字段「revenue_region」在模型里找不到",
  },
  {
    kind: "model",
    code: "finance",
    name: "财务模型",
    error_type: "binding",
    location: "表「orders」",
    table: "gone",
    message: "绑定的数据集「sales」里没有表「gone」",
  },
]);
const { page } = await session(code);
const entry = page.getByTestId("nav-problems");
await entry.waitFor({ timeout: 60_000 });
assert.match(await entry.getAttribute("aria-label"), /发现 3 处问题/);
await entry.click();
const dialog = page.getByTestId("problems-dialog");
await dialog.waitFor();

assert.match(await dialog.getByTestId("problems-checked").innerText(), /c0ffee1/);
const list = dialog.getByTestId("problems-list");
await list.waitFor();
const groups = list.locator(":scope > li");
assert.equal(await groups.count(), 2, "按资源分成两组");
const chart = groups.filter({ hasText: "月度收入" });
assert.match(await chart.innerText(), /图表/);
assert.match(await chart.innerText(), /指标「revenue_total」在模型里找不到/);
assert.match(await chart.innerText(), /筛选用的字段「revenue_region」/);
assert.equal(
  await chart.locator("[data-pointer='/config/metricQuery/metrics/0']").count(),
  1,
  "每条问题带着它在文件里的位置",
);
const reportId = reportIdOf(SPACE, "chart", "monthly");
await page.waitForFunction(
  (id) =>
    [...document.querySelectorAll("[data-testid=problems-list] a")].some((a) =>
      a.getAttribute("href")?.includes(id),
    ),
  reportId,
  { timeout: 10_000 },
);
const model = groups.filter({ hasText: "财务模型" });
assert.equal(
  await model.getByRole("link", { name: "打开" }).getAttribute("href"),
  "/models/edit?id=finance",
);


await dialog.getByRole("button", { name: "模型与数据集", exact: true }).click();
assert.equal(await groups.count(), 1);
assert.match(await groups.first().innerText(), /财务模型/);
await dialog.getByRole("button", { name: "报表", exact: true }).click();
assert.equal(await groups.count(), 1);
assert.match(await groups.first().innerText(), /月度收入/);

assert.deepEqual(errors, []);
await browser.close();
console.log("problems-smoke: ok");
