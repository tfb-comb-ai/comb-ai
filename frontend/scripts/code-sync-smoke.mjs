









import assert from "node:assert/strict";
import { chromium } from "playwright";

import { createCodeFixture } from "./code-fixtures.mjs";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const SPACE = "visual-space";
const code = createCodeFixture({ spaceId: SPACE, datasets: {} });
code.setProtection({ required_approvals: 0, require_code_owner_review: false });

const draft = code.handle("POST", `/spaces/${SPACE}/code/draft`).body;
code.changes.find((c) => c.id === draft.id).pending = 1;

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
const stale = page.getByTestId("draft-stale");
const syncDialog = page.getByTestId("sync-dialog");
const publishDialog = page.getByTestId("publish-dialog");
const syncButton = bar.getByRole("button", { name: "同步最新", exact: true });
const syncs = () => code.writes.filter((w) => w.kind === "sync");
const open = async () => {
  await page.goto(`${base}/admin/collections/edit?id=sales_prep`, {
    waitUntil: "domcontentloaded",
    timeout: 180_000,
  });
  await bar.waitFor({ timeout: 120_000 });
  await page.waitForTimeout(3000);
  await bar.waitFor();
};


await open();
assert.equal(await stale.count(), 0, "基线是最新的就没有横幅");


code.setStale([{ name: "收入看板" }, { name: "销售数据准备" }, { name: "成本图" }]);
await open();

assert.match(
  (await stale.getAttribute("title")) ?? "",
  /线上有 3 项被别人更新了：收入看板、销售数据准备 等 1 项/,
);
assert.equal((await stale.innerText()).trim(), "同步最新");
await syncButton.click();
await page.getByText("已同步最新：3 项").waitFor({ timeout: 30_000 });
assert.equal(syncs().length, 1);
assert.deepEqual(syncs()[0].body, { choices: {}, main: null }, "第一次同步不带选择");
await stale.waitFor({ state: "detached" });


const item = (key, over = {}) => ({
  key,
  kind: "dashboard",
  code: "board",
  name: "总览",
  path: "board/dashboard.yaml",
  label: "tiles › 收入 › x",
  type: "value",
  mine: "6",
  latest: "12",
  ...over,
});
code.setStale([{ name: "总览" }]);
code.setSyncResults([
  {
    state: "conflicts",
    main: "m1",
    conflicts: [
      item("k1"),
      item("k2", { label: "tiles › 成本 › w", mine: "18", latest: "12" }),
      item("k3", {
        kind: "chart",
        code: "monthly",
        name: "月度",
        label: "",
        type: "file_deleted",
        latest: null,
        path: "charts/monthly/chart.yaml",
      }),
    ],
  },
  { state: "conflicts", main: "m2", conflicts: [item("k1", { latest: "30" })] },
  {
    state: "merged",
    brought_in: [{ kind: "dashboard", code: "board", name: "总览", status: "modified" }],
  },
]);
await open();
await syncButton.click();
await syncDialog.waitFor({ timeout: 30_000 });
const items = syncDialog.getByTestId("conflict-item");
assert.equal(await items.count(), 3);
assert.match(await syncDialog.innerText(), /看板 总览/);
assert.match(await syncDialog.innerText(), /图表 月度/, "按资源分组");
assert.match(await syncDialog.innerText(), /保留我的修改/);
assert.match(await syncDialog.innerText(), /最新的：已删除/, "一边删了：写清楚是删除");
const apply = syncDialog.getByRole("button", { name: "应用", exact: true });
assert.equal(await apply.isDisabled(), true, "一处都没选不能应用");
const pick = (key, side) =>
  syncDialog
    .locator(`[data-key="${key}"]`)
    .getByRole("radio")
    .nth(side === "mine" ? 0 : 1)
    .click();
await pick("k1", "mine");
await pick("k2", "latest");
assert.equal(await apply.isDisabled(), true, "还差一处");
await pick("k3", "latest");
assert.equal(await apply.isEnabled(), true);
await apply.click();
await syncDialog.getByTestId("sync-moved").waitFor({ timeout: 30_000 });
assert.deepEqual(syncs().at(-1).body, {
  choices: { k1: "mine", k2: "latest", k3: "latest" },
  main: "m1",
});
assert.equal(await items.count(), 1, "换成新主线上的冲突项");
assert.equal(await apply.isDisabled(), true, "旧的选择作废，要重新选");
assert.match(await syncDialog.innerText(), /最新的：30/);
await pick("k1", "latest");
await apply.click();
await syncDialog.waitFor({ state: "detached", timeout: 30_000 });
assert.deepEqual(syncs().at(-1).body, { choices: { k1: "latest" }, main: "m2" });
await page.getByText("已同步最新：1 项").waitFor({ timeout: 30_000 });


code.setPreflight({
  blockers: [{ kind: "conflict", message: "冲突", paths: ["board/dashboard.yaml"] }],
});
await open();
await bar.getByRole("button", { name: /^(发布|申请发布)$/ }).click();
await publishDialog.getByTestId("publish-blocked").waitFor({ timeout: 30_000 });
assert.equal(
  await publishDialog.getByRole("button", { name: /^(确认发布|提交申请)$/ }).isDisabled(),
  true,
);
code.setPreflight(null);
await publishDialog.getByRole("button", { name: "同步最新", exact: true }).click();
await publishDialog.getByTestId("publish-blocked").waitFor({ state: "detached", timeout: 30_000 });
assert.equal(
  await publishDialog.getByRole("button", { name: /^(确认发布|提交申请)$/ }).isEnabled(),
  true,
);

assert.deepEqual(problems, []);
await browser.close();
console.log("✅ code-sync-smoke 通过");
