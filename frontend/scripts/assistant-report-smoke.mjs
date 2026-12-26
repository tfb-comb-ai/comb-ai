













import assert from "node:assert/strict";
import { chromium } from "playwright";

import { createCodeFixture } from "./code-fixtures.mjs";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const SPACE = "visual-space";
const SID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const AID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const AID2 = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const now = () => new Date().toISOString();
const id = (n) => `cccccccc-0000-4000-8000-${String(n).padStart(12, "0")}`;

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
const RESULT = {
  data: [
    { "v.region": "华东", "v.amount": "13.5" },
    { "v.region": "华北", "v.amount": "88.5" },
  ],
  annotation: {
    measures: { "v.amount": { type: "number" } },
    dimensions: { "v.region": { title: "区域", type: "string" } },
  },
  release_id: "r1",
  snapshot_set_id: "s1",
};
const REQUEST = {
  model_id: "valuation",
  view: "v",
  query: { dimensions: ["v.region"], measures: ["v.amount"], limit: 10 },
};

const REQUEST_LOSSY = {
  ...REQUEST,
  query: { ...REQUEST.query, filters: [{ member: "v.region", operator: "wat", values: ["x"] }] },
};
const CHART = {
  version: 1,
  type: "column",
  x: "v.region",
  y: [{ member: "v.amount" }],
  title: "各区域金额",
};
const PAGE =
  "<html><body><div id=a></div><script>shuzi.query({model_id:'valuation',view:'v',query:{measures:['v.amount']}}).then(r=>a.textContent=r.data.length)</script></body></html>";


const PAGE2 =
  "<html><body><h1>version-two</h1><div id=a></div><script>shuzi.query({model_id:'valuation',view:'v',query:{measures:['v.amount']}}).then(r=>a.textContent=r.data.length)</script></body></html>";

const code = createCodeFixture({
  spaceId: SPACE,
  dashboards: {
    老看板: {
      kind: "dashboard",
      binding: null,
      config: {
        tiles: [],
        filters: { dimensions: [{ id: "f1", label: "区域" }], metrics: [], tableCalculations: [] },
        tabs: [],
      },
    },
  },
});
const filesOf = (kind, name) =>
  code.handle("GET", `/spaces/${SPACE}/code/resources/${kind}/${encodeURIComponent(name)}`).body
    .files;

const CALL = "call_9";
const propose = (input) => ({
  type: "tool-propose_edit",
  toolCallId: CALL,
  state: "output-available",
  input,
  output: { proposed: true },
});
const queryPart = (n, request) => ({
  type: "tool-cube_query",
  toolCallId: `call_${n}`,
  state: "output-available",
  input: request,
  output: {
    queryId: `call_${n}`,
    columns: ["v.region", "v.amount"],
    rowCount: 2,
    truncated: false,
  },
});
const chartPart = (n, chartId, queryId) => ({
  type: "tool-make_chart",
  toolCallId: `call_c${n}`,
  state: "output-available",
  input: { query_id: queryId, chart: CHART },
  output: { chart_id: chartId, version: 1, query_id: queryId },
});
const artifactPart = {
  type: "tool-write_artifact",
  toolCallId: "call_a1",
  state: "output-available",
  input: { kind: "html", title: "收入页", content: PAGE },
  output: { artifact_id: AID, version: 1, kind: "html", title: "收入页" },
};

const first = {
  summary: "把这张图、一个看板和这个页面存进平台",
  edits: [
    { kind: "chart", code: "区域金额", name: "各区域金额", chart_id: "chart_a" },
    { kind: "dashboard", code: "新看板", name: "销售看板", tiles: [{ chart: "区域金额" }] },
    { kind: "dataapp", code: "收入页", name: "收入页面", artifact_id: AID },
  ],
};
const second = () => ({
  summary: "把这张图加到老看板上",
  edits: [
    { kind: "chart", code: "区域金额二", chart_id: "chart_b" },
    {
      kind: "dashboard",
      code: "老看板",
      base: filesOf("dashboard", "老看板"),
      tiles: [{ chart: "区域金额二" }],
    },
  ],
});

const sseHeaders = { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" };
const stream = (events) =>
  [
    { type: "start" },
    { type: "start-step" },
    ...events,
    { type: "finish-step" },
    { type: "finish" },
  ]
    .map((e) => `data: ${JSON.stringify(e)}\n\n`)
    .join("") + "data: [DONE]\n\n";
const proposeStream = (input) =>
  stream([
    { type: "tool-input-available", toolCallId: CALL, toolName: "propose_edit", input },
    { type: "tool-output-available", toolCallId: CALL, output: { proposed: true } },
  ]);
const sayStream = (text) =>
  stream([
    { type: "text-start", id: "t1" },
    { type: "text-delta", id: "t1", delta: text },
    { type: "text-end", id: "t1" },
  ]);

const summary = {
  id: SID,
  title: "存成平台报表",
  title_source: "auto",
  space_id: SPACE,
  archived: false,
  created_at: now(),
  updated_at: now(),
  last_message_at: now(),
  generating: false,
};
const messages = [];
let counter = 0;
const record = (role, parts) => {
  const messageId = id(++counter);
  messages.push({
    id: messageId,
    parent_id: messages.at(-1)?.id ?? null,
    role,
    parts,
    status: "complete",
    created_at: now(),
    siblings: [messageId],
  });
  return messageId;
};
record("user", [{ type: "text", text: "做个区域金额图和页面，存到平台" }]);
record("assistant", [
  queryPart(1, REQUEST),
  chartPart(1, "chart_a", "call_1"),
  queryPart(2, REQUEST_LOSSY),
  chartPart(2, "chart_b", "call_2"),
  artifactPart,
  { type: "text", text: "做好了。" },
]);
record("assistant", [propose(first)]);

const replaceProposal = () => ({
  summary: "把收入页换成新版",
  edits: [
    {
      kind: "dataapp",
      code: "收入页",
      artifact_id: AID2,
      base: filesOf("dataapp", "收入页"),
    },
  ],
});
const chats = [];
const replies = [

  () => second(),

  "好的，已经加上了。",

  "好的，已经撤回了。",

  "好的，新看板也撤回了。",

  () => replaceProposal(),

  "好的。",
];

const artifact = {
  id: AID,
  kind: "html",
  title: "收入页",
  created_at: now(),
  updated_at: now(),
  latest_version: 1,
  versions: [{ version: 1, content: PAGE, created_at: now() }],
};

const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-gpu"],
  ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
});
const context = await browser.newContext({
  viewport: { width: 1300, height: 1100 },
  locale: "zh-CN",
});
await installVisualFixtures(context, { code });
await context.route("**/api/v1/query", (route) => route.fulfill({ json: RESULT }));
await context.route("**/api/v1/schema?**", (route) => route.fulfill({ json: META }));
await context.route("**/api/v1/semantic-models/published", (route) =>
  route.fulfill({ json: [META] }),
);
await context.route("**/api/v1/assistant/**", async (route) => {
  const request = route.request();
  const path = new URL(request.url()).pathname.replace("/api/v1/assistant", "");
  const method = request.method();
  if (path === "/sessions" && method === "GET") return route.fulfill({ json: [summary] });
  if (path === `/sessions/${SID}` && method === "GET")
    return route.fulfill({ json: { session: summary, summary: null, messages } });
  if (path === `/sessions/${SID}/context`)
    return route.fulfill({
      json: { used_tokens: 0, window: 128000, compacted: false, summary: null, kept_from: null },
    });
  if (path === `/sessions/${SID}/artifacts`)
    return route.fulfill({ json: [{ ...artifact, versions: undefined }] });
  if (path === `/sessions/${SID}/artifacts/${AID}`) return route.fulfill({ json: artifact });
  if (path === `/sessions/${SID}/artifacts/${AID2}`)
    return route.fulfill({
      json: {
        ...artifact,
        id: AID2,
        versions: [{ version: 1, content: PAGE2, created_at: now() }],
      },
    });
  if (path === "/chat" && method === "POST") {
    const body = request.postDataJSON();
    chats.push(body);
    record("user", body.messages[0].parts);
    const next = replies[chats.length - 1];
    if (typeof next === "function") {
      const input = next();
      record("assistant", [propose(input)]);
      return route.fulfill({ status: 200, headers: sseHeaders, body: proposeStream(input) });
    }
    record("assistant", [{ type: "text", text: next }]);
    return route.fulfill({ status: 200, headers: sseHeaders, body: sayStream(next) });
  }
  return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: path } } });
});
const page = await context.newPage();
const problems = [];
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
const writes = [];
page.on("request", (r) => {
  if (["PUT", "DELETE"].includes(r.method()) && r.url().includes("/code/changes/"))
    writes.push({
      method: r.method(),
      url: decodeURIComponent(r.url()),
      headers: r.headers(),
      body: r.postDataJSON(),
    });
});

const cards = page.locator('[data-slot="proposal-card"]');
const receipts = page.locator('[data-slot="edit-receipt"]');
const receiptOf = (chat) => {
  const text = chat.messages[0].parts[0].text;
  assert.ok(text.startsWith("[[edit-receipt]]"), `回执要以标记开头：${text}`);
  return JSON.parse(text.split("\n")[0].slice("[[edit-receipt]]".length));
};
const waitReceipts = (n) =>
  page.waitForFunction(
    (count) => document.querySelectorAll('[data-slot="edit-receipt"]').length >= count,
    n,
    { timeout: 30_000 },
  );

await page.goto(`${base}/ai?session=${SID}`, { waitUntil: "domcontentloaded", timeout: 180_000 });
await cards.first().waitFor({ timeout: 180_000 });


const card = cards.first();
assert.equal(await card.getAttribute("data-phase"), "pending");
const blocks = card.locator('[data-slot="proposal-edit"][data-source]');
assert.equal(await blocks.count(), 3);
const chartBlock = blocks.nth(0);
const boardBlock = blocks.nth(1);
const appBlock = blocks.nth(2);
await chartBlock.locator('[data-slot="proposal-source-summary"]').waitFor({ timeout: 30_000 });
assert.match(await chartBlock.innerText(), /新建 · 图表/);
assert.match(
  await chartBlock.locator('[data-slot="proposal-source-summary"]').innerText(),
  /估值模型 \/ v（column）/,
);
assert.match(
  await chartBlock.locator('[data-slot="proposal-source-summary"]').innerText(),
  /维度：v\.region；度量：v\.amount/,
);
assert.match(await boardBlock.innerText(), /新建 · 看板/);
assert.match(
  await boardBlock.locator('[data-slot="proposal-source-summary"]').innerText(),
  /新建看板，1 个图块/,
);
assert.match(await appBlock.innerText(), /新建 · 数据应用/);
assert.match(
  await appBlock.locator('[data-slot="proposal-source-summary"]').innerText(),
  new RegExp(`页面共 ${PAGE.length} 个字符`),
);
for (const block of [chartBlock, boardBlock, appBlock]) {
  const hint = await block.locator('[data-slot="proposal-permission"]').innerText();
  assert.match(hint, /不会上线/);
  assert.match(hint, /链接本身不给任何权限/);
}
assert.match(
  await appBlock.locator('[data-slot="proposal-permission"]').innerText(),
  /所有能打开它的人都看得到/,
);
await appBlock.locator('[data-slot="proposal-source-html"] summary').click();
assert.ok(
  (await appBlock.locator('[data-slot="proposal-source-html"] pre').textContent()).includes(
    "shuzi.query",
  ),
);
assert.equal(await chartBlock.locator('[data-slot="proposal-warning-dropped"]').count(), 0);
assert.equal(code.writes.length, 0, "批准之前不写任何东西");
if (process.env.SHOT_PENDING) await page.screenshot({ path: process.env.SHOT_PENDING });


await card.getByRole("button", { name: "批准并写入" }).click();
await waitReceipts(1);
assert.deepEqual(
  writes.map((w) => [w.method, w.url.split("/resources/")[1]]),
  [
    ["PUT", "chart/区域金额"],
    ["PUT", "dashboard/新看板"],
    ["PUT", "dataapp/收入页"],
  ],
);
for (const w of writes) {
  assert.deepEqual(w.body.base, {}, "新建的基线是空的");
  assert.equal(w.headers["x-shuzi-via"], "assistant");
  assert.equal(w.headers["x-shuzi-assistant-session"], SID);
}
const [chartPut, boardPut, appPut] = writes;
assert.equal(chartPut.body.name, "各区域金额");
assert.equal(chartPut.body.directory, "区域金额");
assert.equal(chartPut.body.definition.kind, "chart");
assert.equal(chartPut.body.definition.binding.model.id, "valuation");
assert.equal(chartPut.body.definition.binding.view_name, "v");
assert.deepEqual(Object.keys(chartPut.body.definition.config).sort(), [
  "chartConfig",
  "metricQuery",
  "tableConfig",
  "tableName",
]);
assert.ok(!JSON.stringify(chartPut.body).includes("88.5"), "保存的图表里没有查询结果行");
const tile = boardPut.body.definition.config.tiles[0];
assert.equal(tile.type, "saved_chart");
assert.equal(tile.w, 18);
assert.match(tile.properties.savedChartUuid, /^[0-9a-f-]{36}$/);
assert.deepEqual(boardPut.body.definition.config.filters, {
  dimensions: [],
  metrics: [],
  tableCalculations: [],
});
assert.equal(boardPut.body.name, "销售看板");
assert.equal(appPut.body.definition.config.html, PAGE);
assert.equal(appPut.body.definition.kind, "dataapp");
const receipt1 = receiptOf(chats[0]);
assert.deepEqual(
  receipt1.items.map((i) => [i.kind, i.code, i.status, i.created]),
  [
    ["chart", "区域金额", "applied", true],
    ["dashboard", "新看板", "applied", true],
    ["dataapp", "收入页", "applied", true],
  ],
);
assert.match(await receipts.first().innerText(), /新建 · 图表 区域金额：已写入你的草稿/);


await page.waitForFunction(
  () => document.querySelectorAll('[data-slot="proposal-card"]').length === 2,
  null,
  { timeout: 30_000 },
);
const done = cards.nth(0);
const undoOf = (n) =>
  done.locator('[data-slot="proposal-edit"]').nth(n).locator('[data-slot="proposal-undo"]');
assert.equal(await undoOf(0).isDisabled(), true, "看板还用着图表时，图表不能先撤");
assert.match(await done.locator('[data-slot="proposal-undo-hold"]').innerText(), /先撤回那个看板/);
assert.equal(await undoOf(1).isDisabled(), false);


const next = cards.nth(1);
assert.equal(await next.getAttribute("data-phase"), "pending");
await next.locator('[data-slot="proposal-warning-dropped"]').waitFor({ timeout: 30_000 });
assert.match(
  await next.locator('[data-slot="proposal-warning-dropped"]').innerText(),
  /1 个筛选没能带过去/,
);
await next.locator('[data-slot="proposal-warning-dashboardFilters"]').waitFor({ timeout: 30_000 });
assert.match(
  await next.locator('[data-slot="proposal-warning-dashboardFilters"]').innerText(),
  /这个看板有 1 个筛选/,
);
const before = JSON.stringify(code.resources.get("dashboard/老看板").definition);
await next.getByRole("button", { name: "批准并写入" }).click();
await waitReceipts(2);
const board = code.resources.get("dashboard/老看板").definition;
assert.equal(board.config.tiles.length, 1);
assert.deepEqual(board.config.filters, JSON.parse(before).config.filters, "看板上的筛选原样保留");
const receipt2 = receiptOf(chats[1]);
assert.deepEqual(
  receipt2.items.map((i) => [i.code, i.status, i.created]),
  [
    ["区域金额二", "applied", true],
    ["老看板", "applied", undefined],
  ],
);
assert.match(receipt2.items[0].message ?? "", /1 个筛选没能带到平台图表里/);


const undoAdd = next
  .locator('[data-slot="proposal-edit"]')
  .nth(1)
  .locator('[data-slot="proposal-undo"]');
await undoAdd.click();
await waitReceipts(3);
assert.equal(JSON.stringify(code.resources.get("dashboard/老看板").definition), before);
await page.getByText("好的，已经撤回了。").waitFor({ timeout: 30_000 });


await undoOf(1).click();
await waitReceipts(4);
assert.equal(code.resources.has("dashboard/新看板"), false);
await page.waitForFunction(
  () => !document.querySelector('[data-slot="proposal-undo-hold"]'),
  null,
  { timeout: 30_000 },
);
assert.equal(await undoOf(0).isDisabled(), false);


await page.goto(`${base}/ai?session=${SID}`, { waitUntil: "domcontentloaded", timeout: 180_000 });
await cards.nth(1).waitFor({ timeout: 60_000 });
assert.deepEqual(await Promise.all([0, 1].map((n) => cards.nth(n).getAttribute("data-phase"))), [
  "resolved",
  "resolved",
]);
assert.match(await cards.nth(0).innerText(), /已撤回/);


const receiptsBefore = await receipts.count();
const composer = page.locator('[data-slot="composer-editor"]').first();
await composer.fill("把收入页换成新版");
await composer.press("Enter");
await page.waitForFunction(
  () => document.querySelectorAll('[data-slot="proposal-card"]').length === 3,
  null,
  {
    timeout: 30_000,
  },
);
const swap = cards.nth(2);
assert.equal(await swap.getAttribute("data-phase"), "pending");
const swapBlock = swap.locator('[data-slot="proposal-edit"][data-source="dataapp"]');
await swapBlock
  .locator('[data-slot="proposal-whole-diff"] .cm-content')
  .waitFor({ timeout: 60_000 });
assert.doesNotMatch(await swapBlock.locator("span").first().innerText(), /新建/, "替换不是新建");
assert.match(
  await swapBlock.locator('[data-slot="proposal-source-summary"]').innerText(),
  new RegExp(`替换页面，共 ${PAGE2.length} 个字符`),
);
const swapDiff = await swapBlock.locator('[data-slot="proposal-whole-diff"]').innerText();
assert.match(swapDiff, /version-two/, "新页面在差异里");
assert.ok(
  (await swapBlock.locator(".cm-deletedChunk, .cm-insertedLine, .cm-changedLine").count()) > 0,
);
assert.match(await swapBlock.innerText(), /所有能打开它的人都看得到/);
const putsBefore = writes.length;
await swap.getByRole("button", { name: "批准并写入" }).click();
await waitReceipts(receiptsBefore + 1);
const swapPut = writes[putsBefore];
assert.equal(swapPut.method, "PUT");
assert.match(swapPut.url, /\/resources\/dataapp\/收入页$/);
assert.ok(Object.keys(swapPut.body.base).length > 0, "替换带的是读到的基线，不是空基线");
assert.equal(swapPut.body.definition.config.html, PAGE2);
assert.equal(swapPut.headers["x-shuzi-via"], "assistant");
const swapReceipt = receiptOf(chats.at(-1));
assert.deepEqual(
  swapReceipt.items.map((i) => [i.code, i.status, i.created]),
  [["收入页", "applied", undefined]],
);
const swapApplied = swap.locator('[data-slot="proposal-applied-changes"]');
await swapApplied.getByRole("button", { name: "查看改动" }).click();
await swapApplied.locator(".cm-content").waitFor({ timeout: 30_000 });
assert.match(await swapApplied.innerText(), /version-two/);
assert.equal(await swapApplied.locator('[data-slot="proposal-diff-fallback"]').count(), 0);
await swap.locator('[data-slot="proposal-undo"]').click();
await waitReceipts(receiptsBefore + 2);
assert.equal(
  code.resources.get("dataapp/收入页").definition.config.html,
  PAGE,
  "撤回后页面回到原来的",
);

if (process.env.SHOT_PNG) await page.screenshot({ path: process.env.SHOT_PNG, fullPage: false });
assert.deepEqual(problems, []);
await browser.close();
console.log("✅ assistant-report-smoke 通过");
