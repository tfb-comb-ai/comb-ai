








import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

import { createCodeFixture } from "./code-fixtures.mjs";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const shots = process.env.SHOT_DIR;
if (shots) mkdirSync(shots, { recursive: true });
const ID = "shops_upload";
const now = new Date().toISOString();

const mine = {
  id: ID,
  name: "门店清单",
  space_id: "visual-space",
  space_name: "个人空间",
  space_kind: "personal",
  rows: 3,
  uploaded_at: now,
  last_used_at: now,
  created_at: now,
  created_by: "演示用户",
};
const spec = {
  id: ID,
  name: "门店清单",
  description: "本地文件上传: 工作簿1.xlsx",
  knowledge: "门店主数据；status 0 是已关店",
  value_labels: { status: { 0: "已关店", 1: "营业" } },
  localizations: {},
  tags: [],
  space_id: "visual-space",
  table: ID,
  primary_key: [],
  columns: [
    { column: "shop", label: "门店", type: "string" },
    { column: "status", label: "状态", type: "integer", description: "营业状态" },
  ],
  uploads: true,
  enabled: true,
  origin: "shared",
};
const profile = {
  table: ID,
  name: "门店清单",
  version: "v1",
  rows: 3,
  description: spec.description,
  knowledge: spec.knowledge,
  key_candidates: ["shop"],
  columns: [
    {
      name: "shop",
      label: "门店",
      type: "string",
      physical_type: "VARCHAR",
      description: "",
      values: {},
      examples: ["上海一店", "北京二店"],
      nulls: 0,
      distinct: 3,
      min: null,
      max: null,
      unique: true,
    },
    {
      name: "status",
      label: "状态",
      type: "integer",
      physical_type: "BIGINT",
      description: "营业状态",
      values: { 0: "已关店", 1: "营业" },
      examples: ["0", "1"],
      nulls: 1,
      distinct: 2,
      min: "0",
      max: "1",
      unique: false,
    },
  ],
};

const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-gpu"],
  ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
});
const context = await browser.newContext({
  viewport: { width: 1600, height: 900 },
  locale: "zh-CN",
});
await installVisualFixtures(context, { code: createCodeFixture() });
const profileCalls = [];
await context.route("**/api/v1/**", async (route) => {
  const path = new URL(route.request().url()).pathname.replace("/api/v1", "");
  const json = (body, status = 200) => route.fulfill({ status, json: body });
  if (path === "/datasets/mine") return json([mine]);
  if (path === `/datasets/${ID}`) return json(spec);
  if (path === `/datasets/${ID}/versions`)
    return json([{ version_id: "v1", is_current: true, status: "ready", created_at: now }]);
  if (path === `/table-data/${ID}/profile`) {
    profileCalls.push(path);
    return json(profile);
  }
  if (path === `/platform/storage/${ID}/versions/v1/tables/${ID}/rows`)
    return json({
      columns: [
        { column: "shop", type: "string", nullable: true },
        { column: "status", type: "integer", nullable: true },
      ],
      rows: [
        { shop: "上海一店", status: "1" },
        { shop: "北京二店", status: "0" },
        { shop: "广州三店", status: null },
      ],
      total_rows: 3,
      matched_rows: 3,
      available_rows: 3,
      complete: true,
      has_more: false,
      page: 1,
      page_size: 200,
    });
  if (/^\/spaces\/[^/]+\/files$/.test(path))
    return json({ items: [], total: 0, limit: 200, offset: 0 });
  if (path.startsWith("/assistant/")) {
    const a = path.replace("/assistant", "");
    if (a === "/options") return json({ models: [], default_model: null, examples: [] });
    if (a === "/sessions") return json([]);
    return json([]);
  }
  return route.fallback();
});

const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
const shot = (name) => (shots ? page.screenshot({ path: join(shots, `${name}.png`) }) : null);

await page.goto(`${base}/`, { waitUntil: "domcontentloaded", timeout: 180_000 });
const entry = page.locator(`[data-table="${ID}"] button`).first();
await entry.waitFor({ timeout: 90_000 });
await entry.click();


await page.getByRole("heading", { name: "门店清单" }).waitFor();
assert.equal(new URL(page.url()).pathname, "/");
for (const text of [
  "本地文件上传",
  "演示用户",
  "本地文件上传: 工作簿1.xlsx",
  "门店主数据；status 0 是已关店",
])
  await page.getByText(text, { exact: true }).first().waitFor();
await page.getByText("BIGINT").waitFor();
await shot("1-details");


await page.locator('[data-action="table-value-labels"]').click();
const dialog = page.getByRole("dialog");
await dialog.getByText("已关店", { exact: true }).waitFor();
await dialog.getByRole("button", { name: "取消" }).click();


await page.locator('[data-section="preview"]').click();
await page.getByText("广州三店").waitFor();
await shot("2-preview");
await page.locator('[data-section="features"]').click();
const features = page.locator('[data-slot="table-features"]');
await features.getByText("33.3%").waitFor();
await features.getByText("上海一店、北京二店").waitFor();
await shot("3-features");
assert.ok(profileCalls.length >= 1);


await page.locator('[data-action="table-notes-edit"]').click();
await page.locator('[data-slot="table-knowledge"]').fill("门店主数据；改过了");
await page.locator('[data-action="table-value-labels"]').first().click();
await dialog.getByRole("button", { name: "添加一条" }).click();
await dialog.getByLabel("字段值").last().fill("2");
await dialog.getByLabel("别名 / 含义").last().fill("装修中");
await dialog.locator('[data-action="value-labels-ok"]').click();
await shot("4-editing");
await page.locator('[data-action="table-notes-save"]').click();
await page.getByText("这张表还没纳入代码仓库").waitFor();

assert.deepEqual(errors, []);
console.log("my-table-detail smoke ok");
await browser.close();
