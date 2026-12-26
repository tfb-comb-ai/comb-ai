









import assert from "node:assert/strict";
import { chromium } from "playwright";

import { createCodeFixture } from "./code-fixtures.mjs";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const SPACE = "visual-space";
const SID = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const now = () => new Date().toISOString();

const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-gpu"],
  ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
});
const context = await browser.newContext({
  viewport: { width: 1300, height: 900 },
  locale: "zh-CN",
});
await installVisualFixtures(context, { code: createCodeFixture({ spaceId: SPACE }) });

const message = (id, parent, role, parts, status = "complete") => ({
  id,
  parent_id: parent,
  role,
  parts,
  status,
  created_at: now(),
  siblings: [id],
});
const messages = [
  message("m1", null, "user", [{ type: "text", text: "把度量改一下" }]),
  message("m2", "m1", "assistant", [
    { type: "reasoning", text: "用户想改度量，先读定义。", state: "done" },
    {
      type: "tool-code_get",
      toolCallId: "c1",
      state: "output-available",
      input: { kind: "model", code: "x" },
      output: { definition: {} },
    },
    { type: "reasoning", text: "再看一下列表。", state: "done" },
    {
      type: "tool-code_list",
      toolCallId: "c2",
      state: "output-available",
      input: {},
      output: { items: [] },
    },
    { type: "text", text: "我先看了定义，下面是改法。" },
  ]),
  message("m3", "m2", "user", [{ type: "text", text: "再改一次" }]),

  message(
    "m4",
    "m3",
    "assistant",
    [
      { type: "reasoning", text: "这次要改三条长 SQL。", state: "done" },
      {
        type: "tool-code_get",
        toolCallId: "c3",
        state: "output-available",
        input: { kind: "model", code: "y" },
        output: {},
      },
    ],
    "error",
  ),
];
const summary = {
  id: SID,
  title: "改度量",
  title_source: "auto",
  space_id: SPACE,
  archived: false,
  created_at: now(),
  updated_at: now(),
  last_message_at: now(),
  generating: false,
};
await context.route("**/api/v1/assistant/**", async (route) => {
  const path = new URL(route.request().url()).pathname.replace("/api/v1/assistant", "");
  if (path === "/sessions") return route.fulfill({ json: [summary] });
  if (path === `/sessions/${SID}`)
    return route.fulfill({ json: { session: summary, summary: null, messages } });
  if (path === `/sessions/${SID}/context`)
    return route.fulfill({
      json: { used_tokens: 0, window: 128000, compacted: false, summary: null, kept_from: null },
    });
  if (path.startsWith(`/sessions/${SID}/artifacts`)) return route.fulfill({ json: [] });
  return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: path } } });
});

const page = await context.newPage();
const problems = [];
page.on("pageerror", (e) => problems.push(e.message));
await page.goto(`${base}/ai?session=${SID}`, { waitUntil: "domcontentloaded", timeout: 180_000 });
const folds = page.locator('[data-slot="process-fold"]');
await folds.first().waitFor({ timeout: 60_000 });
assert.equal(await folds.count(), 2, "两轮回答各一个思考过程块");


await page.waitForTimeout(1800);
assert.equal(await page.getByText("用户想改度量，先读定义。").count(), 0, "思考内容默认不显示");
assert.equal(await page.getByText("这次要改三条长 SQL。").count(), 0, "出错那一轮的思考也折着");
assert.match(await folds.first().innerText(), /处理过程/);
assert.match(await folds.first().innerText(), /2 步|2 steps/);


await folds.first().locator("button").first().click();
await page.getByText("用户想改度量，先读定义。").waitFor();
await page.getByText("再看一下列表。").waitFor();
assert.equal((await folds.first().getByText("读取定义").count()) >= 1, true);

assert.equal(await folds.first().getByText("我先看了定义，下面是改法。").count(), 0);
await page.getByText("我先看了定义，下面是改法。").waitFor();

await folds.nth(1).locator("button").first().click();
await page.getByText("这次要改三条长 SQL。").waitFor();


const sizeOf = () =>
  page.evaluate(() => {
    const el = [...document.querySelectorAll("p, div")].find(
      (e) => e.textContent?.trim() === "我先看了定义，下面是改法。" && e.children.length === 0,
    );
    return el ? parseFloat(getComputedStyle(el).fontSize) : 0;
  });
const open = async () => {
  await page.locator('[data-slot="font-size-menu"]').click();
};
await open();
await page.getByRole("menuitemradio", { name: "大", exact: true }).click({ force: true });
const large = await sizeOf();
await open();
await page.getByRole("menuitemradio", { name: "小", exact: true }).click({ force: true });
const small = await sizeOf();
assert.ok(large > 0 && small > 0 && small < large, `小(${small}) 应小于 大(${large})`);
assert.equal(
  await page.locator("[data-font-size]").first().getAttribute("data-font-size"),
  "small",
);
assert.equal(await page.evaluate(() => localStorage.getItem("assistant.fontsize.v1")), "small");


await page.goto(`${base}/ai?session=${SID}`, { waitUntil: "domcontentloaded" });
await folds.first().waitFor({ timeout: 60_000 });
await page.waitForFunction(
  () => document.querySelector("[data-font-size]")?.getAttribute("data-font-size") === "small",
  null,
  { timeout: 15_000 },
);
assert.deepEqual(problems, []);
await browser.close();
console.log("✅ assistant-process-smoke 通过");
