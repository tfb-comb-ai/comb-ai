






import assert from "node:assert/strict";
import { chromium } from "playwright";

import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const SID = "77777777-7777-7777-7777-777777777777";
const now = () => new Date().toISOString();
const sseHeaders = { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" };
const stream = (events, finish = {}) =>
  [
    { type: "start" },
    { type: "start-step" },
    ...events,
    { type: "finish-step" },
    { type: "finish", ...finish },
  ]
    .map((e) => `data: ${JSON.stringify(e)}\n\n`)
    .join("") + "data: [DONE]\n\n";
const say = (text) =>
  stream([
    { type: "text-start", id: "t1" },
    { type: "text-delta", id: "t1", delta: text },
    { type: "text-end", id: "t1" },
  ]);

const QUOTA = "今天的 AI 用量已到上限（每天 200000 tokens），UTC 0 点（北京时间 8 点）恢复";
const refused = stream(
  [
    { type: "text-start", id: "t1" },
    { type: "text-delta", id: "t1", delta: QUOTA },
    { type: "text-end", id: "t1" },
  ],
  { finishReason: "error" },
);
const ask = (input) =>
  stream([
    { type: "tool-input-available", toolCallId: "ask_1", toolName: "ask_user", input },
    { type: "tool-output-available", toolCallId: "ask_1", output: { asked: true } },
  ]);
const summary = {
  id: SID,
  title: "排队",
  title_source: "auto",
  space_id: null,
  archived: false,
  created_at: now(),
  updated_at: now(),
  last_message_at: now(),
  generating: false,
};
const gate = () => {
  let release;
  const promise = new Promise((resolve) => (release = resolve));
  return { promise, release };
};


const gates = { first: gate(), fail: gate(), quota: gate(), long: gate() };
const chats = [];
const messages = [];
let generating = false;
let stopCalls = 0;
let nextReply = 0;
const longFinished = gate();
const record = (id, parent, role, parts, status = "complete") => {
  messages.push({
    id,
    parent_id: parent,
    role,
    parts,
    status,
    created_at: now(),
    siblings: [id],
  });
};
const answer = (userId, parts, status = "complete") => {
  record(
    `aaaaaaaa-0000-4000-8000-${String(++nextReply).padStart(12, "0")}`,
    userId,
    "assistant",
    parts,
    status,
  );
  generating = false;
};
const texts = () => chats.map((c) => c.messages[0].parts[0].text);
let usage = { used_tokens: 9000, window: 10000, compacted: false, summary: null, kept_from: null };
let compactCalls = 0;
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
  if (path === "/sessions" && method === "GET") return route.fulfill({ json: [summary] });
  if (path === "/sessions" && method === "POST")
    return route.fulfill({ status: 201, json: summary });
  if (path === `/sessions/${SID}` && method === "GET")
    return route.fulfill({
      json: { session: { ...summary, generating }, summary: null, messages },
    });
  if (path === `/sessions/${SID}/stop` && method === "POST") {
    stopCalls += 1;
    gates.long.release();
    await longFinished.promise;
    return route.fulfill({ status: 204 });
  }
  if (path === `/sessions/${SID}/context`) return route.fulfill({ json: usage });
  if (path === `/sessions/${SID}/compact` && method === "POST") {
    compactCalls += 1;
    usage = {
      used_tokens: 1200,
      window: 10000,
      compacted: true,
      summary: "用户在对比各区域营收；口径：账面价值",
      kept_from: chats[1].messages[0].id,
    };
    return route.fulfill({ json: usage });
  }
  if (path === "/chat" && method === "POST") {
    const body = request.postDataJSON();
    chats.push(body);
    const text = body.messages[0].parts[0].text;
    const userId = body.messages[0].id;
    generating = true;
    record(userId, messages.at(-1)?.id ?? null, "user", body.messages[0].parts);
    try {
      if (text === "第一条") await gates.first.promise;
      if (text === "会失败") {
        await gates.fail.promise;
        answer(userId, [], "error");
        return await route.fulfill({ status: 500, json: { error: { message: "模型挂了" } } });
      }
      if (text === "额度") {
        await gates.quota.promise;
        answer(userId, [{ type: "text", text: QUOTA }], "error");
        return await route.fulfill({ status: 200, headers: sseHeaders, body: refused });
      }
      if (text === "长任务") {
        await gates.long.promise;
        answer(userId, [], "interrupted");
        longFinished.release();
        return await route.fulfill({
          status: 200,
          headers: sseHeaders,
          body: `data: {"type":"start"}\n\ndata: {"type":"abort"}\n\ndata: [DONE]\n\n`,
        });
      }
      if (text === "问我") {
        const input = {
          question: "按哪个口径？",
          options: ["账面价值", "公允价值"],
          recommended: 2,
        };
        answer(userId, [
          {
            type: "tool-ask_user",
            toolCallId: "ask_1",
            state: "output-available",
            input,
            output: { asked: true },
          },
        ]);
        return await route.fulfill({
          status: 200,
          headers: sseHeaders,
          body: ask(input),
        });
      }
      if (text === "多选") {
        const input = { question: "看哪些区域？", options: ["华东", "华北"], multiple: true };
        answer(userId, [
          {
            type: "tool-ask_user",
            toolCallId: "ask_1",
            state: "output-available",
            input,
            output: { asked: true },
          },
        ]);
        return await route.fulfill({
          status: 200,
          headers: sseHeaders,
          body: ask(input),
        });
      }
      answer(userId, [{ type: "text", text: `收到：${text}` }]);
      return await route.fulfill({ status: 200, headers: sseHeaders, body: say(`收到：${text}`) });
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

await page.goto(`${base}/ai`, { waitUntil: "domcontentloaded", timeout: 180_000 });
const composer = page.locator('[data-slot="composer-editor"]').first();
await composer.waitFor({ timeout: 180_000 });
const chips = page.locator('[data-slot="queue-chip"]');
const send = async (text) => {
  await composer.fill(text);
  await composer.press("Enter");
};
const settle = (ms = 600) => page.waitForTimeout(ms);


await send("第一条");
await page.getByRole("button", { name: /停止生成|Stop/ }).waitFor({ timeout: 60_000 });
await send("排队甲");
await send("排队乙");
await chips.nth(1).waitFor({ timeout: 30_000 });
assert.equal(await chips.count(), 2);
assert.deepEqual(await chips.locator("span.truncate").allTextContents(), ["排队甲", "排队乙"]);
assert.deepEqual(texts(), ["第一条"], "生成还没结束，排队的消息不能先发出去");


await composer.press("ArrowUp");
assert.equal(await page.locator('input[name="message"]').last().inputValue(), "排队乙");
assert.equal(await chips.count(), 1);
await composer.press("Enter");
await chips.nth(1).waitFor();


gates.first.release();
await page.getByText("收到：排队乙", { exact: true }).waitFor({ timeout: 60_000 });
assert.deepEqual(texts(), ["第一条", "排队甲", "排队乙"]);
assert.equal(await chips.count(), 0);


await send("会失败");
await send("排队丙");
await chips.first().waitFor();
gates.fail.release();
await page.locator('[data-slot="alert"]').waitFor({ timeout: 30_000 });
await settle();
assert.deepEqual(texts().slice(3), ["会失败"], "出错后不能自动发排队的消息");
assert.equal(await chips.count(), 1);
await page.getByText(/排队已暂停|Queue paused/).waitFor();
await page.getByRole("button", { name: /继续发送|Resume sending/ }).click();
await page.getByText("收到：排队丙", { exact: true }).waitFor({ timeout: 60_000 });
assert.deepEqual(texts().slice(3), ["会失败", "排队丙"]);


await send("额度");
await send("排队戊");
await chips.first().waitFor();
gates.quota.release();
await page.getByText(QUOTA, { exact: true }).waitFor({ timeout: 30_000 });
await settle();
assert.deepEqual(texts().slice(5), ["额度"], "额度用完后不能自动发排队的消息");
assert.equal(await chips.count(), 1);
await page.getByText(/排队已暂停|Queue paused/).waitFor();
if (process.env.SHOT_DIR)
  await page.screenshot({ path: `${process.env.SHOT_DIR}/queue-quota-paused.png` });
await page.getByRole("button", { name: /继续发送|Resume sending/ }).click();
await page.getByText("收到：排队戊", { exact: true }).waitFor({ timeout: 60_000 });


await send("长任务");
await send("排队丁");
await chips.first().waitFor();
await page.getByRole("button", { name: /停止生成|Stop/ }).click();
await settle();
assert.equal(stopCalls, 1, "停止必须显式调用服务端 POST /stop，不能只取消浏览器请求");
assert.deepEqual(texts().slice(7), ["长任务"], "停止后不能自动发排队的消息");
await page.getByText(/排队已暂停|Queue paused/).waitFor();
assert.equal(await chips.count(), 1);

await chips
  .first()
  .getByRole("button", { name: /移除这条排队的消息|Remove this queued message/ })
  .click();
assert.equal(await chips.count(), 0);

await send("问我");
const card = page.locator('[data-slot="ask-card"]');
await card.first().waitFor({ timeout: 60_000 });
await card.first().getByText("按哪个口径？").waitFor();
assert.equal(
  await card
    .first()
    .getByRole("button", { name: /^(回答|Answer)$/ })
    .count(),
  0,
  "单选不用再点「回答」",
);

await card
  .first()
  .getByRole("button", { name: /公允价值/ })
  .getByText(/^(推荐|Recommended)$/)
  .waitFor();
const shot = async (locator, name) => {
  if (process.env.SHOT_DIR)
    await locator.screenshot({ path: `${process.env.SHOT_DIR}/ask-${name}.png` });
};
await shot(card.first(), "1-open");
await card
  .first()
  .getByRole("button", { name: /公允价值/ })
  .hover();
await shot(card.first(), "2-hover");

await card
  .first()
  .getByRole("button", { name: /账面价值/ })
  .focus();
await page.keyboard.press("2");
await page.getByText("收到：按哪个口径？ → 公允价值", { exact: true }).waitFor({ timeout: 60_000 });
assert.equal(texts().at(-1), "按哪个口径？ → 公允价值");
assert.equal(await card.first().getAttribute("data-state"), "answered", "答完收成一行");
await page.waitForTimeout(600);
await shot(card.first(), "3-answered");
await card
  .first()
  .getByText(/已回答|Answered/)
  .waitFor();

await card
  .first()
  .getByRole("button", { name: /已回答|Answered/ })
  .click();
assert.equal(
  await card
    .first()
    .getByRole("button", { name: /账面价值/ })
    .isDisabled(),
  true,
);


await send("多选");
const multi = card.last();
await page.waitForFunction(() => document.querySelectorAll('[data-slot="ask-card"]').length === 2);
await multi.getByRole("button", { name: /华东/ }).click();
await multi.getByRole("button", { name: /华北/ }).click();
assert.equal(
  await multi.getByRole("button", { name: /华东/ }).getAttribute("aria-pressed"),
  "true",
);
await multi.getByRole("button", { name: /其它，我自己写|Something else/ }).click();
await multi.getByPlaceholder(/自己写|Write your own/).fill("西南");
await shot(multi, "4-multi");
await multi.getByRole("button", { name: /^(回答|Answer)$/ }).click();
await page
  .getByText("收到：看哪些区域？ → 华东、华北、西南", { exact: true })
  .waitFor({ timeout: 60_000 });


const percent = page.locator('[data-slot="context-percent"]');
await percent.waitFor({ timeout: 30_000 });
assert.equal((await percent.textContent())?.trim(), "90%");
await page.getByRole("button", { name: /上下文用量|Context usage/ }).click();
await page.locator('[data-slot="context-used"]').waitFor();
await page.getByRole("button", { name: /压缩上下文|Compact context/ }).click();
await page.locator('[data-slot="compaction-divider"]').waitFor({ timeout: 30_000 });
assert.equal(compactCalls, 1);
await page.getByText("12%", { exact: true }).waitFor();

const order = await page.evaluate(() => {
  const divider = document.querySelector('[data-slot="compaction-divider"]');
  return {
    before: divider?.previousElementSibling?.textContent ?? "",
    after: divider?.nextElementSibling?.textContent ?? "",
  };
});
assert.match(order.before, /收到：第一条/);
assert.match(order.after, /排队甲/);
await page.locator('[data-slot="compaction-divider"]').click();
await page.getByText("用户在对比各区域营收；口径：账面价值").waitFor();

await browser.close();
const blocking = problems.filter((p) => !/Failed to load resource|favicon|500/i.test(p));
assert.deepEqual(blocking, [], `页面有报错:\n${blocking.join("\n")}`);
console.log("✅ assistant-queue-smoke 通过");
