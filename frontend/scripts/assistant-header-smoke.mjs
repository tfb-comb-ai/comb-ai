







import assert from "node:assert/strict";
import { chromium } from "playwright";

import { captureDownloadUploads } from "./download-center-capture.mjs";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const SID = "66666666-6666-6666-6666-666666666666";
const now = () => new Date().toISOString();
const msg = (id, role, parts, parent = null) => ({
  id,
  parent_id: parent,
  role,
  parts,
  status: "complete",
  created_at: now(),
  siblings: [id],
});
const messages = [
  msg("00000000-0000-4000-8000-000000000001", "user", [
    { type: "text", text: "上个月各区域的营收？" },
  ]),
  msg(
    "00000000-0000-4000-8000-000000000002",
    "assistant",
    [
      { type: "reasoning", text: "先查一下" },
      { type: "text", text: "我先查一下。" },
      {
        type: "tool-cube_query",
        toolCallId: "call_1",
        state: "output-available",
        input: { model_id: "valuation", measures: ["v.amount"] },
        output: { queryId: "call_1", columns: ["v.amount"], rowCount: 2, truncated: false },
      },
      { type: "text", text: "华东最高。" },
    ],
    "00000000-0000-4000-8000-000000000001",
  ),
];
let title = "区域营收";
const summary = () => ({
  id: SID,
  title,
  title_source: "auto",
  space_id: null,
  archived: false,
  created_at: now(),
  updated_at: now(),
  last_message_at: now(),
});
const patches = [];

const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-gpu"],
  ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
});
const context = await browser.newContext({
  viewport: { width: 1400, height: 900 },
  locale: "zh-CN",
});
await installVisualFixtures(context);
await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
await context.route("**/api/v1/assistant/**", async (route) => {
  const request = route.request();
  const path = new URL(request.url()).pathname.replace("/api/v1/assistant", "");
  const method = request.method();
  if (path === "/sessions" && method === "GET") return route.fulfill({ json: [summary()] });
  if (path === `/sessions/${SID}` && method === "GET")
    return route.fulfill({ json: { session: summary(), summary: null, messages } });
  if (path === `/sessions/${SID}` && method === "PATCH") {
    const body = request.postDataJSON();
    patches.push(body);
    if (body.title) title = body.title;
    return route.fulfill({ json: summary() });
  }
  if (path === `/sessions/${SID}/context`)
    return route.fulfill({
      json: { used_tokens: 100, window: 10000, compacted: false, summary: null, kept_from: null },
    });
  if (path === `/sessions/${SID}/shares` && method === "GET") return route.fulfill({ json: [] });
  return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: path } } });
});
const nextUpload = await captureDownloadUploads(context);
const page = await context.newPage();
const problems = [];
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
page.on("console", (m) => m.type() === "error" && problems.push(`console: ${m.text()}`));

const header = page.locator('[data-slot="conversation-header"]:visible');
const titleButton = header.locator('[data-slot="conversation-title"]');

const choose = async (name) => {
  await header.locator('[data-slot="conversation-menu"]').click();
  await page.getByRole("menuitem", { name }).click();
  await page.getByRole("menu").waitFor({ state: "detached" });
};

const titleOf = async (locator = titleButton) => (await locator.innerText()).split("\n")[0].trim();
const clipboard = () => page.evaluate(() => navigator.clipboard.readText());


await page.goto(`${base}/`, { waitUntil: "domcontentloaded", timeout: 180_000 });
await page.goto(`${base}/ai?session=${SID}`, { waitUntil: "domcontentloaded", timeout: 180_000 });
await page.getByText("华东最高。", { exact: true }).waitFor({ timeout: 120_000 });
await header.waitFor();
assert.equal(await titleOf(), "区域营收", "头部显示对话标题");


await titleButton.click();
await header.locator("input").fill("不该保存的");
await header.locator("input").press("Escape");
await header.locator("input").waitFor({ state: "detached" });
await page.waitForTimeout(300);
assert.deepEqual(patches, [], "Esc 取消后不能把输入框里的内容存下来");
assert.equal(await titleOf(), "区域营收");
await titleButton.click();
await header.locator("input").fill("新标题");
await header.locator("input").press("Enter");
await header.locator("input").waitFor({ state: "detached" });
await page.waitForFunction(() =>
  document.querySelector('[data-slot="conversation-title"]')?.textContent?.includes("新标题"),
);
assert.deepEqual(patches, [{ title: "新标题" }]);


const copies = page.locator('[data-slot="message-copy"]');
assert.equal(await copies.count(), 2);
await copies.nth(1).click();
assert.equal(await clipboard(), "我先查一下。\n\n华东最高。");
await copies.nth(0).click();
assert.equal(await clipboard(), "上个月各区域的营收？");


await choose(/Copy entire conversation|复制整个对话/);
const all = await clipboard();
assert.ok(
  all.includes("# 新标题") && all.includes("上个月各区域的营收？") && all.includes("华东最高。"),
);

let upload = nextUpload();
await choose(/Export Markdown|导出 Markdown/);
let file = await upload;
assert.equal(file.title, "新标题.md");
assert.ok(file.text.includes("华东最高。"));

upload = nextUpload();
await choose(/Export JSON|导出 JSON/);
file = await upload;
assert.equal(file.title, "新标题.json");
const exported = JSON.parse(file.text);
assert.equal(exported.title, "新标题");
assert.ok(!Number.isNaN(Date.parse(exported.exported_at)));
assert.deepEqual(
  exported.messages.map((m) => m.role),
  ["user", "assistant", "tool", "assistant"],
);
assert.equal(exported.messages[0].content, "上个月各区域的营收？");
assert.equal(exported.messages[1].content, "我先查一下。");
assert.equal(exported.messages[1].tool_calls[0].id, "call_1");
assert.equal(exported.messages[1].tool_calls[0].function.name, "cube_query");
assert.deepEqual(JSON.parse(exported.messages[1].tool_calls[0].function.arguments), {
  model_id: "valuation",
  measures: ["v.amount"],
});
assert.equal(exported.messages[2].tool_call_id, "call_1");
assert.equal(exported.messages[3].content, "华东最高。");
assert.ok(!file.text.includes('先查一下"'), "思考过程不导出");


await choose(/^(Share|分享)$/);
await page.locator("[data-share-dialog]").waitFor();
await page.keyboard.press("Escape");
await page.locator("[data-share-dialog]").waitFor({ state: "detached" });
await titleButton.click();
await header.locator("input").press("Escape");


await header.locator('[data-slot="conversation-back"]').click();
await page.waitForURL(`${base}/`, { timeout: 60_000 });


const dockButton = page.locator('[data-slot="assistant-dock-button"]');
const dock = page.locator('[data-slot="assistant-dock"]');
await dockButton.click();
const dockHeader = dock.locator('[data-slot="conversation-header"]');
await dockHeader.waitFor({ timeout: 60_000 });
assert.equal(
  await dockHeader.locator("button[data-slot='conversation-title']").count(),
  0,
  "新对话不能改名",
);
assert.match(
  await dockHeader.locator('[data-slot="conversation-title"]').innerText(),
  /新对话|New chat/,
);
await dockHeader.locator('[data-slot="conversation-menu"]').click();
assert.equal(
  await page.getByRole("menuitem", { name: /Export JSON|导出 JSON/ }).getAttribute("data-disabled"),
  "",
  "还没有消息时不能导出",
);
await page.keyboard.press("Escape");

await dockHeader.locator('[data-slot="conversation-back"]').click();
const list = dock.locator('[data-slot="dock-session-list"]');
await list.waitFor();
await list.locator("li").filter({ hasText: "新标题" }).getByRole("button").first().click();
await dock.getByText("华东最高。", { exact: true }).waitFor({ timeout: 60_000 });
assert.equal(await titleOf(dockHeader.locator('[data-slot="conversation-title"]')), "新标题");
await dockHeader.locator('[data-slot="conversation-back"]').click();
await list.waitFor();
await list.getByRole("button", { name: /^(New chat|新对话)$/ }).click();
await list.waitFor({ state: "detached" });
assert.equal(await dock.getByText("华东最高。", { exact: true }).count(), 0, "新对话是空的");

if (process.env.SHOT_OUT) await page.screenshot({ path: process.env.SHOT_OUT });
await browser.close();
const blocking = problems.filter((p) => !/Failed to load resource|status of (404|401)/i.test(p));
assert.deepEqual(blocking, [], `页面有报错:\n${blocking.join("\n")}`);
console.log("✅ assistant-header-smoke 通过");
