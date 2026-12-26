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
  viewport: { width: 1440, height: 1100 },
});
await installVisualFixtures(context, { code });
const page = await context.newPage();
page.setDefaultTimeout(15000);
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
const asset = {
  id: "storage_smoke",
  table: "storage_smoke",

  space_id: spaceId,
  name: "客户信息",
  primary_key: ["id"],
  columns: [{ column: "id", type: "string", nullable: false }],
};
const timestamp = "2026-09-23T00:00:00Z";
let overviewError = false;
await page.route("**/api/v1/**", async (route) => {
  const request = route.request();
  const path = new URL(request.url()).pathname.replace("/api/v1", "");
  const reply = (json, status = 200) => route.fulfill({ status, json });
  const handled = code.handle(request.method(), path, request.postDataJSON?.());
  if (handled) return fulfillCode(route, handled);
  if (path === "/datasets") return reply([asset]);
  if (path === `/dataset-assets/${asset.id}`) return reply({ dataset: asset, revision: 1 });
  if (path.includes("/versions")) return reply([]);
  if (path === `/dataset-assets/${asset.id}/storage`) {
    if (overviewError) return reply({ detail: "概览暂不可用" }, 503);
    return reply({
      sources: [],
      updates: [
        {
          kind: "collection",
          resource_id: "source_collection",
          name: "客户准备",
          detail: "曾产出此表；在数据集准备流程中修改来源并重新发布、刷新。",
        },
        {
          kind: "workflow",
          resource_id: "source_flow",
          name: "客户同步",
          detail: "已发布配置了写入此表；不证明当前版本来自该流程。",
        },
      ],
      versions: [
        {
          version_id: "v2",
          created_at: timestamp,
          is_current: true,
          row_count: 5,
          query_copy_at: null,
        },
        {
          version_id: "v1",
          created_at: timestamp,
          is_current: false,
          row_count: 3,
          query_copy_at: timestamp,
        },
      ],
    });
  }
  return route.fallback();
});
try {
  await page.goto(base + `/admin/datasets/edit?id=${asset.id}`);
  await page.getByRole("tab", { name: "来源与存储", exact: true }).click();
  await page
    .getByText("未找到当前版本可见的来源记录，不能根据保存位置推断原始来源。", { exact: true })
    .waitFor();
  assert.equal(await page.getByText("登记存储目标", { exact: true }).count(), 0);
  assert.equal(await page.getByRole("cell", { name: "平台分析数据库", exact: true }).count(), 1);
  await page
    .getByText("当前版本尚未登记查询副本；不能据此认定该版本已可用于正式分析。", { exact: true })
    .waitFor();
  assert.equal(
    await page.getByRole("link", { name: "进入数据集：客户准备" }).getAttribute("href"),
    "/admin/collections/edit?id=source_collection",
  );
  assert.equal(
    await page.getByRole("link", { name: "进入工作流：客户同步" }).getAttribute("href"),
    "/workflows/edit?id=source_flow",
  );

  assert.equal(await page.getByRole("button", { name: "开始复制", exact: true }).count(), 0);
  assert.equal(await page.getByText("已有外部表登记（全局配置）", { exact: true }).count(), 0);
  if (process.env.SHOT_PATH) await page.screenshot({ path: process.env.SHOT_PATH, fullPage: true });
  overviewError = true;
  await page.getByRole("button", { name: "刷新状态", exact: true }).click();
  await page.getByText(/来源与存储加载失败/).waitFor({ timeout: 20000 });
  assert.equal(await page.getByText(/未找到当前版本可见的来源记录/).count(), 0);
  overviewError = false;
  await page.getByRole("button", { name: "重试", exact: true }).click();
  await page.getByRole("button", { name: "查看数据集引用", exact: true }).click();
  assert.equal(
    await page.getByRole("tab", { name: "数据集引用", exact: true }).getAttribute("data-state"),
    "active",
  );
  assert.deepEqual(errors, []);
  console.log("PASS: 未知来源、版本对应、更新入口、没有复制入口、概览错误与引用跳转");
} finally {
  await browser.close();
}
