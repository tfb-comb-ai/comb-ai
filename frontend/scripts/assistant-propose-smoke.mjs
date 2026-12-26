













import assert from "node:assert/strict";
import { chromium } from "playwright";

import { createCodeFixture } from "./code-fixtures.mjs";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const SPACE = "visual-space";
const SID = "88888888-8888-4888-8888-888888888888";
const now = () => new Date().toISOString();
const id = (n) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, "0")}`;
const SQL = "select 1 as id, 'a' as name";
const table = {
  id: "orders",
  name: "订单",
  source: { kind: "sql", sql: SQL },
  columns: [],
  grain: [],
  storage_mode: "materialized",
};
const code = createCodeFixture({
  spaceId: SPACE,
  datasets: {
    sales_prep: { id: "sales_prep", name: "销售数据准备", space_id: SPACE, tables: [table] },
  },
});
const filesOf = () =>
  code.handle("GET", `/spaces/${SPACE}/code/resources/dataset/sales_prep`).body.files;

const proposal = (summary, ops, files = filesOf()) => ({
  summary,
  edits: [{ kind: "dataset", code: "sales_prep", base: files, ops }],
});
const SQL_OP = {
  op: "replace_text",
  path: "/tables/0/source/sql",
  old: "select 1",
  new: "select 2",
};
const NAME_OP = { op: "replace", path: "/tables/0/name", value: "订单明细" };

const CALL = "call_1";
const propose = (input) => ({
  type: "tool-propose_edit",
  toolCallId: CALL,
  state: "output-available",
  input,
  output: { proposed: true },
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
  title: "改订单表",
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
record("user", [{ type: "text", text: "把订单表的 SQL 取 2，名字也改成订单明细" }]);
record("assistant", [propose(proposal("订单表取 2，并改名", [SQL_OP, NAME_OP]))]);

const chats = [];
const replies = [

  () => {
    const stale = filesOf();
    code.resources.get("dataset/sales_prep").version += 3;
    return proposal(
      "再把订单表的名字改回订单",
      [{ op: "replace", path: "/tables/0/name", value: "订单" }],
      stale,
    );
  },

  () =>
    proposal("给订单表加一列", [
      { op: "add", path: "/tables/0/columns/-", value: { column: "amount" } },
    ]),

  "好的，不改了。",

  () =>
    proposal("把订单表改名叫订单宽表", [
      { op: "replace", path: "/tables/0/name", value: "订单宽表" },
    ]),

  "已写入你的草稿。",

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
const puts = [];
page.on("request", (r) => {
  if (r.method() === "PUT" && r.url().includes("/code/changes/"))
    puts.push({ url: r.url(), headers: r.headers() });
});

const cards = page.locator('[data-slot="proposal-card"]');
const receipts = page.locator('[data-slot="edit-receipt"]');
const receiptOf = (chat) => {
  const text = chat.messages[0].parts[0].text;
  assert.ok(text.startsWith("[[edit-receipt]]"), `回执要以标记开头：${text}`);
  return JSON.parse(text.split("\n")[0].slice("[[edit-receipt]]".length));
};

await page.goto(`${base}/ai?session=${SID}`, { waitUntil: "domcontentloaded", timeout: 180_000 });
await cards.first().waitFor({ timeout: 180_000 });


const first = cards.first();
assert.equal(await first.getAttribute("data-phase"), "pending");

const whole = first.locator('[data-slot="proposal-whole-diff"]');
await whole.waitFor({ timeout: 60_000 });
await whole.locator(".cm-content").waitFor({ timeout: 60_000 });
assert.ok(
  (await whole.locator(".cm-deletedChunk, .cm-insertedLine, .cm-changedLine").count()) > 0,
  "差异里有删除 / 新增的标记",
);
const wholeText = await whole.innerText();
assert.match(wholeText, /select 1/, "改前的 SQL 在差异里（删除块）");
assert.match(wholeText, /select 2/, "改后的 SQL 在差异里");
assert.match(await first.locator('[data-slot="proposal-diff-count"]').innerText(), /处改动/);

await first.locator('[data-slot="proposal-view-toggle"] [data-mode="ops"]').click();
await whole.waitFor({ state: "detached", timeout: 10_000 });
const text = await first.innerText();
assert.match(text, /订单表取 2，并改名/);
assert.match(text, /select 1/);
assert.match(text, /select 2/);
await first
  .locator('[data-slot="proposal-edit"]')
  .getByText("订单", { exact: true })
  .first()
  .waitFor();
assert.match(text, /草稿/);
assert.equal(code.writes.length, 0, "批准之前不写任何东西");
if (process.env.SHOT_PENDING) await page.screenshot({ path: process.env.SHOT_PENDING });


await first.getByRole("button", { name: "批准并写入" }).click();
await page.waitForFunction(
  () => document.querySelectorAll('[data-slot="edit-receipt"]').length >= 1,
  null,
  { timeout: 30_000 },
);
assert.equal(puts.length, 1, "一次写入");
assert.match(puts[0].url, /\/code\/changes\/change-1\/resources\/dataset\/sales_prep$/);
assert.equal(puts[0].headers["x-shuzi-via"], "assistant");
assert.equal(puts[0].headers["x-shuzi-assistant-session"], SID);
const written = code.resources.get("dataset/sales_prep").definition.tables[0];
assert.equal(written.source.sql, "select 2 as id, 'a' as name");
assert.equal(written.name, "订单明细");
const receipt1 = receiptOf(chats[0]);
assert.deepEqual(
  receipt1.items.map((i) => [i.kind, i.code, i.status]),
  [["dataset", "sales_prep", "applied"]],
);
assert.match(await receipts.first().innerText(), /数据集 sales_prep：已写入你的草稿/);



const appliedFirst = cards.first().locator('[data-slot="proposal-applied-changes"]');
await appliedFirst.getByRole("button", { name: "查看改动" }).click();
await appliedFirst.locator('[data-slot="proposal-diff-fallback"]').waitFor({ timeout: 30_000 });


await page.waitForFunction(
  () => document.querySelectorAll('[data-slot="proposal-card"]').length === 2,
  null,
  { timeout: 30_000 },
);
assert.equal(await cards.nth(0).getAttribute("data-phase"), "resolved");
assert.match(await cards.nth(0).innerText(), /已写入你的草稿/);
assert.match(await cards.nth(0).innerText(), /发布/);
assert.equal(await cards.nth(1).getAttribute("data-phase"), "pending", "不能拿到第一个提议的回执");
await cards.nth(1).locator('[data-slot="proposal-stale"]').waitFor({ timeout: 30_000 });
assert.ok(await cards.nth(0).getByRole("link", { name: "在编辑器里查看" }).getAttribute("href"));
assert.match(
  await cards.nth(0).getByRole("link", { name: "在编辑器里查看" }).getAttribute("href"),
  /\/admin\/collections\/edit\?id=sales_prep$/,
);


await cards.nth(1).getByRole("button", { name: "批准并写入" }).click();
await page.waitForFunction(
  () => document.querySelectorAll('[data-slot="edit-receipt"]').length >= 2,
  null,
  { timeout: 30_000 },
);
assert.equal(puts.length, 1, "冲突的不写");
assert.equal(receiptOf(chats[1]).items[0].status, "conflict");


await page.waitForFunction(
  () => document.querySelectorAll('[data-slot="proposal-card"]').length === 3,
  null,
  { timeout: 30_000 },
);
assert.equal(await cards.nth(2).getAttribute("data-phase"), "pending");
await cards.nth(2).getByRole("button", { name: "拒绝" }).click();
await page.waitForFunction(
  () => document.querySelectorAll('[data-slot="edit-receipt"]').length >= 3,
  null,
  { timeout: 30_000 },
);
assert.equal(puts.length, 1);
assert.equal(receiptOf(chats[2]).items[0].status, "rejected");
await page.getByText("好的，不改了。").waitFor({ timeout: 30_000 });
assert.deepEqual(
  code.writes.filter((w) => w.kind === "draft").length,
  1,
  "草稿只建了一次（取或建，幂等）",
);


assert.equal(await receipts.count(), 3);
assert.equal(
  await page
    .locator('[data-slot="message-actions"]')
    .filter({ hasText: /\[\[edit-receipt\]\]/ })
    .count(),
  0,
);


const undoButton = (n) => cards.nth(n).locator('[data-slot="proposal-undo"]');
await undoButton(0).waitFor({ timeout: 30_000 });
await undoButton(0).click();
await cards.nth(0).locator('[data-slot="proposal-undo-note"]').waitFor({ timeout: 30_000 });
assert.match(await cards.nth(0).innerText(), /不能撤回/);
assert.equal(puts.length, 1, "写入之后被改过的不撤回");
assert.equal(chats.length, 3, "撤不成就不发回执");


const composer = page.locator('[data-slot="composer-editor"]').first();
await composer.fill("再改一次表名");
await composer.press("Enter");
await page.waitForFunction(
  () => document.querySelectorAll('[data-slot="proposal-card"]').length === 4,
  null,
  { timeout: 30_000 },
);
const beforeFourth = JSON.stringify(code.resources.get("dataset/sales_prep").definition);

await cards.nth(3).locator('[data-slot="proposal-view-toggle"] [data-mode="ops"]').click();
await cards.nth(3).locator('[data-slot="proposal-edit-toggle"]').click();
await cards.nth(3).locator('[data-slot="proposal-edit-input"]').fill("订单宽表V2");
await cards.nth(3).getByRole("button", { name: "批准并写入" }).click();
await page.waitForFunction(
  () => document.querySelectorAll('[data-slot="edit-receipt"]').length >= 4,
  null,
  { timeout: 30_000 },
);
assert.equal(puts.length, 2);
assert.equal(code.resources.get("dataset/sales_prep").definition.tables[0].name, "订单宽表V2");
assert.deepEqual(receiptOf(chats[4]).items[0].edited, [
  { path: "/tables/0/name", value: "订单宽表V2" },
]);
await page.getByText("已写入你的草稿。").waitFor({ timeout: 30_000 });

const applied4 = cards.nth(3).locator('[data-slot="proposal-applied-changes"]');
await applied4.getByRole("button", { name: "查看改动" }).click();
await applied4.locator(".cm-content").waitFor({ timeout: 30_000 });
assert.ok(
  (await applied4.locator(".cm-deletedChunk, .cm-insertedLine, .cm-changedLine").count()) > 0,
);
assert.match(await applied4.innerText(), /订单宽表V2/);
assert.equal(await applied4.locator('[data-slot="proposal-diff-fallback"]').count(), 0);
await undoButton(3).click();
await page.waitForFunction(
  () => document.querySelectorAll('[data-slot="edit-receipt"]').length >= 5,
  null,
  { timeout: 30_000 },
);
assert.equal(puts.length, 3, "撤回是一次写入");
assert.equal(puts[2].headers["x-shuzi-via"], "assistant");
assert.equal(
  JSON.stringify(code.resources.get("dataset/sales_prep").definition),
  beforeFourth,
  "撤回之后内容和写入之前逐字相同",
);
const undoReceipt = receiptOf(chats.at(-1));
assert.deepEqual(
  undoReceipt.items.map((i) => [i.code, i.status]),
  [["sales_prep", "undone"]],
);
await page.getByText("好的，已经撤回了。").waitFor({ timeout: 30_000 });
assert.match(await cards.nth(3).innerText(), /已撤回/);
assert.equal(await undoButton(3).count(), 0, "撤回过的不再有撤回按钮");



await page.goto(`${base}/ai?session=${SID}`, { waitUntil: "domcontentloaded", timeout: 180_000 });
await cards.nth(3).waitFor({ timeout: 60_000 });
assert.deepEqual(
  await Promise.all([0, 1, 2, 3].map((n) => cards.nth(n).getAttribute("data-phase"))),
  ["resolved", "resolved", "resolved", "resolved"],
);
const texts = await Promise.all([0, 1, 2, 3].map((n) => cards.nth(n).innerText()));
assert.match(texts[0], /已写入你的草稿/);
assert.match(texts[1], /你改过它了，没有写入/);
assert.match(texts[2], /已拒绝/);
assert.match(texts[3], /已撤回/);
assert.equal(await receipts.count(), 5);

if (process.env.SHOT_PNG) await page.screenshot({ path: process.env.SHOT_PNG, fullPage: false });
assert.deepEqual(problems, []);
await browser.close();
console.log("✅ assistant-propose-smoke 通过");
