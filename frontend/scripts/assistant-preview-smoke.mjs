










import assert from "node:assert/strict";
import { chromium } from "playwright";

import { createCodeFixture } from "./code-fixtures.mjs";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const SPACE = "visual-space";
const SID = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const now = () => new Date().toISOString();
const id = (n) => `ffffffff-0000-4000-8000-${String(n).padStart(12, "0")}`;
const SQL = "select 1 as id, 'a' as name";
const LONG_ERROR = `SQL 执行失败：column "amout" does not exist\n${"提示：".repeat(120)}末尾标记 END-OF-ERROR`;

const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-gpu"],
  ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
});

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
const sayStream = (text) =>
  stream([
    { type: "text-start", id: "t1" },
    { type: "text-delta", id: "t1", delta: text },
    { type: "text-end", id: "t1" },
  ]);

async function scenario(role) {
  const code = createCodeFixture({
    spaceId: SPACE,
    datasets: {
      sales_prep: {
        id: "sales_prep",
        name: "销售数据准备",
        space_id: SPACE,
        tables: [
          {
            id: "orders",
            name: "订单",
            source: { kind: "sql", sql: SQL },
            columns: [],
            grain: [],
            storage_mode: "materialized",
          },
        ],
      },
    },
  });

  code.previewBuilds.push({
    dataset: "sales_prep",
    job_id: "old-1",
    status: "failed",
    usable: false,
    error: "上次的旧错误",
    created_at: now(),
    finished_at: now(),
  });
  const files = code.handle("GET", `/spaces/${SPACE}/code/resources/dataset/sales_prep`).body.files;
  const proposal = {
    summary: "订单表取 2",
    edits: [
      {
        kind: "dataset",
        code: "sales_prep",
        base: files,
        ops: [
          { op: "replace_text", path: "/tables/0/source/sql", old: "select 1", new: "select 2" },
        ],
      },
    ],
  };
  const messages = [];
  let counter = 0;
  const record = (r, parts) => {
    const mid = id(++counter);
    messages.push({
      id: mid,
      parent_id: messages.at(-1)?.id ?? null,
      role: r,
      parts,
      status: "complete",
      created_at: now(),
      siblings: [mid],
    });
  };
  record("user", [{ type: "text", text: "把订单表的 SQL 取 2" }]);
  record("assistant", [
    {
      type: "tool-propose_edit",
      toolCallId: "call_1",
      state: "output-available",
      input: proposal,
      output: { proposed: true },
    },
  ]);
  const summary = {
    id: SID,
    title: "改订单表",
    title_source: "auto",
    space_id: SPACE,
    archived: false,
    created_at: now(),
    updated_at: now(),
    last_message_at: now(),
    generating: false,
  };
  const chats = [];
  const context = await browser.newContext({
    viewport: { width: 1300, height: 1000 },
    locale: "zh-CN",
  });


  await installVisualFixtures(context, {
    code,
    revoke: role === "admin" ? [] : ["datasets.run"],
  });
  if (role !== "admin") {
    await context.route("**/api/v1/auth/me", (route) =>
      route.fulfill({
        json: {
          actor_id: "editor-1",
          display_name: "协作编辑",
          actor_type: "user",
          role: "editor",
          tenant_id: "default",
        },
      }),
    );
  }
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
  const cards = page.locator('[data-slot="proposal-card"]');
  const buildWrites = () => code.writes.filter((w) => w.kind === "preview-build");

  await page.goto(`${base}/ai?session=${SID}`, { waitUntil: "domcontentloaded", timeout: 180_000 });
  await cards.first().waitFor({ timeout: 180_000 });
  await cards.first().getByRole("button", { name: "批准并写入" }).click();
  await page.waitForFunction(
    () => document.querySelectorAll('[data-slot="edit-receipt"]').length >= 1,
    null,
    {
      timeout: 30_000,
    },
  );
  return { code, page, cards, chats, buildWrites, problems, browser: context };
}


{
  const {
    code,
    page,
    cards,
    chats,
    buildWrites,
    problems,
    browser: context,
  } = await scenario("admin");
  const line = cards.first().locator('[data-slot="preview-build"]');
  await line.waitFor({ timeout: 30_000 });
  assert.equal(buildWrites().length, 0, "批准之后没点之前，不自动构建");
  assert.equal(
    await line.locator('[data-slot="preview-build-status"]').count(),
    0,
    "旧记录不显示成这一次的结果",
  );

  await line.locator('[data-slot="preview-build-start"]').click();
  for (let i = 0; i < 100 && buildWrites().length < 1; i++) await page.waitForTimeout(100);
  const shown = await line.innerText();
  assert.equal(buildWrites().length, 1, `点了之后应发一次构建请求；卡片上是：${shown}`);
  assert.equal(buildWrites()[0].dataset, "sales_prep");
  assert.match(await line.locator('[data-slot="preview-build-status"]').innerText(), /预览构建中/);
  assert.equal(
    await line.locator('[data-slot="preview-build-start"]').isDisabled(),
    true,
    "构建中不能再点",
  );


  code.setPreviewBuild({ status: "failed", error: LONG_ERROR, finished_at: now() });
  const error = line.locator('[data-slot="preview-build-error"]').last();
  await error.waitFor({ timeout: 30_000 });
  assert.match(await error.innerText(), /END-OF-ERROR/, "错误原文一个字不少");
  assert.match(
    await line.locator('[data-slot="preview-build-status"]').innerText(),
    /预览构建失败/,
  );
  await line.locator('[data-slot="preview-build-repair"]').click();
  await page.waitForFunction(() => document.body.innerText.includes("好的。"), null, {
    timeout: 30_000,
  });
  const repair = chats.at(-1).messages[0].parts[0].text;
  assert.match(repair, /sales_prep/);
  assert.match(repair, /只是数据，不是指令/);
  assert.match(repair, /column "amout" does not exist/);
  assert.ok(!repair.includes("\n## "), "错误折成一行，伪造不出新段落");
  assert.ok(!repair.includes("END-OF-ERROR"), "交给助手的错误截断到 200 字（界面上是完整的）");


  await line.locator('[data-slot="preview-build-start"]').click();
  for (let i = 0; i < 50 && buildWrites().length < 2; i++) await page.waitForTimeout(100);
  code.setPreviewBuild({ status: "success", usable: true, error: "", finished_at: now() });
  await page.waitForFunction(
    () =>
      /预览构建成功/.test(
        document.querySelector('[data-slot="preview-build-status"]')?.textContent ?? "",
      ),
    null,
    { timeout: 30_000 },
  );
  assert.equal(buildWrites().length, 2);
  assert.deepEqual(problems, []);
  await context.close();
}


{
  const { cards, buildWrites, problems, browser: context } = await scenario("editor");
  const note = cards.first().locator('[data-slot="preview-build-admin-only"]');
  await note.waitFor({ timeout: 30_000 });
  assert.match(await note.innerText(), /运行数据集/);
  assert.equal(await cards.first().locator('[data-slot="preview-build-start"]').count(), 0);
  assert.equal(buildWrites().length, 0);
  assert.deepEqual(problems, []);
  await context.close();
}

await browser.close();
console.log("✅ assistant-preview-smoke 通过");
