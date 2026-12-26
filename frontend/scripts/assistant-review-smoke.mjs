






import assert from "node:assert/strict";
import { chromium } from "playwright";

import { captureDownloadUploads } from "./download-center-capture.mjs";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const SID = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa";
const HIDDEN = "bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb";
const AMOUNT = "123456789012345678.129";
const now = () => new Date().toISOString();
const QUERY = {
  model_id: "valuation",
  view: "v",
  query: { dimensions: ["v.region"], measures: ["v.amount"], limit: 100 },
};
const RESULT = {
  data: [
    { "v.region": "华东", "v.amount": AMOUNT },
    { "v.region": "华北", "v.amount": "88.5" },
  ],
  annotation: {},
  release_id: "r1",
  snapshot_set_id: "s1",
};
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
const row = (id, role, parts, parent = null) => ({
  id,
  parent_id: parent,
  role,
  parts,
  status: "complete",
  created_at: now(),
  siblings: [id],
});
const MESSAGES = [
  row("m1", "user", [{ type: "text", text: "各区域营收" }]),
  row(
    "m2",
    "assistant",
    [
      {
        type: "tool-cube_query",
        toolCallId: "call_1",
        state: "output-available",
        input: QUERY,
        output: {
          queryId: "call_1",
          columns: ["v.region", "v.amount"],
          rowCount: 2,
          truncated: false,
        },
      },
      {
        type: "tool-make_chart",
        toolCallId: "call_2",
        state: "output-available",
        input: {
          query_id: "call_1",
          chart: {
            type: "column",
            x: "v.region",
            y: [{ member: "v.amount" }],
            title: "各区域金额",
          },
        },
        output: { chart_id: "chart_a", version: 1, query_id: "call_1" },
      },
      {
        type: "tool-write_artifact",
        toolCallId: "call_3",
        state: "output-available",
        input: { kind: "report", title: "区域营收", content: "# 区域营收\n\n华东领先。" },
        output: { artifact_id: "art-1", version: 1, kind: "report", title: "区域营收" },
      },
      { type: "text", text: "华东最高。" },
    ],
    "m1",
  ),
];

Object.assign(MESSAGES[1], {
  llm_model: "快模型",
  llm_model_id: "7",
  usage: { input_tokens: 1200, output_tokens: 80, requests: 2 },
});


const until = async (check, what) => {
  const end = Date.now() + 10_000;
  for (;;) {
    const found = check();
    if (found) return found;
    if (Date.now() > end) throw new Error(`等不到：${what}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
};


const calls = [];
let accessLog = [];
let sidHidden = false;
const logOpen = (action) =>
  accessLog.unshift({
    id: `l${accessLog.length}`,
    admin_id: "visual-review",
    owner_id: "u9",
    session_id: SID,
    action,
    at: now(),
  });
const sessionRow = (id, title, hidden) => ({
  id,
  owner_id: "u9",
  title,
  created_at: now(),
  last_message_at: now(),
  message_count: 2,
  archived: false,
  hidden,
  failed_steps: id === SID ? 2 : 0,
});
const makeContext = async (browser) => {
  const context = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
  await installVisualFixtures(context);
  await context.route("**/api/v1/admin/ai-provider", (route) =>
    route.fulfill({
      json: {
        base_url: "",
        model: "",
        has_key: false,
        max_steps: 6,
        context_window: 128000,
        daily_token_quota: null,
      },
    }),
  );

  await context.route("**/api/v1/license", (route) =>
    route.fulfill({
      json: { edition: "enterprise", state: "valid", features: ["assistant_admin"] },
    }),
  );

  await context.route("**/api/v1/admin/ai-content-guard/events**", (route) =>
    route.fulfill({ json: { items: [], total: 0 } }),
  );
  await context.route("**/api/v1/query", (route) => route.fulfill({ json: RESULT }));
  await context.route("**/api/v1/schema?**", (route) => route.fulfill({ json: META }));
  await context.route("**/api/v1/admin/ai-usage**", (route) => {
    const url = new URL(route.request().url());
    const group = url.searchParams.get("group_by");
    calls.push(["GET usage", group, url.searchParams.get("from"), url.searchParams.get("to")]);
    const rows = {
      user: [
        {
          key: "u9",
          label: "=张三",
          input_tokens: 1200,
          cache_read_tokens: 3,
          cache_write_tokens: 2,
          output_tokens: 130,
          requests: 9,
          estimated_requests: 1,
        },
        {
          key: "u8",
          label: "李四",
          input_tokens: 300,
          cache_read_tokens: 0,
          cache_write_tokens: 0,
          output_tokens: 20,
          requests: 2,
          estimated_requests: 0,
        },
      ],
      day: [
        {
          key: "2026-10-17",
          label: "2026-10-17",
          input_tokens: 1500,
          cache_read_tokens: 3,
          cache_write_tokens: 2,
          output_tokens: 150,
          requests: 11,
          estimated_requests: 1,
        },
      ],
      model: [
        {
          key: "gpt-x",
          label: "gpt-x",
          input_tokens: 1500,
          cache_read_tokens: 3,
          cache_write_tokens: 2,
          output_tokens: 150,
          requests: 11,
          estimated_requests: 1,
        },
      ],
    }[group];
    return route.fulfill({
      json: {
        group_by: group,
        from: "2026-09-19",
        to: "2026-10-18",
        daily_token_quota: 500000,
        rows,
      },
    });
  });
  await context.route("**/api/v1/assistant/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace("/api/v1/assistant", "");
    const method = request.method();
    if (path === "/sessions" && method === "GET") return route.fulfill({ json: [] });
    if (path === "/admin/feedback" && method === "GET") {
      const params = Object.fromEntries(url.searchParams);
      calls.push(["GET feedback", params]);
      const row = (rating, reason, question, comment, message) => ({
        session_id: SID,
        message_id: message,
        user_id: "u9",
        rating,
        reason,
        comment,
        llm_model: "GPT X",
        prompt_version: "builtin-10.t0.u0",
        question,
        created_at: now(),
      });
      const all = [
        row("down", "slow", "各区域营收", "太慢了", "f1111111-1111-1111-1111-111111111111"),
        row("up", null, "本月退款额", "", "f2222222-2222-2222-2222-222222222222"),
      ];
      return route.fulfill({
        json: all.filter(
          (r) =>
            (!params.rating || r.rating === params.rating) &&
            (!params.reason || r.reason === params.reason),
        ),
      });
    }
    if (path === "/admin/sessions" && method === "GET") {
      calls.push(["GET sessions", Object.fromEntries(url.searchParams)]);
      return route.fulfill({
        json: [sessionRow(SID, "各区域营收", sidHidden), sessionRow(HIDDEN, "用户删掉的", true)],
      });
    }
    if (path === `/admin/sessions/${SID}` && method === "GET") {
      calls.push(["GET session", SID]);
      logOpen("view");
      return route.fulfill({
        json: {
          session: {
            id: SID,
            title: "各区域营收",
            title_source: "auto",
            space_id: null,
            archived: false,
            created_at: now(),
            updated_at: now(),
            last_message_at: now(),
          },
          summary: null,
          messages: MESSAGES,
          owner_id: "u9",
          hidden: false,
        },
      });
    }
    if (path === `/admin/sessions/${SID}/artifacts/art-1`) {
      calls.push(["GET artifact", "art-1"]);
      return route.fulfill({
        json: {
          id: "art-1",
          kind: "report",
          title: "区域营收",
          latest_version: 2,
          created_at: now(),
          updated_at: now(),
          versions: [
            {
              version: 1,
              content: "# 区域营收\n\n华东。",
              created_at: now(),
              request: "做份区域报告",
            },
            {
              version: 2,
              content: "# 区域营收\n\n华东领先。",
              created_at: now(),
              request: "说清谁领先",
            },
          ],
        },
      });
    }
    if (path === `/admin/sessions/${SID}/export`) {
      calls.push(["GET export", SID]);
      logOpen("export");
      return route.fulfill({
        headers: { "content-type": "text/markdown; charset=utf-8" },
        body: "# 各区域营收\n\n## 👤 用户\n\n各区域营收\n",
      });
    }
    if (path === "/admin/access-log") return route.fulfill({ json: accessLog });

    if (path.startsWith(`/sessions/${SID}`)) calls.push(["OWNER endpoint", path]);
    return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: path } } });
  });
  return context;
};

const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-gpu"],
  ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
});
const problems = [];
const watch = (page) => {
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && problems.push(`console: ${m.text()}`));
};

const context = await makeContext(browser);
const nextUpload = await captureDownloadUploads(context);
const page = await context.newPage();
watch(page);
await page.goto(`${base}/settings/ai-provider`, {
  waitUntil: "domcontentloaded",
  timeout: 180_000,
});


await page.getByRole("tab", { name: /对话审阅|Conversation review/ }).click({ timeout: 120_000 });
await page.getByText(/每一个会话，都会留下审阅记录|leaves a review record/).waitFor();
const list = page.locator('[data-slot="review-list"]');
await list.getByText("各区域营收").waitFor();
await list.getByText(/用户已删除|Deleted by user/).waitFor();

await list
  .locator('[data-slot="failed-steps"]')
  .getByText(/有 2 步出错|2 failed steps/)
  .waitFor();
assert.equal(await list.locator('[data-slot="failed-steps"]').count(), 1);
if (process.env.SHOT_DIR)
  await page.screenshot({ path: `${process.env.SHOT_DIR}/review-list.png` });

sidHidden = true;
await page.getByRole("tab", { name: /^(用量|Usage)$/ }).click();
await page.getByRole("tab", { name: /对话审阅|Conversation review/ }).click();
await page.waitForFunction(
  () => document.querySelectorAll('[data-slot="review-list"] [data-slot="badge"]').length === 2,
  null,
  { timeout: 10_000 },
);
sidHidden = false;
await page.getByRole("tab", { name: /^(用量|Usage)$/ }).click();
await page.getByRole("tab", { name: /对话审阅|Conversation review/ }).click();

await page.getByRole("textbox", { name: /^(用户|Users?)$/ }).fill("u9");
await page
  .getByRole("textbox", { name: /^(关键词或对话编号|Keyword or conversation ID)$/ })
  .fill("营收");
await page.locator('input[type="date"]').first().fill("2026-10-01");
const filtered = (
  await until(
    () =>
      calls
        .filter((c) => c[0] === "GET sessions")
        .find((c) => c[1].user_id === "u9" && c[1].q && c[1].since),
    "带上全部筛选条件的列表请求",
  )
)[1];
assert.equal(filtered.user_id, "u9");
assert.equal(filtered.q, "营收");
assert.ok(filtered.since, "起始日期进了请求");
assert.equal(
  calls.filter((c) => c[0] === "GET session").length,
  0,
  "列表不会打开会话（打开才记审阅记录）",
);


await list.getByText("各区域营收").click();
await page.getByText("华东最高。", { exact: true }).waitFor({ timeout: 60_000 });
await page.locator('[data-slot="process-fold"]').first().waitFor();

assert.match(
  await page.locator('[data-slot="turn-model"]').first().innerText(),
  /快模型 · (大模型编号 7|Model ID 7) · .*1,200.*80/,
);
if (process.env.SHOT_DIR)
  await page.screenshot({ path: `${process.env.SHOT_DIR}/review-viewer.png` });
await page.locator('[data-slot="assistant-chart"]').first().waitFor({ timeout: 60_000 });
await page
  .locator('[data-slot="inline-chart"][data-state="ready"]')
  .first()
  .waitFor({ timeout: 90_000 });
assert.equal(
  await page.locator('[data-slot="composer-editor"]').count(),
  0,
  "审阅是只读的，没有输入框",
);
assert.equal(
  await page
    .getByRole("button", { name: /重试|Retry|让助手修复|Ask the assistant to fix/ })
    .count(),
  0,
);
assert.equal(calls.filter((c) => c[0] === "GET session").length, 1, "一次打开 = 一次请求");

await page.locator('[data-slot="artifact-card"]').first().click();
await page
  .locator('[data-slot="artifact-pane"]')
  .getByText("华东领先。")
  .waitFor({ timeout: 30_000 });
assert.ok(calls.some((c) => c[0] === "GET artifact"));

const reviewPane = page.locator('[data-slot="artifact-pane"]');
await reviewPane.locator('[data-tool="history"]').click();
const reviewRows = reviewPane.locator('[data-slot="version-history"] [data-slot="version-row"]');
await reviewRows.nth(1).waitFor();
assert.equal(await reviewRows.count(), 2);

assert.match(await reviewRows.nth(0).innerText(), /(Version 2|第 2 版|\b2\b)[\s\S]*说清谁领先/);
assert.equal(await reviewRows.nth(0).locator('[data-action="compare"]').count(), 1);
assert.equal(await reviewRows.nth(0).locator('[data-action="preview"]').count(), 1);
assert.equal(await reviewPane.locator('[data-action="mark"]').count(), 0);
assert.equal(await reviewPane.locator('[data-action="rollback"]').count(), 0);
assert.deepEqual(
  calls.filter((c) => c[0] === "OWNER endpoint"),
  [],
  "审阅不碰所有者的接口",
);


const upload = nextUpload();
await page
  .getByRole("button", { name: /^(导出|Export)$/ })
  .first()
  .click();
assert.equal((await upload).text.startsWith("# 各区域营收"), true);


await page.getByRole("button", { name: /返回列表|Back to list/ }).click();
await page.getByRole("button", { name: /审阅记录|Review log/ }).click();
const logRows = page.locator('[data-slot="access-log"] tbody tr');
await logRows.first().waitFor();
assert.deepEqual(
  await logRows.evaluateAll((rows) => rows.map((r) => r.getAttribute("data-action"))),
  ["export", "view"],
);


await page.getByRole("button", { name: /返回列表|Back to list/ }).click();
await page.locator('[data-view="feedback"]').click();
const feedbackRows = page.locator('[data-slot="feedback-row"]');
await feedbackRows.first().waitFor();
assert.equal(await feedbackRows.count(), 2);
await page.getByText("太慢了").waitFor();
const logBefore = accessLog.length;
await page.getByLabel(/全部原因|All reasons/).selectOption("slow");
await until(
  () => calls.find((c) => c[0] === "GET feedback" && c[1].reason === "slow"),
  "带上原因的反馈列表请求",
);
await page.waitForFunction(
  () => document.querySelectorAll('[data-slot="feedback-row"]').length === 1,
  null,
  { timeout: 10_000 },
);
assert.equal(accessLog.length, logBefore, "看反馈列表不写审阅记录");
await feedbackRows.first().click();
await page.getByText("华东最高。", { exact: true }).waitFor({ timeout: 60_000 });
assert.equal(accessLog.length, logBefore + 1, "点进去打开会话才写审阅记录");
await page.getByRole("button", { name: /返回列表|Back to list/ }).click();


await page.getByRole("tab", { name: /^(用量|Usage)$/ }).click();
const table = page.locator('[data-slot="usage-table"]');
await table.getByText("李四").waitFor();
await page.getByText(/每人每日额度.*500,000|Daily quota per user.*500,000/).waitFor();
await page.getByRole("button", { name: /按日期|By day/ }).click();
await table.locator('[data-key="2026-10-17"]').waitFor();
await page.getByRole("button", { name: /按大模型|By LLM/ }).click();
await table.locator('[data-key="gpt-x"]').waitFor();
await page.getByRole("button", { name: /按用户|By user/ }).click();
await table.getByText("李四").waitFor();

assert.deepEqual(
  [...new Set(calls.filter((c) => c[0] === "GET usage").map((c) => c[1]))].slice(0, 3),
  ["user", "day", "model"],
);
const csv = nextUpload();
await page.getByRole("button", { name: /下载 CSV|Download CSV/ }).click();
const exportedCsv = await csv;
assert.match(exportedCsv.title, /^ai-usage-2026-09-19-2026-10-18\.csv$/);
assert.ok(exportedCsv.text.includes("input_tokens"));
assert.ok(exportedCsv.text.includes("'=张三"), "以 = 开头的用户名在 CSV 里被中和");
await context.close();


{
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
  await installVisualFixtures(ctx);
  await ctx.route("**/api/v1/assistant/**", (route) => route.fulfill({ json: [] }));
  const p = await ctx.newPage();
  watch(p);
  await p.goto(`${base}/ai`, { waitUntil: "domcontentloaded", timeout: 180_000 });
  await p.locator('[data-slot="composer-editor"]').first().waitFor({ timeout: 120_000 });
  assert.equal(await p.locator('[data-slot="privacy-notice"]').count(), 0, "不再有首次告知");
  assert.equal(await p.getByText(/管理员可以审阅|Administrators can review/).count(), 0);
  await ctx.close();
}

await browser.close();
const blocking = problems.filter((p) => !/Failed to load resource|favicon|404/i.test(p));
assert.deepEqual(blocking, [], `页面有报错:\n${blocking.join("\n")}`);
console.log("✅ assistant-review-smoke 通过");
