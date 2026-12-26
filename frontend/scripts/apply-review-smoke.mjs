






import assert from "node:assert/strict";
import { chromium } from "playwright";

import { createCodeFixture, fulfillCode, selectChange } from "./code-fixtures.mjs";
import { countShells, installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const ID = "apply_ds";
const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-gpu"],
  ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
});
const problems = [];

async function setup() {
  const context = await browser.newContext({
    locale: "zh-CN",
    viewport: { width: 1440, height: 950 },
  });
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
  await installVisualFixtures(context);
  const code = createCodeFixture({
    datasets: {
      [ID]: {
        id: ID,
        name: "应用验收",
        space_id: "visual-space",
        tables: [
          {
            id: "orders",
            name: "订单",
            source: { kind: "sql", sql: "SELECT 1 AS id", inputs: [], query_context: {} },
            columns: [{ column: "id", type: "integer", nullable: true }],
            grain: [],
            storage_mode: "query_ref",
            readiness: "ready",
          },
        ],
      },
    },
  });

  code.setApplyReady(false, "这个空间要求发布前有人批准");
  code.setModelApplyReady(false);
  code.setReviewRequired(true);
  await selectChange(context, {
    tenant: undefined,
    actorType: "user",
    actorId: "visual-review",
    spaceId: "visual-space",
    changeId: code.openChange(),
  });
  const page = await context.newPage();
  const shells = await countShells(page);
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  await page.route("**/api/v1/**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace("/api/v1", "");
    let body;
    try {
      body = req.postDataJSON();
    } catch {}
    const handled = code.handle(req.method(), path, body, new URL(req.url()).searchParams);
    if (handled) return fulfillCode(route, handled);
    if (path === `/dataset-collections/${ID}`)
      return route.fulfill({
        status: 404,
        json: { error: { code: "NOT_FOUND", message: "数据集不存在", request_id: "v" } },
      });
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method())) return route.abort();
    return route.fallback();
  });
  await page.goto(`${base}/admin/collections/edit?id=${ID}`);
  const list = page.getByRole("navigation", { name: "数据集表列表" });
  try {
    await list.getByText("订单", { exact: true }).waitFor({ timeout: 60_000 });
  } catch (error) {
    console.log("PAGE TEXT:", (await page.locator("body").innerText()).slice(0, 800));
    throw error;
  }
  await page.getByTestId("dataset-apply").waitFor();
  return { context, page, code, list, shells };
}

const { page, code, list, shells } = await setup();


await list.getByText("订单", { exact: true }).click();
await page.keyboard.press("ControlOrMeta+c");
await page.keyboard.press("ControlOrMeta+v");
await list.getByText("订单 2", { exact: true }).waitFor();
const button = page.getByTestId("dataset-apply");
assert.equal((await button.innerText()).trim(), "提交审批");
await button.click();
const dialog = page.getByTestId("apply-dialog");
await dialog.getByText(/没有会坏的报表/).waitFor({ timeout: 20_000 });
assert.equal((await dialog.getByTestId("apply-submit").innerText()).trim(), "提交审批");
await dialog.getByTestId("apply-submit").click();
await dialog.waitFor({ state: "detached", timeout: 10_000 });
const sent = code.writes.find((w) => w.kind === "apply-request");
assert.ok(sent, "发的是提交审批，不是应用");
assert.ok(!code.writes.some((w) => w.kind === "apply"), "没有直接应用");
await page.getByTestId("request-pending").waitFor({ timeout: 70_000 });


code.reviewRequests[0].created_by = "someone-else";
code.reviewRequests[0].created_by_name = "李四";
await page.reload();
await page.getByTestId("inbox-count").waitFor({ timeout: 70_000 });
await page.getByTestId("inbox-button").click();
await page.getByTestId("inbox-item").getByText("应用验收", { exact: true }).click();
const approve = page.getByTestId("apply-dialog");
await approve.getByText(/没有会坏的报表/).waitFor({ timeout: 20_000 });
await approve.getByRole("heading", { name: /应用验收/ }).waitFor();
assert.equal(await shells(), 1, "刷新后马上点开、载入对话框都不该换掉外壳");
assert.equal((await approve.getByTestId("apply-submit").innerText()).trim(), "批准并应用");
await approve.getByTestId("apply-return").waitFor();
await approve.getByTestId("apply-submit").click();
await approve.waitFor({ state: "detached", timeout: 10_000 });
assert.ok(
  code.writes.some((w) => w.kind === "apply-approve"),
  "批准了",
);
assert.equal(code.reviewRequests[0].state, "approved");

assert.deepEqual(problems, []);
await browser.close();
console.log("✅ apply-review-smoke 通过");
