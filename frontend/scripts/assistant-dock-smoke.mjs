






import assert from "node:assert/strict";
import { chromium } from "playwright";

import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const SID = "88888888-8888-8888-8888-888888888888";
const OTHER = "99999999-9999-9999-9999-999999999999";
const now = () => new Date().toISOString();
const sseHeaders = { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" };
const stream = (text) =>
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
const session = (id, title, at, extra = {}) => ({
  id,
  title,
  title_source: "auto",
  space_id: null,
  archived: false,
  created_at: at,
  updated_at: at,
  last_message_at: at,
  ...extra,
});
const gate = () => {
  let release;
  const promise = new Promise((resolve) => (release = resolve));
  return { promise, release };
};


const chats = [];
const gates = { slow: gate(), hold: gate() };
let busy = false;
let userMessageId = null;
let serverHasMore = false;
let sessions = [];
const detail = () => ({
  session: { ...sessions.find((s) => s.id === SID), generating: busy },
  summary: null,
  messages: [
    {
      id: userMessageId,
      parent_id: null,
      role: "user",
      parts: [{ type: "text", text: "慢问题" }],
      status: "complete",
      created_at: now(),
      siblings: [userMessageId],
    },
    {
      id: "aaaaaaaa-0000-4000-8000-000000000001",
      parent_id: userMessageId,
      role: "assistant",
      parts: [{ type: "text", text: "慢回答" }],
      status: "complete",
      created_at: now(),
      siblings: ["aaaaaaaa-0000-4000-8000-000000000001"],
    },
    ...(serverHasMore
      ? [
          {
            id: "aaaaaaaa-0000-4000-8000-000000000002",
            parent_id: "aaaaaaaa-0000-4000-8000-000000000001",
            role: "assistant",
            parts: [{ type: "text", text: "只有服务端知道的新消息" }],
            status: "complete",
            created_at: now(),
            siblings: ["aaaaaaaa-0000-4000-8000-000000000002"],
          },
        ]
      : []),
  ],
});
const fetched = [];
let listCalls = 0;
let otherGate = null;
const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-gpu"],
  ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
});
const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
await installVisualFixtures(context);
await context.route("**/api/v1/assistant/**", async (route) => {
  const request = route.request();
  const path = new URL(request.url()).pathname.replace("/api/v1/assistant", "");
  const method = request.method();
  if (path === "/sessions" && method === "GET") {
    listCalls += 1;
    return route.fulfill({ json: sessions });
  }
  if (path === "/sessions" && method === "POST") {
    sessions = [session(SID, "慢问题", now()), ...sessions.filter((s) => s.id !== SID)];
    return route.fulfill({ status: 201, json: sessions[0] });
  }
  if (path === `/sessions/${SID}` && method === "GET") {
    fetched.push(path);
    return route.fulfill({ json: detail() });
  }
  if (path === `/sessions/${SID}/stream` && method === "GET") return route.fulfill({ status: 204 });
  if (path === `/sessions/${OTHER}` && method === "GET") {
    if (otherGate) await otherGate.promise;
    return route.fulfill({
      json: {
        session: session(OTHER, "另一个会话", now()),
        summary: null,
        messages: [
          {
            id: "cccccccc-0000-4000-8000-000000000001",
            parent_id: null,
            role: "user",
            parts: [{ type: "text", text: "另一个会话的问题" }],
            status: "complete",
            created_at: now(),
            siblings: ["cccccccc-0000-4000-8000-000000000001"],
          },
        ],
      },
    });
  }
  if (path === `/sessions/${SID}/context`)
    return route.fulfill({
      json: { used_tokens: 100, window: 10000, compacted: false, summary: null, kept_from: null },
    });
  if (path === "/chat" && method === "POST") {
    const body = request.postDataJSON();
    chats.push(body);
    const text = body.messages?.[0]?.parts?.[0]?.text;
    if (busy)
      return route.fulfill({
        status: 409,
        json: { error: { code: "SESSION_BUSY", message: "上一条回答还在生成，请稍后再试" } },
      });
    try {
      if (text === "挂住") await gates.hold.promise;
      if (text === "慢问题") {
        userMessageId = body.messages[0].id;
        await gates.slow.promise;
        return await route.fulfill({ status: 200, headers: sseHeaders, body: stream("慢回答") });
      }
      return await route.fulfill({
        status: 200,
        headers: sseHeaders,
        body: stream(`收到：${text}`),
      });
    } catch {
      return;
    }
  }
  return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: path } } });
});
const page = await context.newPage();
const problems = [];
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
page.on("console", (m) => m.type() === "error" && problems.push(`console: ${m.text()}`));

const dockButton = page.locator('[data-slot="assistant-dock-button"]');
const dockPanel = page.locator('[data-slot="assistant-dock"]');
const dockInput = () => dockPanel.locator('[data-slot="composer-editor"]').first();
const tags = page.locator('[data-slot="context-tag"]');


await page.goto(`${base}/explore?model=valuation&view=holdings`, {
  waitUntil: "domcontentloaded",
  timeout: 180_000,
});
await dockButton.waitFor({ timeout: 180_000 });
assert.equal(await dockPanel.isVisible(), false, "默认收起");
await page.waitForTimeout(1500);
assert.equal(listCalls, 0, "没打开面板就不该去请求助手的会话列表（每个页面都挂着面板）");
await dockButton.click();
await dockInput().waitFor({ timeout: 60_000 });
const contextLabels = await tags.locator("span.truncate").allTextContents();
assert.equal(contextLabels.length, 2);
assert.match(contextLabels[0], /^(语义模型|Semantic model)·valuation$/);
assert.match(contextLabels[1], /^(视图|View)·holdings$/);


await dockInput().fill("慢问题");
await dockInput().press("Enter");
await page.locator('[data-slot="assistant-dock-generating"]').waitFor({ timeout: 30_000 });
assert.deepEqual(
  chats[0].context.map((c) => `${c.kind}:${c.id}`),
  ["semantic_model:valuation", "view:valuation.holdings"],
);


await page.locator('[role="tab"] a[href="/"]').first().click();
await page.waitForURL(`${base}/`, { timeout: 60_000 });
await dockPanel.waitFor({ state: "visible" });
assert.equal(await tags.count(), 0, "离开取数页后它登记的上下文撤销");
gates.slow.release();
await dockPanel.getByText("慢回答", { exact: true }).waitFor({ timeout: 60_000 });
assert.equal(chats.length, 1, "换页面没有重发请求");
await page.locator('[data-slot="assistant-dock-generating"]').waitFor({ state: "detached" });


await page.goto(`${base}/explore?model=valuation&view=holdings`, { waitUntil: "domcontentloaded" });
await dockInput().waitFor({ timeout: 60_000 });
await tags.first().waitFor();
await tags.filter({ hasText: "holdings" }).getByRole("button").click();
assert.equal(await tags.count(), 1);
assert.match(
  await tags.locator("span.truncate").innerText(),
  /^(语义模型|Semantic model)·valuation$/,
);
await dockInput().fill("再问一个");
await dockInput().press("Enter");
await dockPanel.getByText("收到：再问一个", { exact: true }).waitFor({ timeout: 60_000 });
assert.deepEqual(
  chats.at(-1).context.map((c) => c.id),
  ["valuation"],
);


const sid = chats.at(-1).id;
assert.equal(sid, SID);
await dockPanel.getByRole("button", { name: /展开为整页|Open as full page/ }).click();
await page.waitForURL(/\/ai(\?|$)/, { timeout: 60_000 });
await page.getByText("慢回答", { exact: true }).first().waitFor({ timeout: 60_000 });
assert.ok(fetched.length >= 1, "整页从服务端取了这个会话的历史");
assert.equal(await dockPanel.isVisible(), false, "整页上不显示面板");
assert.equal(await dockButton.count(), 0, "整页上没有面板按钮");


busy = true;
const beforeBusy = chats.length;
const composer = page.locator('[data-slot="composer-editor"]').first();
await composer.fill("撞车的问题");
await composer.press("Enter");
await page.locator('[data-slot="assistant-run-status"]').first().waitFor({ timeout: 30_000 });
assert.equal(chats.at(-1).messages[0].parts[0].text, "撞车的问题");
await page.waitForTimeout(1300);
assert.equal(chats.length, beforeBusy + 1, "别处仍在生成时不能反复 POST 重试");
busy = false;
await page.getByText("收到：撞车的问题", { exact: true }).waitFor({ timeout: 60_000 });
assert.equal(chats.length, beforeBusy + 2, "当前轮结束后只提交一次保留的问题");
const retried = chats.at(-1);
assert.equal(retried.trigger, "submit-message", "被拒绝的请求重试是重新提交，不是“重新生成”");
assert.equal(retried.messages[0].parts[0].text, "撞车的问题");
assert.equal(
  await page.getByText("撞车的问题", { exact: true }).count(),
  1,
  "界面上没有重复的用户消息",
);


sessions = [session(SID, "慢问题", now()), session(OTHER, "另一个会话", now())];
await page.reload({ waitUntil: "domcontentloaded" });
await page.locator("li").filter({ hasText: "另一个会话" }).getByRole("button").first().click();
await page.getByText("另一个会话的问题", { exact: true }).waitFor({ timeout: 60_000 });
await page.locator('[role="tab"] a[href^="/explore"]').first().click();
await page.waitForURL(/\/explore/, { timeout: 60_000 });
await dockButton.click();

await dockPanel.getByRole("button", { name: /历史会话|History/ }).click();
await page.locator("li:visible").filter({ hasText: "慢问题" }).getByRole("button").first().click();
await dockPanel.getByText("慢回答", { exact: true }).waitFor({ timeout: 60_000 });
serverHasMore = true;
await dockPanel.getByRole("button", { name: /展开为整页|Open as full page/ }).click();
await page.waitForURL(/\/ai(\?|$)/, { timeout: 60_000 });
await page.getByText("慢回答", { exact: true }).first().waitFor({ timeout: 60_000 });
await page.getByText("只有服务端知道的新消息", { exact: true }).waitFor({
  timeout: 30_000,
});
assert.equal(
  await page.getByText("另一个会话的问题", { exact: true }).count(),
  0,
  "从面板展开后整页显示的是面板里的那个会话",
);


const seenAt = "2026-10-18T08:00:00.000Z";
sessions = [
  session(SID, "慢问题", now()),
  session(OTHER, "别处生成中", now(), { generating: true }),
  session("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "有新回答", "2026-10-18T09:30:00.000Z"),
];
await page.evaluate(
  ([key, value]) => localStorage.setItem(key, JSON.stringify(value)),
  ["shuzi.assistant.seen", { "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb": seenAt }],
);
await page.reload({ waitUntil: "domcontentloaded" });
await page.locator('[data-slot="session-generating"]').first().waitFor({ timeout: 60_000 });
const rows = page.locator("li").filter({ hasText: "别处生成中" });
assert.equal(await rows.locator('[data-slot="session-generating"]').count(), 1);
const unreadRow = page.locator("li").filter({ hasText: "有新回答" });
assert.equal(await unreadRow.locator('[data-slot="session-unread"]').count(), 1);
const viewingRow = page.locator("li").filter({ hasText: "慢问题" });
assert.equal(await viewingRow.locator('[data-slot="session-unread"]').count(), 0);


await page.goto(`${base}/`, { waitUntil: "domcontentloaded" });
await dockButton.waitFor({ timeout: 60_000 });
await dockButton.click();
await dockInput().fill("挂住");
await dockInput().press("Enter");
await page.locator('[data-slot="assistant-dock-generating"]').waitFor({ timeout: 30_000 });

otherGate = gate();
await dockPanel.getByRole("button", { name: /历史会话|History/ }).click();
await page
  .locator('[data-slot="popover-content"] li button')
  .filter({ hasText: "别处生成中" })
  .click();
await page
  .locator('[data-slot="assistant-dock-generating"]')
  .waitFor({ state: "detached", timeout: 10_000 });
otherGate.release();
gates.hold.release();

await browser.close();

const blocking = problems.filter(
  (p) => !/Failed to load resource|favicon|409|\{status: error, error: Object\}/i.test(p),
);
assert.deepEqual(blocking, [], `页面有报错:\n${blocking.join("\n")}`);
console.log("✅ assistant-dock-smoke 通过");
