










import assert from "node:assert/strict";
import { chromium } from "playwright";

import { createCodeFixture } from "./code-fixtures.mjs";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const SPACE = "visual-space";
const deployment = (status) => ({
  id: "d",
  commit: "a".repeat(40),
  kind: "deploy",
  status,
  phase: "compile",
  error: "",
  created_by: "u",
  created_at: "2026-10-22T00:00:00Z",
  started_at: null,
  finished_at: null,
});
const at = (n) => new Date(Date.parse("2026-10-22T12:00:00Z") - n * 60_000).toISOString();
const records = Array.from({ length: 25 }, (_, n) => ({
  id: `rec-${n + 1}`,
  title: `发布 ${n + 1}`,
  merged_at: at(n + 1),
  live: true,
  changes: [
    { kind: "dataset", code: "sales_prep", name: "销售数据准备", status: "modified" },
    { kind: "chart", code: "c1", name: "收入趋势", status: "added" },
  ],
  changed_total: 2,
}));
Object.assign(records[1], { live: false, deployment: deployment("running") });
Object.assign(records[2], { live: false, deployment: deployment("failed") });
Object.assign(records[3], { live: false, deployment: deployment("pending") });
Object.assign(records[4], { created_by_name: "李四", merged_by: "u2", merged_by_name: "王五" });
Object.assign(records[5], {
  changes: ["甲", "乙", "丙", "丁"].map((name, i) => ({
    kind: "file",
    code: `f${i}.md`,
    name,
    status: "added",
  })),
  changed_total: 12,
});

const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-gpu"],
  ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
});
const problems = [];

async function session(code, permissions) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 950 },
    locale: "zh-CN",
  });
  await installVisualFixtures(context, { code, permissions });
  const page = await context.newPage();
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  await page.goto(`${base}/admin/collections/edit?id=sales_prep`, {
    waitUntil: "domcontentloaded",
    timeout: 180_000,
  });
  const entry = page.getByTestId("nav-history");
  await entry.waitFor({ timeout: 120_000 });
  await page.waitForTimeout(3000);
  await entry.waitFor();
  return { page, entry, context };
}


const code = createCodeFixture({ spaceId: SPACE, datasets: {} });
code.setHistory(records);
const { page, entry } = await session(code, ["code.view", "code.edit"]);
const list = page.getByTestId("history-dialog");
const rows = list.getByTestId("history-row");
const dialog = page.getByTestId("publish-dialog");
const open = async () => {
  await entry.click();
  await list.waitFor();
  await rows.first().waitFor();
};
const row = (title) => rows.filter({ hasText: title }).first();
const statusOf = async (title) =>
  await row(title).locator("[data-status]").getAttribute("data-status");


await open();
assert.equal(await rows.count(), 20);
await list.getByRole("button", { name: "加载更多", exact: true }).click();
await page.waitForFunction(
  () => document.querySelectorAll("[data-testid=history-row]").length === 25,
  null,
  { timeout: 30_000 },
);
assert.equal(
  await list.getByRole("button", { name: "加载更多" }).count(),
  0,
  "没有下一页就没有按钮",
);
assert.equal(new Set(await rows.allInnerTexts()).size, 25, "翻页不重复");


assert.equal(await statusOf("发布 1"), "live");
assert.equal(await statusOf("发布 2"), "deploying");
assert.equal(await statusOf("发布 3"), "failed");
assert.equal(await statusOf("发布 4"), "waiting");
assert.match(await row("发布 1").innerText(), /已上线/);
assert.match(await row("发布 3").innerText(), /上线失败/);
assert.match(await row("发布 4").innerText(), /等待批准上线/);
assert.match(await row("发布 5").innerText(), /李四 · 由 王五 批准发布/);
assert.match(await row("发布 1").innerText(), /销售数据准备、收入趋势/);
assert.match(await row("发布 6").innerText(), /甲、乙、丙 · 另有 9 项/, "按总数折叠");


const sha1 = "1".padStart(40, "a");
code.setVersion("dataset", "sales_prep", sha1, true, {
  name: "销售数据准备",
  note: "改之前的说明",
});
code.setVersion("dataset", "sales_prep", sha1, false, {
  name: "销售数据准备",
  note: "改之后的说明",
});
code.setVersion("chart", "c1", sha1, false, { name: "收入趋势", chartType: "line" });
assert.equal(
  await row("发布 6").getByRole("button", { name: "看改动", exact: true }).count(),
  0,
  "只改了普通文件的没有看改动",
);
await row("发布 1").getByRole("button", { name: "看改动", exact: true }).click();
await row("发布 1").getByTestId("history-diff").nth(1).waitFor({ timeout: 30_000 });
assert.deepEqual(await row("发布 1").getByTestId("history-diff-name").allInnerTexts(), [
  "销售数据准备",
  "收入趋势",
]);
const [prepDiff, chartDiff] = await row("发布 1").getByTestId("history-diff").all();
await prepDiff.getByText("改之后的说明").waitFor();
assert.match(await chartDiff.innerText(), /新建/);
assert.equal(
  await row("发布 1").getByRole("button", { name: "恢复到这一版", exact: true }).count(),
  0,
  "不筛选时没有“恢复到这一版”",
);
await row("发布 1").getByRole("button", { name: "收起改动", exact: true }).click();


await row("发布 1").getByRole("button", { name: "撤销这次发布", exact: true }).click();
const confirm = page.getByRole("alertdialog");
await confirm.getByText("撤销这次发布？", { exact: true }).waitFor();
await confirm.getByRole("button", { name: "撤销", exact: true }).click();
await dialog.waitFor({ timeout: 30_000 });
assert.equal(await dialog.getByLabel("发布说明（可选）").inputValue(), "撤销：发布 1");
await dialog.getByTestId("preflight-changes").waitFor({ timeout: 30_000 });
assert.equal(code.writes.filter((w) => w.kind === "restore").length, 1);
assert.equal(code.writes.find((w) => w.kind === "restore").body.from, "rec-1");
await dialog.getByRole("button", { name: "取消", exact: true }).click();
await dialog.waitFor({ state: "detached" });
code.handle("DELETE", `/spaces/${SPACE}/code/draft`);


code.setNextRestore({
  status: 409,
  message: "你已经有一份未发布的草稿：先发布或放弃它，再撤销别的发布",
});
await open();
await row("发布 2").getByRole("button", { name: "撤销这次发布", exact: true }).click();
await page.getByRole("alertdialog").getByRole("button", { name: "撤销", exact: true }).click();
await page
  .getByText("你已经有一份未发布的草稿", { exact: false })
  .first()
  .waitFor({ timeout: 30_000 });
assert.equal(await dialog.count(), 0, "被拒绝就不该打开发布对话框");
assert.equal(code.writes.filter((w) => w.kind === "restore").length, 1, "被拒绝不留草稿");


code.setNextRestore({
  skipped: [
    { kind: "file", code: "a.md", name: "a.md", status: "modified" },
    { kind: "file", code: "b.md", name: "b.md", status: "modified" },
  ],
});
await row("发布 2").getByRole("button", { name: "撤销这次发布", exact: true }).click();
await page.getByRole("alertdialog").getByRole("button", { name: "撤销", exact: true }).click();
await page.getByText("2 项在这次发布之后又被改过，没有恢复").waitFor({ timeout: 30_000 });
await dialog.waitFor({ timeout: 30_000 });
await dialog.getByRole("button", { name: "取消", exact: true }).click();


const readOnly = createCodeFixture({ spaceId: SPACE, datasets: {} });
readOnly.setHistory(records);
const viewer = await session(readOnly, ["code.view"]);
await viewer.entry.click();
const viewerList = viewer.page.getByTestId("history-dialog");
await viewerList.getByTestId("history-row").first().waitFor();
assert.equal(await viewerList.getByTestId("history-row").count(), 20);
assert.equal(await viewerList.getByRole("button", { name: "撤销这次发布" }).count(), 0);

assert.deepEqual(problems, []);
await browser.close();
console.log("✅ publish-history-smoke 通过");
