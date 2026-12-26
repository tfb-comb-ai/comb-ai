











import assert from "node:assert/strict";
import { join } from "node:path";
import { chromium } from "playwright";

import { createCodeFixture } from "./code-fixtures.mjs";
import { countShells, installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";

const datasets = {
  sales_prep: {
    id: "sales_prep",
    name: "销售数据准备",
    space_id: "visual-space",
    tables: [
      {
        id: "orders",
        name: "订单",
        source: { kind: "date_table", start: "2026-01-01", end: "2026-01-31", grain: "day" },
        columns: [{ column: "date_key", type: "date", nullable: false }],
        grain: [],
        storage_mode: "materialized",
      },
    ],
  },
};
const SPACE = "visual-space";
const code = createCodeFixture({ spaceId: SPACE, datasets });
code.setLevel("review");
code.setRequests([
  { id: "req-1", title: "调整收入口径", created_by_name: "张三", changed: 2 },
  { id: "req-2", title: "新增收入看板", created_by_name: "李四", changed: 1, stale_work: 2 },
  { id: "req-3", title: "数据集改名", created_by_name: "王五", changed: 1 },
]);

const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-gpu"],
  ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
});
const context = await browser.newContext({
  viewport: { width: 1440, height: 950 },
  locale: "zh-CN",
});
await installVisualFixtures(context, { code });
const page = await context.newPage();
const shells = await countShells(page);
const problems = [];
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));

page.on("console", (m) => m.type() === "error" && console.log("console:", m.text()));

const entry = page.getByTestId("inbox-button");
const list = page.getByTestId("inbox-panel");
const review = page.getByTestId("review-dialog");
const rows = list.getByTestId("inbox-item");
const approveButton = review.getByRole("button", { name: "批准并发布", exact: true });
const writes = (kind) => code.writes.filter((w) => w.kind === kind);

try {
  await page.goto(`${base}/admin/collections/edit?id=sales_prep`, {
    waitUntil: "domcontentloaded",
    timeout: 180_000,
  });
  await page.getByTestId("inbox-count").waitFor({ timeout: 120_000 });
  assert.equal(await page.getByTestId("inbox-count").innerText(), "3");
  assert.equal(await entry.getAttribute("aria-label"), "待处理，3 件");
  assert.equal(await page.getByTestId("nav-requests").count(), 0, "侧栏不再有“待我批准”");

  const openList = async () => {
    await entry.click();
    await list.waitFor();
  };
  const openRow = async (title) => {
    await rows.filter({ hasText: title }).click();
    await review.waitFor();
  };


  await openList();
  assert.equal(await rows.count(), 3);
  await openRow("调整收入口径");
  assert.match(await review.innerText(), /张三 的发布申请/);
  await review.getByTestId("preflight-changes").waitFor();
  await approveButton.waitFor();
  assert.equal(await approveButton.isEnabled(), true);
  await approveButton.click();
  await review.locator('[data-stage="live"]').waitFor({ timeout: 30_000 });
  assert.equal(writes("approve").length, 1);
  assert.equal(writes("approve")[0].path.includes("req-1"), true);
  await review.getByRole("button", { name: "关闭", exact: true }).last().click();
  await list.waitFor();
  await page.waitForFunction(
    () => document.querySelectorAll("[data-testid=inbox-item]").length === 2,
  );


  await openRow("新增收入看板");
  assert.match(await review.getByTestId("review-stale").innerText(), /又改了 2 项内容/);
  assert.equal(await approveButton.isDisabled(), true, "申请人改过内容就不能批准");
  await review.getByRole("button", { name: "退回修改", exact: true }).click();
  const confirmReturn = review.getByRole("button", { name: "确认退回", exact: true });
  assert.equal(await confirmReturn.isDisabled(), true, "不写原因不能退回");
  await review.getByLabel("退回原因（必填）").fill("口径写错了，请重新核对");
  await confirmReturn.click();
  await page.getByText("已退回给 李四").waitFor({ timeout: 30_000 });
  assert.equal(writes("return")[0].body.comment, "口径写错了，请重新核对");
  await list.waitFor();
  await page.waitForFunction(
    () => document.querySelectorAll("[data-testid=inbox-item]").length === 1,
  );


  code.setPreflight({
    blockers: [{ kind: "needs_admin", message: "x", paths: ["数据集 销售数据准备"] }],
  });
  await openRow("数据集改名");
  await review.getByTestId("publish-blocked").waitFor();
  assert.match(await review.innerText(), /需要平台管理员/);
  assert.equal(await approveButton.isDisabled(), true);
  await review.getByRole("button", { name: "取消", exact: true }).click();
  await list.waitFor();
  code.setPreflight(null);


  code.setNextApprove({
    state: "blocked",
    blockers: [{ kind: "conflict", message: "冲突", paths: ["sales_prep/dataset.yaml"] }],
  });
  await openRow("数据集改名");
  await approveButton.click();
  await review.getByTestId("publish-blocked").waitFor({ timeout: 30_000 });
  assert.match(await review.innerText(), /被别人改过/);
  await review.getByRole("button", { name: "知道了", exact: true }).click();
  await list.waitFor();
  assert.equal(await rows.count(), 1, "被拦下的申请还在列表里");
  code.setNextApprove({ state: "awaiting_approval" });
  await openRow("数据集改名");
  await approveButton.click();
  await review.getByText("已记下你的批准", { exact: false }).waitFor({ timeout: 30_000 });
  await review.getByRole("button", { name: "关闭", exact: true }).last().click();
  await list.waitFor();


  await openRow("数据集改名");
  await approveButton.click();
  await review.locator('[data-stage="live"]').waitFor({ timeout: 30_000 });
  await review.getByRole("button", { name: "关闭", exact: true }).last().click();
  await list.getByText("现在没有要你处理的事").waitFor({ timeout: 30_000 });
  await page.keyboard.press("Escape");
  await list.waitFor({ state: "detached" });
  assert.equal(await page.getByTestId("inbox-count").count(), 0);

  assert.equal(await shells(), 1, "整个过程外壳只挂一次");
  assert.deepEqual(problems, []);
} catch (error) {
  console.log("PAGE ERRORS:", problems);
  if (process.env.SHOT_DIR)
    await page.screenshot({ path: join(process.env.SHOT_DIR, "publish-requests-failed.png") });
  throw error;
}
await browser.close();
console.log("✅ publish-requests-smoke 通过");
