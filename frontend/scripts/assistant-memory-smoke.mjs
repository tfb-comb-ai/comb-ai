











import assert from "node:assert/strict";
import { chromium } from "playwright";

import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const SID = "99999999-9999-4999-8999-999999999999";
const now = () => new Date().toISOString();
const id = (n) => `bbbbbbbb-0000-4000-8000-${String(n).padStart(12, "0")}`;
const CALL = "call_1";
const NOTE = {
  id: id(900),
  kind: "work",
  title: "销售口径",
  description: "讲销售口径；问销售额时用",
  body: "销售额含税",
  enabled: true,
  version: 1,
  bindings: [],
  use_count: 3,
  last_used_at: now(),
  updated_at: now(),
  source: { via: "settings", actor_id: "u1" },
};
const propose = (summary, change) => ({
  type: "tool-propose_memory",
  toolCallId: CALL,
  state: "output-available",
  input: { summary, change },
  output: { proposed: true, base_version: 1 },
});
const APPEND = { action: "update", title: "销售口径", ops: [{ op: "append", text: "不含运费" }] };
const DELETE = { action: "delete", title: "销售口径" };

const sseHeaders = { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" };
const sayStream = (text) =>
  [
    { type: "start" },
    { type: "start-step" },
    { type: "text-start", id: "t1" },
    { type: "text-delta", id: "t1", delta: text },
    { type: "text-end", id: "t1" },
    { type: "finish-step" },
    { type: "finish" },
  ]
    .map((e) => `data: ${JSON.stringify(e)}\n\n`)
    .join("") + "data: [DONE]\n\n";

const summary = {
  id: SID,
  title: "销售口径",
  title_source: "auto",
  space_id: "visual-space",
  archived: false,
  created_at: now(),
  updated_at: now(),
  last_message_at: now(),
  generating: false,
};
const messages = [];
let counter = 0;
const record = (role, parts, extra = {}) => {
  const messageId = id(++counter);
  messages.push({
    id: messageId,
    parent_id: messages.at(-1)?.id ?? null,
    role,
    parts,
    status: "complete",
    created_at: now(),
    siblings: [messageId],
    ...extra,
  });
  return messageId;
};

record("user", [{ type: "text", text: "上月销售额多少" }]);
record("assistant", [{ type: "text", text: "上月销售额 100（含税）。" }], {
  memories: [{ id: NOTE.id, version: 1, title: "销售口径", how: "bound" }],
});
record("user", [{ type: "text", text: "以后都说明不含运费" }]);
const firstProposal = record("assistant", [propose("记下：销售额不含运费", APPEND)]);
record("user", [{ type: "text", text: "算了，这条说明删掉吧" }]);
record("assistant", [propose("删掉销售口径", DELETE)]);

const applies = [];
const chats = [];
const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-gpu"],
  ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
});
const context = await browser.newContext({
  viewport: { width: 1300, height: 950 },
  locale: "zh-CN",
});
await installVisualFixtures(context, {});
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
  if (path === "/memories" && method === "GET")
    return route.fulfill({ json: { general: null, work: [NOTE], enabled: true, notice: null } });
  if (path === "/memories/apply" && method === "POST") {
    applies.push(request.postDataJSON());
    return route.fulfill({
      json: {
        status: "applied",
        message: "「销售口径」已写入第 2 版",
        memory: { ...NOTE, version: 2, body: "销售额含税\n不含运费" },
      },
    });
  }
  if (path === "/chat" && method === "POST") {
    const body = request.postDataJSON();
    chats.push(body);
    record("user", body.messages[0].parts);
    record("assistant", [{ type: "text", text: "好的。" }]);
    return route.fulfill({ status: 200, headers: sseHeaders, body: sayStream("好的。") });
  }
  return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: path } } });
});
const page = await context.newPage();
const problems = [];
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));

const cards = page.locator('[data-slot="memory-card"]');
const receiptOf = (chat) => {
  const text = chat.messages[0].parts[0].text;
  assert.ok(text.startsWith("[[edit-receipt]]"), `回执要以标记开头：${text}`);
  return JSON.parse(text.split("\n")[0].slice("[[edit-receipt]]".length));
};

await page.goto(`${base}/ai?session=${SID}`, { waitUntil: "domcontentloaded", timeout: 180_000 });
await cards.nth(1).waitFor({ timeout: 180_000 });


await page
  .locator('[data-slot="message-memories"]')
  .getByText(/销售口径/)
  .waitFor();


assert.equal(await cards.nth(0).getAttribute("data-phase"), "ignored");
const last = cards.nth(1);
assert.equal(await last.getAttribute("data-phase"), "pending");
assert.match(await last.innerText(), /删除工作说明「销售口径」/);
await last.locator('[data-slot="diff-view"]').waitFor({ timeout: 30_000 });
assert.match(await last.innerText(), /销售额含税/, "改前（现读的正文）在差异里");


await last.getByRole("button", { name: "拒绝" }).click();
await page.waitForFunction(
  () => document.querySelectorAll('[data-slot="edit-receipt"]').length >= 1,
);
assert.equal(applies.length, 0, "拒绝不写");
assert.deepEqual(
  receiptOf(chats[0]).items.map((i) => [i.kind, i.code, i.status]),
  [["memory", "销售口径", "rejected"]],
);


assert.equal(await cards.nth(0).getByRole("button", { name: "批准并写入" }).count(), 0);


record("user", [{ type: "text", text: "还是记下不含运费吧" }]);
const again = record("assistant", [propose("记下：销售额不含运费", APPEND)]);

await page.goto(`${base}/ai?session=${SID}`, { waitUntil: "domcontentloaded" });
const fresh = cards.last();
await fresh.waitFor({ timeout: 120_000 });
assert.equal(
  await fresh.getAttribute("data-phase"),
  "pending",
  "同一个 call_1：不认别的卡片的回执",
);
await fresh
  .locator('[data-slot="diff-view"]')
  .getByText(/不含运费/)
  .waitFor({ timeout: 30_000 });
await fresh.getByRole("button", { name: "批准并写入" }).click();
await fresh.locator('[data-slot="memory-result"]').getByText("已记下").waitFor({ timeout: 30_000 });
assert.deepEqual(applies, [{ session_id: SID, message_id: again, call_id: CALL }]);
assert.notEqual(again, firstProposal);
const sent = receiptOf(chats.at(-1));
assert.deepEqual(
  sent.items.map((i) => [i.kind, i.code, i.status]),
  [["memory", "销售口径", "applied"]],
);
await page
  .locator('[data-slot="edit-receipt"]')
  .getByText(/记忆 销售口径：已记下/)
  .first()
  .waitFor();

if (process.env.SHOT_PNG) await page.screenshot({ path: process.env.SHOT_PNG, fullPage: false });
assert.deepEqual(problems, []);
await browser.close();
console.log("✅ assistant-memory-smoke 通过");
