










import assert from "node:assert/strict";
import { chromium } from "playwright";

import { createCodeFixture } from "./code-fixtures.mjs";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const SPACE = "visual-space";
const SID = "99999999-9999-4999-8999-999999999999";
const now = () => new Date().toISOString();
const id = (n) => `bbbbbbbb-0000-4000-8000-${String(n).padStart(12, "0")}`;
const code = createCodeFixture({ spaceId: SPACE });


const END = "END-OF-DESCRIPTION";
const dataset = {
  name: "汇率",
  description: `${"这是一段很长的说明。".repeat(500)}${END}`,
  tables: [
    {
      id: "rates",
      name: "汇率",
      source: { kind: "sql", sql: "select 'USD' as currency, cast(7.1 as decimal(18, 6)) as rate" },
      grain: ["currency"],
      storage_mode: "materialized",
      columns: [
        { column: "currency", type: "string", nullable: false },
        { column: "rate", type: "decimal", precision: 18, scale: 6 },
      ],
    },
  ],
};
const model = {
  name: "汇率模型",
  native: {
    cubes: [
      {
        name: "rates",
        dimensions: [{ name: "currency", sql: '"currency"', type: "string", primary_key: true }],
        measures: [
          { name: "avg_rate", type: "avg", sql: '"rate"' },
          { name: "n", type: "count" },
        ],
      },
    ],
    views: [{ name: "rate_view", cubes: [{ join_path: "rates", includes: ["currency", "n"] }] }],
  },
  bindings: { rates: { collection_id: "demo_rates", definition_revision: 1, table_id: "rates" } },
};
const CALL = "call_1";
const propose = (input) => ({
  type: "tool-propose_edit",
  toolCallId: CALL,
  state: "output-available",
  input,
  output: { proposed: true },
});
const first = {
  summary: "新建汇率数据集和引用它的模型",
  edits: [
    { kind: "dataset", code: "demo_rates", create: dataset },
    { kind: "model", code: "demo_rate_model", create: model },
  ],
};
const again = {
  summary: "再新建一个汇率数据集",
  edits: [{ kind: "dataset", code: "demo_rates", create: dataset }],
};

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
  title: "新建汇率",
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
record("user", [{ type: "text", text: "新建一个汇率数据集，再建一个基于它的模型" }]);
record("assistant", [propose(first)]);

const chats = [];
const replies = [

  () => again,

  "这个编码已经有了，我换一个。",

  "好的，已经撤回了。",
];

const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-gpu"],
  ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
});
const context = await browser.newContext({
  viewport: { width: 1300, height: 950 },
  locale: "zh-CN",
});
await installVisualFixtures(context, { code });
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
  if (path.startsWith(`/sessions/${SID}/artifacts`)) return route.fulfill({ json: [] });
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
    writes.push({ method: r.method(), url: r.url(), headers: r.headers(), body: r.postDataJSON() });
});

const cards = page.locator('[data-slot="proposal-card"]');
const receipts = page.locator('[data-slot="edit-receipt"]');

const chatAt = async (index) => {
  for (let i = 0; i < 100 && chats.length <= index; i++) await page.waitForTimeout(100);
  assert.ok(chats.length > index, `等不到第 ${index + 1} 次发给助手的请求`);
  return chats[index];
};
const receiptOf = (chat) => {
  const text = chat.messages[0].parts[0].text;
  assert.ok(text.startsWith("[[edit-receipt]]"), `回执要以标记开头：${text}`);
  return JSON.parse(text.split("\n")[0].slice("[[edit-receipt]]".length));
};

await page.goto(`${base}/ai?session=${SID}`, { waitUntil: "domcontentloaded", timeout: 180_000 });
await cards.first().waitFor({ timeout: 180_000 });


const card = cards.first();
assert.equal(await card.getAttribute("data-phase"), "pending");
const blocks = card.locator('[data-slot="proposal-edit"][data-create="true"]');
assert.equal(await blocks.count(), 2);
assert.match(await blocks.nth(0).innerText(), /新建 · 数据集/);
assert.match(await blocks.nth(1).innerText(), /新建 · 语义模型/);
assert.match(
  await blocks.nth(0).locator('[data-slot="proposal-create-summary"]').innerText(),
  /汇率（rates）· 2 列/,
);
assert.match(
  await blocks.nth(1).locator('[data-slot="proposal-create-summary"]').innerText(),
  /rates · 1 个维度 · 2 个度量/,
);
assert.match(
  await blocks.nth(1).locator('[data-slot="proposal-create-summary"]').innerText(),
  /视图 rate_view/,
);
const json = blocks.nth(0).locator('[data-slot="proposal-create-json"]');
assert.ok((await json.textContent()).includes(END), "整份定义一个字不少（含结尾）");
assert.ok(
  await json.evaluate((el) => el.scrollHeight > el.clientHeight),
  "很长的定义在框里滚动，不是撑开页面",
);
assert.match(await card.innerText(), /草稿/);
assert.equal(code.writes.length, 0, "批准之前不写任何东西");
if (process.env.SHOT_PENDING) await page.screenshot({ path: process.env.SHOT_PENDING });


await card.getByRole("button", { name: "批准并写入" }).click();
await page.waitForFunction(
  () => document.querySelectorAll('[data-slot="edit-receipt"]').length >= 1,
  null,
  { timeout: 30_000 },
);
assert.deepEqual(
  writes.map((w) => [w.method, w.url.split("/resources/")[1]]),
  [
    ["PUT", "dataset/demo_rates"],
    ["PUT", "model/demo_rate_model"],
  ],
);
for (const w of writes) {
  assert.deepEqual(w.body.base, {}, "新建的基线是空的");
  assert.equal(w.headers["x-shuzi-via"], "assistant");
  assert.equal(w.headers["x-shuzi-assistant-session"], SID);
}
assert.deepEqual(code.resources.get("dataset/demo_rates").definition, dataset);
assert.deepEqual(code.resources.get("model/demo_rate_model").definition, model);
const receipt1 = receiptOf(await chatAt(0));
assert.deepEqual(
  receipt1.items.map((i) => [i.kind, i.code, i.status, i.created]),
  [
    ["dataset", "demo_rates", "applied", true],
    ["model", "demo_rate_model", "applied", true],
  ],
);
assert.match(chats[0].messages[0].parts[0].text, /- 新建 数据集 demo_rates：applied/);
assert.match(await receipts.first().innerText(), /新建 · 数据集 demo_rates：已写入你的草稿/);


await page.waitForFunction(
  () => document.querySelectorAll('[data-slot="proposal-card"]').length === 2,
  null,
  { timeout: 30_000 },
);
assert.equal(await cards.nth(0).getAttribute("data-phase"), "resolved");
assert.equal(await cards.nth(1).getAttribute("data-phase"), "pending", "不能拿到第一个提议的回执");
await cards.nth(1).getByRole("button", { name: "批准并写入" }).click();
await page.waitForFunction(
  () => document.querySelectorAll('[data-slot="edit-receipt"]').length >= 2,
  null,
  { timeout: 30_000 },
);
assert.equal(writes.length, 2, "已经存在的编码不写第三次");
const receipt2 = receiptOf(await chatAt(1));
assert.deepEqual(
  receipt2.items.map((i) => [i.code, i.status, i.created]),
  [["demo_rates", "conflict", true]],
);
assert.match(await cards.nth(1).innerText(), /这个编码已经有了，没有写入/);
await page.getByText("这个编码已经有了，我换一个。").waitFor({ timeout: 30_000 });


const undoButtons = cards.nth(0).locator('[data-slot="proposal-undo"]');
assert.equal(await undoButtons.count(), 2);
assert.match(await undoButtons.first().innerText(), /撤回（删除）/);
await undoButtons.nth(1).click();
await page.waitForFunction(
  () => document.querySelectorAll('[data-slot="edit-receipt"]').length >= 3,
  null,
  { timeout: 30_000 },
);
const del = writes.at(-1);
assert.equal(del.method, "DELETE");
assert.match(del.url, /\/resources\/model\/demo_rate_model$/);
assert.equal(del.headers["x-shuzi-via"], "assistant");
assert.ok(Object.keys(del.body.base).length > 0, "删除带的是写入之后服务器给的基线");
assert.equal(code.resources.has("model/demo_rate_model"), false, "模型从草稿里没了");
assert.equal(code.resources.has("dataset/demo_rates"), true, "数据集不动");
assert.deepEqual(
  receiptOf(await chatAt(2)).items.map((i) => [i.code, i.status]),
  [
    ["demo_rates", "applied"],
    ["demo_rate_model", "undone"],
  ],
);
await page.getByText("好的，已经撤回了。").waitFor({ timeout: 30_000 });
assert.equal(await undoButtons.count(), 1, "撤回过的不再有撤回按钮");


await page.goto(`${base}/ai?session=${SID}`, { waitUntil: "domcontentloaded", timeout: 180_000 });
await cards.nth(1).waitFor({ timeout: 60_000 });
assert.deepEqual(await Promise.all([0, 1].map((n) => cards.nth(n).getAttribute("data-phase"))), [
  "resolved",
  "resolved",
]);
const text0 = await cards.nth(0).innerText();
assert.match(text0, /已写入你的草稿/);
assert.match(text0, /已撤回/);
assert.match(await cards.nth(1).innerText(), /这个编码已经有了，没有写入/);
assert.equal(await receipts.count(), 3);

if (process.env.SHOT_PNG) await page.screenshot({ path: process.env.SHOT_PNG, fullPage: false });
assert.deepEqual(problems, []);
await browser.close();
console.log("✅ assistant-create-smoke 通过");
