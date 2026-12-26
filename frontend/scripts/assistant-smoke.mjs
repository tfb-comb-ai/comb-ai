










import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { chromium } from "playwright";

import { captureDownloadUploads } from "./download-center-capture.mjs";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const AMOUNT = "123456789012345678.129";
const SID = "11111111-1111-1111-1111-111111111111";
const now = () => new Date().toISOString();
const QUERY = {
  model_id: "valuation",
  view: "v",
  query: { dimensions: ["v.region"], measures: ["v.amount"], limit: 100 },
};

const META = {
  id: "valuation",
  name: "估值模型",
  semantic_revision: "r1",
  views: ["v"],
  release_id: "r1",
  artifact_id: "a1",
  snapshot_set_id: "s1",
  members: [
    {
      name: "v",
      title: "视图",
      description: "",
      measures: [
        {
          name: "amount",
          label: "金额",
          type: "number",
          agg_type: "sum",
          format: "currency",
          description: "",
        },
      ],
      dimensions: [
        {
          name: "region",
          label: "区域",
          type: "string",
          description: "",
          format: null,
          agg_type: null,
        },
      ],
    },
  ],
};
const CHART = (version, extra = {}) => ({
  version: 1,
  type: "column",
  x: "v.region",
  y: [{ member: "v.amount" }],
  title: "各区域金额",
  ...extra,
});
const RESULT = {
  data: [
    { "v.region": "华东", "v.amount": AMOUNT, "v.rate": "0.0560" },
    { "v.region": "华北", "v.amount": "88.5", "v.rate": "0.053571428571" },
  ],
  annotation: {
    measures: {
      "v.amount": { title: "金额", type: "number" },

      "v.rate": { title: "退货率", type: "number", format: "percent" },
    },
    dimensions: { "v.region": { title: "区域", type: "string" } },
  },
  release_id: "r1",
  snapshot_set_id: "s1",
};

const COMPARE_ARGS = {
  model_id: "valuation",
  view: "v",
  measure: "v.amount",
  dimensions: ["v.region"],
  time_dimension: "v.day",
  current: { start: "2026-10-01", end: "2026-10-31" },
  previous: { start: "2026-09-01", end: "2026-09-30" },
};
const COMPILED = {
  model_id: "valuation",
  view: "v",
  query: {
    measures: ["v.x_cur", "v.x_prev"],
    dimensions: ["v.region"],
    timeDimensions: [{ dimension: "v.day", dateRange: ["2026-09-01", "2026-10-31"] }],
    limit: 100,
  },
  overlay: {
    measures: [
      { name: "x_cur", label: "本期", aggregation: "sum", source: "amount" },
      { name: "x_prev", label: "对比期", aggregation: "sum", source: "amount" },
    ],
  },
  post: {
    calculations: [
      { name: "x_c0", label: "差值", sql: '"v.x_cur" - "v.x_prev"', whole_column: false },
      {
        name: "x_c1",
        label: "变化率",
        sql: 'shuzi_div("x_c0", abs("v.x_prev"))',
        whole_column: false,
      },
    ],
    order: [["x_c0", "desc"]],
  },
};
const COMPARE_RESULT = {
  data: [
    {
      "v.region": "华东",
      "v.x_cur": "13.5",
      "v.x_prev": "10.5",
      x_c0: "3.0",
      x_c1: "0.285714285714",
    },
    {
      "v.region": "华北",
      "v.x_cur": "5.5",
      "v.x_prev": "6.5",
      x_c0: "-1.0",
      x_c1: "-0.153846153846",
    },
  ],
  annotation: {
    measures: { "v.x_cur": { type: "number" }, "v.x_prev": { type: "number" } },
    dimensions: { "v.region": { title: "区域", type: "string" } },
  },
  release_id: "r1",
  snapshot_set_id: "s1",
};
const sse = (events) =>
  events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("") + "data: [DONE]\n\n";
const STREAM = sse([
  { type: "start" },
  { type: "start-step" },
  { type: "tool-input-start", toolCallId: "call_1", toolName: "cube_query" },
  { type: "tool-input-available", toolCallId: "call_1", toolName: "cube_query", input: QUERY },
  {
    type: "tool-output-available",
    toolCallId: "call_1",
    output: { query_id: "call_1", ...RESULT },
  },
  { type: "finish-step" },
  { type: "start-step" },
  { type: "tool-input-start", toolCallId: "call_2", toolName: "make_chart" },
  {
    type: "tool-input-available",
    toolCallId: "call_2",
    toolName: "make_chart",
    input: { query_id: "call_1", chart: CHART(1) },
  },
  {
    type: "tool-output-available",
    toolCallId: "call_2",
    output: { chart_id: "chart_a", version: 1, query_id: "call_1" },
  },
  { type: "tool-input-start", toolCallId: "call_3", toolName: "make_chart" },
  {
    type: "tool-input-available",
    toolCallId: "call_3",
    toolName: "make_chart",
    input: {
      chart_id: "chart_a",
      query_id: "call_1",
      chart: CHART(2, { title: "各区域金额（蓝）", style: { palette: ["#1f77b4"] } }),
    },
  },
  {
    type: "tool-output-available",
    toolCallId: "call_3",
    output: { chart_id: "chart_a", version: 2, query_id: "call_1" },
  },
  { type: "tool-input-start", toolCallId: "call_4", toolName: "cube_compare" },
  {
    type: "tool-input-available",
    toolCallId: "call_4",
    toolName: "cube_compare",
    input: COMPARE_ARGS,
  },
  {
    type: "tool-output-available",
    toolCallId: "call_4",
    output: {
      queryId: "call_4",
      columns: ["v.region", "v.x_cur", "v.x_prev", "x_c0"],
      rowCount: 2,
      truncated: false,
      request: COMPILED,
    },
  },
  { type: "tool-input-start", toolCallId: "call_5", toolName: "make_chart" },
  {
    type: "tool-input-available",
    toolCallId: "call_5",
    toolName: "make_chart",
    input: {
      query_id: "call_4",
      chart: {
        version: 1,
        type: "bar",
        x: "v.region",
        y: [{ member: "x_c0" }],
        title: "各区域增量",
      },
    },
  },
  {
    type: "tool-output-available",
    toolCallId: "call_5",
    output: { chart_id: "chart_b", version: 1, query_id: "call_4" },
  },
  { type: "finish-step" },
  { type: "start-step" },
  { type: "text-start", id: "t1" },
  { type: "text-delta", id: "t1", delta: "华东最高，共 2 行。" },
  { type: "text-end", id: "t1" },
  { type: "finish-step" },
  { type: "finish" },
]);

const launch = { args: [] };
if (process.env.SHOT_CHROME) {
  launch.executablePath = process.env.SHOT_CHROME;
  launch.args = ["--no-sandbox", "--disable-gpu"];
}
const browser = await chromium.launch(launch);
const context = await browser.newContext({
  viewport: { width: 1300, height: 900 },
  colorScheme: process.env.SHOT_COLOR_SCHEME === "dark" ? "dark" : "light",
});
await installVisualFixtures(context);
const page = await context.newPage();

const problems = [];
const nativeDialogs = [];
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
page.on("console", (m) => m.type() === "error" && problems.push(`console: ${m.text()}`));
page.on("dialog", async (d) => {
  nativeDialogs.push(d.message());
  await d.dismiss();
});


let sessions = [];
const calls = { create: 0, chat: [], query: [], deleted: [], feedback: [] };
const summary = (title) => ({
  id: SID,
  title,
  title_source: "auto",
  space_id: null,
  archived: false,
  created_at: now(),
  updated_at: now(),
  last_message_at: now(),
});
await context.route("**/api/v1/assistant/**", async (route) => {
  const request = route.request();
  const path = new URL(request.url()).pathname.replace("/api/v1/assistant", "");
  const method = request.method();

  const rated = path.match(/^\/sessions\/[^/]+\/messages\/([^/]+)\/feedback$/);
  if (rated && method === "PUT") {
    const body = request.postDataJSON();
    calls.feedback.push(["PUT", rated[1], body]);
    return route.fulfill({
      json: { reason: null, comment: "", ...body, updated_at: now() },
    });
  }
  if (rated && method === "DELETE") {
    calls.feedback.push(["DELETE", rated[1]]);
    return route.fulfill({ status: 204, body: "" });
  }
  if (path === "/sessions" && method === "GET") return route.fulfill({ json: sessions });
  if (path === "/sessions" && method === "POST") {
    calls.create += 1;
    sessions = [summary("")];
    return route.fulfill({ status: 201, json: sessions[0] });
  }
  if (path === `/sessions/${SID}` && method === "DELETE") {
    calls.deleted.push(SID);
    sessions = [];
    return route.fulfill({ status: 204, body: "" });
  }
  if (path === "/chat" && method === "POST") {
    calls.chat.push(request.postDataJSON());
    sessions = [summary("各区域营收")];
    return route.fulfill({
      status: 200,
      headers: { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" },
      body: STREAM,
    });
  }
  return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: path } } });
});
await context.route("**/api/v1/query", async (route) => {
  const body = route.request().postDataJSON();
  calls.query.push(body);
  await route.fulfill({ json: body.overlay ? COMPARE_RESULT : RESULT });
});
await context.route("**/api/v1/schema?**", (route) => route.fulfill({ json: META }));

let exportAllowed = false;
const exportChecks = [];
await context.route("**/api/v1/query/export/check?**", (route) => {
  exportChecks.push(new URL(route.request().url()).searchParams.get("model_id"));
  return exportAllowed
    ? route.fulfill({ status: 204, body: "" })
    : route.fulfill({
        status: 403,
        json: { error: { code: "FORBIDDEN", message: "没有这个模型的导出权限" } },
      });
});
const nextUpload = await captureDownloadUploads(context);
let uploads = 0;
page.on("request", (request) => {
  if (request.method() === "POST" && request.url().endsWith("/api/v1/downloads/files"))
    uploads += 1;
});

await page.goto(`${base}/ai`, { waitUntil: "domcontentloaded", timeout: 180_000 });

const composer = page.locator('[data-slot="composer-editor"]').first();
await composer.waitFor({ timeout: 180_000 });

await composer.fill("各区域营收");
await composer.press("Enter");

try {
  await page.getByText("华东最高，共 2 行。").waitFor({ timeout: 60_000 });
} catch (error) {

  console.error("--- 页面文字 ---\n" + (await page.locator("body").innerText()).slice(0, 1500));
  console.error("--- 助手接口调用 ---\n" + JSON.stringify(calls, null, 1).slice(0, 1500));
  console.error("--- 报错 ---\n" + problems.join("\n"));
  throw error;
}

const fold = page.locator('[data-slot="process-fold"]').first();
await fold.waitFor({ timeout: 10_000 });
assert.match(await fold.innerText(), /1 步|1 step/);
assert.equal(await fold.getByText(/查询数据|Query data/).count(), 0, "默认收起，步骤不在页面上");
await fold.locator("button").first().click();
await fold
  .getByText(/查询数据|Query data/)
  .first()
  .waitFor({ timeout: 10_000 });


const cell = page
  .locator('[data-slot="assistant-query-table"]')
  .getByText(/123[,\d]*\.129/)
  .first();
await cell.waitFor({ timeout: 30_000 });
assert.equal((await cell.innerText()).replace(/[^\d.]/g, ""), AMOUNT, "金额被改写了");

{
  const firstTable = await page.locator('[data-slot="assistant-query-table"]').first().innerText();
  assert.ok(
    firstTable.includes("5.60%") && firstTable.includes("5.35%"),
    `比率没按百分比显示：${firstTable}`,
  );
  assert.ok(!firstTable.includes("0.053571428571"), "比率列还是原样的长小数");
}


assert.ok(calls.query.length >= 1, "表格应当重跑查询");


for (const { cursor, ...body } of calls.query)
  assert.ok(
    cursor == null && (isDeepStrictEqual(body, QUERY) || isDeepStrictEqual(body, COMPILED)),
    `重跑的请求不是工具调用里的查询：${JSON.stringify({ ...body, cursor }).slice(0, 200)}`,
  );


const table = page.locator('[data-slot="assistant-query-table"]').first();
const amountHeader = table.locator("thead button").nth(1);
await amountHeader.click();
const firstSortedRow = await table.locator("tbody tr").first().innerText();
assert.match(firstSortedRow, /88[,.]?5/, "表格应支持按列排序");


{
  const feedback = page.locator('[data-slot="feedback"]').last();
  const up = feedback.locator('[data-slot="feedback-up"]');
  const down = feedback.locator('[data-slot="feedback-down"]');
  await up.waitFor({ timeout: 15_000 });
  const last = () => calls.feedback.at(-1);
  await up.click();
  await page.waitForFunction(() =>
    document.querySelector('[data-slot="feedback-up"][aria-pressed="true"]'),
  );
  assert.deepEqual(last().slice(0, 1).concat(last()[2]), ["PUT", { rating: "up" }]);
  const messageId = last()[1];
  await up.click();
  await page.waitForFunction(
    () => !document.querySelector('[data-slot="feedback-up"][aria-pressed="true"]'),
  );
  assert.deepEqual(last(), ["DELETE", messageId]);
  await down.click();
  const panel = page.locator('[data-slot="feedback-panel"]');
  await panel.waitFor();
  assert.equal(calls.feedback.length, 2, "点踩在提交之前不该发请求");
  await panel.getByText(/数不对|The numbers are wrong/).click();
  await panel.getByRole("textbox").fill("差了一位");
  await panel.getByRole("button", { name: /^(提交|Submit)$/ }).click();
  await page.waitForFunction(() =>
    document.querySelector('[data-slot="feedback-down"][aria-pressed="true"]'),
  );
  assert.deepEqual(last(), [
    "PUT",
    messageId,
    { rating: "down", reason: "wrong_number", comment: "差了一位" },
  ]);
  await up.click();
  await page.waitForFunction(() =>
    document.querySelector('[data-slot="feedback-up"][aria-pressed="true"]'),
  );
  assert.deepEqual(last(), ["PUT", messageId, { rating: "up" }]);
  console.log("assistant-smoke: thumbs up / withdraw / down with reason / switch");
}


const cards = page.locator('[data-slot="assistant-chart"]');
await cards.nth(1).waitFor({ timeout: 60_000 });
assert.equal(await cards.count(), 3, "同一张图的两个版本各一张卡片，再加归因对比的图");
await page
  .locator('[data-slot="inline-chart"][data-state="ready"]')
  .nth(1)
  .waitFor({ timeout: 60_000 });
assert.ok((await cards.nth(1).locator("svg").count()) >= 1, "图应当画出来（ECharts SVG）");

try {
  await page
    .locator('[data-slot="inline-chart"][data-state="ready"]')
    .nth(2)
    .waitFor({ timeout: 60_000 });
} catch (error) {
  const states = await page
    .locator('[data-slot="inline-chart"]')
    .evaluateAll((els) => els.map((e) => e.getAttribute("data-state")));
  console.error("--- 内嵌图状态 ---", states);
  console.error("--- 第三张卡片 ---\n" + (await cards.nth(2).innerText()).slice(0, 800));
  console.error("--- 报错 ---\n" + problems.join("\n"));
  throw error;
}
assert.ok((await cards.nth(2).locator("svg").count()) >= 1, "后处理列（x_c0）应当画得出来");
assert.ok(
  calls.query.some((body) => isDeepStrictEqual(body, COMPILED)),
  "对比的表和图应当用编译出的请求重跑",
);
assert.ok(
  !calls.query.some((body) => body.measure !== undefined),
  "不能拿 cube_compare 的调用参数去当查询请求",
);

for (const trigger of await page
  .locator('[data-slot="process-fold"][data-state="closed"] > button')
  .all())
  await trigger.click();
const compareTable = page.locator('[data-slot="assistant-query-table"]').nth(1);
await compareTable.getByText("差值").first().waitFor({ timeout: 30_000 });
assert.ok((await compareTable.innerText()).includes("本期"), "计算列的表头取请求里的 label");
assert.ok(
  (await compareTable.innerText()).includes("28.57%") &&
    (await compareTable.innerText()).includes("-15.38%"),
  "归因对比的变化率按百分比显示",
);


await cards.nth(1).getByText("Version 2/2").waitFor({ timeout: 10_000 });
await cards
  .nth(1)
  .getByRole("button", { name: /Previous version|上一版/ })
  .click();
await cards.nth(1).getByText("Version 1/2").waitFor({ timeout: 10_000 });
await cards
  .nth(1)
  .getByRole("button", { name: /Next version|下一版/ })
  .click();

const chartBox = await cards.nth(1).locator('[data-slot="inline-chart"]').boundingBox();
let tip = "";
scan: for (let fy = 0.3; fy < 0.9; fy += 0.1)
  for (let fx = 0.1; fx < 0.9; fx += 0.05) {
    await page.mouse.move(chartBox.x + chartBox.width * fx, chartBox.y + chartBox.height * fy);
    await page.waitForTimeout(100);
    tip = await page.evaluate(() =>
      (document.body.innerText.match(/[^\n]{0,20}123,456,789,012,345,\d{3}\.\d+/g) || [])
        .filter((x) => !/(,000){3,}/.test(x))
        .join("|"),
    );
    if (tip) break scan;
  }
assert.ok(tip.includes("123,456,789,012,345,678.12"), `图的提示框金额不对：${tip}`);

const pngUpload = nextUpload();
await cards
  .nth(1)
  .getByRole("button", { name: /Chart actions|图表操作/ })
  .click();
await page.getByRole("menuitem", { name: /Download PNG|下载 PNG/ }).click();
const png = await pngUpload;
assert.ok(png.title.endsWith(".png"), `PNG 文件名：${png.title}`);
assert.equal(png.text.slice(1, 4), "PNG", "下载的 .png 应是真正的 PNG 文件");

if (process.env.EXPORT_DIR)
  (await import("node:fs")).writeFileSync(
    `${process.env.EXPORT_DIR}/assistant-chart.png`,
    png.bytes,
  );
assert.deepEqual(exportChecks, [], "PNG 不算下载数据，不查导出权限");

const uploadsBefore = uploads;
await cards
  .nth(1)
  .getByRole("button", { name: /Chart actions|图表操作/ })
  .click();
await page.getByRole("menuitem", { name: /Download CSV|下载 CSV/ }).click();
await page.getByText("没有这个模型的导出权限").waitFor({ timeout: 10_000 });
assert.equal(uploads, uploadsBefore, "没有导出权限时 CSV 不应进下载中心");
assert.deepEqual(exportChecks, ["valuation"], "CSV 前应按图的模型复查导出权限");
exportAllowed = true;

const csvUpload = nextUpload();
await cards
  .nth(1)
  .getByRole("button", { name: /Chart actions|图表操作/ })
  .click();
await page.getByRole("menuitem", { name: /Download CSV|下载 CSV/ }).click();
const csv = await csvUpload;
assert.ok(csv.title.endsWith(".csv"), `CSV 文件名：${csv.title}`);
assert.ok(csv.text.includes("123456789012345678.129"), "CSV 里金额应是原值");

await cards
  .nth(1)
  .getByRole("button", { name: /Chart actions|图表操作/ })
  .click();
await page.getByRole("menuitem", { name: /View query|查看查询/ }).click();
await page.getByText(/The query behind this chart|这张图用的查询/).waitFor({ timeout: 10_000 });
const shownQuery = await page.locator("pre").filter({ hasText: '"model_id"' }).first().innerText();
assert.deepEqual(JSON.parse(shownQuery), QUERY, "对话框里的请求体应与工具调用的 input 相同");
await page.keyboard.press("Escape");

await cards
  .nth(1)
  .getByRole("button", { name: /Chart actions|图表操作/ })
  .click();
await page.getByRole("menuitem", { name: /Open in Explore|在探索中打开/ }).click();
await page.waitForFunction(
  () => Object.keys(sessionStorage).some((k) => k.startsWith("shuzi.explore-handoff.")),
  null,
  { timeout: 15_000 },
);
const handoff = await page.evaluate(() => {
  const key = Object.keys(sessionStorage).find((k) => k.startsWith("shuzi.explore-handoff."));
  return JSON.parse(sessionStorage.getItem(key)).search;
});
const version = JSON.parse(new URLSearchParams(handoff).get("create_saved_chart_version"));
assert.equal(version.tableName, "valuation__v");
assert.deepEqual(version.metricQuery.dimensions, ["v_region"]);
assert.equal(version.chartConfig.type, "cartesian");

await page.goto(`${base}/ai`, { waitUntil: "domcontentloaded", timeout: 180_000 });
await page.locator('[data-slot="composer-editor"]').first().waitFor({ timeout: 180_000 });


assert.equal(calls.create, 1);
assert.equal(calls.chat.length, 1);
const sent = calls.chat[0];
assert.equal(sent.id, SID);
assert.equal(sent.trigger, "submit-message");
assert.equal(sent.messages.length, 1);
assert.equal(sent.messages[0].role, "user");
assert.deepEqual(Object.keys(sent.messages[0]).sort(), ["id", "parts", "role"]);

if (process.env.SHOT_OUT) await page.screenshot({ path: process.env.SHOT_OUT });


const row = page.getByRole("button", { name: "各区域营收" }).first();
await row.waitFor({ timeout: 15_000 });
await row.hover();
await page.getByRole("button", { name: "各区域营收" }).nth(1).click();
await page.getByRole("menuitem", { name: /删除|Delete/ }).click();
const dialog = page.getByRole("alertdialog").or(page.getByRole("dialog"));
await dialog.waitFor({ timeout: 10_000 });
await dialog.getByRole("button", { name: /^(删除|Delete)$/ }).click();
await page.waitForFunction(() => true);
await new Promise((r) => setTimeout(r, 500));
assert.deepEqual(calls.deleted, [SID], "确认后应调用删除接口");
assert.deepEqual(nativeDialogs, [], "不应弹出浏览器原生对话框");

await browser.close();
const blocking = problems.filter((p) => !/Failed to load resource|favicon/i.test(p));
assert.deepEqual(blocking, [], `页面有报错:\n${blocking.join("\n")}`);
console.log("✅ assistant-smoke 通过");
