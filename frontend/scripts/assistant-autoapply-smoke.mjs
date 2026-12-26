










import assert from "node:assert/strict";
import { chromium } from "playwright";

import { createCodeFixture } from "./code-fixtures.mjs";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const SPACE = "visual-space";
const SID = "99999999-9999-4999-8999-999999999999";
const now = () => new Date().toISOString();
const id = (n) => `bbbbbbbb-0000-4000-8000-${String(n).padStart(12, "0")}`;
const table = {
  id: "orders",
  name: "订单",
  source: { kind: "sql", sql: "select 1 as id" },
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
const proposal = (summary, name, files = filesOf()) => ({
  summary,
  edits: [
    {
      kind: "dataset",
      code: "sales_prep",
      base: files,
      ops: [{ op: "replace", path: "/tables/0/name", value: name }],
    },
  ],
});
const propose = (input, call) => ({
  type: "tool-propose_edit",
  toolCallId: call,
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
const proposeStream = (input, call) =>
  stream([
    { type: "tool-input-available", toolCallId: call, toolName: "propose_edit", input },
    { type: "tool-output-available", toolCallId: call, output: { proposed: true } },
  ]);
const sayStream = (text) =>
  stream([
    { type: "text-start", id: "t1" },
    { type: "text-delta", id: "t1", delta: text },
    { type: "text-end", id: "t1" },
  ]);

const summary = {
  id: SID,
  title: "自动执行",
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
};

record("user", [{ type: "text", text: "把订单表改名叫旧提议" }]);
record("assistant", [propose(proposal("旧提议：改名叫订单旧", "订单旧"), "old_1")]);

let allowed = true;
const chats = [];

const replies = {
  改一下: () => ({ input: proposal("订单表改名叫订单自动", "订单自动"), call: "live_1" }),
  已写入的回执: "已写入。",
  再改一次: () => ({ input: proposal("订单表改名叫订单手动", "订单手动"), call: "live_2" }),
  第三次: () => ({ input: proposal("订单表改名叫订单三", "订单三"), call: "live_3" }),
  过期的: () => {
    const stale = filesOf();
    code.resources.get("dataset/sales_prep").version += 3;
    return { input: proposal("订单表改名叫订单过期", "订单过期", stale), call: "live_4" };
  },
};

const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-gpu"],
  ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
});
const context = await browser.newContext({
  viewport: { width: 1300, height: 950 },
  locale: "zh-CN",
});
await installVisualFixtures(context, { code });
await context.addInitScript(() => {
  try {
    if (localStorage.getItem("assistant.autoapply.v1") === null)
      localStorage.setItem("assistant.autoapply.v1", "true");
  } catch {

  }
});
await context.route("**/api/v1/assistant/**", async (route) => {
  const request = route.request();
  const path = new URL(request.url()).pathname.replace("/api/v1/assistant", "");
  const method = request.method();
  if (path === "/options")
    return route.fulfill({
      json: {
        models: [
          {
            id: "1",
            label: "GPT X",
            is_default: true,
            context_window: 128000,
            max_output_tokens: 8192,
          },
        ],
        modes: [
          {
            key: "ask",
            name: "问数",
            description: "",
            default_model: null,
            examples: [],
            builtin: true,
            queries_data: true,
          },
        ],
        default_model: "1",
        default_mode: "ask",
        auto_apply_allowed: allowed,
      },
    });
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
    const text = body.messages[0].parts[0].text;
    record("user", body.messages[0].parts);
    const key = text.startsWith("[[edit-receipt]]") ? "已写入的回执" : text;
    const next = replies[key];
    if (typeof next === "function") {
      const { input, call } = next();
      record("assistant", [propose(input, call)]);
      return route.fulfill({ status: 200, headers: sseHeaders, body: proposeStream(input, call) });
    }
    record("assistant", [{ type: "text", text: next ?? "好的" }]);
    return route.fulfill({ status: 200, headers: sseHeaders, body: sayStream(next ?? "好的") });
  }
  return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: path } } });
});
const page = await context.newPage();
const problems = [];
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
const puts = [];
page.on("request", (r) => {
  if (r.method() === "PUT" && r.url().includes("/code/changes/")) puts.push(r.headers());
});
const cards = page.locator('[data-slot="proposal-card"]');
const toggle = page.locator('[data-slot="auto-apply-toggle"]');

const mode = page.locator('[data-slot="mode-picker"]');
const openMode = async () => {
  await mode.waitFor({ timeout: 30_000 });
  await mode.click();
  await page.locator('[data-mode="auto"]').waitFor();
};
const closeMode = () => page.keyboard.press("Escape");
const open = async () => {
  await page.goto(`${base}/ai?session=${SID}`, { waitUntil: "domcontentloaded", timeout: 180_000 });
  await cards.first().waitFor({ timeout: 180_000 });
};
const say = async (text) => {
  const composer = page.locator('[data-slot="composer-editor"]').first();
  await composer.fill(text);
  await composer.press("Enter");
};
const quiet = (ms = 2500) => page.waitForTimeout(ms);


await open();
await openMode();
await toggle.waitFor({ timeout: 30_000 });
assert.equal(await toggle.getAttribute("aria-checked"), "true");
await closeMode();
await quiet();
assert.equal(await cards.first().getAttribute("data-phase"), "pending", "旧提议还在等人批准");
assert.equal(puts.length, 0, "重新打开旧对话不自动批准任何东西");


await say("改一下");
await page.waitForFunction(
  () => document.querySelectorAll('[data-slot="proposal-card"]').length === 2,
  null,
  { timeout: 30_000 },
);
await page.waitForFunction(
  () => document.querySelectorAll('[data-slot="edit-receipt"]').length >= 1,
  null,
  { timeout: 30_000 },
);
assert.equal(puts.length, 1, "自动批准写了一次");
assert.equal(puts[0]["x-shuzi-via"], "assistant");
assert.equal(code.resources.get("dataset/sales_prep").definition.tables[0].name, "订单自动");
assert.equal(await cards.nth(1).getAttribute("data-phase"), "resolved");
assert.equal(
  await cards.nth(1).locator('[data-slot="proposal-undo"]').count(),
  1,
  "自动写进去的也能撤回",
);

assert.equal(await cards.nth(0).getAttribute("data-phase"), "ignored");
assert.notEqual(code.resources.get("dataset/sales_prep").definition.tables[0].name, "订单旧");
const receipt = JSON.parse(
  chats[1].messages[0].parts[0].text.split("\n")[0].slice("[[edit-receipt]]".length),
);
assert.equal(receipt.items[0].status, "applied");
await page.getByText("已写入。").waitFor({ timeout: 30_000 });


await openMode();
await toggle.click();
assert.equal(await toggle.getAttribute("aria-checked"), "false");
await closeMode();
await say("再改一次");
await page.waitForFunction(
  () => document.querySelectorAll('[data-slot="proposal-card"]').length === 3,
  null,
  { timeout: 30_000 },
);
await quiet();
assert.equal(await cards.nth(2).getAttribute("data-phase"), "pending", "关了自动执行就等人批");
assert.equal(puts.length, 1);


allowed = false;
await page.evaluate(() => localStorage.setItem("assistant.autoapply.v1", "true"));
await open();
await page.waitForTimeout(1500);
await openMode();
assert.equal(await toggle.count(), 0, "管理员没允许就没有开关");
await closeMode();
await say("第三次");
await page.waitForFunction(
  () => document.querySelectorAll('[data-slot="proposal-card"]').length === 4,
  null,
  { timeout: 30_000 },
);
await quiet();
assert.equal(await cards.nth(3).getAttribute("data-phase"), "pending", "没允许就不自动批");
assert.equal(puts.length, 1);


allowed = true;
await open();
await openMode();
await toggle.waitFor({ timeout: 30_000 });
assert.equal(await toggle.getAttribute("aria-checked"), "true");
await closeMode();
await say("过期的");
await page.waitForFunction(
  () => document.querySelectorAll('[data-slot="proposal-card"]').length === 5,
  null,
  { timeout: 30_000 },
);
await cards.nth(4).locator('[data-slot="proposal-stale"]').waitFor({ timeout: 30_000 });
await quiet();
assert.equal(await cards.nth(4).getAttribute("data-phase"), "pending", "过期的提议不自动批");
assert.equal(puts.length, 1);

assert.deepEqual(problems, []);
await browser.close();
console.log("✅ assistant-autoapply-smoke 通过");
