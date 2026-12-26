








import assert from "node:assert/strict";
import { chromium } from "playwright";

import { createCodeFixture } from "./code-fixtures.mjs";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const shots = process.env.SHOT_DIR;
const check = process.env.ASSERT !== "0";
const SPACE = "visual-space";
const SID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const now = () => new Date().toISOString();

const browser = await chromium.launch({
  args: ["--no-sandbox", "--enable-unsafe-swiftshader", "--use-angle=swiftshader"],
  executablePath: process.env.SHOT_CHROME || "/opt/google/chrome/chrome",
});
const context = await browser.newContext({
  viewport: { width: 1300, height: 1400 },
  locale: "zh-CN",
});
await installVisualFixtures(context, { code: createCodeFixture({ spaceId: SPACE }) });

const QUERY = {
  model_id: "visual_model",
  query: { measures: ["valuation.valuation_amount"], dimensions: [], limit: 100 },
};
const done = (name, id, input, output) => ({
  type: `tool-${name}`,
  toolCallId: id,
  state: "output-available",
  input,
  output,
});
const message = (id, parent, role, parts, status = "complete") => ({
  id,
  parent_id: parent,
  role,
  parts,
  status,
  created_at: now(),
  siblings: [id],
});

const turn = [
  { type: "reasoning", text: "先看看有哪些模型。", state: "done" },
  { type: "text", text: "我先找一下能用的语义模型。\n\n" },
  done("cube_list_models", "t1", {}, { models: [{ id: "visual_model", name: "估值" }] }),
  { type: "reasoning", text: "读字段说明。", state: "done" },
  { type: "text", text: "找到了，读取它的字段说明。\n\n" },
  done("cube_get_metadata", "t2", { model_id: "visual_model" }, { views: [{ name: "valuation" }] }),
  done("load_skill", "t3", { name: "analysis" }, "技能正文……"),
  done("page_kit", "t4", {}, { components: ["kpi@1"] }),
  done("office_view", "t5", { artifact_id: "f1", target: "A1" }, { ok: true }),
  { type: "text", text: "开始取数。\n\n" },
  done("cube_query", "q1", QUERY, {
    query_id: "q1",
    columns: ["valuation.valuation_amount"],
    rows: 1,
  }),
  {
    type: "tool-cube_query",
    toolCallId: "q0",
    state: "output-error",
    input: { model_id: "visual_model", query: { measures: ["nope"] } },
    errorText: "字段 nope 不在视图里",
  },
  { type: "text", text: "资产估值合计 **1,234,567,890.12**。" },
];
const messages = [
  message("m1", null, "user", [{ type: "text", text: "估值合计是多少" }]),
  message("m2", "m1", "assistant", turn),
  message("m3", "m2", "user", [{ type: "text", text: "按区域拆一下" }]),
  message("m4", "m3", "assistant", [
    { type: "reasoning", text: "需要问清楚口径。", state: "done" },
    done(
      "ask_user",
      "a1",
      { question: "按哪个口径拆？", options: ["账面", "市值"] },
      { asked: true },
    ),
  ]),
];
const summary = {
  id: SID,
  title: "估值合计",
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
await context.route("**/api/v1/query", (route) =>
  route.fulfill({
    json: {
      data: [{ "valuation.valuation_amount": "1234567890.120000" }],
      annotation: {
        measures: { "valuation.valuation_amount": { title: "资产估值", type: "number" } },
        dimensions: {},
      },
      release_id: "r1",
      snapshot_set_id: "s1",
    },
  }),
);

const page = await context.newPage();
const problems = [];
page.on("pageerror", (e) => problems.push(e.message));
await page.goto(`${base}/ai?session=${SID}`, { waitUntil: "domcontentloaded", timeout: 180_000 });
const folds = page.locator('[data-slot="process-fold"]');
await folds.first().waitFor({ timeout: 90_000 });
await page.getByText("资产估值合计").waitFor();
await page.waitForTimeout(2500);
if (shots) await page.screenshot({ path: `${shots}/fold-collapsed.png`, fullPage: true });

if (check) {
  const bubble = page.locator('[data-slot="process-fold"]').first();
  assert.equal(await folds.count(), 2, "每轮回答只有一个处理过程块");

  const outside = await page.evaluate(
    () =>
      [...document.querySelectorAll(".aui-tool-call-card, [class*='tool-call-card']")].filter(
        (el) => !el.closest('[data-slot="process-fold"]'),
      ).length,
  );
  assert.equal(outside, 0, "折叠外不该有工具卡片");
  for (const narration of [
    "我先找一下能用的语义模型。",
    "找到了，读取它的字段说明。",
    "开始取数。",
  ])
    assert.equal(await page.getByText(narration).count(), 0, `过渡话默认收起：${narration}`);
  const summaryText = await bubble.innerText();
  assert.match(summaryText, /查询了 2 次数据 · 7 步/);
  assert.match(summaryText, /1 步出错/);

  await page.getByText("资产估值合计").waitFor();
  assert.equal(
    await page.locator('[data-slot="assistant-query-table"]').count(),
    0,
    "结果表不该在折叠外",
  );
  await page.getByText("按哪个口径拆？").waitFor();


  await bubble.locator("button").first().click();
  await page.getByText("我先找一下能用的语义模型。").waitFor();

  await bubble.locator('[data-slot="assistant-query-table"]').first().waitFor({ timeout: 30_000 });
  for (const title of ["查看语义模型列表", "读取技能", "查看页面套件", "在 Office 里指给你看"])
    assert.ok((await bubble.getByText(title).count()) >= 1, `步骤标题：${title}`);
  assert.equal(await bubble.getByText("office_view").count(), 0, "不露出工具的内部名字");
  if (shots) await page.screenshot({ path: `${shots}/fold-expanded.png`, fullPage: true });
  assert.deepEqual(problems, []);
  console.log("✅ assistant-fold-smoke 通过");
}
await browser.close();
