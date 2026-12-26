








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
await context.addInitScript(() => {
  window.__SHUZI_PRESENCE_MS = 1000;
});
await installVisualFixtures(context, { code });
const problems = [];
const url = `${base}/admin/collections/edit?id=sales_prep`;
const open = async () => {
  const page = await context.newPage();
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 180_000 });
  await page.getByRole("button", { name: "保存", exact: true }).waitFor({ timeout: 120_000 });
  await page.waitForTimeout(3000);
  return page;
};
const beats = () => code.writes.filter((w) => w.kind === "presence");


const page = await open();
await page.waitForFunction(() => true);
await page.waitForTimeout(2500);
assert.ok(beats().length >= 1, "编辑页要向服务器报心跳");
assert.deepEqual(beats().at(-1).body, { kind: "dataset", code: "sales_prep" });
assert.equal(await page.getByTestId("draft-presence").count(), 0, "没有别人就没有提示");
code.setPresence([{ user_id: "u2", user_name: "李四" }]);
const presence = page.getByTestId("draft-presence");
await presence.waitFor({ timeout: 15_000 });

assert.match(await presence.innerText(), /李四 也在编辑/);
assert.match(
  (await presence.getAttribute("title")) ?? "",
  /李四 也打开了这个页面（刚刚 活跃），各改各的草稿，发布时会合并/,
);
code.setPresence([]);
await presence.waitFor({ state: "detached", timeout: 15_000 });


const second = await open();
const mine = page.getByTestId("draft-other-tab");
await mine.waitFor({ timeout: 20_000 });
await second.getByTestId("draft-other-tab").waitFor({ timeout: 20_000 });
assert.match(await mine.innerText(), /另一个标签页也开着它/);
assert.match(
  (await mine.getAttribute("title")) ?? "",
  /你在另一个标签页里也打开了它，两边分别保存会互相覆盖/,
);
await second.close();
await mine.waitFor({ state: "detached", timeout: 40_000 });


await page.goto(`${base}/`, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(1500);
assert.ok(
  code.writes.some((w) => w.kind === "presence-leave"),
  "离开编辑页要清掉心跳",
);

assert.deepEqual(problems, []);
await browser.close();
console.log("✅ code-presence-smoke 通过");
