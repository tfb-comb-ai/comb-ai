






import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chromium } from "playwright";

import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const SID = "66666666-6666-6666-6666-666666666666";
const now = () => new Date().toISOString();
const sse = (text) =>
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
const row = (id, role, text, siblings, parent = null) => ({
  id,
  parent_id: parent,
  role,
  parts: [{ type: "text", text }],
  status: "complete",
  created_at: now(),
  siblings,
});
const summary = {
  id: SID,
  title: "分支",
  title_source: "auto",
  space_id: null,
  archived: false,
  created_at: now(),
  updated_at: now(),
  last_message_at: now(),
};
const detail = (messages) => ({ session: summary, summary: null, messages });


const chats = [];
const heads = [];
let sessions = [];
let current = detail([]);
const ids = {};
const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-gpu"],
  ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
});
const context = await browser.newContext({ viewport: { width: 1300, height: 900 } });
await installVisualFixtures(context);
await context.route("**/api/v1/assistant/**", async (route) => {
  const request = route.request();
  const path = new URL(request.url()).pathname.replace("/api/v1/assistant", "");
  const method = request.method();
  if (path === "/sessions" && method === "GET") return route.fulfill({ json: sessions });
  if (path === "/sessions" && method === "POST") {
    sessions = [summary];
    return route.fulfill({ status: 201, json: summary });
  }
  if (path === `/sessions/${SID}` && method === "GET") return route.fulfill({ json: current });
  if (path === `/sessions/${SID}/head` && method === "PUT") {
    const { message_id } = request.postDataJSON();
    heads.push(message_id);

    current =
      message_id === ids.u1 || message_id === ids.a1
        ? detail([
            row(ids.u1, "user", "问题甲", [ids.u1, ids.u2]),
            row(ids.a1, "assistant", "答一", [ids.a1]),
          ])
        : detail([
            row(ids.u2, "user", "问题乙", [ids.u1, ids.u2]),
            row(ids.a2, "assistant", "答二", [ids.a2]),
          ]);
    return route.fulfill({ json: current });
  }
  if (path === "/chat" && method === "POST") {
    const body = request.postDataJSON();
    chats.push(body);
    const n = chats.length;
    if (n === 1) {
      ids.u1 = body.messages[0].id;
      ids.a1 = randomUUID();
      current = detail([
        row(ids.u1, "user", "问题甲", [ids.u1]),
        row(ids.a1, "assistant", "答一", [ids.a1]),
      ]);
      sessions = [summary];
      return route.fulfill({ status: 200, headers: sseHeaders, body: sse("答一") });
    }
    if (n === 2) {

      ids.u2 = body.messages[0].id;
      ids.a2 = randomUUID();
      current = detail([
        row(ids.u2, "user", "问题乙", [ids.u1, ids.u2]),
        row(ids.a2, "assistant", "答二", [ids.a2]),
      ]);
      return route.fulfill({ status: 200, headers: sseHeaders, body: sse("答二") });
    }

    ids.a3 = randomUUID();
    current = detail([
      row(ids.u1, "user", "问题甲", [ids.u1, ids.u2]),
      row(ids.a3, "assistant", "答一·重新", [ids.a1, ids.a3]),
    ]);
    return route.fulfill({ status: 200, headers: sseHeaders, body: sse("答一·重新") });
  }
  return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: path } } });
});
const sseHeaders = { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" };
const page = await context.newPage();
const problems = [];
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
page.on("console", (m) => m.type() === "error" && problems.push(`console: ${m.text()}`));

await page.goto(`${base}/ai`, { waitUntil: "domcontentloaded", timeout: 180_000 });
const composer = page.locator('[data-slot="composer-editor"]').first();
await composer.waitFor({ timeout: 180_000 });


await composer.fill("问题甲");
await composer.press("Enter");
await page.getByText("答一", { exact: true }).waitFor({ timeout: 60_000 });
assert.match(chats[0].messages[0].id, /^[0-9a-f-]{36}$/);
assert.equal(chats[0].edit_message_id, undefined);
assert.equal(chats[0].trigger, "submit-message");


const userRow = page.locator('[data-slot="message-actions"]').first();
await userRow.getByRole("button", { name: /^(Edit|编辑)$/ }).click();
const box = page.locator('[data-slot="edit-box"] [data-slot="edit-editor"]');
await box.fill("问题乙");
await page.getByRole("button", { name: /Save and send|保存并发送/ }).click();
await page.getByText("答二", { exact: true }).waitFor({ timeout: 60_000 });
assert.equal(chats[1].edit_message_id, ids.u1);
assert.notEqual(chats[1].messages[0].id, ids.u1);
assert.deepEqual(Object.keys(chats[1].messages[0]).sort(), ["id", "parts", "role"]);

const switcher = page.locator('[data-slot="branch-switcher"]').first();
await switcher.getByText("2/2").waitFor({ timeout: 30_000 });


await switcher.getByRole("button", { name: /Previous version|上一版/ }).click();
await page.getByText("问题甲", { exact: true }).waitFor({ timeout: 30_000 });
await page.getByText("答一", { exact: true }).waitFor();
assert.deepEqual(heads, [ids.u1]);
assert.equal(await page.getByText("答二", { exact: true }).count(), 0, "旧分支里没有新分支的回复");
await page.locator('[data-slot="branch-switcher"]').first().getByText("1/2").waitFor();


const assistantRow = page.locator('[data-slot="message-actions"]').nth(1);
await assistantRow.getByRole("button", { name: /^(Regenerate|重新生成)$/ }).click();
await page.getByText("答一·重新", { exact: true }).waitFor({ timeout: 60_000 });
assert.equal(chats[2].trigger, "regenerate-message");
assert.equal(chats[2].message_id, ids.u1);
assert.equal("messages" in chats[2], false, "重新生成不带任何消息 / 历史");

await page
  .locator('[data-slot="branch-switcher"]')
  .nth(1)
  .getByText("2/2")
  .waitFor({ timeout: 30_000 });

await browser.close();
const blocking = problems.filter((p) => !/Failed to load resource|favicon/i.test(p));
assert.deepEqual(blocking, [], `页面有报错:\n${blocking.join("\n")}`);
console.log("✅ assistant-branches-smoke 通过");
