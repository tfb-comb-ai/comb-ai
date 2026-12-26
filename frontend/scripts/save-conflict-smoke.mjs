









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

const save = page.getByRole("button", { name: "保存", exact: true });
const dialog = page.getByTestId("save-conflict");
const saves = () => code.writes.filter((w) => w.kind === "dataset" && w.code === "sales_prep");

const open = async () => {
  await page.goto(`${base}/admin/collections/edit?id=sales_prep`, {
    waitUntil: "domcontentloaded",
    timeout: 180_000,
  });
  await save.waitFor({ timeout: 120_000 });
  await page.waitForTimeout(3000);
  await save.waitFor();
};

const bump = () => {
  const found = code.resources.get("dataset/sales_prep");
  found.version += 3;
};
const edit = async (name) => {
  await page.getByLabel("表名称").fill(name);
  await save.click();
};


await open();
bump();
await edit("订单（我的）");
await dialog.waitFor({ timeout: 30_000 });
assert.match(await dialog.innerText(), /这份内容在别处被改过了/);
assert.equal(saves().length, 0, "冲突的那次没有写进去");

const latestBase = code.handle("GET", `/spaces/${SPACE}/code/resources/dataset/sales_prep`).body
  .files;
await dialog.getByRole("button", { name: "用我现在这份覆盖", exact: true }).click();
await page.getByText("已保存到草稿").first().waitFor({ timeout: 30_000 });
assert.equal(saves().length, 1, "覆盖 = 再存一次");
assert.deepEqual(saves()[0].body.base, latestBase, "带的是服务器此刻的基线");
assert.equal(saves()[0].body.definition.tables[0].name, "订单（我的）", "存的是我现在这份");
await dialog.waitFor({ state: "detached" });


bump();
await edit("订单（先不覆盖）");
await dialog.waitFor({ timeout: 30_000 });
await dialog.getByRole("button", { name: "先不覆盖", exact: true }).click();
await page.getByRole("button", { name: "继续编辑我的改动" }).waitFor({ timeout: 30_000 });
assert.equal(saves().length, 1, "先不覆盖就没有再存");

assert.deepEqual(problems, []);
await browser.close();
console.log("✅ save-conflict-smoke 通过");
