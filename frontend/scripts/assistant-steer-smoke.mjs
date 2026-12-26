










import assert from "node:assert/strict";
import { chromium } from "playwright";

import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const SID = "99999999-9999-4999-8999-999999999994";
const now = () => new Date().toISOString();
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
const say = (id, text) => [
  { type: "text-start", id },
  { type: "text-delta", id, delta: text },
  { type: "text-end", id },
];
const gate = () => {
  let release;
  const promise = new Promise((resolve) => (release = resolve));
  return { promise, release };
};
const summary = {
  id: SID,
  title: "插话",
  title_source: "auto",
  space_id: "visual-space",
  archived: false,
  created_at: now(),
  updated_at: now(),
  last_message_at: now(),
  generating: false,
};

const chats = [];
const steers = [];
const withdrawn = [];
const gates = [gate(), gate(), gate()];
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
    return route.fulfill({ json: { session: summary, summary: null, messages: [] } });
  if (path.endsWith("/context"))
    return route.fulfill({
      json: { used_tokens: 0, window: 128000, compacted: false, summary: null, kept_from: null },
    });
  if (path.includes("/artifacts")) return route.fulfill({ json: [] });
  if (path === "/config/skills/menu") return route.fulfill({ json: [] });
  if (path === `/sessions/${SID}/steer` && method === "POST") {
    steers.push(request.postDataJSON());
    return route.fulfill({ status: 202, json: { accepted: true } });
  }
  if (path.startsWith(`/sessions/${SID}/steer/`) && method === "DELETE") {
    withdrawn.push(decodeURIComponent(path.split("/").at(-1)));
    return route.fulfill({ json: { withdrawn: true } });
  }
  if (path === "/chat" && method === "POST") {
    const body = request.postDataJSON();
    const turn = chats.push(body) - 1;
    if (turn < gates.length) await gates[turn].promise;

    const delivered = turn === 0 && steers[0] ? [{ type: "data-steer", data: steers[0] }] : [];
    return route.fulfill({
      status: 200,
      headers: sseHeaders,
      body: stream([...say("t1", `答${turn}`), ...delivered]),
    });
  }
  return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: path } } });
});
const page = await context.newPage();
const problems = [];
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
const until = async (check, what) => {
  for (let i = 0; i < 300; i += 1) {
    const got = check();
    if (got) return got;
    await page.waitForTimeout(100);
  }
  throw new Error(`等不到：${what}`);
};

const loaded = page.waitForResponse((r) => r.url().endsWith("/config/skills/menu"), {
  timeout: 180_000,
});
await page.goto(`${base}/ai?session=${SID}`, { waitUntil: "domcontentloaded", timeout: 180_000 });
await loaded;
await page.getByText("开始一次对话").waitFor({ timeout: 180_000 });
const box = page.getByRole("textbox").last();
const steerChips = page.locator('[data-slot="steer-chip"]');


await box.fill("问华东");
await box.press("Enter");
await until(() => chats[0], "第一轮请求");
await page.locator('[data-slot="steer-hint"]').waitFor();
await box.fill("改看华南");
await box.press("Enter");
await until(() => steers[0], "插话请求");
assert.equal(steers[0].text, "改看华南");
await steerChips.first().waitFor();
gates[0].release();
await page.locator('[data-slot="steer-line"]').getByText("改看华南").waitFor();
await steerChips.first().waitFor({ state: "detached" });
assert.equal(chats.length, 1, "送达的插话不再作为新消息发");


await box.fill("下一个问题");
await box.press("Enter");
await until(() => chats[1], "第二轮请求");
await box.fill("再按月");
await box.press("Alt+Enter");
await box.fill("按季度");
await box.press("Enter");
await until(() => steers[1], "第二条插话");
assert.equal(steers.length, 2, "Alt+Enter 不是插话");
gates[1].release();
await until(() => chats[2], "没送达的插话作为下一条发出");
assert.equal(chats[2].messages[0].parts[0].text, "按季度");


await box.fill("不要了");
await box.press("Enter");
await until(() => steers[2], "第三条插话");
await steerChips.first().getByRole("button", { name: "撤回插话" }).click();
await until(() => withdrawn[0], "撤回请求");
assert.equal(withdrawn[0], steers[2].id);
gates[2].release();
await until(() => chats[3], "排着的“再按月”发出");
assert.equal(chats[3].messages[0].parts[0].text, "再按月");
await page.waitForTimeout(1000);
assert.equal(
  chats.some((c) => c.messages[0].parts[0].text === "不要了"),
  false,
  "撤回的不再发",
);

if (process.env.SHOT_PNG) await page.screenshot({ path: process.env.SHOT_PNG, fullPage: false });
assert.deepEqual(problems, []);
await browser.close();
console.log("✅ assistant-steer-smoke 通过");
