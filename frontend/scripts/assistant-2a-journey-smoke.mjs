


















import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { chromium } from "playwright";

import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const origin = new URL(base).origin;
const SID = "11111111-1111-1111-1111-111111111111";
const now = () => new Date().toISOString();
const ANSWER = "华东增加 3.0，华北减少 1.0，华东贡献最大。";
const QUESTION = "和上期比变了多少";
const TOKEN = "TOKEN-SAME-SPACE-0001";

const META = {
  id: "valuation",
  name: "估值模型",
  semantic_revision: "r1",
  views: ["v"],
  release_id: "r1",
  artifact_id: "a1",
  snapshot_set_id: "s1",
  members: [
    {
      name: "v",
      title: "视图",
      description: "",
      measures: [
        {
          name: "amount",
          label: "金额",
          type: "number",
          agg_type: "sum",
          format: "currency",
          description: "",
        },
      ],
      dimensions: [
        {
          name: "region",
          label: "区域",
          type: "string",
          description: "",
          format: null,
          agg_type: null,
        },
      ],
    },
  ],
};

const COMPARE_ARGS = {
  model_id: "valuation",
  view: "v",
  measure: "v.amount",
  dimensions: ["v.region"],
  time_dimension: "v.day",
  current: { start: "2026-10-01", end: "2026-10-31" },
  previous: { start: "2026-09-01", end: "2026-09-30" },
};
const COMPILED = {
  model_id: "valuation",
  view: "v",
  query: {
    measures: ["v.x_cur", "v.x_prev"],
    dimensions: ["v.region"],
    timeDimensions: [{ dimension: "v.day", dateRange: ["2026-09-01", "2026-10-31"] }],
    limit: 100,
  },
  overlay: {
    measures: [
      { name: "x_cur", label: "本期", aggregation: "sum", source: "amount" },
      { name: "x_prev", label: "对比期", aggregation: "sum", source: "amount" },
    ],
  },
  post: {
    calculations: [
      { name: "x_c0", label: "差值", sql: '"v.x_cur" - "v.x_prev"', whole_column: false },
    ],
    order: [["x_c0", "desc"]],
  },
};
const COMPARE_RESULT = {
  data: [
    { "v.region": "华东", "v.x_cur": "13.5", "v.x_prev": "10.5", x_c0: "3.0" },
    { "v.region": "华北", "v.x_cur": "5.5", "v.x_prev": "6.5", x_c0: "-1.0" },
  ],
  annotation: {
    measures: { "v.x_cur": { type: "number" }, "v.x_prev": { type: "number" } },
    dimensions: { "v.region": { title: "区域", type: "string" } },
  },
  release_id: "r1",
  snapshot_set_id: "s1",
};
const CHART = {
  version: 1,
  type: "bar",
  x: "v.region",
  y: [{ member: "x_c0" }],
  title: "各区域增量",
};
const comparePart = {
  type: "tool-cube_compare",
  toolCallId: "call_1",
  state: "output-available",
  input: COMPARE_ARGS,
  output: {
    queryId: "call_1",
    columns: ["v.region", "v.x_cur", "v.x_prev", "x_c0"],
    rowCount: 2,
    truncated: false,
    request: COMPILED,
  },
};
const chartPart = {
  type: "tool-make_chart",
  toolCallId: "call_2",
  state: "output-available",
  input: { query_id: "call_1", chart: CHART },
  output: { chart_id: "chart_a", version: 1, query_id: "call_1" },
};
const sse = (events) =>
  events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("") + "data: [DONE]\n\n";
const STREAM = sse([
  { type: "start" },
  { type: "start-step" },
  { type: "tool-input-start", toolCallId: "call_1", toolName: "cube_compare" },
  {
    type: "tool-input-available",
    toolCallId: "call_1",
    toolName: "cube_compare",
    input: COMPARE_ARGS,
  },
  { type: "tool-output-available", toolCallId: "call_1", output: comparePart.output },
  { type: "finish-step" },
  { type: "start-step" },
  { type: "tool-input-start", toolCallId: "call_2", toolName: "make_chart" },
  {
    type: "tool-input-available",
    toolCallId: "call_2",
    toolName: "make_chart",
    input: chartPart.input,
  },
  { type: "tool-output-available", toolCallId: "call_2", output: chartPart.output },
  { type: "finish-step" },
  { type: "start-step" },
  { type: "text-start", id: "t1" },
  { type: "text-delta", id: "t1", delta: ANSWER },
  { type: "text-end", id: "t1" },
  { type: "finish-step" },
  { type: "finish" },
]);

const until = async (check, what) => {
  const end = Date.now() + 20_000;
  for (;;) {
    const found = check();
    if (found) return found;
    if (Date.now() > end) throw new Error(`等不到：${what}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
};


const world = {
  feedback: [],
  chats: [],
  queries: [],
  creates: [],
  revokes: [],
  revoked: false,
  opens: 0,
  shares: [],
};
const shareRow = () => ({
  id: "share-1",
  kind: "conversation",
  created_at: now(),
  revoked_at: world.revoked ? now() : null,
  artifact_id: null,
  artifact_version: null,
  open_count: world.opens,
  last_opened_at: world.opens ? now() : null,
});
const msg = (id, role, parts, parent = null) => ({
  id,
  parent_id: parent,
  role,
  parts,
  status: "complete",
  created_at: now(),
  siblings: [id],
});

const sharedView = (showText) => ({
  kind: "conversation",

  title: showText ? QUESTION : "",
  author_name: "分析师",
  created_at: now(),
  text_written_at: now(),
  show_text: showText,
  messages: [
    ...(showText ? [msg("m1", "user", [{ type: "text", text: QUESTION }])] : []),
    msg(
      "m2",
      "assistant",
      [comparePart, chartPart, ...(showText ? [{ type: "text", text: ANSWER }] : [])],
      showText ? "m1" : null,
    ),
  ],
});


const wire = async (context, role) => {
  await context.route("**/api/v1/query", (route) => {
    const body = route.request().postDataJSON();
    world.queries.push(body);
    return route.fulfill({ json: COMPARE_RESULT });
  });
  await context.route("**/api/v1/schema?**", (route) => route.fulfill({ json: META }));
  await context.route("**/api/v1/assistant/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace("/api/v1/assistant", "");
    const method = request.method();
    if (path === "/shares/open" && method === "POST") {
      const gone = world.revoked || role === "outsider" || request.postDataJSON().token !== TOKEN;
      if (gone)
        return route.fulfill({
          status: 404,
          json: { error: { code: "NOT_FOUND", message: "分享不存在" } },
        });
      world.opens += 1;
      return route.fulfill({ json: sharedView(role === "same") });
    }
    if (path === "/sessions" && method === "GET") return route.fulfill({ json: [] });
    if (path === "/sessions" && method === "POST")
      return route.fulfill({
        status: 201,
        json: {
          id: SID,
          title: "",
          title_source: "auto",
          space_id: "space-1",
          archived: false,
          created_at: now(),
          updated_at: now(),
          last_message_at: now(),
        },
      });
    if (path === "/chat" && method === "POST") {
      world.chats.push(request.postDataJSON());
      return route.fulfill({
        status: 200,
        headers: { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" },
        body: STREAM,
      });
    }
    const rated = path.match(/^\/sessions\/[^/]+\/messages\/([^/]+)\/feedback$/);
    if (rated && method === "PUT") {
      const body = request.postDataJSON();
      world.feedback.push(body);
      return route.fulfill({ json: { reason: null, comment: "", ...body, updated_at: now() } });
    }
    if (path === `/sessions/${SID}/shares` && method === "GET")
      return route.fulfill({ json: world.shares.length ? [shareRow()] : [] });
    if (path === `/sessions/${SID}/shares` && method === "POST") {
      world.creates.push(request.postDataJSON());
      world.shares = [shareRow()];
      return route.fulfill({
        status: 201,
        json: { id: "share-1", token: TOKEN, created_at: now() },
      });
    }
    if (path === "/shares/share-1" && method === "DELETE") {
      world.revokes.push(path);
      world.revoked = true;
      return route.fulfill({ status: 204, body: "" });
    }
    if (path.endsWith("/context"))
      return route.fulfill({
        json: { used_tokens: 0, window: 128000, compacted: false, summary: null, kept_from: null },
      });
    return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: path } } });
  });
};

const launch = { args: ["--no-sandbox", "--disable-gpu"] };
if (process.env.SHOT_CHROME) launch.executablePath = process.env.SHOT_CHROME;
const browser = await chromium.launch(launch);
const problems = [];
const watch = (page) => {
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  page.on(
    "console",
    (m) =>
      m.type() === "error" &&
      !/status of 404/.test(m.text()) &&
      problems.push(`console: ${m.text()}`),
  );
};
const open = async (role) => {
  const context = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
  await installVisualFixtures(context);
  await wire(context, role);
  const page = await context.newPage();
  watch(page);
  return { context, page };
};


const author = await open("author");
{
  const { page, context } = author;
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin });
  await page.goto(`${base}/ai`, { waitUntil: "domcontentloaded", timeout: 180_000 });
  const composer = page.locator('[data-slot="composer-editor"]').first();
  await composer.waitFor({ timeout: 180_000 });
  await composer.fill(QUESTION);
  await composer.press("Enter");
  await page.getByText(ANSWER, { exact: true }).waitFor({ timeout: 90_000 });

  for (const trigger of await page
    .locator('[data-slot="process-fold"][data-state="closed"] > button')
    .all())
    await trigger.click();
  const table = page.locator('[data-slot="assistant-query-table"]').first();
  await table.getByText("差值").first().waitFor({ timeout: 30_000 });
  const header = await table.innerText();
  assert.ok(header.includes("本期") && header.includes("对比期"), "对比表有本期 / 对比期两列");
  assert.match(header, /13\.5\s+10\.5\s+3(\.0)?\s/);
  await page
    .locator('[data-slot="inline-chart"][data-state="ready"]')
    .first()
    .waitFor({ timeout: 90_000 });
  assert.ok(
    world.queries.some((body) => isDeepStrictEqual(body, COMPILED)),
    "表和图用平台编译出的请求重跑，不是 cube_compare 的调用参数",
  );


  const feedback = page.locator('[data-slot="feedback"]').last();
  await feedback.locator('[data-slot="feedback-down"]').click();
  const panel = page.locator('[data-slot="feedback-panel"]');
  await panel.waitFor();
  await panel.getByText(/数不对|The numbers are wrong/).click();
  await panel.getByRole("textbox").fill("差了一位");
  await panel.getByRole("button", { name: /^(提交|Submit)$/ }).click();
  await until(() => world.feedback.at(-1), "反馈请求");
  assert.deepEqual(world.feedback.at(-1), {
    rating: "down",
    reason: "wrong_number",
    comment: "差了一位",
  });


  await page.locator('[data-slot="conversation-menu"]').click();
  await page.getByRole("menuitem", { name: /^(Share|分享)$/ }).click();
  const dialog = page.locator("[data-share-dialog]");
  await dialog.waitFor();
  await dialog.locator('[data-slot="share-create"]').click();
  await until(() => world.creates[0], "生成分享的请求");
  assert.deepEqual(world.creates[0], { kind: "conversation" });
  const link = dialog.locator('[data-slot="share-link"]');
  await link.waitFor();
  assert.equal(await link.inputValue(), `${origin}/ai/share?token=${TOKEN}`);
}


{
  const { page, context } = await open("same");
  await page.goto(`${base}/ai/share?token=${TOKEN}`, {
    waitUntil: "domcontentloaded",
    timeout: 180_000,
  });
  await page.getByText(ANSWER, { exact: true }).waitFor({ timeout: 120_000 });
  assert.match(
    await page.locator('[data-slot="share-written-at"]').innerText(),
    /正文写于|The text was written on/,
  );
  assert.equal(await page.locator('[data-slot="share-no-text"]').count(), 0);
  await page
    .locator('[data-slot="inline-chart"][data-state="ready"]')
    .first()
    .waitFor({ timeout: 90_000 });
  await context.close();
}


{
  const { page, context } = await open("narrow");
  await page.goto(`${base}/ai/share?token=${TOKEN}`, {
    waitUntil: "domcontentloaded",
    timeout: 180_000,
  });
  await page.locator('[data-slot="share-no-text"]').waitFor({ timeout: 120_000 });
  await page
    .locator('[data-slot="inline-chart"][data-state="ready"]')
    .first()
    .waitFor({ timeout: 90_000 });

  for (const trigger of await page
    .locator('[data-slot="process-fold"][data-state="closed"] > button')
    .all())
    await trigger.click();
  const tableText = await page.locator('[data-slot="assistant-query-table"]').first().innerText();
  assert.match(tableText, /华东/);
  const pageText = await page.locator("body").innerText();
  assert.ok(!pageText.includes(ANSWER) && !pageText.includes(QUESTION), "没有正文就是没有");
  assert.equal(await page.locator('[data-slot="share-written-at"]').count(), 0);
  await context.close();
}


{
  const { page, context } = await open("outsider");
  await page.goto(`${base}/ai/share?token=${TOKEN}`, {
    waitUntil: "domcontentloaded",
    timeout: 180_000,
  });
  await page.locator('[data-slot="share-gone"]').waitFor({ timeout: 120_000 });
  assert.ok(!(await page.locator("body").innerText()).includes(ANSWER));
  await context.close();
}


{
  const { page } = author;
  const dialog = page.locator("[data-share-dialog]");
  await dialog
    .getByText(/被打开 2 次|Opened 2 times/)
    .waitFor({ timeout: 20_000 })
    .catch(async () => {

      await page.keyboard.press("Escape");
      await page.locator('[data-slot="conversation-menu"]').click();
      await page.getByRole("menuitem", { name: /^(Share|分享)$/ }).click();
      await page
        .locator("[data-share-dialog]")
        .getByText(/被打开 2 次|Opened 2 times/)
        .waitFor({ timeout: 20_000 });
    });
  const row = page.locator('[data-share="share-1"]');
  await row.getByRole("button").click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: /撤销|Revoke/ })
    .click();
  await until(() => world.revokes[0], "撤销请求");
  await row.and(page.locator('[data-revoked="true"]')).waitFor({ timeout: 15_000 });
}
{
  const { page, context } = await open("same");
  await page.goto(`${base}/ai/share?token=${TOKEN}`, {
    waitUntil: "domcontentloaded",
    timeout: 180_000,
  });
  await page.locator('[data-slot="share-gone"]').waitFor({ timeout: 120_000 });
  await context.close();
}

await browser.close();
assert.deepEqual(problems, [], `页面上有错误：\n${problems.join("\n")}`);
console.log("assistant-2a-journey-smoke 通过");
