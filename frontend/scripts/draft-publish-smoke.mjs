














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
});

code.setProtection({
  required_approvals: 1,
  require_code_owner_review: false,
  allow_self_approval: true,
});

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
const problems = [];
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));

const bar = page.getByTestId("draft-bar");
const save = page.getByRole("button", { name: "保存", exact: true });
const dialog = page.getByTestId("publish-dialog");
const open = async () => {
  await page.goto(`${base}/admin/collections/edit?id=sales_prep`, {
    waitUntil: "domcontentloaded",
    timeout: 180_000,
  });
  await save.waitFor({ timeout: 120_000 });

  for (let stable = 0, i = 0; stable < 2 && i < 20; i++) {
    await page.evaluate(() => {
      const button = [...document.querySelectorAll("button")].find(
        (b) => b.textContent?.trim() === "保存",
      );
      if (button) button.dataset.settle = "1";
    });
    await page.waitForTimeout(1500);
    stable = (await page.locator("button[data-settle='1']").count()) ? stable + 1 : 0;
  }
  await save.waitFor();
};
const edit = async (name) => {
  await page.getByLabel("表名称").fill(name);
  await save.click();
  await page.getByText("已保存到草稿").first().waitFor({ timeout: 30_000 });
  await bar.waitFor();
};


await open();
assert.equal(await bar.count(), 0, "没有草稿时不显示草稿条");
for (const word of ["当前变更", "新建变更", "提交审核", "未选择"])
  assert.equal(await page.getByText(word).count(), 0, `编辑页不该出现「${word}」`);


await edit("订单（改）");

const status = bar.getByTestId("draft-status");
assert.equal(await status.getAttribute("aria-label"), "草稿 · 1 项未发布");
assert.doesNotMatch(await bar.innerText(), /草稿 · /, "整句不再占位置");
await status.hover();
await page.getByRole("tooltip").getByText("保存只是存进草稿").first().waitFor();
await page.evaluate(() => localStorage.clear());
await open();
await bar.waitFor();
assert.equal(
  await bar.getByTestId("draft-status").getAttribute("aria-label"),
  "草稿 · 1 项未发布",
  "换设备 / 清缓存后草稿还在",
);


code.setPreflight({
  affected: [
    { kind: "dashboard", code: "d1", name: "收入看板" },
    { kind: "chart", code: "c1", name: "收入趋势" },
    { kind: "chart", code: "c2", name: "收入构成" },
  ],
  warnings: [
    { path: "sales_prep/dataset.yaml", message: "列 amount 没有注释", severity: "warning" },
  ],
});
await bar.getByRole("button", { name: "发布", exact: true }).click();
await dialog.getByTestId("preflight-changes").waitFor({ timeout: 30_000 });
assert.match(
  await dialog.getByTestId("preflight-changes").innerText(),
  /修改\s*数据集\s*销售数据准备/,
);
const impact = dialog.getByTestId("preflight-impact");
assert.match(await impact.innerText(), /会影响 3 项下游内容/);
await impact.locator("summary").click();
assert.match(await impact.innerText(), /图表 2 · 看板 1/, "下游按种类数个数，图表在前");
assert.match(await dialog.getByTestId("preflight-warnings").innerText(), /列 amount 没有注释/);
assert.equal(
  await dialog.getByRole("button", { name: "确认发布", exact: true }).isEnabled(),
  true,
  "只有提醒不挡发布",
);
await dialog.getByLabel("发布说明（可选）").fill("调整订单表名");
await dialog.getByRole("button", { name: "确认发布", exact: true }).click();
await dialog.locator('[data-stage="live"]').waitFor({ timeout: 30_000 });
assert.match(await dialog.innerText(), /已上线，别人现在能看到了/);
assert.equal(code.writes.filter((w) => w.kind === "publish").at(-1).body.note, "调整订单表名");
await dialog.getByRole("button", { name: "关闭", exact: true }).last().click();
await bar.waitFor({ state: "detached" });
code.setPreflight(null);



code.failNextPublication("构建 orders 失败：列 amount 不是数字");
await edit("订单（三改）");
await bar.getByRole("button", { name: "发布", exact: true }).click();
await dialog.getByRole("button", { name: "确认发布", exact: true }).click();
await dialog.locator('[data-stage="running"]').waitFor({ timeout: 30_000 });
await dialog.getByRole("progressbar").waitFor();
await dialog.getByText("可以关掉这个窗口", { exact: false }).waitFor();
await dialog.getByRole("button", { name: "关闭", exact: true }).last().click();
await dialog.waitFor({ state: "detached" });
const toast = page.locator("[data-sonner-toast]").filter({ hasText: "发布失败" });
await toast.waitFor({ timeout: 30_000 });
assert.match(await toast.innerText(), /列 amount 不是数字/);
await toast.getByRole("button", { name: "去修复", exact: true }).waitFor();
await page.getByTestId("job-failures-unseen").waitFor();
await page.getByRole("button", { name: "任务队列", exact: true }).click();
const failures = page.getByRole("region", { name: "最近失败", exact: true });
assert.match(await failures.innerText(), /列 amount 不是数字/);
await failures.getByRole("button", { name: "去修复", exact: true }).waitFor();
await page.keyboard.press("Escape");
await page.getByTestId("job-failures-unseen").waitFor({ state: "detached" });

await open();
await page.getByRole("button", { name: "任务队列", exact: true }).click();
await failures.getByRole("button", { name: "不再显示", exact: true }).click();
await failures.waitFor({ state: "detached" });
await page.keyboard.press("Escape");


code.setLevel("edit");
code.setProtection({ allow_self_approval: true });
await open();
await edit("订单（二改）");
await bar.getByRole("button", { name: "申请发布", exact: true }).click();
await dialog.getByRole("button", { name: "提交申请", exact: true }).click();
await dialog.getByText("已申请发布", { exact: true }).first().waitFor({ timeout: 30_000 });
await dialog.getByRole("button", { name: "关闭", exact: true }).last().click();
await bar.getByText("已申请发布，等待批准").waitFor();


await bar.getByRole("button", { name: "撤回申请", exact: true }).click();
await bar.getByText("已申请发布，等待批准").waitFor({ state: "detached" });
assert.equal(code.writes.filter((w) => w.kind === "withdraw").length, 1);
assert.equal(
  await bar.getByRole("button", { name: "撤回申请" }).count(),
  0,
  "没在等批准就没有撤回键",
);
code.setReturned({ by_name: "李四", comment: "口径写错了" });
await open();
await bar.waitFor();
assert.match(await bar.getByTestId("draft-returned").innerText(), /被退回：口径写错了（李四）/);
code.setReturned(null);


code.setResults([
  {
    id: "r1",
    title: "调整收入口径",
    merged_by: "u2",
    merged_by_name: "王五",
    merged_at: new Date().toISOString(),
  },
]);
await open();
await page.getByText("你的申请已由 王五 批准并发布：调整收入口径").waitFor({ timeout: 30_000 });
await open();
assert.equal(
  await page.getByText("你的申请已由 王五 批准并发布：调整收入口径").count(),
  0,
  "同一条结果只提示一次",
);
code.setResults([]);


code.setLevel("admin");
await open();
await bar.waitFor();
code.setNextPublish({
  state: "blocked",
  blockers: [
    { kind: "conflict", message: "冲突", paths: ["sales_prep/dataset.yaml"] },
    {
      kind: "error",
      message: "sales_prep/dataset.yaml：缺少表",
      paths: ["sales_prep/dataset.yaml"],
    },
    { kind: "needs_admin", message: "x", paths: ["数据集 销售数据准备"] },
  ],
});
await bar.getByRole("button", { name: /^(发布|申请发布)$/ }).click();
await dialog.getByRole("button", { name: /^(确认发布|提交申请)$/ }).click();
await dialog.getByTestId("publish-blocked").waitFor({ timeout: 30_000 });
assert.match(await dialog.innerText(), /现在还不能发布/);
assert.equal(await dialog.locator('[data-kind="conflict"]').count(), 1);
assert.equal(await dialog.locator('[data-kind="error"]').count(), 1);
assert.equal(await dialog.locator('[data-kind="needs_admin"]').count(), 1);
assert.match(await dialog.innerText(), /需要平台管理员/);
await dialog.getByRole("button", { name: "知道了", exact: true }).click();
await bar.waitFor();


const publishes = () => code.writes.filter((w) => w.kind === "publish").length;
code.setPreflight({
  blockers: [
    { kind: "conflict", message: "冲突", paths: ["sales_prep/dataset.yaml"] },
    {
      kind: "error",
      message: "sales_prep/dataset.yaml：缺少表",
      paths: ["sales_prep/dataset.yaml"],
    },
  ],
});
const before = publishes();
await bar.getByRole("button", { name: /^(发布|申请发布)$/ }).click();
await dialog.getByTestId("publish-blocked").waitFor({ timeout: 30_000 });
assert.equal(await dialog.locator('[data-kind="conflict"]').count(), 1);
assert.equal(await dialog.locator('[data-kind="error"]').count(), 1);
assert.equal(
  await dialog.getByRole("button", { name: /^(确认发布|提交申请)$/ }).isDisabled(),
  true,
  "有冲突 / 错误时不能确认",
);
assert.equal(await dialog.getByRole("button", { name: "请管理员协助发布" }).count(), 0);
await dialog.getByRole("button", { name: "取消", exact: true }).click();
await bar.waitFor();
assert.equal(publishes(), before, "没点确认就不该发出发布请求");


code.setPreflight({
  blockers: [{ kind: "needs_admin", message: "x", paths: ["数据集 销售数据准备"] }],
});
await bar.getByRole("button", { name: /^(发布|申请发布)$/ }).click();
await dialog.getByTestId("publish-blocked").waitFor({ timeout: 30_000 });
assert.match(await dialog.innerText(), /需要平台管理员/);
assert.match(
  await dialog.innerText(),
  /交给平台管理员，由 TA 批准并发布/,
  "说明文字也要说清楚是交给管理员",
);
assert.equal(await dialog.getByRole("button", { name: /^(确认发布|提交申请)$/ }).count(), 0);
await dialog.getByRole("button", { name: "请管理员协助发布", exact: true }).click();
await dialog.getByText("已申请发布", { exact: true }).first().waitFor({ timeout: 30_000 });
assert.match(await dialog.innerText(), /已交给平台管理员/);
assert.equal(code.writes.filter((w) => w.kind === "publish").at(-1).body.ask_admin, true);
await dialog.getByRole("button", { name: "关闭", exact: true }).last().click();
await bar.getByText("已申请发布，等待批准").waitFor();
code.setPreflight(null);


await bar.getByRole("button", { name: "放弃草稿", exact: true }).click();
const confirm = page.getByRole("alertdialog");
await confirm.getByText("放弃这份草稿？", { exact: true }).waitFor();
await confirm.getByRole("button", { name: "放弃草稿", exact: true }).click();
await bar.waitFor({ state: "detached" });
assert.ok(code.writes.some((w) => w.kind === "discard"));

assert.deepEqual(problems, []);
await browser.close();
console.log("✅ draft-publish-smoke 通过");
