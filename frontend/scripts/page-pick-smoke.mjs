


















import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

import { captureDownloadUploads } from "./download-center-capture.mjs";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const shots = process.env.SHOT_DIR;
if (shots) mkdirSync(shots, { recursive: true });
const now = () => new Date().toISOString();
const SID = "22222222-2222-2222-2222-222222222222";
const AID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";


const REQUEST = {
  model_id: "m1",
  view: "sales",
  query: {
    measures: ["sales.gmv"],
    dimensions: ["sales.region"],
    filters: [{ member: "sales.region", operator: "equals", values: ["华东"] }],
    limit: 5,
  },
};

const OUTSIDE_LIB = "https://cdn.jsdelivr.net/npm/not-in-the-list@1.0.0/x.js";

const GHOST_REQUEST = { model_id: "m2", view: "x", query: { measures: ["x.n"] } };
const RESULT = {
  annotation: {},
  data: [{ "sales.gmv": "86197.010000", "sales.region": "华东" }],
  release_id: "r1",
  snapshot_set_id: "s1",
};
const SQL = "SELECT SUM(amount) AS sales__gmv FROM orders WHERE region = $1";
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
      measures: [{ name: "gmv", label: "成交额", type: "number" }],
      dimensions: [{ name: "region", label: "区域", type: "string" }],
    },
  ],
};
const LINEAGE = {
  name: "销售模型",
  bindings: {},
  sources: { orders: "销售库 / 订单明细" },
  native: {
    cubes: [
      {
        name: "orders",
        title: "订单",
        dimensions: [{ name: "region", sql: '{CUBE}."region"', type: "string" }],
        measures: [{ name: "gmv", type: "sum", sql: '{CUBE}."amount"' }],
      },
    ],
    views: [{ name: "sales", cubes: [{ join_path: "orders", includes: ["gmv", "region"] }] }],
  },
};

const PAGE = `<!doctype html><html data-style="light"><head><meta charset="utf-8">
<script src="/page-libs/countup@2.10.1/countUp.umd.js"></script>
<script src="${OUTSIDE_LIB}"></script>
<script src="/page-libs/echarts@5.6.0/echarts.min.js"></script></head>
<body style="margin:0"><main class="sz-page" style="padding:16px">
<section data-card="trend" data-card-title="趋势图" style="height:120px;border:1px solid #bbb;margin-bottom:16px;padding:8px">
<p id="note">趋势内容</p><b id="gmv"></b> <i id="lib"></i></section>
<section data-card="rank" data-card-title="排行表" style="height:120px;border:1px solid #bbb;padding:8px">
<p>排行内容</p></section>
<section data-card="ghost" data-card-title="别人的模型" style="height:60px;border:1px solid #bbb;margin-top:16px;padding:8px">
<p>用了一个当前用户看不到的模型</p></section>
<section data-card="pie" data-card-title="饼图" style="height:160px;border:1px solid #bbb;margin-top:16px"><div id="pie" style="height:150px"></div></section>
<dialog id="dlg"><p id="in-dialog">对话框里的字</p></dialog>
</main>
<script>
document.getElementById("lib").textContent = typeof window.countUp;
shuzi.chart(document.getElementById("pie")).setOption({ animation: false, series: [{ type: "pie", data: [{ value: 3, name: "甲" }, { value: 5, name: "乙" }] }] });
shuzi.query(${JSON.stringify(GHOST_REQUEST)}, { card: "ghost" }).catch(function () {});
shuzi.query(${JSON.stringify(REQUEST)}, { card: "trend" }).then(function (r) {
  document.getElementById("gmv").textContent = "GMV " + shuzi.format.amount(r.data[0]["sales.gmv"]);
});
</script></body></html>`;

const launch = { args: ["--no-sandbox", "--disable-gpu"] };
if (process.env.SHOT_CHROME) launch.executablePath = process.env.SHOT_CHROME;
const browser = await chromium.launch(launch);
const context = await browser.newContext({
  viewport: { width: 1500, height: 900 },
  locale: "zh-CN",
});
await installVisualFixtures(context);

const session = {
  id: SID,
  title: "页面",
  title_source: "auto",
  space_id: "visual-space",
  archived: false,
  created_at: now(),
  updated_at: now(),
  last_message_at: now(),
  generating: false,
};
const version = (n, content) => ({
  version: n,
  content,
  created_at: now(),
  source: "assistant",
  message_id: null,
  note: "",
  marked: false,
});
const detail = {
  id: AID,
  kind: "html",
  title: "经营看板",
  latest_version: 1,
  created_at: now(),
  updated_at: now(),
  versions: [version(1, PAGE)],
};
const sse = (events) =>
  events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("") + "data: [DONE]\n\n";


await context.route("**/api/v1/semantic-models/published", (r) => r.fulfill({ json: [MODEL] }));
let exportAllowed = true;
await context.route("**/api/v1/query/export/check*", (r) =>
  exportAllowed
    ? r.fulfill({ status: 204, body: "" })
    : r.fulfill({
        status: 403,
        json: { error: { code: "FORBIDDEN", message: "没有这个模型的导出权限" } },
      }),
);
const queries = [];
let queryError = null;
await context.route("**/api/v1/query", (r) => {
  queries.push(r.request().postDataJSON());
  if (queryError) return r.fulfill({ status: 422, json: { error: queryError } });
  return r.fulfill({ json: RESULT });
});
const compiles = [];
await context.route("**/api/v1/query/sql", (r) => {
  compiles.push(r.request().postDataJSON());
  return r.fulfill({ json: { sql: SQL, params: ["华东"] } });
});
await context.route("**/api/v1/semantic-models/m1/lineage", (r) => r.fulfill({ json: LINEAGE }));
await context.route("**/api/v1/dataset-collections", (r) => r.fulfill({ json: [] }));
await context.route("**/api/v1/spaces/*/files*", (r) =>
  r.fulfill({ json: { items: [], total: 0, limit: 200, offset: 0 } }),
);
const chats = [];

const ATTACHMENT = {
  id: "abababab-abab-4bab-8bab-abababababab",
  name: "第三方.html",
  media_type: "text/html",
  size: 300,
  kind: "document",
  source: "upload",
  thumbnail: null,
  has_text: true,
};
const UPLOADED = `<!doctype html><html><head><meta charset="utf-8"><style>.hero{font-size:20px;color:#333}</style></head>
<body><div class="hero" id="hero">第三方页面的标题</div><p id="body-text">正文一段</p>
<script>document.body.insertAdjacentHTML("beforeend", '<span id="made">脚本生成</span>')</script></body></html>`;
const SAVED_AID = "cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd";
const savedAs = [];
let withAttachment = false;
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
  if (path === `/sessions/${SID}/context`)
    return json({
      used_tokens: 1,
      window: 10000,
      compacted: false,
      summary: null,
      kept_from: null,
    });
  if (path === `/sessions/${SID}/attachments`) return json(withAttachment ? [ATTACHMENT] : []);
  if (path === `/sessions/${SID}/attachments/${ATTACHMENT.id}`) return json(ATTACHMENT);
  if (path === `/sessions/${SID}/attachments/${ATTACHMENT.id}/text`)
    return json({ text: UPLOADED });
  if (path === `/sessions/${SID}/artifacts/from-attachment` && request.method() === "POST") {
    savedAs.push(request.postDataJSON());
    return json({
      ...detail,
      id: SAVED_AID,
      title: "第三方",
      versions: [version(1, savedAs.at(-1).html)],
    });
  }
  if (path === `/sessions/${SID}/artifacts/${SAVED_AID}`)
    return json({
      ...detail,
      id: SAVED_AID,
      title: "第三方",
      versions: [version(1, savedAs.at(-1)?.html ?? "")],
    });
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
await page.goto(`${base}/?session=${SID}`, { waitUntil: "domcontentloaded", timeout: 180_000 });
await page.locator('[data-slot="artifact-card"]').first().click({ timeout: 180_000 });
const pane = page.locator('[data-slot="artifact-pane"]');
const frame = page.frameLocator('[data-slot="artifact-pane"] iframe');
await frame.locator('[data-card="trend"]').waitFor({ timeout: 60_000 });

const until = async (fn, what, ms = 15_000) => {
  const end = Date.now() + ms;
  for (;;) {
    const got = await fn();
    if (got) return got;
    if (Date.now() > end) throw new Error(`等不到：${what}`);
    await page.waitForTimeout(100);
  }
};
const popover = page.locator('[data-slot="pick-popover"]');
const pickTool = pane.locator('[data-tool="pick"]');
const boxTool = pane.locator('[data-tool="box"]');
const leftovers = () => frame.locator("[data-shuzi-pick]").count();

const layerState = () =>
  frame
    .locator('[data-shuzi-pick="layer"]')
    .getAttribute("data-shuzi-pick-state", { timeout: 2000 })
    .catch(() => null);
const popoverOpen = () => frame.locator(":popover-open").count();


await pane.locator('[data-slot="page-toolbar"]').waitFor();
for (const tool of ["pick", "box", "code", "reload", "history", "more"])
  assert.equal(await pane.locator(`[data-tool="${tool}"]`).count(), 1, `工具条缺 ${tool}`);
assert.equal(await pane.locator('[data-slot="share-version"]').count(), 1);
assert.equal(await pane.locator('header [role="tab"]').count(), 0, "html 的头部不再有页签按钮");



assert.match(await pickTool.innerText(), /请求修改/);
await pickTool.click();
assert.equal(await pickTool.getAttribute("aria-pressed"), "true");
const hint = pane.locator('[data-slot="pick-hint"]');
await hint.waitFor();
assert.match(await hint.innerText(), /选中内容并提出修改要求/);

await hint.locator('[data-slot="pick-cancel"]').click();
await hint.waitFor({ state: "detached" });
assert.equal(await pickTool.getAttribute("aria-pressed"), "false");
await pickTool.click();
await hint.waitFor();
await frame.locator('[data-card="trend"]').hover();
await until(async () => /highlight/.test((await layerState()) ?? ""), "高亮框");
if (shots) await page.screenshot({ path: join(shots, "pick-hint.png") });


await frame.locator('[data-card="trend"]').click();
await popover.waitFor({ timeout: 15_000 });
if (shots) await page.screenshot({ path: join(shots, "pick-popover.png") });
assert.match(await popover.locator('[data-slot="pick-label"]').innerText(), /趋势图/);
await popover.locator('[data-slot="pick-input"]').fill("改成柱状图");
await popover.locator('[data-slot="pick-input"]').press("Enter");
const sent = await until(() => chats[0], "/chat 请求");
assert.equal(sent.messages[0].parts[0].text, "改成柱状图");
const elements = sent.context.filter((c) => c.kind === "element");
assert.equal(elements.length, 1, JSON.stringify(sent.context));
assert.equal(elements[0].element.card, "trend");
assert.equal(elements[0].element.version, 1);
assert.equal(elements[0].element.artifact_id, AID);
assert.equal(elements[0].element.path, '[data-card="trend"]');
assert.equal(elements[0].element.tag, "section");
assert.match(elements[0].element.text, /趋势内容/);
assert.equal(elements[0].label, "趋势图");
await popover.waitFor({ state: "detached" });

await until(
  async () =>
    (await page.locator('[data-slot="context-tag"]', { hasText: "趋势图" }).count()) === 0,
  "发送后元素标签消失",
);


assert.equal(await pickTool.getAttribute("aria-pressed"), "true");
await frame.locator('[data-card="rank"]').click();
await popover.waitFor();
assert.match(await popover.locator('[data-slot="pick-label"]').innerText(), /排行表/);
await popover.locator('[data-slot="pick-add"]').click();
await popover.waitFor({ state: "detached" });
const tag = page.locator('[data-slot="composer-editor"] [data-mention-kind="element"]', {
  hasText: "排行表",
});
await tag.waitFor({ timeout: 10_000 });
assert.match(
  await page.locator('input[name="message"]').last().inputValue(),
  /@\[排行表\]\(element:/,
);
if (shots) await page.screenshot({ path: join(shots, "pick-added-tag.png") });
assert.equal(chats.length, 1, "加进对话框不发消息");
assert.equal(await pickTool.getAttribute("aria-pressed"), "true");

await tag.locator('[data-slot="mention-remove"]').dispatchEvent("mousedown");
await until(async () => (await tag.count()) === 0, "点 × 移除标签");



await frame.locator("#note").click({ modifiers: ["Alt"], position: { x: 8, y: 6 } });
await popover.waitFor();
assert.match(await popover.locator('[data-slot="pick-label"]').innerText(), /趋势图 \/ p/);
await page.keyboard.press("Escape");
await popover.waitFor({ state: "detached" });
await until(async () => (await pickTool.getAttribute("aria-pressed")) !== "true", "Esc 结束拾取");
await until(async () => (await leftovers()) === 0, "Esc 后页面里没有高亮框残留");


await until(async () => queries.length >= 2, "页面发出查询（经宿主代取）");
await frame.locator("#gmv", { hasText: "86,197.01" }).waitFor({ timeout: 15_000 });
await pickTool.click();
await frame.locator('[data-card="trend"]').click();
await popover.waitFor();
await popover.locator('[data-slot="pick-source"]').click();
await popover.waitFor({ state: "detached" });
const source = pane.locator('[data-slot="card-source"]');
await source.waitFor();
assert.equal(await source.getAttribute("data-card"), "trend");
assert.match(await source.locator('[data-slot="card-source-title"]').innerText(), /趋势图/);
const what = source.locator('[data-slot="card-source-what"]');
const whatText = await what.innerText();
assert.match(whatText, /销售模型/, "模型名取自已发布模型");
assert.match(whatText, /销售视图/);
assert.match(whatText, /成交额（sales\.gmv）/, "度量：显示名 + 技术名");
assert.match(whatText, /区域（sales\.region）/);
assert.match(whatText, /equals/);
assert.match(whatText, /华东/, "筛选原样带出");
assert.match(whatText, /5/, "行数上限");
await source.locator('[data-slot="card-source-from"]').waitFor({ timeout: 15_000 });
assert.match(
  await source.locator('[data-slot="card-source-from"]').innerText(),
  /销售库 \/ 订单明细/,
  "来自哪：模型绑定的数据来源",
);
await source.locator('[data-slot="card-source-sql"]').getByText("SELECT SUM(amount)").waitFor();
assert.deepEqual(compiles.at(-1), REQUEST, "SQL 是对页面真正发出的那份请求编译的（只编译不执行）");
assert.equal(queries.length, 2, "看数据来源不再多取一次数");

assert.equal(await source.locator("input, textarea, select, [contenteditable]").count(), 0);
if (shots) await page.screenshot({ path: join(shots, "card-source.png") });


await frame.locator('[data-card="rank"]').click();
await popover.waitFor();
await popover.locator('[data-slot="pick-source"]').click();
await popover.waitFor({ state: "detached" });
await source.locator('[data-slot="card-source-empty"]').waitFor();
assert.match(await source.innerText(), /这张图卡还没有取数/);
assert.equal(await source.getAttribute("data-card"), "rank");


const compilesBefore = compiles.length;
await frame.locator('[data-card="ghost"]').click();
await popover.waitFor();
await popover.locator('[data-slot="pick-source"]').click();
await popover.waitFor({ state: "detached" });
await source.locator('[data-slot="card-source-no-access"]').waitFor({ timeout: 15_000 });
assert.match(await source.innerText(), /你没有这个模型的权限/);
assert.equal(await source.locator('[data-slot="card-source-from"]').count(), 0);
assert.equal(await source.locator('[data-slot="card-source-sql"]').count(), 0);
assert.equal(compiles.length, compilesBefore, "没权限就不去编译 SQL");


await source.locator('[data-action="close-source"]').click();
await source.waitFor({ state: "detached" });
await frame.locator('[data-card="trend"]').click();
await popover.waitFor();
const before = chats.length;
await popover.locator('[data-slot="pick-how"]').click();
const asked = await until(
  () => (chats.length > before ? chats.at(-1) : null),
  "「怎么来的」的 /chat 请求",
);
assert.equal(asked.messages[0].parts[0].text, "这个数字是怎么来的？");
const asked_element = asked.context.find((c) => c.kind === "element");
assert.equal(asked_element.element.card, "trend");
assert.deepEqual(asked_element.query, REQUEST, "带的是图卡眼下的请求，不是页面上显示的数字");
assert.ok(!JSON.stringify(asked.context).includes("86197"), "不带查询结果（数据行）");
await popover.waitFor({ state: "detached" });

await until(
  async () =>
    (await page.locator('[data-slot="context-tag"]', { hasText: "趋势图" }).count()) === 0,
  "发送后元素标签消失",
);
await page.keyboard.press("Escape");
await until(async () => (await pickTool.getAttribute("aria-pressed")) !== "true", "Esc 结束拾取");


await boxTool.click();
assert.equal(await boxTool.getAttribute("aria-pressed"), "true");
const first = await frame.locator('[data-card="trend"]').boundingBox();
const second = await frame.locator('[data-card="rank"]').boundingBox();
assert.ok(first && second);
await page.mouse.move(first.x + 4, first.y + 4);
await page.mouse.down();
await page.mouse.move(second.x + second.width - 4, second.y + second.height - 4, { steps: 8 });
assert.match((await layerState()) ?? "", /box/, "拖动时有框");
await page.mouse.up();
await popover.waitFor({ timeout: 15_000 });
if (shots) await page.screenshot({ path: join(shots, "pick-box.png") });
assert.match(await popover.locator('[data-slot="pick-label"]').innerText(), /已选 2 个模块/);
assert.doesNotMatch((await layerState()) ?? "", /box/, "松开后框不留");


await page.keyboard.press("Escape");
await popover.waitFor({ state: "detached" });
await until(async () => (await pickTool.getAttribute("aria-pressed")) !== "true", "Esc 结束拾取");
await until(async () => (await boxTool.getAttribute("aria-pressed")) !== "true", "框选也结束");
await until(async () => (await leftovers()) === 0, "Esc 后页面里没有残留");
assert.equal(await frame.locator("[data-shuzi-pick]").count(), 0);
assert.equal(await popoverOpen(), 0, "退出后没有留在 top layer 的层");


await pickTool.click();
await frame.locator('[data-card="trend"]').hover();
await until(async () => /highlight/.test((await layerState()) ?? ""), "高亮框");

await page.keyboard.press("ArrowUp");
await page.keyboard.press("Enter");
await popover.waitFor({ timeout: 15_000 });
assert.match(
  await popover.locator('[data-slot="pick-label"]').innerText(),
  /main/,
  "↑ 到了外层的 main",
);
await page.keyboard.press("Escape");
await popover.waitFor({ state: "detached" });
await until(async () => (await pickTool.getAttribute("aria-pressed")) !== "true", "Esc 结束拾取");
await pickTool.click();
await frame.locator('[data-card="rank"]').click();
await popover.waitFor();
await frame.locator('[data-card="trend"]').click({ modifiers: ["Shift"] });
await until(
  async () =>
    /已选 2 个模块/.test(
      await popover
        .locator('[data-slot="pick-label"]')
        .innerText()
        .catch(() => ""),
    ),
  "Shift+点击累加成 2 个",
);
assert.match((await layerState()) ?? "", /selected/);
if (shots) await page.screenshot({ path: join(shots, "pick-multi.png") });
await page.keyboard.press("Escape");
await popover.waitFor({ state: "detached" });

await pickTool.click();
await frame.locator('[data-card="pie"]').click();
await popover.waitFor();
const shotBox = popover.locator('[data-slot="pick-shot"]');
await shotBox.waitFor();
assert.equal(await popover.locator('[data-slot="pick-send"]').isDisabled(), true, "没写字不能发");
await shotBox.locator('[role="checkbox"]').click();
assert.equal(await page.evaluate(() => localStorage.getItem("shuzi.pick.shot.v1")), "on");
await popover.locator('[data-slot="pick-add"]').click();
await page
  .locator('[data-slot="composer-editor"] [data-mention-kind="file"]', { hasText: ".png" })
  .waitFor({ timeout: 15_000 });
if (shots) await page.screenshot({ path: join(shots, "pick-shot.png") });
await page.evaluate(() => localStorage.setItem("shuzi.pick.shot.v1", "off"));

await page.keyboard.press("Escape");
await pickTool.click();
await frame.locator('[data-card="rank"] p').click({ modifiers: ["Alt"] });
await popover.waitFor();
await popover.locator('[data-slot="pick-shot"] [role="checkbox"]').click();
await popover.locator('[data-slot="pick-add"]').click();
await until(
  async () =>
    (await page
      .locator('[data-slot="composer-editor"] [data-mention-kind="file"]', { hasText: ".png" })
      .count()) >= 2,
  "任意元素的截图进了输入框",
);
if (shots) await page.screenshot({ path: join(shots, "pick-shot-any.png") });
await page.evaluate(() => localStorage.setItem("shuzi.pick.shot.v1", "off"));

await frame.locator("#dlg").evaluate((d) => d.showModal());
await frame.locator("#in-dialog").hover();
await until(async () => /highlight/.test((await layerState()) ?? ""), "模态框上的高亮");
if (shots) await page.screenshot({ path: join(shots, "pick-dialog.png") });
await page.keyboard.press("Escape");
await until(async () => (await leftovers()) === 0, "退出后没有残留");
assert.equal(await popoverOpen(), 0);
await frame.locator("#dlg").evaluate((d) => d.open && d.close());
await until(async () => (await pickTool.getAttribute("aria-pressed")) !== "true", "Esc 结束拾取");


await pickTool.click();
await frame.locator('[data-card="trend"]').hover();
await until(async () => (await leftovers()) > 0, "拾取中有高亮");
await pane.locator('[data-tool="code"]').click();
await until(async () => (await pickTool.getAttribute("aria-pressed")) !== "true", "切页签结束拾取");
await pane.locator('[data-tool="code"]').click();
await frame.locator('[data-card="trend"]').waitFor({ timeout: 30_000 });
assert.equal(await leftovers(), 0);


await pickTool.waitFor();
await frame.locator("#gmv", { hasText: "86,197.01" }).waitFor({ timeout: 30_000 });
assert.equal(await frame.locator("#lib").innerText(), "object", "在线页面里 countUp 库加载了");
let uploads = 0;
page.on("request", (r) => {
  if (r.method() === "POST" && r.url().endsWith("/api/v1/downloads/files")) uploads += 1;
});
const toast = (text) => page.locator("[data-sonner-toast]", { hasText: text });
const exportItem = async () => {
  await pane.locator('[data-tool="more"]').click();
  try {
    await page.locator('[data-action="export-offline"]').click({ timeout: 8_000 });
  } catch (error) {
    if (shots) await page.screenshot({ path: join(shots, "export-menu-fail.png") });
    throw error;
  }

  await page.locator('[role="menu"]').waitFor({ state: "detached" });
};

exportAllowed = false;
await exportItem();
await toast("没有这个模型的导出权限").first().waitFor({ timeout: 15_000 });
assert.equal(uploads, 0, "没有导出权限就不往下载中心传文件");
exportAllowed = true;
const nextUpload = await captureDownloadUploads(context);
const uploaded = nextUpload();
await exportItem();
const file = await uploaded;
assert.equal(file.title, "经营看板.html");
const offlineHtml = file.text;
assert.ok(offlineHtml.length > 5_000, "库内联进了文件");
assert.ok(!offlineHtml.includes("/page-libs/"), "没有留着平台的库地址");
assert.ok(!offlineHtml.includes("127.0.0.1") && !offlineHtml.includes("localhost"), "没有平台地址");
assert.ok(!offlineHtml.includes("Content-Security-Policy"), "不带平台的 CSP");
assert.ok(offlineHtml.includes("86197.010000"), "快照里有页面取过的结果");
assert.ok(offlineHtml.includes(`src="${OUTSIDE_LIB}"`), "没能内联的外部脚本标签原样保留");
await toast("没能放进文件").first().waitFor({ timeout: 15_000 });
assert.match(await toast("没能放进文件").first().innerText(), /not-in-the-list/);
if (shots) await page.screenshot({ path: join(shots, "export-offline.png") });


const offline = await browser.newContext({
  viewport: { width: 1200, height: 800 },
  locale: "zh-CN",
});
await offline.setOffline(true);
const offlinePage = await offline.newPage();
const requested = [];
offlinePage.on("request", (r) => requested.push(r.url()));
await offlinePage.setContent(offlineHtml, { waitUntil: "load" });
await offlinePage.locator("#gmv", { hasText: "GMV 86,197.01" }).waitFor({ timeout: 15_000 });
assert.equal(await offlinePage.locator("#lib").innerText(), "object", "离线文件里库是内联的");
assert.match(await offlinePage.locator("[data-shuzi-offline]").innerText(), /离线快照/);
assert.equal(await offlinePage.evaluate(() => window.shuzi.canExport), false);
assert.deepEqual(
  requested.filter(
    (url) => !url.startsWith("data:") && url !== "about:blank" && url !== OUTSIDE_LIB,
  ),
  [],
  "离线文件没有发出任何网络请求（只有保留下来、加载不了的那个标签）",
);

const refused = await offlinePage.evaluate(() =>
  window.shuzi.query({ model_id: "m1", view: "sales", query: { measures: ["sales.other"] } }).then(
    () => "resolved",
    (e) => e.message,
  ),
);
assert.match(refused, /离线文件里没有这次查询的数据/);
if (shots) await offlinePage.screenshot({ path: join(shots, "offline-file.png") });
await offline.close();


const notesPanel = pane.locator('[data-slot="notes-panel"]');
await until(async () => (await pickTool.getAttribute("aria-pressed")) !== "true", "先退出拾取");
await pickTool.click();
const NOTES = [
  ["#note", "字大一点"],
  ['[data-card="rank"] p', "改成表格"],
  ['[data-card="ghost"] p', "这段删掉"],
];
for (const [selector] of NOTES) {

  await frame
    .locator(selector)
    .dispatchEvent("click", { altKey: true, detail: 1, bubbles: true, cancelable: true });
  await popover.waitFor();
  await popover.locator('[data-slot="pick-note"]').click();
  await popover.waitFor({ state: "detached" });
}
await notesPanel.waitFor();
assert.equal(await notesPanel.locator('[data-slot="note"]').count(), 3);
assert.equal(await pane.locator('[data-tool="notes"]').innerText(), "3");
assert.equal(await frame.locator('[data-shuzi-pick="notes"]').count(), 1, "页面上画了编号徽标");
assert.ok(await notesPanel.locator('[data-action="notes-send"]').isDisabled(), "没写完不能发");
for (const [index, [, text]] of NOTES.entries())
  await notesPanel.locator('[data-slot="note-text"]').nth(index).fill(text);
if (shots) await page.screenshot({ path: join(shots, "notes.png") });
const chatsBeforeNotes = chats.length;
await notesPanel.locator('[data-action="notes-send"]').click();
const noted = await until(() => chats[chatsBeforeNotes], "批注的 /chat 请求");
const lines = noted.messages.at(-1).parts[0].text.split("\n");
assert.equal(lines.length, 4, lines.join("\n"));
assert.match(lines[1], /^1\. .*字大一点$/);
assert.match(lines[2], /^2\. .*改成表格$/);
assert.match(lines[3], /^3\. .*这段删掉$/);
assert.equal(noted.context.filter((c) => c.kind === "element").length, 3);
await until(
  async () => (await frame.locator('[data-shuzi-pick="notes"]').count()) === 0,
  "发完清单清空、徽标拿掉",
);
await page.keyboard.press("Escape");



const openWith = async (error) => {
  queryError = error;
  const asked = queries.length;
  await page.goto(`${base}/?session=${SID}`, { waitUntil: "domcontentloaded" });
  await page.locator('[data-slot="artifact-card"]').first().click();
  await until(() => queries.length >= asked + 2, "两张图卡都取过数");
};
const goneBar = pane.locator('[data-slot="model-gone"]');
await openWith({ code: "INVALID_QUERY", message: "字段不在所选视图中" });
await page.waitForTimeout(500);
assert.equal(await goneBar.count(), 0, "别的错误不出这条提示");
await openWith({
  code: "INVALID_QUERY",
  message: "该语义模型尚未发布或不可访问",
  params: { reason: "source_unavailable" },
});
await goneBar.waitFor();
assert.match(await goneBar.innerText(), /当前无法使用/);
if (shots) await page.screenshot({ path: join(shots, "model-gone.png") });
const chatsBeforeRedo = chats.length;
await goneBar.locator('[data-action="redo-model"]').click();
const redo = await until(() => chats[chatsBeforeRedo], "重做的 /chat 请求");
assert.match(redo.messages.at(-1).parts[0].text, /《经营看板》[\s\S]*- m1 \/ sales/);
queryError = null;


withAttachment = true;
await page.goto(`${base}/?session=${SID}&open=file:${ATTACHMENT.id}&tab=file:${ATTACHMENT.id}`, {
  waitUntil: "domcontentloaded",
});
const filePreview = page.locator('[data-slot="html-file-preview"]');
await filePreview.waitFor({ timeout: 60_000 });
const fileFrame = page.frameLocator('[data-slot="html-file-preview"] iframe');
await fileFrame.locator("#made").waitFor();

await filePreview.locator('[data-tool="pick"]').click();
await fileFrame.locator("#hero").click();
await popover.waitFor();
await popover.locator('[data-slot="pick-add"]').click();
await page
  .locator('[data-slot="composer-editor"] [data-mention-kind="element"]', {
    hasText: "第三方.html",
  })
  .waitFor();
await page.keyboard.press("Escape");

await filePreview.locator('[data-tool="edit"]').click();
await fileFrame.locator("#hero").click();
const filePanel = filePreview.locator('[data-slot="edit-panel"]');
await filePanel.waitFor();
const heroSize = filePanel.locator('[data-field="box.font-size"] input');
await until(async () => (await heroSize.inputValue()) === "20", "字号是实际的 20");
await heroSize.focus();
await heroSize.press("ArrowUp");
const fileLive = async () =>
  (await page.locator('[data-slot="html-file-preview"] iframe').elementHandle()).contentFrame();
await until(
  async () =>
    (await (
      await fileLive()
    ).evaluate(() => getComputedStyle(document.getElementById("hero")).fontSize)) === "21px",
  "附件页面里即时变大",
);
await filePanel.locator('[data-slot="edit-local"]').waitFor();
if (shots) await page.screenshot({ path: join(shots, "attachment-edit.png") });

await filePanel.locator('[data-action="edit-close"]').click();
await fileFrame.locator("#made").click({ modifiers: ["Alt"] });
await filePanel.locator('[data-slot="edit-locked"][data-lock="script"]').waitFor();
await filePanel.locator('[data-action="edit-close"]').click();

await filePreview.locator('[data-action="save-as-page"]').click();
await until(() => savedAs.length === 1, "另存请求");
assert.equal(savedAs[0].attachment_id, ATTACHMENT.id);
assert.match(savedAs[0].html, /id="hero"[^>]*font-size: 21px/);

assert.doesNotMatch(savedAs[0].html, /data-sz-src/);
assert.equal(savedAs[0].html.split('id="made"').length, 2, "存的是源码，不是渲染后的页面");

await page
  .locator('[data-slot="artifact-pane"]', { hasText: "第三方" })
  .waitFor({ timeout: 15_000 });
if (shots) await page.screenshot({ path: join(shots, "attachment-saved.png") });

await browser.close();
console.log("page pick smoke: ok");
