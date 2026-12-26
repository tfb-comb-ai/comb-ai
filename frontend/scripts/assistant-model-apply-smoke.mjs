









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
  models: { finance: { id: "finance", name: "财务", cubes: [], views: [] } },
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

code.setApplyReady(true);
code.setModelApplyReady(true);
code.setCheck({});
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
  summary: "把模型改个名字",
  edits: [
    {
      kind: "model",
      code: "finance",
      base: filesOf("model", "finance"),
      ops: [{ op: "replace", path: "/name", value: "财务（新）" }],
    },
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
const replies = ["好的，已经上线了。", "好的，看板撤回了。", "好的。"];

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
const applyHeaders = [];
page.on("request", (r) => {
  if (r.method() === "POST" && /\/code\/(apply|applies\/[^/]+\/revert)$/.test(r.url()))
    applyHeaders.push(r.headers());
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
await card.getByText("批准后先检查影响").waitFor({ timeout: 30_000 });
assert.equal(code.writes.length, 0, "批准之前不写任何东西");


const live = filesOf("model", "finance");
await card.getByRole("button", { name: "批准并应用" }).click();
const dialog = page.getByTestId("apply-dialog");
await dialog.getByText(/没有会坏的报表/).waitFor({ timeout: 30_000 });
const checked = code.checks.at(-1).items[0];
assert.equal(checked.kind, "model");
assert.equal(checked.definition.name, "财务（新）");
assert.deepEqual(checked.base, live, "基线是线上的文件");
await dialog.getByRole("button", { name: "取消" }).click();
await dialog.waitFor({ state: "detached", timeout: 10_000 });
assert.equal(await card.getAttribute("data-phase"), "pending", "取消之后卡片还等着批准");
assert.equal(chats.length, 0, "取消不发回执");


await card.getByRole("button", { name: "批准并应用" }).click();
await dialog.getByText(/没有会坏的报表/).waitFor({ timeout: 30_000 });
await dialog.getByTestId("apply-submit").click();
await dialog.waitFor({ state: "detached", timeout: 10_000 });
await waitReceipts(1);
const applied = code.writes.filter((w) => w.kind === "apply");
assert.equal(applied.length, 1);
assert.ok(applied[0].body.check_id, "带着检查编号");
assert.equal(applied[0].body.items[0].definition.name, "财务（新）");
assert.deepEqual(writes, [], "不写草稿");
assert.ok(!code.writes.some((w) => w.kind === "draft-create"), "也不建草稿");
for (const h of applyHeaders) assert.equal(h["x-shuzi-via"], "assistant");
const receipt = receiptOf(chats[0]);
assert.deepEqual(
  receipt.items.map((i) => [i.code, i.status, i.message?.startsWith("检查通过、已排队上线")]),
  [["finance", "applied", true]],
);
await card.getByText("已排队上线").first().waitFor({ timeout: 30_000 });
await page
  .locator('[data-slot="proposal-card"] [data-testid="apply-progress"][data-state="applied"]')
  .waitFor({ timeout: 30_000 });
assert.equal(code.resources.get("model/finance").definition.name, "财务（新）", "上线了");

if (process.env.SHOT_PNG) await page.screenshot({ path: process.env.SHOT_PNG, fullPage: false });
assert.deepEqual(problems, []);
await browser.close();
console.log("✅ assistant-model-apply-smoke 通过");
