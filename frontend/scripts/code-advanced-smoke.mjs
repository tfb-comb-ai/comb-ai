








import assert from "node:assert/strict";
import { chromium } from "playwright";

import { createCodeFixture } from "./code-fixtures.mjs";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const SPACE = "visual-space";
const code = createCodeFixture({ spaceId: SPACE, datasets: {} });
code.setLevel("review");
code.setCleanupClosed(2);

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

const open = async () => {
  await page.goto(`${base}/code`, { waitUntil: "domcontentloaded", timeout: 180_000 });
  await page.getByTestId("code-advanced-note").waitFor({ timeout: 120_000 });
  await page.waitForTimeout(3000);
  await page.getByTestId("code-advanced-note").waitFor();
};
const cleanupButton = page.getByRole("button", { name: "清理旧变更", exact: true });


await open();
const link = page.locator('a[href="/code"]').first();
assert.match((await link.textContent()) ?? "", /代码仓库（高级）/);
assert.match(
  await page.getByTestId("code-advanced-note").innerText(),
  /这里是高级功能.*直接在各编辑页点“保存”和“发布”就行/,
);


await cleanupButton.click();
const dialog = page.getByRole("alertdialog");
await dialog.getByText("清理旧变更？", { exact: true }).waitFor();
assert.match(await dialog.innerText(), /30 天没动过.*草稿和等批准的不受影响/);
await dialog.getByRole("button", { name: "清理", exact: true }).click();
await page.getByText("已关闭 2 个旧变更").waitFor({ timeout: 30_000 });
assert.deepEqual(
  code.writes.filter((w) => w.kind === "cleanup").map((w) => w.body),
  [{ days: 30 }],
);


await cleanupButton.click();
await dialog.getByRole("button", { name: "取消", exact: true }).click();
await page.waitForTimeout(500);
assert.equal(code.writes.filter((w) => w.kind === "cleanup").length, 1, "取消就不清理");


code.setLevel("edit");
await open();
assert.equal(await cleanupButton.count(), 0, "只有评审级能清理");

assert.deepEqual(problems, []);
await browser.close();
console.log("✅ code-advanced-smoke 通过");
