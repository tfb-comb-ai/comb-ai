







import assert from "node:assert/strict";
import { chromium } from "playwright";

import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const SID = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa";
const AID = "55555555-5555-5555-5555-555555555555";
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
  annotation: {
    measures: { "v.amount": { title: "金额", type: "number" } },
    dimensions: { "v.region": { title: "区域", type: "string" } },
  },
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
const BODY = "华东最高。";
const msg = (id, role, parts, parent = null) => ({
  id,
  parent_id: parent,
  role,
  parts,
  status: "complete",
  created_at: now(),
  siblings: [id],
});
const queryPart = {
  type: "tool-cube_query",
  toolCallId: "call_1",
  state: "output-available",
  input: QUERY,
  output: { queryId: "call_1", columns: ["v.region", "v.amount"], rowCount: 2, truncated: false },
};
const chartPart = {
  type: "tool-make_chart",
  toolCallId: "call_2",
  state: "output-available",
  input: {
    query_id: "call_1",
    chart: { type: "column", x: "v.region", y: [{ member: "v.amount" }], title: "各区域金额" },
  },
  output: { chart_id: "chart_a", version: 1, query_id: "call_1" },
};
const REPORT = "# 区域营收\n\n先看总体。\n\n结论：华东最高。\n";
const SHARED_REPORT =
  "```chart\n" +
  JSON.stringify({ query_id: "call_1", chart: chartPart.input.chart }) +
  '\n```\n\n```table\n{"query_id":"call_1","limit":20}\n```\n';
const reportPart = {
  type: "tool-write_artifact",
  toolCallId: "call_9",
  state: "output-available",
  input: { kind: "report", title: "区域营收" },
  output: { artifact_id: AID, version: 1, kind: "report", title: "区域营收" },
};
const shareView = (showText) => ({
  kind: "conversation",
  title: "各区域营收",
  author_name: "张三",
  created_at: now(),
  text_written_at: now(),
  show_text: showText,
  messages: [
    msg("m1", "user", showText ? [{ type: "text", text: "各区域营收" }] : []),
    msg(
      "m2",
      "assistant",
      [queryPart, chartPart, ...(showText ? [{ type: "text", text: BODY }] : [])],
      "m1",
    ),
  ].filter((m) => m.parts.length),
});


const until = async (check, what) => {
  const end = Date.now() + 15_000;
  for (;;) {
    const found = check();
    if (found) return found;
    if (Date.now() > end) throw new Error(`等不到：${what}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
};


const calls = [];
let modelGone = false;
let shares = [
  {
    id: "share-old",
    kind: "conversation",
    created_at: now(),
    revoked_at: null,
    artifact_id: null,
    artifact_version: null,
    open_count: 3,
    last_opened_at: now(),
  },
];
const summary = {
  id: SID,
  title: "各区域营收",
  title_source: "auto",
  space_id: "space-1",
  archived: false,
  created_at: now(),
  updated_at: now(),
  last_message_at: now(),
};
const sessionMessages = [
  msg("u1", "user", [{ type: "text", text: "写份区域营收报告" }]),
  msg(
    "a1",
    "assistant",
    [
      queryPart,
      {
        type: "tool-write_artifact",
        toolCallId: "call_3",
        state: "output-available",
        input: { kind: "report", title: "区域营收", content: REPORT },
        output: { artifact_id: AID, version: 2, kind: "report", title: "区域营收" },
      },
      { type: "text", text: "报告写好了。" },
    ],
    "u1",
  ),
];
const ARTIFACT = {
  id: AID,
  kind: "report",
  title: "区域营收",
  latest_version: 2,
  created_at: now(),
  updated_at: now(),
  versions: [
    { version: 1, content: REPORT, created_at: now() },
    { version: 2, content: REPORT, created_at: now() },
  ],
};

const wire = async (context) => {
  await context.route("**/api/v1/query", (route) =>
    modelGone
      ? route.fulfill({
          status: 422,
          json: {
            error: {
              code: "INVALID_QUERY",
              message: "该语义模型尚未发布或不可访问",
              params: { reason: "source_unavailable" },
            },
          },
        })
      : route.fulfill({ json: RESULT }),
  );
  await context.route("**/api/v1/schema?**", (route) => route.fulfill({ json: META }));
  await context.route("**/api/v1/assistant/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace("/api/v1/assistant", "");
    const method = request.method();
    if (path === "/shares/open" && method === "POST") {
      const body = request.postDataJSON();
      calls.push(["open", body.token, request.url()]);
      if (body.token === "t1") return route.fulfill({ json: shareView(true) });
      if (body.token === "t2") return route.fulfill({ json: shareView(false) });
      if (body.token === "t3") {
        const view = shareView(true);
        view.messages.at(-1).parts.push(reportPart);
        return route.fulfill({ json: view });
      }
      return route.fulfill({
        status: 404,
        json: { error: { code: "NOT_FOUND", message: "分享不存在" } },
      });
    }
    if (path === "/shares/artifact" && method === "POST") {
      calls.push(["artifact", request.postDataJSON()]);
      if (request.postDataJSON().token === "t3")
        return route.fulfill({
          json: {
            id: AID,
            kind: "report",
            title: "区域营收",
            version: 1,
            content: SHARED_REPORT,
            text_removed: false,
          },
        });
      return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: "x" } } });
    }
    if (path === "/sessions" && method === "GET") return route.fulfill({ json: [summary] });
    if (path === `/sessions/${SID}` && method === "GET")
      return route.fulfill({
        json: { session: summary, summary: null, messages: sessionMessages },
      });
    if (path === `/sessions/${SID}/artifacts`) return route.fulfill({ json: [ARTIFACT] });
    if (path === `/sessions/${SID}/artifacts/${AID}`) return route.fulfill({ json: ARTIFACT });
    if (path === `/sessions/${SID}/shares` && method === "GET")
      return route.fulfill({ json: shares });
    if (path === `/sessions/${SID}/shares` && method === "POST") {
      const body = request.postDataJSON();
      calls.push(["create", body]);
      const made = {
        id: `share-${shares.length + 1}`,
        kind: body.kind,
        created_at: now(),
        revoked_at: null,
        artifact_id: body.artifact_id ?? null,
        artifact_version: body.artifact_version ?? null,
        open_count: 0,
        last_opened_at: null,
      };
      shares = [made, ...shares];
      return route.fulfill({
        status: 201,
        json: { id: made.id, token: `NEWTOKEN${shares.length}`, created_at: made.created_at },
      });
    }
    if (path.startsWith("/shares/") && method === "DELETE") {
      const id = path.split("/").pop();
      calls.push(["revoke", id]);
      shares = shares.map((s) => (s.id === id ? { ...s, revoked_at: now() } : s));
      return route.fulfill({ status: 204, body: "" });
    }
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

      !/status of (404|401|422)/.test(m.text()) &&
      problems.push(`console: ${m.text()}`),
  );
};


{
  const context = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
  await installVisualFixtures(context);
  await wire(context);
  const page = await context.newPage();
  watch(page);

  await page.goto(`${base}/ai/share?token=t1`, { waitUntil: "domcontentloaded", timeout: 180_000 });
  await page.getByText(BODY, { exact: true }).waitFor({ timeout: 120_000 });
  await page
    .locator('[data-slot="share-banner"]')
    .getByText(/分析报告（非正式）|Analysis report \(informal\)/)
    .waitFor();
  await page.getByText(/张三/).first().waitFor();
  await page.locator('[data-slot="share-written-at"]').waitFor();
  assert.match(
    await page.locator('[data-slot="share-written-at"]').innerText(),
    /正文写于|The text was written on/,
  );
  assert.equal(await page.locator('[data-slot="share-no-text"]').count(), 0);
  await page
    .locator('[data-slot="inline-chart"][data-state="ready"]')
    .first()
    .waitFor({ timeout: 90_000 });
  const opens = calls.filter((c) => c[0] === "open" && c[1] === "t1");
  assert.equal(opens.length, 1, "一次打开 = 一次请求（不自动重取，服务端每次都计数）");
  assert.ok(!opens[0][2].includes("t1"), "令牌在请求体里，不在 URL 里");

  await page.goto(`${base}/ai/share?token=t2`, { waitUntil: "domcontentloaded" });
  await page.locator('[data-slot="share-no-text"]').waitFor({ timeout: 60_000 });
  assert.match(
    await page.locator('[data-slot="share-no-text"]').innerText(),
    /正文按作者的数据范围写成|written for the author's data scope/,
  );
  await page
    .locator('[data-slot="inline-chart"][data-state="ready"]')
    .first()
    .waitFor({ timeout: 90_000 });
  assert.equal(await page.getByText(BODY, { exact: true }).count(), 0, "没有正文就是没有");
  assert.equal(await page.locator('[data-slot="share-written-at"]').count(), 0);


  modelGone = true;
  await page.goto(`${base}/ai/share?token=t3`, { waitUntil: "domcontentloaded" });
  await page
    .locator('[data-slot="assistant-chart"] [data-slot="model-gone"]')
    .waitFor({ timeout: 90_000 });
  await page.locator('[data-slot="artifact-card"]').first().click();
  await page
    .locator('[data-slot="report-view"] [data-slot="model-gone"]')
    .nth(1)
    .waitFor({ timeout: 90_000 });
  assert.equal(await page.locator('[data-action="redo-model"]').count(), 0, "分享页不给重做");
  modelGone = false;

  await page.goto(`${base}/ai/share?token=gone`, { waitUntil: "domcontentloaded" });
  await page.locator('[data-slot="share-gone"]').waitFor({ timeout: 60_000 });
  await page.goto(`${base}/ai/share`, { waitUntil: "domcontentloaded" });
  await page
    .locator('[data-slot="alert"]')
    .getByText(/分享不存在|doesn't exist/)
    .waitFor({ timeout: 60_000 });
  await context.close();
}


{
  const context = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
  await installVisualFixtures(context);
  await wire(context);
  let signedIn = false;

  await context.route("**/api/v1/auth/me", (route, request) =>
    signedIn
      ? route.fallback()
      : route.fulfill({ status: 401, json: { error: { code: "UNAUTHENTICATED", message: "x" } } }),
  );
  await context.route("**/api/v1/auth/providers", (route) => route.fulfill({ json: [] }));
  await context.route("**/api/v1/auth/password", (route) => {
    signedIn = true;
    return route.fulfill({
      json: { access_token: "fixture-access", refresh_token: "fixture-refresh" },
    });
  });
  const page = await context.newPage();
  watch(page);
  await page.goto(`${base}/ai/share?token=t1`, { waitUntil: "domcontentloaded", timeout: 180_000 });
  await page.waitForURL(/\/login\?next=/, { timeout: 60_000 });
  assert.equal(
    new URL(page.url()).searchParams.get("next"),
    "/ai/share?token=t1",
    "登录页带着要回来的地址",
  );
  await page.locator('input[autocomplete="username"]').fill("someone");
  await page.locator('input[autocomplete="current-password"]').fill("a-password");
  await page.locator('form button[type="submit"]').click();
  await page.waitForURL(/\/ai\/share\?token=t1$/, { timeout: 60_000 });
  await page.getByText(BODY, { exact: true }).waitFor({ timeout: 120_000 });
  await context.close();
}


{
  const context = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
  await installVisualFixtures(context);
  await wire(context);
  await context.route("**/api/v1/auth/providers", (route) => route.fulfill({ json: [] }));
  await context.route("**/api/v1/auth/password", (route) =>
    route.fulfill({ json: { access_token: "fixture-access", refresh_token: "fixture-refresh" } }),
  );
  const page = await context.newPage();
  watch(page);
  await page.goto(`${base}/login?next=${encodeURIComponent("https://evil.example/")}`, {
    waitUntil: "domcontentloaded",
    timeout: 180_000,
  });
  await page.locator('input[autocomplete="username"]').fill("someone");
  await page.locator('input[autocomplete="current-password"]').fill("a-password");
  await page.locator('form button[type="submit"]').click();
  await page.waitForURL((url) => url.origin === new URL(base).origin && url.pathname !== "/login", {
    timeout: 60_000,
  });
  assert.equal(new URL(page.url()).origin, new URL(base).origin);
  await context.close();
}


{
  const context = await browser.newContext({ viewport: { width: 1500, height: 1000 } });
  await installVisualFixtures(context);
  await wire(context);
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
  const page = await context.newPage();
  watch(page);
  await page.goto(`${base}/ai?session=${SID}`, { waitUntil: "domcontentloaded", timeout: 180_000 });
  await page.getByText("报告写好了。", { exact: true }).waitFor({ timeout: 120_000 });

  await page.locator('[data-slot="conversation-menu"]').click();
  await page.getByRole("menuitem", { name: /^(Share|分享)$/ }).click();
  const dialog = page.locator("[data-share-dialog]");
  await dialog.waitFor();
  await dialog.getByText(/被打开 3 次|Opened 3 times/).waitFor();
  await dialog.locator('[data-slot="share-create"]').click();
  const created = await until(() => calls.find((c) => c[0] === "create"), "生成分享的请求");
  assert.deepEqual(created[1], { kind: "conversation", hide_author: false });
  const link = dialog.locator('[data-slot="share-link"]');
  await link.waitFor();
  assert.equal(await link.inputValue(), `${new URL(base).origin}/ai/share?token=NEWTOKEN2`);
  await dialog.getByText(/只显示这一次|shown only once/).waitFor();

  await dialog.locator('[data-share="share-old"]').getByRole("button").click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: /撤销|Revoke/ })
    .click();
  await until(() => calls.find((c) => c[0] === "revoke" && c[1] === "share-old"), "撤销请求");
  await dialog
    .locator('[data-share="share-old"][data-revoked="true"]')
    .waitFor({ timeout: 15_000 });
  await page.keyboard.press("Escape");


  await page.locator('[data-slot="artifact-card"]').first().click();
  const pane = page.locator('[data-slot="artifact-pane"]');
  await pane.waitFor({ timeout: 30_000 });
  await pane.locator('[data-slot="share-version"]').click();
  await page.locator("[data-share-dialog]").locator('[data-slot="share-create"]').click();
  const artifactCall = await until(
    () => calls.filter((c) => c[0] === "create").find((c) => c[1].kind === "artifact"),
    "分享这一版的请求",
  );
  assert.deepEqual(artifactCall[1], {
    kind: "artifact",
    artifact_id: AID,
    artifact_version: 2,
    hide_author: false,
  });
  await context.close();
}

await browser.close();
assert.deepEqual(problems, [], `页面上有错误：\n${problems.join("\n")}`);
console.log("assistant-share-smoke 通过");
