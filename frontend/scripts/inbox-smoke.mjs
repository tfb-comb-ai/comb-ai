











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
const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-gpu"],
  ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
});
const problems = [];
let current;

async function walk(theme) {
  const code = createCodeFixture({ spaceId: "visual-space", datasets });
  code.setLevel("review");
  code.setRequests([
    { id: "here", title: "调整收入口径", created_by_name: "张三" },
    {
      id: "there",
      title: "新增门店看板",
      created_by_name: "李四",
      space_id: "other-space",
      space_name: "门店运营",
    },
  ]);
  code.setNotices([
    { kind: "live", title: "收入模型" },
    {
      kind: "returned",
      source: "change",
      ref_id: "gone",
      title: "数据集改名",
      actor: "u-wang",
      actor_name: "王五",
      detail: "口径写错了，请重新核对每一张表的退款怎么算，再申请一次",
    },
    { kind: "build_failed", title: "sales_prep", space_id: "other-space", space_name: "门店运营" },
    { kind: "imported", title: "导入 3 项", read: true },
  ]);
  const context = await browser.newContext({
    viewport: { width: 1440, height: 950 },
    locale: "zh-CN",
    colorScheme: theme,
  });
  await installVisualFixtures(context, { code });
  const page = await context.newPage();
  const shells = await countShells(page);
  current = page;
  page.on("pageerror", (e) => problems.push(`${theme} pageerror: ${e.message}`));

  page.on("console", (m) => m.type() === "error" && console.log(`${theme} console:`, m.text()));
  const shot = async (name) => {
    if (!process.env.SHOT_DIR) return;
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(process.env.SHOT_DIR, `inbox-${theme}-${name}.png`) });
  };


  const visible = (id) => page.getByTestId(id).filter({ visible: true });
  const bell = visible("inbox-button");
  const count = visible("inbox-count");
  const dot = visible("inbox-dot");
  const panel = page.getByTestId("inbox-panel");
  const tab = (name) => panel.getByRole("tab", { name });

  await page.goto(`${base}/admin/collections/edit?id=sales_prep`, {
    waitUntil: "domcontentloaded",
    timeout: 180_000,
  });
  await count.waitFor({ timeout: 120_000 });
  assert.equal(
    await page.locator("html").evaluate((e) => e.classList.contains("dark")),
    theme === "dark",
  );


  assert.equal(await count.innerText(), "2");
  assert.equal(await dot.count(), 1);
  assert.equal((await dot.innerText()).trim(), "", "红点上没有数字");
  assert.equal(await bell.getAttribute("aria-label"), "待处理，2 件 · 有未读通知");


  await bell.click();
  await panel.waitFor();
  assert.equal(await panel.getByTestId("inbox-space").count(), 2);
  await shot("todos");
  const at = page.url();
  await panel.getByRole("region", { name: "门店运营" }).getByTestId("inbox-item").click();
  const review = page.getByTestId("review-dialog");
  await review.getByRole("button", { name: "批准并发布", exact: true }).click();
  await review.locator('[data-stage="live"]').waitFor({ timeout: 30_000 });
  const approved = code.writes.find((w) => w.kind === "approve");
  assert.match(approved.path, /^\/spaces\/other-space\/code\/changes\/there\//);
  await review.getByRole("button", { name: "关闭", exact: true }).last().click();
  await panel.waitFor();
  await page.waitForFunction(
    () => document.querySelector("[data-testid=inbox-count]")?.textContent === "1",
  );
  assert.equal(page.url(), at, "没有切换空间或跳走");
  await shot("after-other-space");


  await tab("通知").click();
  const rows = panel.getByTestId("inbox-notice");
  assert.equal(await rows.count(), 4);
  assert.equal(await panel.locator("[data-unread]").count(), 3);
  await shot("notices");
  await rows.filter({ hasText: "数据集改名" }).click();
  await page.waitForURL(/\/code\/?\?change=gone/, { timeout: 120_000 });
  await count.waitFor({ timeout: 120_000 });
  assert.deepEqual(code.writes.find((w) => w.kind === "inbox-read").body.ids, ["n1"]);
  await bell.click();
  await tab("通知").click();
  await page.waitForFunction(() => document.querySelectorAll("[data-unread]").length === 2);
  await panel.getByTestId("inbox-read-all").click();
  await dot.waitFor({ state: "detached" });
  assert.equal(await rows.count(), 4, "已读的还在");
  assert.equal(await panel.getByTestId("inbox-read-all").count(), 0);
  assert.equal(await count.innerText(), "1", "已读不影响待处理的数字");
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "detached" });
  assert.equal(await shells(), 1, "批准、跳转都不该换掉外壳");


  code.setRequests([]);
  code.setNotices([]);
  await page.reload({ waitUntil: "domcontentloaded" });
  await bell.waitFor({ timeout: 120_000 });


  await bell.focus();
  await page.keyboard.press("Enter");
  await panel.getByText("现在没有要你处理的事").waitFor();
  assert.equal(await count.count(), 0);
  assert.equal(await dot.count(), 0);
  assert.equal(await bell.getAttribute("aria-label"), "消息中心");
  await shot("empty-todos");
  await tab("待处理").focus();
  await page.keyboard.press("ArrowRight");
  await panel.getByText("没有通知。最多显示最近 100 条，保留 180 天").waitFor();
  await shot("empty-notices");
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "detached" });
  assert.equal(await bell.evaluate((e) => e === document.activeElement), true);


  code.setNotices([
    {
      kind: "live_failed",
      title: "把华东区和华南区的门店收入口径统一到新的退款规则，并补上历史数据",
      detail: "数据集 sales_prep 构建失败：读取来源表时连接超时，请检查连接后重新部署",
      space_name: "名字特别长的一个空间用来看窄屏下会不会把时间挤出去",
      space_id: "other-space",
    },
  ]);
  await page.setViewportSize({ width: 375, height: 720 });
  await page.reload({ waitUntil: "domcontentloaded" });
  await dot.waitFor({ timeout: 120_000 });
  await bell.click();
  await panel.getByTestId("inbox-notice").waitFor();
  const fits = async () => {
    const box = await panel.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 375, `面板超出窄屏：${JSON.stringify(box)}`);
    assert.ok(
      await panel.evaluate((e) =>
        [e, ...e.querySelectorAll("[role=tabpanel]")].every((x) => x.scrollWidth <= x.clientWidth),
      ),
      "面板里不该横向滚动",
    );
  };
  await fits();
  await shot("narrow");

  code.setTodos([
    {
      kind: "returned",
      source: "publish",
      id: "long",
      title: "把华东区和华南区的门店收入口径统一到新的退款规则，并补上历史数据",
      detail: "口径写错了，请重新核对每一张表的退款怎么算，补齐说明之后再申请一次",
      space_name: "名字特别长的一个空间用来看窄屏下会不会把时间挤出去",
      space_id: "other-space",
      actor: "u-long",
      actor_name: "名字特别长的一位审批人用来看窄屏下会不会把时间挤出去",
      count: 12,
      at: new Date().toISOString(),
    },
  ]);
  await page.reload({ waitUntil: "domcontentloaded" });
  await count.waitFor({ timeout: 120_000 });
  await bell.click();
  await panel.getByTestId("inbox-item").waitFor();
  await fits();
  await shot("narrow-todos");
  assert.equal(await shells(), 1, "刷新后马上点开，外壳没有被换掉");
  await context.close();
}

try {
  await walk("light");
  await walk("dark");
} catch (error) {
  console.log("PAGE ERRORS:", problems);
  if (process.env.SHOT_DIR)
    await current?.screenshot({ path: join(process.env.SHOT_DIR, "inbox-failed.png") });
  throw error;
}
assert.deepEqual(problems, []);
await browser.close();
console.log("✅ inbox-smoke 通过");
