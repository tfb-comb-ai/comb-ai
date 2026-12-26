









import assert from "node:assert/strict";
import { chromium } from "playwright";

import { createCodeFixture } from "./code-fixtures.mjs";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const SPACE = "visual-space";
const column = { column: "amount", type: "decimal", precision: 38, scale: 6 };
const table = {
  id: "orders",
  name: "订单",
  source: { kind: "date_table", start: "2026-01-01", end: "2026-01-31", grain: "day" },
  columns: [column],
  grain: [],
  storage_mode: "materialized",
};
const code = createCodeFixture({
  spaceId: SPACE,
  datasets: {
    sales_prep: { id: "sales_prep", name: "销售数据准备", space_id: SPACE, tables: [table] },
  },
  models: {
    visual_model: { id: "visual_model", name: "可视模型", native: { cubes: [], views: [] } },
  },
  workflows: {
    visual: {
      name: "估值数据核对",
      description: "",
      schedule: null,
      error_handlers: [],
      lane: "",
      timeout_seconds: 0,
      spec: {
        nodes: [
          { id: "start", kind: "start", label: "开始", config: {}, position: { x: 100, y: 80 } },
          { id: "end", kind: "end", label: "结束", config: {}, position: { x: 100, y: 340 } },
        ],
        edges: [],
      },
    },
  },
});
const changeId = code.openChange("补订单表");

const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-gpu"],
  ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
});
const context = await browser.newContext({
  viewport: { width: 1440, height: 950 },
  locale: "zh-CN",
});
await installVisualFixtures(context, { code });
const now = () => new Date().toISOString();
await context.route("**/api/v1/assistant/**", (route) => {
  const request = route.request();
  const path = new URL(request.url()).pathname.replace("/api/v1/assistant", "");
  if (path === "/sessions" && request.method() === "GET") return route.fulfill({ json: [] });
  if (path === "/options")
    return route.fulfill({
      json: { models: [], modes: [], default_model: null, default_mode: "ask" },
    });
  return route.fulfill({
    status: 404,
    json: { error: { code: "NOT_FOUND", message: `${path} ${now()}` } },
  });
});

await context.route(`**/api/v1/spaces/${SPACE}/code/changes/${changeId}/check`, (route) =>
  route.fulfill({ json: { issues: [] } }),
);
await context.route(`**/api/v1/spaces/${SPACE}/code/changes/${changeId}/impact`, (route) =>
  route.fulfill({ json: { changed: [], affected: [] } }),
);
await context.route(`**/api/v1/spaces/${SPACE}/code/history**`, (route) =>
  route.fulfill({ json: [] }),
);
const page = await context.newPage();
const problems = [];
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));

const dockButton = page.locator('[data-slot="assistant-dock-button"]');
const dockPanel = page.locator('[data-slot="assistant-dock"]');
const tags = page.locator('[data-slot="context-tag"]');

const open = async (path) => {
  await page.goto(base + path, { waitUntil: "domcontentloaded", timeout: 180_000 });
  await dockButton.waitFor({ timeout: 120_000 }).catch(async (error) => {
    await page.screenshot({ path: process.env.SHOT_FAIL || "/tmp/factory-smoke-fail.png" });
    throw new Error(
      `${path}: 没有“打开助手面板”按钮（${error.message.split("\n")[0]}）\n${problems.join("\n")}`,
    );
  });


  for (let stable = 0, i = 0; stable < 2 && i < 20; i++) {
    await page.evaluate(() => {
      const button = document.querySelector('[data-slot="assistant-dock-button"]');
      if (button) button.dataset.settle = "1";
    });
    await page.waitForTimeout(1500);
    stable = (await page.locator("[data-settle='1']").count()) ? stable + 1 : 0;
  }
  await dockButton.waitFor({ timeout: 60_000 });
  if (!(await dockPanel.isVisible())) await dockButton.click();
  await dockPanel.locator('[data-slot="composer-editor"]').first().waitFor({ timeout: 60_000 });
};
const labels = async () => (await tags.locator("span.truncate").allTextContents()).sort();


await open("/admin/collections/edit?id=sales_prep");
await tags.first().waitFor({ timeout: 60_000 });
assert.deepEqual(await labels(), ["数据集·销售数据准备"]);


await open("/workflows/edit?id=visual");
await tags.first().waitFor({ timeout: 60_000 });
assert.deepEqual(await labels(), ["工作流·估值数据核对"]);


await open("/models/edit?id=visual_model");
await tags.first().waitFor({ timeout: 60_000 });
assert.deepEqual(await labels(), ["语义模型·可视模型"]);


await open("/workflows");
assert.equal(await tags.count(), 0, "工作流列表没有选中项，不该登记上下文");


await open("/data-factory");
assert.equal(await tags.count(), 0, "数据工厂没选中任何一项，不该登记上下文");


await open(`/code?change=${changeId}`);
await tags.first().waitFor({ timeout: 60_000 });
assert.deepEqual(await labels(), ["变更·补订单表"]);

assert.deepEqual(problems, []);
await browser.close();
console.log("assistant-factory-smoke: ok");
