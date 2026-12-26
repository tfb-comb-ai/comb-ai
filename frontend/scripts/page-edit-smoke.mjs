



















import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const shots = process.env.SHOT_DIR;
if (shots) mkdirSync(shots, { recursive: true });
const now = () => new Date().toISOString();
const SID = "56565656-5656-4565-8565-565656565656";
const AID = "57575757-5757-4575-8575-575757575757";

const Q_TREND = {
  model_id: "m1",
  view: "sales",
  query: {
    measures: ["sales.gmv", "sales.orders"],
    timeDimensions: [
      { dimension: "sales.day", granularity: "month", dateRange: ["2026-01-01", "2026-04-30"] },
    ],
  },
};
const Q_KPI = { model_id: "m1", view: "sales", query: { measures: ["sales.gmv"] } };
const TREND_TAG =
  '<section class="sz-col-8" data-sz="trend@1" data-card="trend" data-card-title="月度趋势" data-query="q_trend" data-x="sales.day" data-y="sales.gmv,sales.orders">';
const PAGE = `<!doctype html><html data-style="light"><head><meta charset="utf-8">
<script src="/page-libs/tailwind@4.3.3/index.global.js"></script>
<script type="application/json" id="sz-queries">${JSON.stringify({
  q_trend: { source: "model", request: Q_TREND },
  q_kpi: { source: "model", request: Q_KPI },
})}</script></head>
<body><main class="sz-page"><div class="sz-grid">
${TREND_TAG}</section>
<section class="sz-col-4" data-sz="kpi@1" data-card="gmv" data-card-title="销售额" data-query="q_kpi" data-value="sales.gmv"></section>
<section class="sz-col-4" data-sz="kpi@1" data-card="broken" data-card-title="坏卡" data-query="q_kpi" data-value="sales.nope"></section>
<div class="sz-col-8 p-2 rounded-md text-sm" id="tip">Tailwind 写的提示</div>
<div class="note" id="note" style="padding:12px"><p id="lead">一段手写的说明</p></div>
</div></main>
<script>document.getElementById("note").insertAdjacentHTML("beforeend", '<b id="dyn">脚本加的</b>')</script>
</body></html>`;
const RESULT = (request) =>
  request.query?.timeDimensions
    ? {
        annotation: {},
        data: ["01", "02", "03", "04"].map((m, i) => ({
          "sales.day.month": `2026-${m}-01T00:00:00.000`,
          "sales.gmv": String(60000 + i * 9000),
          "sales.orders": String(500 + i * 40),
        })),
      }
    : { annotation: {}, data: [{ "sales.gmv": "86197.010000" }] };
const MODEL = {
  id: "m1",
  name: "销售模型",
  artifact_id: "art1",
  release_id: "r1",
  semantic_revision: "rev1",
  views: ["sales"],
  members: [
    {
      name: "sales",
      title: "销售视图",
      measures: [
        { name: "gmv", label: "成交额", type: "number" },
        { name: "orders", label: "订单数", type: "number" },
      ],
      dimensions: [{ name: "day", label: "日期", type: "time" }],
    },
  ],
};

const launch = { args: ["--no-sandbox", "--disable-gpu"] };
if (process.env.SHOT_CHROME) launch.executablePath = process.env.SHOT_CHROME;
const browser = await chromium.launch(launch);
const context = await browser.newContext({
  viewport: { width: 1600, height: 950 },
  locale: "zh-CN",
});
await installVisualFixtures(context);

const session = {
  id: SID,
  title: "编辑模式",
  title_source: "auto",
  space_id: "visual-space",
  archived: false,
  created_at: now(),
  updated_at: now(),
  last_message_at: now(),
  generating: false,
};
const detail = {
  id: AID,
  kind: "html",
  title: "经营看板",
  latest_version: 1,
  created_at: now(),
  updated_at: now(),
  origin: null,
  versions: [
    {
      version: 1,
      content: PAGE,
      created_at: now(),
      source: "assistant",
      message_id: null,
      note: "",
      marked: false,
    },
  ],
};
const sse = (events) =>
  events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("") + "data: [DONE]\n\n";

await context.route("**/api/v1/semantic-models/published", (r) => r.fulfill({ json: [MODEL] }));
const queries = [];
await context.route("**/api/v1/query", (r) => {
  const request = r.request().postDataJSON();
  queries.push(request);
  return r.fulfill({ json: RESULT(request) });
});
await context.route("**/api/v1/query/sql", (r) =>
  r.fulfill({ json: { sql: "SELECT SUM(amount) FROM orders", params: [] } }),
);
await context.route("**/api/v1/semantic-models/m1/lineage", (r) =>
  r.fulfill({
    json: { name: "销售模型", bindings: {}, sources: {}, native: { cubes: [], views: [] } },
  }),
);
await context.route("**/api/v1/dataset-collections", (r) => r.fulfill({ json: [] }));
await context.route("**/api/v1/spaces/*/files*", (r) =>
  r.fulfill({ json: { items: [], total: 0, limit: 200, offset: 0 } }),
);
const saves = [];
const chats = [];
await context.route("**/api/v1/assistant/**", (route) => {
  const request = route.request();
  const path = new URL(request.url()).pathname.replace("/api/v1/assistant", "");
  const json = (body, status = 200) => route.fulfill({ status, json: body });
  if (path === "/options")
    return json({
      models: [
        {
          id: "1",
          label: "GPT X",
          is_default: true,
          context_window: 128000,
          max_output_tokens: 8192,
        },
      ],
      default_model: "1",
      examples: [],
      page_sources: [],
    });
  if (path === "/sessions" && request.method() === "GET") return json([session]);
  if (path === `/sessions/${SID}`)
    return json({
      session,
      summary: null,
      messages: [
        {
          id: "00000000-0000-4000-8000-000000000001",
          parent_id: null,
          role: "user",
          parts: [{ type: "text", text: "写页面" }],
          status: "complete",
          created_at: now(),
          siblings: ["00000000-0000-4000-8000-000000000001"],
        },
        {
          id: "00000000-0000-4000-8000-000000000002",
          parent_id: "00000000-0000-4000-8000-000000000001",
          role: "assistant",
          parts: [
            {
              type: "tool-write_artifact",
              toolCallId: "c1",
              state: "output-available",
              input: {},
              output: { artifact_id: AID, version: 1, kind: "html", title: "经营看板" },
            },
          ],
          status: "complete",
          created_at: now(),
          siblings: ["00000000-0000-4000-8000-000000000002"],
        },
      ],
    });
  if (path === `/sessions/${SID}/artifacts`) return json([detail]);
  if (path === `/sessions/${SID}/artifacts/${AID}`) return json(detail);

  if (path === `/sessions/${SID}/artifacts/${AID}/content` && request.method() === "PUT") {
    const body = request.postDataJSON();
    saves.push(body);
    const last = detail.versions.at(-1);
    if (body.base_version !== last.version)
      return json({ error: { code: "EDIT_CONFLICT", message: "别处先写了一版" } }, 409);
    if (body.content.includes("data-sz-src"))
      return json({ error: { code: "INVALID_CONTENT", message: "带着编号" } }, 422);
    if (last.source === "edit" && last.edit_id === body.edit_id)
      Object.assign(last, { content: body.content, note: body.note });
    else if (body.content !== last.content)
      detail.versions.push({
        ...last,
        version: last.version + 1,
        content: body.content,
        source: "edit",
        note: body.note,
        edit_id: body.edit_id,
      });
    detail.latest_version = detail.versions.length;
    return json(detail);
  }
  if (path === `/sessions/${SID}/context`)
    return json({
      used_tokens: 1,
      window: 10000,
      compacted: false,
      summary: null,
      kept_from: null,
    });
  if (path === `/sessions/${SID}/attachments`) return json([]);
  if (path === "/chat" && request.method() === "POST") {
    chats.push(request.postDataJSON());
    return route.fulfill({
      status: 200,
      headers: { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" },
      body: sse([
        { type: "start" },
        { type: "start-step" },
        { type: "text-start", id: "t1" },
        { type: "text-delta", id: "t1", delta: "好的" },
        { type: "text-end", id: "t1" },
        { type: "finish-step" },
        { type: "finish" },
      ]),
    });
  }
  return json({ error: { code: "NOT_FOUND", message: path } }, 404);
});

const page = await context.newPage();
const until = async (fn, what, ms = 15_000) => {
  const end = Date.now() + ms;
  for (;;) {
    const got = await fn();
    if (got) return got;
    if (Date.now() > end) throw new Error(`等不到：${what}`);
    await page.waitForTimeout(100);
  }
};
await page.goto(`${base}/?session=${SID}`, { waitUntil: "domcontentloaded", timeout: 180_000 });
await page.locator('[data-slot="artifact-card"]').first().click({ timeout: 180_000 });
const pane = page.locator('[data-slot="artifact-pane"]');
const iframe = pane.locator("iframe");
const frame = page.frameLocator('[data-slot="artifact-pane"] iframe');
await frame.locator('[data-card="trend"][data-sz-state="ready"]').waitFor({ timeout: 90_000 });
await frame.locator('[data-card="gmv"][data-sz-state="ready"]').waitFor();
const live = async () => (await iframe.elementHandle()).contentFrame();
const generation = () => iframe.getAttribute("data-generation");

await (await live()).evaluate(() => (window.__szMark = "still-here"));
const startGeneration = await generation();


await page.mouse.move(20, 300);
await page.locator('[data-nav="studio-templates"]').click();
await page.mouse.move(900, 500);
await page.locator('[role="tab"][data-tab="templates"]').waitFor();
await page.waitForTimeout(300);
await page.locator('[role="tab"]', { hasText: "经营看板" }).click();
await frame.locator('[data-card="trend"]').waitFor({ state: "visible" });
assert.equal(await generation(), startGeneration, "切页签回来框没有重新加载");
const queriesAtStart = queries.length;


const editTool = pane.locator('[data-tool="edit"]');
assert.match(await editTool.getAttribute("aria-label"), /编辑/);
await editTool.click();
await pane.locator('[data-slot="edit-hint"]').waitFor();
await frame.locator('[data-card="trend"]').click();
const panel = pane.locator('[data-slot="edit-panel"]');
await panel.waitFor();
assert.equal(await panel.getAttribute("data-card"), "trend");
assert.match(await panel.locator('[data-slot="edit-title"]').innerText(), /趋势图 · q_trend/);
for (const section of ["whole", "data", "axis", "legend", "series", "advanced"])
  assert.equal(
    await panel.locator(`[data-section="${section}"]`).count(),
    1,
    `属性里有 ${section}`,
  );
assert.equal(await frame.locator('[data-shuzi-edit="selected"]').count(), 1, "框里画了选中框");


{
  const bar = await pane.locator('[data-slot="page-toolbar"]').boundingBox();
  const frameBox = await pane.locator('[data-slot="page-area"] iframe').boundingBox();
  const card = await frame.locator('[data-card="trend"]').boundingBox();
  assert.ok(bar && frameBox && card, "量得到工具条、页面框和图卡");
  assert.ok(
    bar.y + bar.height <= frameBox.y + 1,
    `工具条压在页面上：${JSON.stringify({ bar, frameBox })}`,
  );
  const apart =
    bar.x + bar.width <= card.x ||
    card.x + card.width <= bar.x ||
    bar.y + bar.height <= card.y ||
    card.y + card.height <= bar.y;
  assert.ok(apart, `工具条和选中的图卡相交：${JSON.stringify({ bar, card })}`);
}


await panel.locator('[data-tab="query"]').click();
await panel.locator('[data-slot="card-source-what"]').first().waitFor({ timeout: 5000 });

assert.equal(await panel.locator('[data-slot="card-source-declared"]').count(), 0, "取数记录还在");
assert.equal(await panel.locator('[data-slot="card-source-rows"]').first().innerText(), "4");
assert.match(await panel.locator('[data-slot="card-source-what"]').first().innerText(), /成交额/);
await panel.locator('[data-tab="props"]').click();

await panel.locator('[data-section="advanced"] button').first().click();
assert.equal(await panel.locator('[data-slot="edit-card-id"]').innerText(), "trend");
if (shots) await page.screenshot({ path: join(shots, "edit-panel.png") });


const field = (name) => panel.locator(`[data-field="${name}"]`);
const plotHeight = () =>
  frame
    .locator('[data-card="trend"] .sz-chart')
    .evaluate((el) => el.getBoundingClientRect().height);
assert.ok(Math.abs((await plotHeight()) - 300) < 2, `原来 300：${await plotHeight()}`);
await field("height").locator("input").fill("360");
await until(async () => Math.abs((await plotHeight()) - 360) < 2, "框里即时变高");
assert.equal(await generation(), startGeneration, "没有重新加载页面");
assert.equal(await (await live()).evaluate(() => window.__szMark), "still-here", "框里的记号还在");
assert.equal(queries.length, queriesAtStart, "查询没变，不重取数");
assert.equal(saves.length, 0, "还没停手：不存");
await until(() => saves.length === 1, "停手 1.5 秒后自动保存", 6000);
await page.waitForTimeout(500);
assert.equal(detail.versions.length, 2, "出了一个新版本");
const v2 = detail.versions[1].content;
assert.doesNotMatch(v2, /data-sz-src/, "保存的内容里没有编号");
assert.equal(
  v2.replace(TREND_TAG.replace('">', '" data-height="360">'), TREND_TAG),
  PAGE,
  "新版本只差那一个标签",
);
await panel.locator('[data-slot="edit-save"][data-state="saved"]').waitFor();
assert.match(await panel.locator('[data-slot="edit-save"]').innerText(), /第 2 版/);

await field("height").locator("input").fill("5000");
await field("height").locator("input").blur();
await panel.locator('[data-field="height"] [data-slot="field-warn"]').waitFor();
assert.match(await field("height").innerText(), /1200（160–1200）/);
await until(async () => Math.abs((await plotHeight()) - 1200) < 2, "夹到 1200");

await panel.locator('[data-section="axis"]').scrollIntoViewIfNeeded();
await field("axis-font-size").locator("input").fill("16");

await panel.locator('[data-section="series-1"] > button').click();
await panel.locator('[data-field="colors.1"] [data-slot="color-trigger"]').click();
assert.equal(
  await page.locator('[data-slot="color-popover"] [data-slot="standard-colors"] button').count(),
  10,
  "颜色面板有一排标准色",
);
await page.locator('[data-slot="color-popover"] [data-var="--sz-accent"]').click();
await page.keyboard.press("Escape");
await until(
  () => saves.length >= 2 && /data-axis-font-size="16"/.test(detail.versions.at(-1).content),
  "再存一次",
  8000,
);
await page.waitForTimeout(1800);
assert.equal(detail.versions.length, 2, "同一次编辑只出一个版本");
assert.match(detail.versions[1].content, /data-colors="var\(--sz-series-1\),var\(--sz-accent\)"/);
assert.equal(await generation(), startGeneration, "一直没有重新加载");
if (shots) await page.screenshot({ path: join(shots, "edit-series.png") });


await panel.locator('[data-action="edit-close"]').click();
await until(async () => (await panel.count()) === 0, "面板关上");
await frame.locator("#note").click({ position: { x: 5, y: 5 } });
await panel.waitFor();
assert.match(await panel.locator('[data-slot="edit-title"]').innerText(), /自由内容/);
assert.equal(await panel.locator('[data-tab="props"]').count(), 0, "手写的没有属性页签");
await panel.locator('[data-field="box.background"] [data-slot="color-trigger"]').click();
await page.locator('[data-slot="color-popover"] input[placeholder="#RRGGBB"]').fill("#fef3c7");
await page.keyboard.press("Escape");
await until(
  async () =>
    (await frame.locator("#note").evaluate((el) => getComputedStyle(el).backgroundColor)) ===
    "rgb(254, 243, 199)",
  "框里即时换了背景",
);
await until(
  () =>
    /<div class="note" id="note" style="padding: 12px; background-color: #fef3c7">/.test(
      detail.versions.at(-1).content,
    ),
  "写成内联样式",
  8000,
);

assert.equal(detail.versions.length, 2, "关面板再改别的，还是同一版");
await panel.locator('[data-action="edit-close"]').click();
await frame.locator("#tip").click();
await panel.waitFor();
assert.match(await panel.innerText(), /Tailwind/);
await field("box.padding").locator("input").fill("16");
await until(
  async () =>
    (await frame.locator("#tip").evaluate((el) => getComputedStyle(el).paddingTop)) === "16px",
  "Tailwind 类即时生效",
);
await until(
  () =>
    /id="tip"/.test(detail.versions.at(-1).content) &&
    /class="sz-col-8 rounded-md text-sm p-4" id="tip"/.test(detail.versions.at(-1).content),
  "改在类名上",
  8000,
);
await panel.locator('[data-action="edit-close"]').click();


await frame.locator("#lead").dblclick();
await until(
  async () => (await frame.locator("#lead").getAttribute("contenteditable")) !== null,
  "进入就地改文字",
);
await page.keyboard.press("Control+A");
await page.keyboard.type("改过的说明");
await page.keyboard.press("Enter");
await until(
  () => /<p id="lead">改过的说明<\/p>/.test(detail.versions.at(-1).content),
  "文字存进源码",
  8000,
);
await panel.locator('[data-action="edit-close"]').click();
await frame.locator('[data-card="gmv"] .sz-kpi-value').dblclick();
await page.waitForTimeout(300);
assert.equal(await frame.locator("[contenteditable]").count(), 0, "取数图卡里的数字不能就地改");


await panel.waitFor();
await panel.locator('[data-slot="edit-ask"]').fill("改成两列");
await panel.locator('[data-slot="edit-ask"]').press("Enter");
const sent = await until(() => chats[0], "/chat 请求");
assert.equal(sent.messages.at(-1).parts[0].text, "改成两列");
const elements = sent.context.filter((c) => c.kind === "element");
assert.equal(elements.length, 1, JSON.stringify(sent.context));
assert.equal(elements[0].element.card, "gmv");
await panel.locator('[data-action="edit-add"]').click();
await page.locator('[data-slot="context-tag"]', { hasText: "销售额" }).waitFor();


const runLog = pane.locator('[data-slot="run-log"]');
await runLog.waitFor();
await runLog.locator('[data-action="toggle-run-log"]').click();
const broken = runLog.locator('[data-entry="card:broken"]');
await broken.waitFor();
if (shots) await page.screenshot({ path: join(shots, "edit-log.png") });
await broken.locator('[data-action="repair-entry"]').click();
const repair = await until(() => chats[1], "修复的 /chat 请求");
const repairText = repair.messages.at(-1).parts[0].text;
assert.match(repairText, /图卡 broken「坏卡」/);
assert.doesNotMatch(repairText, /图卡 gmv/, "只带这一条");


if ((await panel.count()) > 0) await panel.locator('[data-action="edit-close"]').click();

assert.ok((await frame.locator('[data-shuzi-edit="badges"] span').count()) >= 3, "图卡角标");
await frame.locator("#note").hover();
await until(
  async () =>
    (await frame.locator('[data-shuzi-edit="hover"]').evaluate((el) => el.style.display)) ===
      "block" && /#(note|lead)/.test(await frame.locator('[data-shuzi-edit="hover"]').innerText()),
  "悬停的框带着名字",
);

await page.locator('[data-tool="device"]').click();
await until(
  async () => Math.round((await iframe.boundingBox()).width) <= 390,
  "手机预览按 390 宽排",
);
await page.locator('[data-tool="device"]').click();
await until(async () => Math.round((await iframe.boundingBox()).width) > 600, "回到桌面宽度");
await frame.locator('[data-card="trend"]').click();
await panel.waitFor();
await panel.locator('[data-section="series-0"] [data-field="series.lineType"] button').click();
await page.getByRole("option", { name: "虚线" }).click();
await field("chart.yInteger").locator('[role="switch"]').click();
const trendOption = async () =>
  (await live()).evaluate(() => {
    const el = document.querySelector('[data-card="trend"] [_echarts_instance_]');
    const chart = el && window.echarts?.getInstanceByDom(el);
    const option = chart?.getOption();
    return option
      ? { line: option.series[0].lineStyle?.type, interval: option.yAxis[0].minInterval }
      : null;
  });
await until(async () => {
  const option = await trendOption();
  return option?.line === "dashed" && option.interval === 1;
}, "框里那张图即时换成虚线、整数刻度");
await until(
  () =>
    /data-chart-style="\{&quot;series&quot;:\[\{&quot;lineType&quot;:&quot;dashed&quot;\}\],&quot;yInteger&quot;:true\}"/.test(
      detail.versions.at(-1).content,
    ),
  "图表细节写进 data-chart-style",
  8000,
);
await panel.locator('[data-action="edit-close"]').click();

await frame.locator("#note").click();
await panel.waitFor();
await panel.locator('[data-action="edit-close"]').click();
await frame.locator("#lead").click({ modifiers: ["Alt"] });
await panel.waitFor();
await until(
  async () => (await panel.locator('[data-slot="edit-path"]').count()) > 0,
  "面板头上的层级",
);
await field("box.font-size").locator("input").fill("18");
await field("box.font-size").locator("input").blur();
await until(
  async () =>
    (await frame.locator("#lead").evaluate((el) => getComputedStyle(el).fontSize)) === "18px",
  "框里即时换了字号",
);
await field("box.content").locator("textarea").fill("面板里改的说明");
await field("box.content").locator("textarea").press("Enter");
await until(
  async () => (await frame.locator("#lead").innerText()) === "面板里改的说明",
  "面板里改文字，框里即时变",
);
await panel.locator('[data-action="edit-parent"]').click();
await until(
  async () => /div/.test(await panel.locator('[data-slot="edit-title"]').innerText()),
  "选中了外面那一层",
);
await until(
  () =>
    /<p id="lead" style="font-size: 18px">面板里改的说明<\/p>/.test(detail.versions.at(-1).content),
  "字号和文字存进源码",
  8000,
);

await panel.locator('[data-action="edit-close"]').click();
await frame.locator("#tip").click();
await panel.waitFor();
await frame.locator("#tip").click();
await page.keyboard.press("Delete");
await until(async () => (await frame.locator("#tip").count()) === 0, "按 Delete 删掉");
await until(() => !/id="tip"/.test(detail.versions.at(-1).content), "源码里也删了", 8000);
await page.keyboard.press("Control+z");
await until(async () => (await frame.locator("#tip").count()) === 1, "撤销拿回来", 30_000);
await until(() => /id="tip"/.test(detail.versions.at(-1).content), "撤销也存了", 8000);
await page.keyboard.press("Control+Shift+z");
await until(async () => (await frame.locator("#tip").count()) === 0, "重做再删掉", 30_000);

await frame.locator('[data-card="broken"]').scrollIntoViewIfNeeded();
await page.waitForTimeout(500);
const gen = await generation();
await frame.locator('[data-card="gmv"]').click();
await panel.waitFor();
const from = await frame.locator('[data-card="gmv"]').boundingBox();
const to = await frame.locator('[data-card="broken"]').boundingBox();
const start = { x: from.x + from.width / 2, y: from.y + from.height / 2 };
const end = { x: to.x + to.width * 0.8, y: to.y + to.height * 0.8 };
await page.mouse.move(start.x, start.y);
await page.mouse.down();
for (let i = 1; i <= 8; i += 1)
  await page.mouse.move(
    start.x + ((end.x - start.x) * i) / 8,
    start.y + ((end.y - start.y) * i) / 8,
  );
await frame.locator('[data-shuzi-edit="drop"]').waitFor();
await page.mouse.up();
const cards = () =>
  frame
    .locator(".sz-grid > section")
    .evaluateAll((els) => els.map((el) => el.getAttribute("data-card")));
await until(async () => (await cards()).join(",") === "trend,broken,gmv", "框里挪到了坏卡后面");
await until(
  () => {
    const html = detail.versions.at(-1).content;
    return html.indexOf('data-card="broken"') < html.indexOf('data-card="gmv"');
  },
  "源码里也挪了",
  8000,
);
assert.equal(await generation(), gen, "拖动没有重新加载页面");
assert.doesNotMatch(detail.versions.at(-1).content, /data-sz-src/);
if (shots) await page.screenshot({ path: join(shots, "edit-move.png") });
await panel.locator('[data-action="edit-close"]').click();



await frame.locator("#lead").click({ modifiers: ["Alt"] });
await panel.waitFor();

await until(
  async () => /^\d/.test(await field("box.font-size").locator("input").inputValue()),
  "字号显示现在实际的值",
);
assert.equal(await field("box.font-size").locator("input").inputValue(), "18");
assert.equal(await field("box.font-size").locator("input").getAttribute("placeholder"), null);

assert.equal(await field("box.font-size").getAttribute("data-origin"), "set");
assert.match(await field("box.color").getAttribute("data-origin"), /^(inherited|computed)$/);
assert.match(
  await field("box.color").locator('[data-slot="color-value"]').innerText(),
  /^(#[0-9a-f]{6}|rgba?\(|oklch)/,
  "文字颜色显示实际颜色",
);
assert.match(await field("box.line-height").locator("input").inputValue(), /^\d/);
assert.equal(
  await field("box.display").locator('[data-effective="true"]').innerText(),
  "块",
  "显示方式显示现在实际的（块）",
);
if (shots) await page.screenshot({ path: join(shots, "edit-computed.png") });
await panel.locator('[data-action="edit-close"]').click();

await frame.locator('[data-card="trend"]').click();
await panel.waitFor();
const effective = (name) => field(name).locator('[data-effective="true"]').innerText();
assert.equal(await effective("series-types.0"), "折线");

await panel.locator('[data-section="series-1"] > button').click();
assert.equal(
  await panel
    .locator('[data-section="series-1"] [data-field="series.lineType"] [data-effective="true"]')
    .innerText(),
  "实线",
);
assert.match(
  await panel.locator('[data-field="colors.1"] [data-slot="color-value"]').innerText(),
  /^(系列色 2|强调色)$/,
  "系列颜色显示友好名字，不是 text / series-2 这种变量名",
);
await panel.locator('[data-section="number"] > button').click();
assert.equal(await effective("format"), "金额");
assert.equal(await effective("units"), "自动");
const numberText = await panel.locator('[data-section="number"]').innerText();
assert.doesNotMatch(numberText, /format=|amount|currency \/|照组件原来的|默认：/, numberText);
await field("format").getByRole("combobox").click();
const formatOptions = await page.getByRole("option").allInnerTexts();
assert.deepEqual(formatOptions, ["金额", "数字", "整数", "货币", "百分比", "自动"]);
await page.getByRole("option", { name: "百分比" }).click();
await field("decimals").locator("input").fill("1");

const tick = async (value) =>
  (await live()).evaluate((v) => {
    const el = document.querySelector('[data-card="trend"] [_echarts_instance_]');
    const chart = el && window.echarts?.getInstanceByDom(el);
    const axis = chart?.getOption().yAxis[0];
    return axis?.axisLabel?.formatter ? axis.axisLabel.formatter(v) : null;
  }, value);
await until(async () => (await tick(0.8)) === "80.0%", "百分比 + 一位小数的轴刻度");
assert.equal(
  await field("format").locator('[data-effective="true"]').count(),
  0,
  "写了值就不是默认",
);
await field("format").getByRole("combobox").click();
assert.equal(await page.getByRole("option").first().innerText(), "恢复默认（金额）");
await page.keyboard.press("Escape");

await panel.locator('[data-tab="query"]').click();
const what = panel.locator('[data-slot="card-source-what"]').first();
await what.waitFor();
const whatText = await what.innerText();
assert.match(whatText, /销售模型/);
assert.match(whatText, /销售视图/);
assert.match(whatText, /成交额/);
assert.match(whatText, /订单数/);
assert.match(whatText, /month/);
assert.equal(await panel.locator('[data-slot="card-source-rows"]').first().innerText(), "4");
assert.equal(await panel.locator('[data-slot="card-source-empty"]').count(), 0);
await panel.locator('[data-action="card-source-json"]').first().click();

await until(
  async () =>
    /sales\.gmv/.test(
      (await panel.locator('[data-slot="card-source-json"]').first().textContent()) ?? "",
    ),
  "请求 JSON",
);
await panel.locator('[data-slot="card-source-sql"]').first().getByText("SELECT").waitFor();
if (shots) await page.screenshot({ path: join(shots, "edit-query.png") });
await panel.locator('[data-action="edit-close"]').click();

await frame.locator('[data-card="gmv"]').click();
await panel.waitFor();
await panel.locator('[data-tab="query"]').click();
assert.match(await panel.locator('[data-slot="card-source-what"]').first().innerText(), /成交额/);
await panel.locator('[data-action="edit-close"]').click();



await frame.locator("#lead").click({ modifiers: ["Alt"] });
await panel.waitFor();
const size = field("box.font-size").locator("input");
await until(async () => /^\d+$/.test(await size.inputValue()), "字号有实际的值");
const size0 = Number(await size.inputValue());
await size.focus();
await size.press("ArrowUp");
await until(async () => (await size.inputValue()) === String(size0 + 1), "↑ 加 1");
await size.press("Shift+ArrowUp");
await until(async () => (await size.inputValue()) === String(size0 + 11), "Shift+↑ 加 10");
await until(
  async () =>
    (await (
      await live()
    ).evaluate(() => getComputedStyle(document.getElementById("lead")).fontSize)) ===
    `${size0 + 11}px`,
  "框里即时变大",
);
assert.equal(
  await field("box.font-size").getAttribute("data-origin"),
  "set",
  "改了就是写在源码里的",
);
await until(
  async () =>
    new RegExp(`id="lead"[^>]*font-size: ${size0 + 11}px`).test(detail.versions.at(-1).content),
  "存进源码（内联样式）",
  8000,
);
if (shots) await page.screenshot({ path: join(shots, "edit-v2-number.png") });

const sizeLabel = field("box.font-size").locator('[data-slot="style-label"]');
const labelBox = await sizeLabel.boundingBox();
await page.mouse.move(labelBox.x + 20, labelBox.y + labelBox.height / 2);
await page.mouse.down();
await page.mouse.move(labelBox.x + 30, labelBox.y + labelBox.height / 2, { steps: 5 });
await page.mouse.up();
await until(async () => (await size.inputValue()) === String(size0 + 16), "拖标签 +5");

await field("box.font-size").locator('[data-action="style-clear"]').click();
await until(
  async () => (await field("box.font-size").getAttribute("data-origin")) !== "set",
  "清除后不再是写了的",
);
await until(
  async () => !/id="lead"[^>]*font-size/.test(detail.versions.at(-1).content),
  "源码里那一项去掉了",
  8000,
);
await panel.locator('[data-action="edit-close"]').click();

await frame.locator('[data-card="trend"] .sz-chart').click({ modifiers: ["Alt"] });
await panel.waitFor();
await panel.locator('[data-slot="edit-locked"][data-lock="component"]').waitFor();
assert.equal(await field("box.padding").getAttribute("data-locked"), "component");
assert.ok(await field("box.padding").locator("input").isDisabled(), "不能改的输入框禁用");
assert.ok(await panel.locator('[data-action="edit-delete"]').isDisabled(), "不能删");
assert.match(await panel.locator('[data-info="selector"]').innerText(), /trend/);
if (shots) await page.screenshot({ path: join(shots, "edit-v2-locked.png") });
await panel.locator('[data-action="edit-close"]').click();

await frame.locator("#dyn").click({ modifiers: ["Alt"] });
await panel.waitFor();
await panel.locator('[data-slot="edit-locked"][data-lock="script"]').waitFor();
assert.match(await panel.locator('[data-info="text"]').innerText(), /脚本加的/);
await panel.locator('[data-action="edit-close"]').click();


const before = detail.versions.at(-1).content;
await frame.locator('[data-card="trend"]').click();
await panel.waitFor();
await field("height").locator("input").fill("200");
await until(async () => Math.abs((await plotHeight()) - 200) < 2, "框里变矮");
await panel.locator('[data-action="edit-reset"]').click();
await until(async () => Math.abs((await plotHeight()) - 1200) < 2, "重置回到编辑开始前", 30_000);
await page.waitForTimeout(2500);
assert.equal(detail.versions.at(-1).content, before, "重置后的内容就是这次编辑开始前的");
await editTool.click();
await until(
  async () => (await frame.locator("[data-shuzi-edit]").count()) === 0,
  "退出后不留选中框",
);
await frame.locator("#lead").click();
assert.equal(await panel.count(), 0, "退出后点页面不再出面板");

console.log(`page-edit-smoke ok（${saves.length} 次保存，${detail.versions.length} 个版本）`);
await browser.close();
