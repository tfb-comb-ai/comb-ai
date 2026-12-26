









import assert from "node:assert/strict";
import http from "node:http";
import { chromium } from "playwright";

import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const SID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const USER = "aaaaaaaa-0000-4000-8000-000000000001";
const REPLY = "aaaaaaaa-0000-4000-8000-000000000002";
const now = () => new Date().toISOString();
const gate = () => {
  let release;
  const promise = new Promise((resolve) => (release = resolve));
  return { promise, release };
};
const message = (id, parent, role, text) => ({
  id,
  parent_id: parent,
  role,
  parts: [{ type: "text", text }],
  status: "complete",
  created_at: now(),
  siblings: [id],
});
const options = {
  models: [
    {
      id: "1",
      label: "测试大模型",
      provider: "测试服务商",
      context_window: 128000,
      max_output_tokens: 8192,
      is_default: true,
    },
  ],
  default_model: "1",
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
  default_mode: "ask",
};
const scenarios = new Map();
const sockets = new Set();
const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "*",
};
const write = (res, event) => res.write(`data: ${JSON.stringify(event)}\n\n`);

function complete(state) {
  if (!state.generating) return;
  state.generating = false;
  const reply = message(
    REPLY,
    state.userId,
    "assistant",
    state.stopped ? state.middle : `${state.middle}\n\n${state.end}`,
  );
  if (state.stopped) reply.status = "interrupted";
  state.messages = [message(state.userId, null, "user", state.question), reply];
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, cors);
    return res.end();
  }
  const state = scenarios.get(
    decodeURIComponent(new URL(req.url, "http://localhost").pathname.slice(1)),
  );
  if (!state) {
    res.writeHead(404, cors);
    return res.end();
  }

  if (state.race204 || !state.generating) {
    complete(state);
    res.writeHead(204, cors);
    return res.end();
  }
  res.writeHead(200, {
    ...cors,
    "content-type": "text/event-stream",
    "x-vercel-ai-ui-message-stream": "v1",
    "cache-control": "no-cache, no-transform",
  });
  write(res, { type: "start", messageId: REPLY });
  write(res, { type: "start-step" });
  write(res, { type: "text-start", id: "answer" });
  write(res, { type: "text-delta", id: "answer", delta: state.middle });
  state.connections += 1;
  if (state.disconnectFirst && state.connections === 1) {
    await state.disconnect.promise;

    res.destroy();
    return;
  }
  await state.finish.promise;
  complete(state);
  if (res.destroyed) return;
  if (state.stopped) {
    write(res, { type: "abort" });
    return res.end("data: [DONE]\n\n");
  }
  write(res, { type: "text-delta", id: "answer", delta: `\n\n${state.end}` });
  write(res, { type: "text-end", id: "answer" });
  write(res, { type: "finish-step" });
  write(res, { type: "finish" });
  res.end("data: [DONE]\n\n");
});
server.on("connection", (socket) => {
  sockets.add(socket);
  socket.on("close", () => sockets.delete(socket));
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;
const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-gpu"],
  ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
});
const problems = [];
const sse = (text) =>
  [
    { type: "start", messageId: "bbbbbbbb-0000-4000-8000-000000000003" },
    { type: "start-step" },
    { type: "text-start", id: "next" },
    { type: "text-delta", id: "next", delta: text },
    { type: "text-end", id: "next" },
    { type: "finish-step" },
    { type: "finish" },
  ]
    .map((event) => `data: ${JSON.stringify(event)}\n\n`)
    .join("") + "data: [DONE]\n\n";

async function fixture(name, extra = {}) {
  const state = {
    name,
    question: `${name}的原始问题`,
    middle: `${name}的中途回答`,
    end: `${name}的末尾回答`,
    userId: USER,
    generating: true,
    finish: gate(),
    chats: [],
    streams: 0,
    connections: 0,
    disconnect: gate(),
    details: 0,
    stops: 0,
    ...extra,
  };
  state.messages = [message(USER, null, "user", state.question)];
  scenarios.set(name, state);
  const summary = () => ({
    id: SID,
    title: name,
    title_source: "auto",
    space_id: null,
    archived: false,
    created_at: now(),
    updated_at: now(),
    last_message_at: now(),
    compacted_through: null,

    generating: state.initialStale && state.chats.length === 0 ? false : state.generating,
  });
  const context = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
  await installVisualFixtures(context);
  await context.route("**/api/v1/assistant/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace("/api/v1/assistant", "");
    const method = request.method();
    if (path === "/options") return route.fulfill({ json: options });
    if (path === "/sessions" && method === "GET") return route.fulfill({ json: [summary()] });
    if (path === "/sessions" && method === "POST")
      return route.fulfill({ status: 201, json: summary() });
    if (path === `/sessions/${SID}` && method === "GET") {
      const session = summary();
      state.details += 1;
      return route.fulfill({ json: { session, summary: null, messages: state.messages } });
    }
    if (path === `/sessions/${SID}/context`)
      return route.fulfill({
        json: {
          used_tokens: 1000,
          window: 128000,
          compacted: false,
          summary: null,
          kept_from: null,
        },
      });
    if (path.startsWith(`/sessions/${SID}/artifacts`)) return route.fulfill({ json: [] });
    if (path === `/sessions/${SID}/stream` && method === "GET") {
      state.streams += 1;
      if (state.failFirstStream && state.streams === 1)
        return route.fulfill({
          status: 503,
          json: {
            error: { code: "SERVICE_UNAVAILABLE", message: "本次接流暂时不可用，请重试" },
          },
        });
      return route.continue({ url: `http://127.0.0.1:${port}/${name}` });
    }
    if (path === `/sessions/${SID}/stop` && method === "POST") {
      state.stops += 1;
      state.stopped = true;
      complete(state);
      state.finish.release();
      return route.fulfill({ status: 204 });
    }
    if (path === "/chat" && method === "POST") {
      const body = request.postDataJSON();
      state.chats.push(body);
      if (state.rejectFirst && state.chats.length === 1)
        return route.fulfill({
          status: 409,
          json: { error: { code: "SESSION_BUSY", message: "上一条回答还在生成，请稍后再试" } },
        });
      const text = body.messages?.[0]?.parts?.[0]?.text;
      if (state.dockStart && state.chats.length === 1) {
        state.userId = body.messages[0].id;
        state.question = text;
        state.messages = [message(state.userId, null, "user", text)];
        return route.continue({ url: `http://127.0.0.1:${port}/${name}` });
      }
      return route.fulfill({
        status: 200,
        headers: {
          "content-type": "text/event-stream",
          "x-vercel-ai-ui-message-stream": "v1",
        },
        body: sse(`后续回答：${text}`),
      });
    }
    return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: path } } });
  });
  const makePage = async () => {
    const page = await context.newPage();
    page.on("pageerror", (error) => problems.push(`${name}: ${error.message}`));
    return page;
  };
  return { state, context, makePage };
}

async function openSession(page) {
  await page.goto(`${base}/ai?session=${SID}`, {
    waitUntil: "domcontentloaded",
    timeout: 180_000,
  });
  await page.locator('[data-slot="composer-editor"]:visible').first().waitFor({ timeout: 180_000 });
}
async function visible(page, text) {
  await page.getByText(text, { exact: false }).first().waitFor({ timeout: 60_000 });
}
async function send(page, text) {
  const composer = page.locator('[data-slot="composer-editor"]:visible').first();
  await composer.fill(text);
  await composer.press("Enter");
}

try {

  {
    const { state, context, makePage } = await fixture("双标签页接入");
    const first = await makePage();
    await openSession(first);
    await visible(first, state.middle);
    assert.equal(await first.getByText(state.end, { exact: false }).count(), 0);
    const second = await makePage();
    await openSession(second);
    await visible(second, state.middle);
    assert.equal(state.chats.length, 0, "打开生成中的会话只接流，不发送新生成请求");
    assert.ok(state.streams >= 2, "两个标签页各自订阅同一轮 SSE");
    state.finish.release();
    await visible(first, state.end);
    await visible(second, state.end);
    assert.equal(state.chats.length, 0, "原轮结束后也不能自动 regenerate");
    await context.close();
  }


  {
    const { state, context, makePage } = await fixture("结束竞态", { race204: true });
    const page = await makePage();
    await openSession(page);
    await visible(page, state.end);
    assert.ok(state.streams >= 1, "先按历史里的 generating 接流");
    assert.ok(state.details >= 2, "204 后重取服务端已完成的历史");
    assert.equal(state.chats.length, 0, "接流返回 204 不得调用 regenerate 或重新 submit");
    await context.close();
  }


  {
    const { state, context, makePage } = await fixture("忙锁排队", {
      initialStale: true,
      rejectFirst: true,
    });
    const page = await makePage();
    await openSession(page);
    const next = "碰到忙锁也不能丢掉的新问题";
    await send(page, next);
    await visible(page, state.middle);
    assert.equal(state.chats.length, 1, "原轮生成过程中不能反复重试 POST");
    state.finish.release();
    await visible(page, state.end);
    await visible(page, `后续回答：${next}`);
    assert.equal(state.chats.length, 2, "只有一次 409 请求和一次后续原文提交");
    assert.deepEqual(
      state.chats.map((body) => body.trigger),
      ["submit-message", "submit-message"],
      "恢复接流不能重新生成历史轮次",
    );
    assert.deepEqual(
      state.chats.map((body) => body.messages?.[0]?.parts?.[0]?.text),
      [next, next],
      "409 后保留用户原文",
    );
    assert.equal(await page.getByText(next, { exact: true }).count(), 1, "没有重复用户消息");
    await context.close();
  }


  {
    const { state, context, makePage } = await fixture("生成中展开", { dockStart: true });
    const page = await makePage();
    await page.goto(`${base}/`, { waitUntil: "domcontentloaded", timeout: 180_000 });
    const button = page.locator('[data-slot="assistant-dock-button"]');
    await button.waitFor({ timeout: 180_000 });
    await button.click();
    const panel = page.locator('[data-slot="assistant-dock"]');
    await panel.locator('[data-slot="composer-editor"]').first().waitFor({ timeout: 60_000 });
    await send(page, state.question);
    await visible(page, state.middle);
    await panel.getByRole("button", { name: /展开为整页|Open as full page/ }).click();
    await page.waitForURL(/\/ai(\?|$)/, { timeout: 60_000 });
    await visible(page, state.middle);
    assert.ok(state.streams >= 1, "整页接入 Dock 已发起的流");
    assert.equal(state.chats.length, 1, "展开不重新发送旧问题");
    state.finish.release();
    await visible(page, state.end);
    assert.equal(state.chats.length, 1);
    assert.equal(await panel.isVisible(), false);
    await context.close();
  }


  {
    const { state, context, makePage } = await fixture("显式停止");
    const page = await makePage();
    await openSession(page);
    await visible(page, state.middle);
    await page.getByRole("button", { name: /停止生成|Stop/ }).click();
    await page.waitForFunction(() => !document.querySelector('button[aria-label="停止生成"]'));
    assert.equal(state.stops, 1, "停止必须调用服务端 stop，不只关闭当前 SSE 连接");
    assert.equal(state.chats.length, 0);
    await context.close();
  }


  {
    const { state, context, makePage } = await fixture("接流失败重试", {
      failFirstStream: true,
    });
    const page = await makePage();
    await openSession(page);
    const alert = page.getByRole("alert").filter({ hasText: "本次接流暂时不可用" });
    await alert.waitFor({ timeout: 60_000 });
    assert.equal(state.streams, 1, "接流失败后应等待明确重试，不反复自动请求");
    assert.equal(state.chats.length, 0);
    await alert.getByRole("button", { name: /^(重试|Retry)$/ }).click();
    await visible(page, state.middle);
    assert.equal(state.streams, 2, "重试通过 GET 接回原轮");
    state.finish.release();
    await visible(page, state.end);
    const text = await page.locator("body").innerText();
    assert.equal(text.split(state.middle).length - 1, 1, "重连回放不重复中途内容");
    assert.equal(text.split(state.end).length - 1, 1, "末尾内容仅出现一次");
    assert.equal(state.chats.length, 0, "接流重试不调用 chat POST");
    await context.close();
  }


  {
    const { state, context, makePage } = await fixture("断网重连", {
      disconnectFirst: true,
    });
    const page = await makePage();
    await openSession(page);
    await visible(page, state.middle);
    state.disconnect.release();
    const alert = page.locator('[data-slot="alert"][role="alert"]');
    await alert.waitFor({ timeout: 60_000 });
    assert.equal(state.streams, 1);
    assert.equal(state.chats.length, 0);
    await alert.getByRole("button", { name: /^(重试|Retry)$/ }).click();
    await visible(page, state.middle);
    assert.equal(state.streams, 2, "连接中断后的重试仍然只 GET 原轮");
    state.finish.release();
    await visible(page, state.end);
    const text = await page.locator("body").innerText();
    assert.equal(text.split(state.middle).length - 1, 1, "丢弃半条本地回复后回放，不重复正文");
    assert.equal(text.split(state.end).length - 1, 1);
    assert.equal(state.chats.length, 0);
    await context.close();
  }


  {
    const { state, context, makePage } = await fixture("远端停止暂停队列");
    const queued = await makePage();
    await openSession(queued);
    await visible(queued, state.middle);
    const remote = await makePage();
    await openSession(remote);
    await visible(remote, state.middle);
    const next = "远端停止后等我确认再发送";
    await send(queued, next);
    await queued.locator('[data-slot="queue-chip"]').waitFor({ timeout: 30_000 });
    assert.equal(state.chats.length, 0, "原轮没结束时新问题仍排队");
    await remote.getByRole("button", { name: /停止生成|Stop/ }).click();
    await queued.getByText(/排队已暂停|Queue paused/).waitFor({ timeout: 60_000 });
    await queued.waitForTimeout(500);
    assert.equal(state.stops, 1);
    assert.equal(state.messages.at(-1).status, "interrupted");
    assert.equal(state.chats.length, 0, "收到远端 abort 后不得自动发送队列");
    await queued.getByRole("button", { name: /继续发送|Resume sending/ }).click();
    await visible(queued, `后续回答：${next}`);
    assert.equal(state.chats.length, 1);
    assert.equal(state.chats[0].trigger, "submit-message");
    assert.equal(state.chats[0].messages[0].parts[0].text, next);
    await context.close();
  }


  {
    const { state, context, makePage } = await fixture("页签保活返回", { dockStart: true });
    const page = await makePage();
    await page.goto(`${base}/ai`, { waitUntil: "domcontentloaded", timeout: 180_000 });
    await page
      .locator('[data-slot="composer-editor"]:visible')
      .first()
      .waitFor({ timeout: 180_000 });
    await send(page, state.question);
    await visible(page, state.middle);
    await page.evaluate(() => (window.__assistantResumeSpa = "原浏览器文档"));

    await page.locator('[role="tab"] a[href="/"]').first().click();
    await page.waitForURL(`${base}/`, { timeout: 60_000 });
    await page.locator('[data-slot="assistant-dock-button"]').waitFor({ timeout: 60_000 });
    await page.waitForTimeout(1000);
    assert.equal(state.chats.length, 1, "隐藏页签不会重发原问题");
    await page.locator('[role="tab"] a[href="/ai"]').first().click();
    await page.waitForURL(`${base}/ai`, { timeout: 60_000 });
    await visible(page, state.middle);
    assert.equal(
      await page.evaluate(() => window.__assistantResumeSpa),
      "原浏览器文档",
      "全程通过 SPA 页签导航，不销毁浏览器文档",
    );
    const next = "保活返回后排队的后续问题";
    await send(page, next);
    await page.locator('[data-slot="queue-chip"]').waitFor({ timeout: 30_000 });
    assert.equal(state.chats.length, 1, "回到原轮后新问题仍先排队");
    state.finish.release();
    await visible(page, state.end);
    await visible(page, `后续回答：${next}`);
    assert.equal(state.chats.length, 2, "原轮结束后只发送一次后续问题");
    assert.deepEqual(
      state.chats.map((body) => body.trigger),
      ["submit-message", "submit-message"],
    );
    assert.deepEqual(
      state.chats.map((body) => body.messages[0].parts[0].text),
      [state.question, next],
      "Activity 重新显示后发送锁已释放，原问题没有被重新生成",
    );
    await context.close();
  }
  assert.deepEqual(problems, [], `页面有未捕获错误：\n${problems.join("\n")}`);
  console.log(
    "✅ assistant-resume-smoke 通过（双标签页、204 竞态、409 排队、Dock 展开、停止、503 重试、断网重连、远端停止暂停、页签保活返回）",
  );
} finally {
  for (const state of scenarios.values()) {
    state.disconnect.release();
    state.finish.release();
  }
  await browser.close();
  for (const socket of sockets) socket.destroy();
  await new Promise((resolve) => server.close(resolve));
}
