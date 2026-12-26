







import assert from "node:assert/strict";
import { chromium } from "playwright";

import { captureDownloadUploads } from "./download-center-capture.mjs";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const SID = "44444444-4444-4444-4444-444444444444";
const AID = "55555555-5555-5555-5555-555555555555";
const AMOUNT = "123456789012345678.129";
const QUERY = {
  model_id: "valuation",
  view: "v",
  query: { dimensions: ["v.region"], measures: ["v.amount"], limit: 100 },
};
const RESULT = {
  data: [
    { "v.region": "华东", "v.amount": AMOUNT },
    { "v.region": "华北", "v.amount": "88.5" },
  ],
  annotation: {
    measures: { "v.amount": { title: "金额", type: "number" } },
    dimensions: { "v.region": { title: "区域", type: "string" } },
  },
  release_id: "r1",
  snapshot_set_id: "s1",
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
const chartBlock = (queryId) =>
  "```chart\n" +
  JSON.stringify({
    query_id: queryId,
    chart: {
      version: 1,
      type: "column",
      x: "v.region",
      y: [{ member: "v.amount" }],
      title: "各区域金额",
    },
  }) +
  "\n```";
const tableBlock = "```table\n" + JSON.stringify({ query_id: "call_1", limit: 20 }) + "\n```";
const V1 = `# 区域营收\n\n先看总体。\n\n${chartBlock("call_1")}\n`;
const V2 = `# 区域营收\n\n先看总体。\n\n${chartBlock("call_1")}\n\n明细：\n\n${tableBlock}\n\n${chartBlock("missing_q")}\n\n结论：华东最高。\n`;
const iso = new Date().toISOString();
const DETAIL = {
  id: AID,
  kind: "report",
  title: "区域营收",
  latest_version: 2,
  created_at: iso,
  updated_at: iso,
  versions: [
    { version: 1, content: V1, created_at: iso },
    { version: 2, content: V2, created_at: iso },
  ],
};
const sse = (events) =>
  events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("") + "data: [DONE]\n\n";
const STREAM = sse([
  { type: "start" },
  { type: "start-step" },
  { type: "tool-input-available", toolCallId: "call_1", toolName: "cube_query", input: QUERY },
  {
    type: "tool-output-available",
    toolCallId: "call_1",
    output: { query_id: "call_1", ...RESULT },
  },
  {
    type: "tool-input-available",
    toolCallId: "call_2",
    toolName: "write_artifact",
    input: { kind: "report", title: "区域营收", content: V1 },
  },
  {
    type: "tool-output-available",
    toolCallId: "call_2",
    output: { artifact_id: AID, version: 1, kind: "report", title: "区域营收" },
  },
  {
    type: "tool-input-available",
    toolCallId: "call_3",
    toolName: "edit_artifact",
    input: { artifact_id: AID, old_str: "先看总体。", new_str: "先看总体。" },
  },
  {
    type: "tool-output-available",
    toolCallId: "call_3",
    output: { artifact_id: AID, version: 2, kind: "report", title: "区域营收" },
  },
  { type: "finish-step" },
  { type: "start-step" },
  { type: "text-start", id: "t1" },
  { type: "text-delta", id: "t1", delta: "报告写好了。" },
  { type: "text-end", id: "t1" },
  { type: "finish-step" },
  { type: "finish" },
]);

const launch = { args: ["--no-sandbox", "--disable-gpu"] };
if (process.env.SHOT_CHROME) launch.executablePath = process.env.SHOT_CHROME;
const browser = await chromium.launch(launch);
const context = await browser.newContext({
  viewport: { width: 1500, height: 1000 },
  colorScheme: process.env.SHOT_COLOR_SCHEME === "dark" ? "dark" : "light",
});
await installVisualFixtures(context);
const now = () => new Date().toISOString();
let sessions = [];
const chats = [];
let modelGone = false;
const summary = {
  id: SID,
  title: "报告",
  title_source: "auto",
  space_id: null,
  archived: false,
  created_at: now(),
  updated_at: now(),
  last_message_at: now(),
};
await context.route("**/api/v1/assistant/**", async (route) => {
  const path = new URL(route.request().url()).pathname.replace("/api/v1/assistant", "");
  const method = route.request().method();
  if (path === "/sessions" && method === "GET") return route.fulfill({ json: sessions });
  if (path === "/sessions" && method === "POST") {
    sessions = [summary];
    return route.fulfill({ status: 201, json: summary });
  }
  if (path === `/sessions/${SID}/artifacts`) return route.fulfill({ json: [DETAIL] });
  if (path === `/sessions/${SID}/artifacts/${AID}`) return route.fulfill({ json: DETAIL });
  if (path === "/chat" && method === "POST") {
    chats.push(route.request().postDataJSON());
    return route.fulfill({
      status: 200,
      headers: { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" },
      body: STREAM,
    });
  }
  return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: path } } });
});
await context.route("**/api/v1/query", (route) =>
  modelGone
    ? route.fulfill({
        status: 422,
        json: {
          error: {
            code: "INVALID_QUERY",
            message: "该语义模型尚未发布或不可访问",
            params: { reason: "source_unavailable" },
          },
        },
      })
    : route.fulfill({ json: RESULT }),
);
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
const page = await context.newPage();
let uploads = 0;
page.on("request", (request) => {
  if (request.method() === "POST" && request.url().endsWith("/api/v1/downloads/files"))
    uploads += 1;
});
const problems = [];
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
page.on("console", (m) => m.type() === "error" && problems.push(`console: ${m.text()}`));

await page.goto(`${base}/ai`, { waitUntil: "domcontentloaded", timeout: 180_000 });
const composer = page.locator('[data-slot="composer-editor"]').first();
await composer.waitFor({ timeout: 180_000 });
await composer.fill("写份区域营收报告");
await composer.press("Enter");


const cards = page.locator('[data-slot="artifact-card"]');
await cards.nth(1).waitFor({ timeout: 60_000 });
assert.equal(await cards.count(), 2);
const pane = page.locator('[data-slot="artifact-pane"]');
await pane.waitFor({ timeout: 30_000 });


const report = pane.locator('[data-slot="report-view"]');
await report.getByText("先看总体。").waitFor({ timeout: 30_000 });
await report
  .locator('[data-slot="inline-chart"][data-state="ready"]')
  .first()
  .waitFor({ timeout: 90_000 });
assert.ok(
  (await report.locator('[data-slot="report-chart"] svg').count()) >= 1,
  "报告里的图要画出来",
);
const cell = report
  .locator('[data-slot="assistant-query-table"]')
  .getByText(/123[,\d]*\.129/)
  .first();
await cell.waitFor({ timeout: 30_000 });
assert.equal((await cell.innerText()).replace(/[^\d.]/g, ""), AMOUNT, "表里的金额被改写了");
await report
  .getByText(/The query for this block can’t be found|找不到这个块用的查询/)
  .waitFor({ timeout: 10_000 });
await report.getByText("结论：华东最高。").waitFor();
await pane
  .getByText(/Data as of|数据截至/)
  .first()
  .waitFor({ timeout: 30_000 });


assert.equal(await pane.locator("#artifact-version").count(), 0, "主视图不摆版本选择");
await pane.locator('[data-tool="history"]').click();
await pane.locator('[data-slot="version-row"][data-version="1"] [data-action="preview"]').click();
await pane.locator('[data-slot="old-version-bar"]').waitFor();
await report.getByText("先看总体。").waitFor();
await page.waitForFunction(
  () => !document.querySelector('[data-slot="artifact-pane"] [data-slot="assistant-query-table"]'),
  null,
  { timeout: 10_000 },
);
assert.equal(await report.getByText("结论：华东最高。").count(), 0, "第 1 版没有结论段");
await pane.locator('[data-action="back-to-latest"]').click();
await pane.locator('[data-slot="old-version-bar"]').waitFor({ state: "detached" });
await pane.locator('[data-tool="history"]').click();
await report.getByText("结论：华东最高。").waitFor({ timeout: 10_000 });


await pane.getByRole("tab", { name: /code|代码/i }).click();
await pane.getByText("```chart", { exact: false }).first().waitFor({ timeout: 10_000 });
await pane.getByRole("tab", { name: /preview|预览/i }).click();
await report.waitFor();


const menu = () => pane.getByRole("button", { name: /^(Download|下载)$/ }).click();
let upload = nextUpload();
await menu();
await page.getByRole("menuitem", { name: /Download source file|下载源文件/ }).click();
let file = await upload;
assert.equal(file.title, "区域营收.md");
assert.ok(file.text.includes("```table") && file.text.includes("结论：华东最高。"));
assert.deepEqual(exportChecks, [], "源文件里没有数据，不查导出权限");


const uploadsBefore = uploads;
await menu();
await page.getByRole("menuitem", { name: /Export as HTML|导出为 HTML/ }).click();
await page.getByText("没有这个模型的导出权限").waitFor({ timeout: 10_000 });
assert.equal(uploads, uploadsBefore, "没有导出权限时报告不应进下载中心");
assert.ok(exportChecks.length > 0, "带表格的报告导出前应复查导出权限");
exportAllowed = true;


upload = nextUpload();
await menu();
await page.getByRole("menuitem", { name: /Export as HTML|导出为 HTML/ }).click();
file = await upload;
assert.equal(file.title, "区域营收.html");
assert.ok(file.text.includes(AMOUNT), "HTML 里的金额应是原值");
assert.ok(
  file.text.includes("data:image/png;base64,"),
  "HTML 里的图应是内联的 PNG：" + file.text.slice(0, 900),
);
assert.match(file.text, /Data as of|数据截至/);
if (process.env.EXPORT_DIR) {
  const fs = await import("node:fs");
  fs.writeFileSync(`${process.env.EXPORT_DIR}/assistant-report.html`, file.text);
  const inline = file.text.match(/data:image\/png;base64,([A-Za-z0-9+/=]+)/)[1];
  fs.writeFileSync(
    `${process.env.EXPORT_DIR}/assistant-report-chart.png`,
    Buffer.from(inline, "base64"),
  );
}
assert.ok(!/<script|src="https?:|href="https?:/i.test(file.text), "HTML 不能带脚本和外链");
assert.match(file.text, /Content-Security-Policy[^>]*default-src 'none'/);


upload = nextUpload();
await menu();
await page.getByRole("menuitem", { name: /Export as Markdown|导出为 Markdown/ }).click();
file = await upload;
assert.equal(file.title, "区域营收.zip");
assert.ok(file.text.startsWith("PK"), "应当是 zip 文件");
assert.ok(file.text.includes("report.md") && file.text.includes("charts/chart-1.png"));


upload = nextUpload();
await page.locator('[data-slot="conversation-menu"]').click();
await page.getByRole("menuitem", { name: /Export Markdown|导出 Markdown/ }).click();
file = await upload;
assert.equal(
  file.title,
  "Conversation.md".replace("Conversation", file.title.replace(/\.md$/, "")),
);
assert.ok(file.text.includes("写份区域营收报告") && file.text.includes("报告写好了。"));
assert.ok(!file.text.includes(AMOUNT), "对话导出不能带查询结果里的数据");


await pane.getByRole("button", { name: /^(Close|关闭)$/ }).click();
await pane.waitFor({ state: "detached", timeout: 10_000 });
await cards.nth(0).click();
await pane.waitFor({ timeout: 10_000 });

if (process.env.SHOT_OUT) await page.screenshot({ path: process.env.SHOT_OUT });


modelGone = true;
sessions = [];
await page.goto(`${base}/ai`, { waitUntil: "domcontentloaded" });
await composer.waitFor({ timeout: 60_000 });
await composer.fill("写份区域营收报告");
await composer.press("Enter");
await report.locator('[data-slot="report-chart"] [data-slot="model-gone"]').waitFor({
  timeout: 90_000,
});
const goneBlocks = report.locator('[data-slot="model-gone"]');
await goneBlocks.nth(1).waitFor({ timeout: 30_000 });
assert.equal(await goneBlocks.count(), 2, "图块、表块各一条");
const redo = goneBlocks.locator('[data-action="redo-model"]');
await redo.nth(1).waitFor({ timeout: 30_000 });
assert.equal(await redo.count(), 2, "自己的会话都能重做");
const asked = chats.length;
await redo.nth(1).click();
for (let i = 0; i < 200 && chats.length === asked; i++) await page.waitForTimeout(50);
assert.match(chats[asked].messages.at(-1).parts[0].text, /区域营收[\s\S]*- valuation \/ v/);

await browser.close();
const blocking = problems.filter((p) => !/Failed to load resource|favicon/i.test(p));
assert.deepEqual(blocking, [], `页面有报错:\n${blocking.join("\n")}`);
console.log("✅ assistant-artifact-smoke 通过");
