








import assert from "node:assert/strict";
import { chromium } from "playwright";

import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const SID = "99999999-9999-4999-8999-999999999997";
const REPLY = "cccccccc-0000-4000-8000-000000000002";
const now = () => new Date().toISOString();
const sseHeaders = { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" };
const sayStream = (text) =>
  [
    { type: "start", messageId: REPLY },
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
  title: "用量",
  title_source: "auto",
  space_id: "visual-space",
  archived: false,
  created_at: now(),
  updated_at: now(),
  last_message_at: now(),
  generating: false,
};
const row = (id, parent, role, text, extra = {}) => ({
  id,
  parent_id: parent,
  role,
  parts: [{ type: "text", text }],
  status: "complete",
  created_at: now(),
  siblings: [id],
  ...extra,
});
const messages = [
  row("cccccccc-0000-4000-8000-000000000000", null, "user", "上月销售额"),
  row(
    "cccccccc-0000-4000-8000-000000000001",
    "cccccccc-0000-4000-8000-000000000000",
    "assistant",
    "100",
    {
      usage: { input_tokens: 1200, output_tokens: 34, requests: 2 },
    },
  ),
];
let total = { input_tokens: 1200, output_tokens: 34, cost: null, currency: null };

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
    return route.fulfill({
      json: { session: summary, summary: null, messages, usage_total: total },
    });
  if (path === `/sessions/${SID}/context`)
    return route.fulfill({
      json: {
        used_tokens: 1300,
        window: 128000,
        compacted: false,
        summary: null,
        kept_from: null,
        usage_total: total,
      },
    });
  if (path.startsWith(`/sessions/${SID}/artifacts`)) return route.fulfill({ json: [] });
  if (path === "/config/skills/menu") return route.fulfill({ json: [] });
  if (path === "/chat" && method === "POST") {
    const body = request.postDataJSON();
    const user = body.messages[0];
    messages.push(row(user.id, messages.at(-1).id, "user", user.parts[0].text));
    messages.push(
      row(REPLY, user.id, "assistant", "200", {
        usage: {
          input_tokens: 2000,
          output_tokens: 50,
          requests: 1,
          cost: "0.005500",
          currency: "CNY",
        },
      }),
    );
    total = { input_tokens: 3200, output_tokens: 84, cost: null, currency: null };
    return route.fulfill({ status: 200, headers: sseHeaders, body: sayStream("200") });
  }
  return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: path } } });
});
const page = await context.newPage();
const problems = [];
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));

await page.goto(`${base}/ai?session=${SID}`, { waitUntil: "domcontentloaded", timeout: 180_000 });
const toggles = page
  .locator(`[data-slot="message-actions"]`)
  .getByRole("button", { name: "用量", exact: true });
await toggles.first().waitFor({ timeout: 180_000 });


await toggles.first().click();
const lines = page.locator('[data-slot="turn-usage"]');
assert.equal(await lines.first().innerText(), "输入 1,200 · 输出 34 token");


const box = page.getByRole("textbox").last();
await box.fill("这个月呢");
await box.press("Enter");
await toggles.nth(1).waitFor({ timeout: 60_000 });
await toggles.nth(1).click();
assert.equal(await lines.nth(1).innerText(), "输入 2,000 · 输出 50 token · 费用 0.0055 CNY");


await page.getByRole("button", { name: "上下文用量" }).click();
await page
  .locator('[data-slot="session-usage"]')
  .getByText("本会话累计：输入 3200 · 输出 84 token")
  .waitFor();

if (process.env.SHOT_PNG) await page.screenshot({ path: process.env.SHOT_PNG, fullPage: false });
assert.deepEqual(problems, []);
await browser.close();
console.log("✅ assistant-usage-smoke 通过");
