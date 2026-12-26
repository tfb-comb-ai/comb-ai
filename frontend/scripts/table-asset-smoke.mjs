import assert from "node:assert/strict";
import { chromium } from "playwright";
import { installVisualFixtures } from "./visual-fixtures.mjs";
import { createCodeFixture, fulfillCode } from "./code-fixtures.mjs";



const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";

const spaceId = "visual-space";
const code = createCodeFixture({ spaceId });
const browser = await chromium.launch();
const context = await browser.newContext({
  locale: "zh-CN",
  viewport: { width: 1440, height: 1000 },
});
await installVisualFixtures(context, { code });
const page = await context.newPage();
page.setDefaultTimeout(10000);
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
const legacy = {
  id: "smoke_asset",
  name: "旧表资产",
  table: "smoke_asset",

  space_id: spaceId,

  columns: [
    { column: "id", type: "string", nullable: false },
    { column: "parent_id", type: "string", nullable: true },
  ],
  primary_key: ["id"],
  retention: { keep_all_days: 7, keep_daily_days: 90, keep_monthly_months: 24 },
};
const detailRequests = [];
let referenceMode = "rows";
const referenceRows = [
  {
    collection_id: "orders",
    collection_name: "订单数据集",
    table_id: "detail",
    table_name: "订单明细",
    reference_kind: "table_asset",
    stage: "published",
    revision: 2,
  },
  {
    collection_id: "orders",
    collection_name: "订单数据集",
    table_id: "summary",
    table_name: "汇总",
    reference_kind: "sql_input",
    stage: "draft",
    revision: 3,
  },
  {
    collection_id: "orders",
    collection_name: "订单数据集",
    table_id: "detail",
    table_name: "订单明细",
    reference_kind: "table_asset",
    stage: "historical",
    revision: 1,
  },
];
await page.route("**/api/v1/**", async (route) => {
  const request = route.request();
  const path = new URL(request.url()).pathname.replace("/api/v1", "");
  const reply = (body) => route.fulfill({ json: body });
  const handled = code.handle(request.method(), path, request.postDataJSON?.());
  if (handled) return fulfillCode(route, handled);

  if (path === "/spaces/" + spaceId + "/resources/table/smoke_asset/access")
    return reply({
      kind: "table",
      resource_id: "smoke_asset",
      space_id: spaceId,
      inherit: true,
      grants: [],
      inherited_grants: [],
      allowed_actions: ["view", "edit", "delete", "manage", "export", "preview"],
      revision: 1,
      explanation: [],
      grant_subjects: [],
      grantable_actions: [],
      grantable_actions_by_scope: { self: [], self_and_descendants: [], descendants: [] },
    });
  if (path === "/dataset-assets/smoke_asset/collection-references") {
    if (referenceMode === "error")
      return route.fulfill({ status: 503, json: { detail: "暂时不可用" } });
    return reply(referenceMode === "empty" ? [] : referenceRows);
  }
  if (path === "/datasets")
    return reply([legacy, { ...legacy, id: "parent", table: "parent", name: "上级" }]);
  if (path === "/dataset-assets/smoke_asset") return reply({ dataset: legacy, revision: 1 });
  const detail = /\/versions\/([^/]+)\/tables\//.exec(path);
  if (detail) {
    detailRequests.push(detail[1]);
    return reply({ columns: ["id"], sample: [{ id: "x" }], rows: 1 });
  }
  if (path === "/datasets/smoke_asset/versions")
    return reply([
      {
        version_id: "v20260102T030405",
        is_current: true,
        status: "ready",
        created_at: "2026-01-02T03:04:05Z",
      },
      {
        version_id: "v20250101T010101",
        is_current: false,
        status: "ready",
        created_at: "2025-01-01T01:01:01Z",
      },
    ]);
  if (path.includes("/versions")) return reply([]);
  return route.fallback();
});
try {
  await page.goto(base + "/admin/datasets/edit?new=1");
  await page.getByRole("tab", { name: "基本信息", exact: true }).waitFor();
  assert.equal(await page.getByRole("tab", { name: "建模", exact: true }).count(), 0);
  assert.equal(await page.locator("#d-kind").count(), 0);
  await page.getByRole("tab", { name: "表结构", exact: true }).click();
  await page.getByRole("button", { name: "添加列", exact: true }).waitFor();
  assert.equal(await page.getByText("旧版兼容配置", { exact: true }).count(), 0);
  assert.equal(await page.getByRole("button", { name: "添加关联", exact: true }).count(), 0);

  await page.goto(base + "/admin/datasets/edit?id=smoke_asset");
  await page.getByLabel("名称", { exact: true }).fill("调整后的表资产");
  await page.getByRole("tab", { name: "表结构", exact: true }).click();
  assert.equal(await page.getByText("旧版兼容配置", { exact: true }).count(), 0);
  assert.equal(await page.locator("#d-kind").count(), 0);
  assert.equal(await page.getByRole("button", { name: "添加关联", exact: true }).count(), 0);
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page
    .getByText(/已保存到草稿/)
    .first()
    .waitFor();

  const saved = code.writes.find((w) => w.method === "PUT" && w.kind === "table");
  assert.equal(saved.code, "smoke_asset");
  assert.deepEqual(saved.body.base, {});
  assert.equal(saved.body.definition.name, "调整后的表资产");
  assert.deepEqual(saved.body.definition.columns, legacy.columns);
  assert.deepEqual(saved.body.definition.primary_key, legacy.primary_key);
  await page.getByRole("tab", { name: "数据集引用", exact: true }).click();
  await page.getByText("数据集引用（1 个数据集）", { exact: true }).waitFor();
  assert.equal(await page.getByRole("cell", { name: "SQL 输入", exact: true }).count(), 1);
  assert.equal(await page.getByRole("cell", { name: "当前发布 · r2", exact: true }).count(), 1);
  assert.equal(await page.getByRole("cell", { name: "历史发布 · r1", exact: true }).count(), 1);
  assert.equal(
    await page.getByRole("link", { name: "订单数据集", exact: true }).first().getAttribute("href"),
    "/admin/collections/edit?id=orders",
  );
  referenceMode = "empty";
  await page.getByRole("button", { name: "刷新引用", exact: true }).click();
  await page.getByText("在可见数据集的草稿和发布修订中未找到直接引用。", { exact: true }).waitFor();
  referenceMode = "error";
  await page.getByRole("button", { name: "刷新引用", exact: true }).click();
  await page.getByText(/引用情况加载失败/).waitFor({ timeout: 20000 });

  detailRequests.length = 0;
  await page.goto(base + "/admin/datasets/edit?id=smoke_asset&version=v20250101T010101");
  await page.getByText("非当前版本，版本 2025-01-01 01:01:01", { exact: false }).waitFor();
  assert.equal(
    await page.getByRole("tab", { name: "数据预览", exact: true }).getAttribute("aria-selected"),
    "true",
  );
  assert.deepEqual([...new Set(detailRequests)], ["v20250101T010101"]);
  assert.equal(await page.getByText("当前版本 2026-01-02", { exact: false }).count(), 0);
  assert.deepEqual(errors, []);
  console.log(
    "PASS: 新建资产无语义配置；已有资产无兼容入口；老表保存进变更；引用列表去重、修订区分、跳转、空态与错误态",
  );
} finally {
  await browser.close();
}
