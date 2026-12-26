

















import assert from "node:assert/strict";
import http from "node:http";
import { chromium } from "playwright";

import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const SID = "33333333-3333-3333-3333-333333333333";
const END = "流式末尾标记完整";
const MID = "流式中途标记";
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const table = (i) =>
  [
    "| 区域 | 口径一 | 口径二 | 同比 |",
    "| --- | --- | --- | --- |",
    ...["华东", "华北", "华南", "西南", "东北", "西北"].map(
      (r, k) => `| ${r} | ${1000 + i * 7 + k}.25 | ${900 + k * 11}.50 | ${k + 1}.2% |`,
    ),
  ].join("\n");


function history(n) {
  const out = [];
  let parent = null;
  for (let i = 0; i < n; i++) {
    const id = uuid(i + 1);
    const user = i % 2 === 0;
    out.push({
      id,
      parent_id: parent,
      role: user ? "user" : "assistant",
      parts: user
        ? [{ type: "text", text: `第 ${i} 个问题：按区域汇总上个月的营收` }]
        : [
            {
              type: "reasoning",
              state: "done",
              text: "先确认口径，再按区域汇总，最后核对金额的位数。".repeat(8),
            },
            {
              type: "text",
              state: "done",
              text: `**汇总**\n\n- 口径一：销售模型\n- 口径二：财务模型\n\n${table(i)}\n\n以上金额照抄查询结果。`,
            },
          ],
      status: "complete",
      created_at: new Date().toISOString(),
      siblings: [id],
      llm_model: "m",
      mode: "ask",
    });
    parent = id;
  }
  return out;
}

const chunks = (s, n = 6) => s.match(new RegExp(`[\\s\\S]{1,${n}}`, "g")) ?? [];
const events = [{ type: "start" }, { type: "start-step" }];
events.push({ type: "reasoning-start", id: "r" });
for (const d of chunks("逐项核对口径与金额，再整理成表格给出结论。".repeat(30)))
  events.push({ type: "reasoning-delta", id: "r", delta: d });
events.push({ type: "reasoning-end", id: "r" }, { type: "text-start", id: "t" });
for (const d of chunks(
  `**结论**\n\n${table(99)}\n\n${MID}\n${"逐区域核对无误。".repeat(40)}${END}`,
))
  events.push({ type: "text-delta", id: "t", delta: d });
events.push({ type: "text-end", id: "t" }, { type: "finish-step" }, { type: "finish" });

let streamDone = () => {};
let streamDoneAt = 0;
const server = http.createServer(async (req, res) => {
  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "*",
    "access-control-allow-methods": "*",
  };
  if (req.method === "OPTIONS") {
    res.writeHead(204, cors);
    return res.end();
  }
  res.writeHead(200, {
    ...cors,
    "content-type": "text/event-stream",
    "x-vercel-ai-ui-message-stream": "v1",
    "cache-control": "no-cache",
  });
  for (const e of events) {
    res.write(`data: ${JSON.stringify(e)}\n\n`);
    await new Promise((r) => setTimeout(r, 8));
  }
  res.end("data: [DONE]\n\n");
  streamDoneAt = Date.now();
  streamDone();
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;

const launch = { args: ["--no-sandbox", "--disable-gpu"] };
if (process.env.SHOT_CHROME) launch.executablePath = process.env.SHOT_CHROME;
const browser = await chromium.launch(launch);

async function run(n) {
  const context = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
  await installVisualFixtures(context);
  const now = new Date().toISOString();
  const summary = {
    id: SID,
    title: "长会话",
    title_source: "auto",
    space_id: null,
    archived: false,
    created_at: now,
    updated_at: now,
    last_message_at: now,
    compacted_through: null,
    generating: false,
  };
  const model = {
    id: "1",
    label: "m",
    provider: "p",
    context_window: 128000,
    max_output_tokens: 8192,
    is_default: true,
  };
  const options = {
    models: [model],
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
  const messages = history(n);
  streamDoneAt = 0;
  const done = new Promise((r) => (streamDone = r));
  await context.route("**/api/v1/assistant/**", async (route) => {
    const path = new URL(route.request().url()).pathname.replace("/api/v1/assistant", "");
    const method = route.request().method();
    if (path === "/options") return route.fulfill({ json: options });
    if (path === "/sessions" && method === "GET") return route.fulfill({ json: [summary] });
    if (path === `/sessions/${SID}` && method === "GET")
      return route.fulfill({ json: { session: summary, summary: null, messages } });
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
    if (path === "/chat") return route.continue({ url: `http://127.0.0.1:${port}/chat` });
    if (path.startsWith(`/sessions/${SID}/artifacts`)) return route.fulfill({ json: [] });
    return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: path } } });
  });
  await context.addInitScript(() => {
    window.__long = [];
    new PerformanceObserver((l) =>
      l.getEntries().forEach((e) => window.__long.push(e.duration)),
    ).observe({
      entryTypes: ["longtask"],
    });
  });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Performance.enable");
  await page.goto(`${base}/ai?session=${SID}`, { waitUntil: "domcontentloaded", timeout: 180_000 });
  const composer = page.locator('[data-slot="composer-editor"]').first();
  await composer.waitFor({ timeout: 180_000 });
  await page.getByText("第 0 个问题").waitFor({ timeout: 60_000 });
  await page.waitForTimeout(3000);
  const task = async () =>
    (await cdp.send("Performance.getMetrics")).metrics.find((m) => m.name === "TaskDuration").value;
  const before = await task();
  await page.evaluate(() => (window.__long.length = 0));
  await composer.fill("再核对一遍");
  await composer.press("Enter");
  let streamSeenAt = 0;
  const watchStreaming = (async () => {
    const deadline = Date.now() + 180_000;
    while (!streamSeenAt && Date.now() < deadline) {
      if ((await page.locator("body").innerText()).includes(MID)) streamSeenAt = Date.now();
      else await page.waitForTimeout(20);
    }
  })();
  await done;
  await watchStreaming;

  await page.waitForFunction(
    () =>
      new Promise((r) => {
        const t = performance.now();
        requestAnimationFrame(() => r(performance.now() - t < 300));
      }),
    null,
    { timeout: 180_000, polling: 500 },
  );
  await page.waitForTimeout(1000);
  const cpu = Math.round(((await task()) - before) * 1000);
  const long = await page.evaluate(() => window.__long);
  const text = (await page.locator("body").innerText()).replace(/\s+/g, "");
  await context.close();
  return {
    n,
    cpu,
    maxLong: Math.round(Math.max(0, ...long)),
    streaming: Boolean(streamSeenAt && streamDoneAt && streamSeenAt < streamDoneAt),
    streamSeenAt,
    streamDoneAt,
    tail: text.includes(END),
  };
}

const short = await run(4);
const long = await run(Number(process.env.LONG ?? 120));
server.close();
await browser.close();
console.log("短历史", short, "\n长历史", long);
assert.ok(
  short.streaming && long.streaming,
  "流进行中应先显示中间文字，而不是等 SSE 完成后一次性出现",
);
assert.ok(short.tail && long.tail, "流结束后最后一段文字应完整渲染（节流不能吞掉末尾事件）");
assert.ok(long.maxLong < 1200, `长历史下主线程被一个任务占了 ${long.maxLong} ms`);
assert.ok(
  long.cpu < short.cpu * 2.5,
  `CPU 随历史长度涨：4 条 ${short.cpu} ms → 120 条 ${long.cpu} ms（${(long.cpu / short.cpu).toFixed(1)} 倍）`,
);
console.log("✅ assistant-stream-smoke 通过");
