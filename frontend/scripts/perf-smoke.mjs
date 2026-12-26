










import assert from "node:assert/strict";
import { chromium } from "playwright";

import { createCodeFixture, reportIdOf } from "./code-fixtures.mjs";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const MODEL = {
  id: "valuation",
  name: "估值模型",
  semantic_revision: "rev1",
  views: ["asset_view"],
  release_id: "rel1",
  artifact_id: "art1",
  timezone: "UTC",
  members: [
    {
      name: "asset_view",
      title: "资产估值",
      description: "",
      measures: [
        {
          name: "book_value",
          label: "账面价值",
          type: "number",
          agg_type: "sum",
          format: "currency",
          description: "",
        },
      ],
      dimensions: [
        {
          name: "asset_name",
          label: "资产名称",
          type: "string",
          description: "",
          format: null,
          agg_type: null,
        },
        {
          name: "trade_date",
          label: "交易日期",
          type: "time",
          description: "",
          format: null,
          agg_type: null,
        },
      ],
    },
  ],
};

const code = createCodeFixture({ spaceId: "seed" });
code.resources.set("chart/perf_chart", {
  definition: {
    kind: "chart",
    binding: { kind: "cube", model: MODEL, view_name: "asset_view" },
    config: {
      tableName: "valuation__asset_view",
      metricQuery: {
        exploreName: "valuation__asset_view",
        dimensions: ["asset_view_asset_name"],
        metrics: ["asset_view_book_value"],
        filters: {},
        sorts: [],
        limit: 500,
        tableCalculations: [],
      },
      chartConfig: { type: "table" },
      tableConfig: { columnOrder: [] },
    },
  },
  name: "估值明细",
  version: 1,
});


code.resources.set("chart/perf_range_chart", {
  definition: {
    kind: "chart",
    binding: { kind: "cube", model: MODEL, view_name: "asset_view" },
    config: {
      tableName: "valuation__asset_view",
      metricQuery: {
        exploreName: "valuation__asset_view",
        dimensions: ["asset_view_asset_name", "asset_view_trade_date_month"],
        metrics: ["asset_view_book_value"],
        filters: {},
        sorts: [],
        limit: 500,
        tableCalculations: [],
      },
      chartConfig: { type: "table" },
      tableConfig: { columnOrder: [] },
    },
  },
  name: "估值按月",
  version: 1,
});


code.resources.set("dashboard/perf_board", {
  definition: {
    kind: "dashboard",
    binding: null,
    config: {
      tiles: [
        {
          uuid: "11111111-1111-4111-8111-111111111111",
          type: "saved_chart",
          x: 0,
          y: 0,
          w: 18,
          h: 8,
          properties: { savedChartUuid: reportIdOf("seed", "chart", "perf_chart"), title: "" },
        },
      ],
      filters: { dimensions: [], metrics: [], tableCalculations: [] },
      tabs: [],
    },
  },
  name: "估值看板",
  version: 1,
});


const stages = [
  ["prepare", 4],
  ["network", 120],
  ["platform", 30],
  ["cube", 400],
  ["database", 900],
  ["postprocess", 12],
  ["render", 80],
].map(([layer, ms]) => ({ layer, ms, detail: {} }));
const plan = [
  {
    Plan: {
      "Node Type": "Seq Scan",
      "Relation Name": "assets",
      Alias: "assets",
      "Startup Cost": 0,
      "Total Cost": 35.5,
      "Plan Rows": 2550,
      "Plan Width": 36,
      "Actual Startup Time": 0.01,
      "Actual Total Time": 0.9,
      "Actual Rows": 2550,
      "Actual Loops": 1,
    },
    "Planning Time": 0.1,
    "Execution Time": 1.0,
  },
];
const analysis = (status, id = "a1") => ({
  id,
  status,
  created_at: new Date().toISOString(),
  ...(status === "done"
    ? {
        finished_at: new Date().toISOString(),
        result: {
          stages,
          plan,
          plan_mode: "analyze",
          sql: "SELECT 1",
          findings: [
            {
              rule: "large_seq_scan",
              severity: "medium",
              layer: "database",
              params: { relation: "assets", rows: 2550, share: 0.9 },
              action: "ask_assistant",
              node: 0,
              estimated: false,
            },
          ],
          cube: {},
        },
      }
    : {}),
});


const editor = [
  "reports.edit",
  "reports.view",
  "reports.folders",
  "reports.publish",
  "models.view",
  "models.edit",
  "code.edit",
];
let permissions = editor;
let tenant = "default";
let role = "member";
const posts = [];


const watch = { enabled: false, expires_at: null, enabled_at: null };
let platformEnabled = true;
const platformPuts = [];
const retentionPuts = [];
const watchPuts = [];
const clientTimings = [];
const queryHeaders = [];
const recordUrls = [];

const monitored = () => watch.enabled && platformEnabled;
const until = async (check, what, ms = 30_000) => {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("等不到：" + what);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
};

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1440, height: 950 },
  locale: "zh-CN",
});
await installVisualFixtures(context, { code });

await context.route(/\/api\/v1\/spaces(\?.*)?$/, (route) =>
  route.fulfill({
    json: [
      {
        id: "seed",
        name: "Smoke",
        kind: "personal",
        tenant_id: "smoke",
        owner_id: "visual-review",
        revision: 1,
        archived: false,
        permissions,
      },
    ],
  }),
);

await context.route("**/api/v1/auth/me", (route) =>
  route.fulfill({
    json: {
      actor_id: "visual-review",
      display_name: "设计验收",
      actor_type: "user",
      role,
      tenant_id: tenant,
    },
  }),
);
await context.route("**/api/v1/users/me/preferences", (route) =>
  route.fulfill({ json: { locale: "zh-CN" } }),
);

await context.route("**/api/v1/spaces/seed/files/**", (route) =>
  route.fulfill({ status: 404, json: { detail: "not found" } }),
);
await context.route("**/api/v1/spaces/seed/files/folders**", (route) =>
  route.fulfill({ json: [] }),
);
await context.route("**/api/v1/semantic-models/published", (route) =>
  route.fulfill({ json: [MODEL] }),
);
await context.route("**/api/v1/schema**", (route) =>
  route.fulfill({ json: { ...MODEL, snapshot_set_id: "a".repeat(64) } }),
);
await context.route("**/api/v1/query", (route) => {
  queryHeaders.push(route.request().headers());
  return route.fulfill({
    headers: {
      "Server-Timing": "resolve;dur=12, cube_load;dur=380, total=400;dur=400",
      ...(monitored() ? { "X-Shuzi-Perf-Record": "1", "X-Request-Id": "perf-req-1" } : {}),
    },
    json: {
      data: [
        {
          "asset_view.asset_name": "债券 A",
          "asset_view.trade_date.month": "2026-10-01T00:00:00.000",
          "asset_view.book_value": "123456789.120000",
        },
        {
          "asset_view.asset_name": "债券 B",
          "asset_view.trade_date.month": "2026-10-01T00:00:00.000",
          "asset_view.book_value": "2.500000",
        },
      ],
      annotation: {},
      release_id: "rel1",
      snapshot_set_id: "a".repeat(64),
      next_cursor: null,
    },
  });
});
await context.route("**/api/v1/query/sql", (route) =>
  route.fulfill({ json: { sql: "SELECT 1", params: [] } }),
);

await context.route("**/api/v1/assistant/**", (route) =>
  route.fulfill({
    status: 404,
    json: { error: { code: "NOT_FOUND", message: "no assistant in this smoke" } },
  }),
);

await context.route("**/api/v1/admin/semantic-server/**", (route) => {
  const path = new URL(route.request().url()).pathname;
  if (path.endsWith("/settings"))
    return route.fulfill({ json: { catalog: [], revision: 1, version: "1.7.8", values: {} } });
  if (path.endsWith("/status")) return route.fulfill({ json: { services: [] } });
  return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: path } } });
});
await context.route("**/api/v1/admin/log-retention", (route) => {
  if (route.request().method() === "PUT") retentionPuts.push(route.request().postDataJSON());
  return route.fulfill({
    json: {
      query_log_days: 30,
      cube_log_days: 14,
      perf_record_days: retentionPuts.at(-1)?.perf_record_days ?? 7,
      cleanup_hour: 3,
    },
  });
});
await context.route("**/api/v1/perf/**", (route) => {
  const request = route.request();
  const path = new URL(request.url()).pathname.replace("/api/v1", "");
  if (path === "/perf/analyses" && request.method() === "POST") {
    const body = request.postDataJSON();
    posts.push(body);

    const times = body.request.query.timeDimensions ?? [];
    if (times.length)
      return route.fulfill({
        status: 202,
        json: analysis("queued", times.some((item) => item.dateRange) ? "a3" : "a2"),
      });
    return route.fulfill({ status: 202, json: analysis("queued") });
  }
  if (path === "/perf/analyses/a1") return route.fulfill({ json: analysis("done") });
  if (path === "/perf/analyses/a2" || path === "/perf/analyses/a3") {
    const slow = path.endsWith("a2");
    const done = analysis("done", slow ? "a2" : "a3");
    done.result.stages = stages.map((stage) =>
      stage.layer === "database" ? { ...stage, ms: slow ? 45_000 : 400 } : stage,
    );
    done.result.findings = slow
      ? [
          {
            rule: "unbounded_time_range",
            severity: "high",
            layer: "database",
            params: { dimensions: "asset_view.trade_date", database_ms: 45_000 },
            action: "try_time_range",
            node: null,
            estimated: false,
          },
        ]
      : [];
    return route.fulfill({ json: done });
  }
  const model = () => ({
    model_id: "valuation",
    name: "估值模型",
    enabled: watch.enabled,
    expired: false,
    ...(watch.enabled
      ? { expires_at: watch.expires_at, enabled_at: watch.enabled_at, enabled_by_name: "设计验收" }
      : {}),
  });
  if (path === "/perf/spaces/seed/watches" && request.method() === "GET")
    return route.fulfill({ json: { platform_enabled: platformEnabled, models: [model()] } });
  if (path === "/perf/spaces/seed/watches/valuation" && request.method() === "PUT") {
    const body = request.postDataJSON();
    watchPuts.push(body);
    watch.enabled = body.enabled;
    watch.enabled_at = new Date().toISOString();
    watch.expires_at = new Date(Date.now() + body.hours * 3_600_000).toISOString();
    return route.fulfill({ json: model() });
  }
  if (path === "/perf/client-timing" && request.method() === "POST") {
    clientTimings.push(request.postDataJSON());
    return route.fulfill({ status: 204 });
  }
  if (path === "/perf/settings") {
    if (request.method() === "PUT") {
      const body = request.postDataJSON();
      platformPuts.push(body);
      platformEnabled = body.enabled;
    }
    return route.fulfill({ json: { enabled: platformEnabled } });
  }
  if (path === "/perf/spaces/seed/summary")
    return route.fulfill({
      json: clientTimings.length
        ? [{ model_id: "valuation", count: 4, slow_count: 1, slowest_ms: 12_300 }]
        : [],
    });
  if (path === "/perf/spaces/seed/records") {
    recordUrls.push(request.url());
    return route.fulfill({
      json: {
        items: clientTimings.length
          ? [
              {
                id: 1,
                occurred_at: new Date().toISOString(),
                request_id: "perf-req-1",
                model_id: "valuation",
                source: "chart",
                report_id: reportIdOf("seed", "chart", "perf_chart"),
                actor_id: "visual-review",
                status: "ok",
                row_count: 2,
                total_ms: 612,
              },
            ]
          : [],
        next_before_id: null,
      },
    });
  }
  if (path === "/perf/spaces/seed/records/1")
    return route.fulfill({
      json: {
        id: 1,
        occurred_at: new Date().toISOString(),
        request_id: "perf-req-1",
        model_id: "valuation",
        source: "chart",
        report_id: reportIdOf("seed", "chart", "perf_chart"),
        actor_id: "visual-review",
        status: "ok",
        row_count: 2,
        total_ms: 612,
        request: {
          model_id: "valuation",
          view: "asset_view",
          query: { measures: ["asset_view.book_value"], dimensions: ["asset_view.asset_name"] },
        },
        stages: [
          ["prepare", clientTimings[0]?.timing.prepare_ms ?? null],
          ["network", clientTimings[0]?.timing.network_ms ?? null],
          ["platform", 12],
          ["cube", 380],
          ["database", 300],
          ["postprocess", 0],
          ["render", clientTimings[0]?.timing.render_ms ?? null],
        ].map(([layer, ms]) => ({ layer, ms, detail: {} })),
        cube: { exec_ms: 300 },
      },
    });
  return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: path } } });
});

try {
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));

  await page.addInitScript(() => {
    window.__pev2Ready = 0;
    window.addEventListener("message", (event) => {
      if (event.data?.type === "pev2:ready") window.__pev2Ready += 1;
    });
  });

  const chartUrl = `${base}/reports?file=${reportIdOf("seed", "chart", "perf_chart")}`;
  const actions = page.locator('[data-tour-anchor="chart-actions"]');
  const openMenu = async () => {
    await page.goto(chartUrl, { waitUntil: "domcontentloaded", timeout: 180_000 });
    await actions.first().waitFor({ timeout: 90_000 });

    await page.getByText("¥123,456,789.12").first().waitFor({ timeout: 60_000 });
    await page.waitForTimeout(1500);
    await actions.first().click();
  };


  permissions = editor;
  await openMenu();
  const item = page.locator('[data-slot="perf-menu-item"]');
  await item.waitFor({ timeout: 30_000 });
  await item.click();
  const sheet = page.locator('[role="dialog"]').filter({ hasText: "性能分析" });
  await sheet.waitFor({ timeout: 15_000 });
  const bars = sheet.locator("ul > li").filter({ hasText: /语义层|查询库执行|报表渲染/ });
  await bars.first().waitFor({ timeout: 30_000 });
  const layerRows = await sheet
    .locator("section")
    .filter({ hasText: "各层耗时" })
    .locator("ul > li")
    .count();
  assert.equal(layerRows, 7, "应有七层耗时条，实际 " + layerRows);
  assert.equal(posts.length, 1, "打开面板应提交一单分析：" + posts.length);
  assert.equal(posts[0].source, "chart");
  assert.equal(posts[0].request.model_id, "valuation");
  assert.ok(posts[0].client, "提交里应带浏览器量到的计时");
  console.log("perf: analyze sheet shows seven layer bars; request carries client timing");


  await sheet.getByRole("button", { name: "看执行计划" }).click();
  const frame = sheet.locator('iframe[src="/vendor/pev2/index.html"]');
  await frame.waitFor({ timeout: 15_000 });
  await page.waitForFunction(() => window.__pev2Ready > 0, undefined, { timeout: 30_000 });
  console.log("perf: PEV2 iframe posted pev2:ready");


  const writes = [];
  page.on("request", (req) => {
    if (
      req.method() !== "GET" &&
      /\/api\/v1\/(spaces\/[^/]+\/(code|files)|library)/.test(req.url())
    )
      writes.push(`${req.method()} ${req.url()}`);
  });
  const rangeChart = "chart/perf_range_chart";
  const chartBefore = JSON.stringify(code.resources.get(rangeChart));
  posts.length = 0;
  await page.goto(`${base}/reports?file=${reportIdOf("seed", "chart", "perf_range_chart")}`, {
    waitUntil: "domcontentloaded",
    timeout: 180_000,
  });
  await actions.first().waitFor({ timeout: 90_000 });
  await page.getByText("¥123,456,789.12").first().waitFor({ timeout: 60_000 });
  await page.waitForTimeout(1500);
  await actions.first().click();
  await page.locator('[data-slot="perf-menu-item"]').click();
  const rangeSheet = page.locator('[role="dialog"]').filter({ hasText: "性能分析" });
  const tryButton = rangeSheet.getByRole("button", { name: "试跑对比" });
  await tryButton.waitFor({ timeout: 30_000 });
  assert.equal(posts.length, 1, "先提交的是原查询：" + posts.length);
  assert.ok(
    posts[0].request.query.timeDimensions.every((item) => !item.dateRange),
    "原查询没有日期范围",
  );
  await tryButton.click();
  await rangeSheet.locator("th").filter({ hasText: "改后" }).waitFor({ timeout: 30_000 });
  assert.equal(posts.length, 2, "试跑再提交一单：" + posts.length);
  const tried = posts[1].request.query.timeDimensions;
  assert.ok(
    tried.length === 1 && Array.isArray(tried[0].dateRange) && tried[0].dateRange.length === 2,
    "试跑的请求带两端日期范围：" + JSON.stringify(tried),
  );
  assert.deepEqual(
    { ...posts[1].request.query, timeDimensions: undefined },
    { ...posts[0].request.query, timeDimensions: undefined },
    "试跑只改日期范围，别的不动",
  );
  const compareText = await rangeSheet.innerText();
  assert.match(compareText, /45\.0 s/, "改前的查询库耗时应在对比里");
  assert.match(compareText, /400 ms/, "改后的查询库耗时应在对比里");
  assert.equal(writes.length, 0, "试跑不该写回图表：" + writes.join(", "));
  assert.equal(JSON.stringify(code.resources.get(rangeChart)), chartBefore, "图表定义没变");
  console.log("perf: try-run shows before/after (45.0 s -> 400 ms) and writes nothing back");


  posts.length = 0;
  permissions = editor;
  await page.goto(`${base}/reports?file=${reportIdOf("seed", "dashboard", "perf_board")}`, {
    waitUntil: "domcontentloaded",
    timeout: 180_000,
  });
  await page.getByText("¥123,456,789.12").first().waitFor({ timeout: 90_000 });
  await page.waitForTimeout(1500);
  await page.getByRole("button", { name: "看板操作" }).click();
  await page.locator('[data-slot="perf-menu-item"]').click();
  const gantt = page.locator('[data-slot="perf-gantt"]');
  await gantt.waitFor({ timeout: 15_000 });
  assert.equal(await gantt.locator("li").count(), 1, "甘特里应有一个图块");
  assert.equal(posts.length, 0, "先看甘特，点了图块才提交分析");
  await gantt.locator("li button").first().click();
  const tileSheet = page.locator('[role="dialog"]').filter({ hasText: "性能分析" });
  await tileSheet
    .locator("section")
    .filter({ hasText: "各层耗时" })
    .locator("ul > li")
    .first()
    .waitFor({ timeout: 30_000 });
  assert.equal(posts.length, 1);
  assert.equal(posts[0].source, "dashboard");
  assert.equal(posts[0].report_id, reportIdOf("seed", "dashboard", "perf_board"));
  assert.equal(posts[0].tile_id, reportIdOf("seed", "chart", "perf_chart"));
  console.log("perf: dashboard header opens the gantt, picking a tile analyzes it");



  permissions = editor.filter((action) => action !== "code.edit");
  await page.goto(chartUrl, { waitUntil: "domcontentloaded", timeout: 180_000 });
  await page.getByText("¥123,456,789.12").first().waitFor({ timeout: 60_000 });
  await page.waitForTimeout(1500);
  if (await actions.count()) {
    await actions.first().click();
    await page.locator('[role="menu"]').waitFor({ timeout: 15_000 });
  }
  assert.equal(
    await page.locator('[data-slot="perf-menu-item"]').count(),
    0,
    "没有 code.edit 的成员不该有分析性能",
  );
  console.log("perf: member without code.edit has no analyze entry");


  tenant = "acme";
  permissions = editor;
  await page.goto(chartUrl, { waitUntil: "domcontentloaded", timeout: 180_000 });
  await page.getByText("¥123,456,789.12").first().waitFor({ timeout: 60_000 });
  await page.waitForTimeout(1500);
  await actions.first().click();
  await page.locator('[role="menu"]').waitFor({ timeout: 15_000 });
  assert.equal(
    await page.locator('[data-slot="perf-menu-item"]').count(),
    0,
    "非默认租户不该有分析性能",
  );
  console.log("perf: non-default tenant has no analyze entry even with code.edit");


  tenant = "default";
  permissions = editor;
  const settingsUrl = `${base}/settings?scope=spaces&section=performance&targetSpace=seed`;
  await page.goto(settingsUrl, { waitUntil: "domcontentloaded", timeout: 180_000 });
  const row = page.locator('[data-model-id="valuation"]');
  await row.waitFor({ timeout: 90_000 });
  assert.match(await row.innerText(), /估值模型/);
  assert.match(await row.locator('[data-slot="perf-state"]').innerText(), /未开/);
  assert.equal(
    await page.locator('[data-slot="perf-others-note"]').count(),
    1,
    "编辑者要看到「别人的记录只在汇总里」的说明",
  );
  assert.equal(await page.locator('[data-slot="perf-platform-paused"]').count(), 0);
  await row.getByRole("button", { name: "打开" }).click();
  await until(() => watchPuts.length === 1, "打开监控的 PUT");
  assert.deepEqual(watchPuts[0], { enabled: true, hours: 24 });
  await page.waitForFunction(
    () => /自动关/.test(document.querySelector('[data-slot="perf-state"]')?.textContent ?? ""),
    undefined,
    { timeout: 15_000 },
  );
  console.log("perf: space settings turns monitoring on for one model (PUT enabled, 24 hours)");


  const chartId = reportIdOf("seed", "chart", "perf_chart");
  queryHeaders.length = 0;
  await page.goto(chartUrl, { waitUntil: "domcontentloaded", timeout: 180_000 });
  await page.getByText("¥123,456,789.12").first().waitFor({ timeout: 90_000 });
  await until(() => clientTimings.length >= 1, "POST /perf/client-timing");
  await page.waitForTimeout(1500);
  assert.equal(clientTimings.length, 1, "同一个请求编号只补报一次：" + clientTimings.length);
  assert.equal(clientTimings[0].request_id, "perf-req-1");
  for (const key of ["prepare_ms", "network_ms", "render_ms"])
    assert.ok(Number.isInteger(clientTimings[0].timing[key]), key + " 应是整数毫秒");
  const chartQuery = queryHeaders.find((h) => h["x-shuzi-query-source"] === "chart");
  assert.ok(chartQuery, "图表页的 /query 应带 X-Shuzi-Query-Source: chart");
  assert.equal(chartQuery["x-shuzi-report"], chartId);
  console.log(
    "perf: chart query carried attribution headers; client timing reported once for perf-req-1",
  );


  queryHeaders.length = 0;
  await page.goto(`${base}/reports?file=${reportIdOf("seed", "dashboard", "perf_board")}`, {
    waitUntil: "domcontentloaded",
    timeout: 180_000,
  });
  await page.getByText("¥123,456,789.12").first().waitFor({ timeout: 90_000 });
  const tileQuery = queryHeaders.find((h) => h["x-shuzi-query-source"] === "dashboard");
  assert.ok(tileQuery, "看板图块的 /query 应带 X-Shuzi-Query-Source: dashboard");
  assert.equal(tileQuery["x-shuzi-report"], reportIdOf("seed", "dashboard", "perf_board"));
  assert.equal(tileQuery["x-shuzi-tile"], chartId);


  await page.goto(settingsUrl, { waitUntil: "domcontentloaded", timeout: 180_000 });
  const record = page.locator('[data-record-id="1"]');
  await record.waitFor({ timeout: 90_000 });
  assert.match(await record.innerText(), /图表/);
  assert.match(await record.innerText(), /612 ms/);
  assert.match(
    await page.locator('[data-slot="perf-summary"]').innerText(),
    /估值模型[\s\S]*4[\s\S]*1[\s\S]*12\.3 s/,
  );
  assert.ok(
    recordUrls.some((url) => /limit=50/.test(url) && !/before_id/.test(url)),
    "记录列表第一页：limit=50、没有 before_id",
  );
  posts.length = 0;
  await record.getByRole("button").click();
  const detail = page.locator('[role="dialog"]').filter({ hasText: "取数记录" });
  await detail.waitFor({ timeout: 30_000 });
  await detail
    .locator("ul > li")
    .filter({ hasText: /报表渲染/ })
    .first()
    .waitFor({ timeout: 15_000 });
  assert.equal(await detail.locator("ul > li").count(), 7, "明细里应有七层");
  await detail.getByRole("button", { name: "再分析一次" }).click();
  await until(() => posts.length === 1, "再分析一次提交的分析");
  assert.equal(posts[0].source, "record");
  assert.equal(posts[0].report_id, chartId);
  assert.deepEqual(posts[0].client.request_ids, ["perf-req-1"]);
  assert.equal(posts[0].client.prepare_ms, clientTimings[0].timing.prepare_ms);
  console.log(
    "perf: records list shows the row; detail has seven layers; re-analyze posts source=record",
  );


  platformEnabled = false;
  await page.goto(settingsUrl, { waitUntil: "domcontentloaded", timeout: 180_000 });
  await page.locator('[data-slot="perf-platform-paused"]').waitFor({ timeout: 90_000 });
  assert.match(
    await page.locator('[data-slot="perf-platform-paused"]').innerText(),
    /平台已暂停性能监控，各空间的设置不生效/,
  );
  console.log("perf: platform switch off shows the paused banner");


  platformEnabled = true;
  permissions = editor.filter((action) => action !== "code.edit");
  await page.goto(settingsUrl, { waitUntil: "domcontentloaded", timeout: 180_000 });
  await page.locator('[data-settings-section="members"]').waitFor({ timeout: 90_000 });
  assert.equal(
    await page.locator('[data-settings-section="performance"]').count(),
    0,
    "没有 code.edit 的成员设置里不该有性能监控",
  );
  console.log("perf: member without code.edit has no performance settings entry");
  permissions = editor;


  role = "admin";
  platformEnabled = false;
  await page.goto(`${base}/settings?scope=platform&section=semantic-server`, {
    waitUntil: "domcontentloaded",
    timeout: 180_000,
  });
  await page.getByRole("tab", { name: "性能监控" }).click({ timeout: 90_000 });
  const platformSwitch = page.locator("#perf-platform-switch");
  await platformSwitch.waitFor({ timeout: 30_000 });
  assert.equal(await platformSwitch.getAttribute("aria-checked"), "false", "默认关");
  await platformSwitch.click();
  await until(() => platformPuts.length === 1, "总开关的 PUT");
  assert.deepEqual(platformPuts[0], { enabled: true });
  await page.waitForFunction(
    () => document.querySelector("#perf-platform-switch")?.getAttribute("aria-checked") === "true",
    undefined,
    { timeout: 15_000 },
  );
  await page.getByRole("tab", { name: "日志保留" }).click();
  const days = page.locator("#perf_record_days");
  await days.waitFor({ timeout: 30_000 });
  assert.equal(await days.inputValue(), "7");
  await days.fill("30");
  await page.getByRole("button", { name: "保存" }).click();
  await until(() => retentionPuts.length === 1, "日志保留的 PUT");
  assert.equal(retentionPuts[0].perf_record_days, 30);
  console.log("perf: platform master switch and perf_record_days retention field work");
  role = "member";

  const real = errors.filter((e) => !/forwardRef|hydration/.test(e));
  assert.deepEqual(real, [], "有未处理的异常：\n" + real.join("\n"));

  console.log("✅ perf-smoke 通过");
} finally {

  await browser.close();
}
