













import assert from "node:assert/strict";
import { chromium } from "playwright";

import { installModelFixtures } from "./semantic-model-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-gpu"],
  ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
});

const SQL = 'SELECT count(*) FROM "orders" WHERE "channel" = \'online\' /* 假 Cube */';


async function tableTrial() {
  const context = await browser.newContext({
    locale: "zh-CN",
    viewport: { width: 1440, height: 900 },
  });
  await installModelFixtures(context, "table_trial_smoke", {
    mutate: (draft) => {
      draft.native.views = [
        { name: "sales", cubes: [{ join_path: "orders", includes: ["channel", "count"] }] },
      ];
    },
  });
  const compiles = [];
  await context.route("**/preview/models/**", (route) => {
    const trial = new URL(route.request().url()).searchParams.get("trial");
    compiles.push(trial);
    return route.fulfill({
      json: {
        artifact_id: (trial ? "d" : "e").repeat(64),
        model: "table_trial_smoke",
        views: trial ? ["sales", `trial__${trial}`] : ["sales"],
        members: [],
        timezone: "Asia/Shanghai",
        snapshot_set_id: "b".repeat(64),
      },
    });
  });
  const queries = [];
  await context.route("**/preview/query", (route) => {
    const body = route.request().postDataJSON();
    queries.push(body);
    const v = body.view;
    const row = (channel, count, online) => ({
      ...(body.query.dimensions?.length ? { [`${v}.channel`]: channel } : {}),
      [`${v}.count`]: count,
      [`${v}.online_orders`]: online,
    });
    return route.fulfill({
      json: {
        data: body.query.dimensions?.length
          ? [row("online", "1200", "1200"), row("store", "34", "0")]
          : [row("", "1234", "1200")],
        annotation: {},
        release_id: "",
        snapshot_set_id: "b".repeat(64),
      },
    });
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(base + "/models/edit?id=table_trial_smoke", { waitUntil: "networkidle" });

  await page
    .locator('section[aria-label="模型中的表"]')
    .getByRole("button", { name: /^订单/ })
    .click({ timeout: 60_000 });
  const trial = page.locator('[data-slot="table-trial"]');
  await trial.locator('[data-trial-measure="count"]').getByText("1,234").waitFor();
  assert.deepEqual(compiles, ["orders"], "编译时带 ?trial=表名");
  assert.equal(queries[0].view, "trial__orders");
  assert.deepEqual(queries[0].query.dimensions, []);
  assert.deepEqual(queries[0].query.measures.sort(), [
    "trial__orders.count",
    "trial__orders.online_orders",
    "trial__orders.rows_online",
  ]);
  await trial.locator('[data-trial-measure="rows_online"]').getByText("不公开").waitFor();

  await trial.getByRole("combobox").click();
  await page.getByRole("option", { name: "按 channel 分组" }).click();
  const rows = trial.locator('[data-slot="trial-rows"]');
  await rows.getByText("store").waitFor();
  assert.deepEqual(queries.at(-1).query.dimensions, ["trial__orders.channel"]);

  const before = compiles.length;
  await page.locator('[data-slot="table-page"]').getByRole("tab", { name: /度量/ }).click();
  await page.locator('[data-slot="table-page"] tr[data-member="count"]').click();
  await page.getByLabel("count 显示名").fill("订单数");
  await trial.getByText("定义改过了，刷新后才是新的结果").waitFor();
  assert.equal(compiles.length, before, "改定义不自动重新编译");
  await trial.getByRole("button", { name: "刷新" }).click();
  await rows.getByRole("columnheader", { name: "订单数" }).waitFor();
  assert.equal(compiles.length, before + 1);

  await page
    .locator('section[aria-label="视图"]')
    .getByRole("button", { name: /sales/ })
    .first()
    .click();
  const viewTrial = page.locator('[data-workspace-panel="canvas"] [data-slot="table-trial"]');
  await viewTrial.locator('[data-trial-measure="count"]').getByText("1,234").waitFor();
  assert.equal(compiles.at(-1), null, "视图预览不带 trial");
  assert.equal(queries.at(-1).view, "sales");
  await page.locator('[data-workspace-panel="canvas"] [data-slot="view-columns"]').waitFor();
  assert.deepEqual(errors, [], `页面报错：${errors.join("\n")}`);
  await context.close();
}

async function trialQuery(sqlFails) {
  const context = await browser.newContext({
    locale: "zh-CN",
    viewport: { width: 1440, height: 900 },
  });
  await installModelFixtures(context, "trial_smoke", {
    mutate: (draft) => {
      draft.native.views = [
        {
          name: "sales",
          cubes: [{ join_path: "orders", includes: ["channel", "online_orders"] }],
        },
      ];
    },
  });
  const sqlCalls = [];
  let compiles = 0;

  let aiChanged = false;
  await context.route("**/preview/models/**", (route) => {
    compiles += 1;
    return route.fulfill({
      json: {
        artifact_id: (aiChanged ? "c" : "a").repeat(64),
        model: "trial_smoke",
        views: ["sales"],
        members: [
          {
            name: "sales",
            measures: [
              { name: "online_orders", label: "线上订单数", type: "number" },
              ...(aiChanged ? [{ name: "store_orders", label: "门店订单数", type: "number" }] : []),
            ],
            dimensions: [{ name: "channel", label: "渠道", type: "string" }],
          },
        ],
        timezone: "Asia/Shanghai",
        snapshot_set_id: "b".repeat(64),
      },
    });
  });
  const queryCalls = [];
  await context.route("**/preview/query", (route) => {
    const body = route.request().postDataJSON();
    queryCalls.push(body);
    const rows = body.query.dimensions?.length
      ? [
          { "sales.channel": "online", "sales.online_orders": "42" },
          { "sales.channel": "store", "sales.online_orders": "7" },
        ]
      : [{ "sales.online_orders": "49" }];
    return route.fulfill({
      json: { data: rows, annotation: {}, release_id: "", snapshot_set_id: "b".repeat(64) },
    });
  });
  await context.route("**/preview/sql", (route) => {
    sqlCalls.push(route.request().postDataJSON());
    return sqlFails
      ? route.fulfill({
          status: 500,
          json: {
            error: { code: "CUBE_ERROR", message: "Cube 编译失败（模拟）", request_id: "s" },
          },
        })
      : route.fulfill({ json: { sql: SQL, params: [] } });
  });

  const liveCalls = [];
  await context.route(/\/api\/v1\/(query|schema|filter-values)(\/sql)?(\?|$)/, (route) => {
    liveCalls.push(route.request().url());
    return route.fulfill({ status: 500, json: { error: { message: "不该查线上" } } });
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(base + "/models/edit?id=trial_smoke", { waitUntil: "networkidle" });
  await page.getByRole("tab", { name: "试查询" }).click({ timeout: 60_000 });


  const refreshButton = page
    .locator('[data-slot="trial-toolbar"]')
    .getByRole("button", { name: "刷新", exact: true });
  await refreshButton.waitFor();
  await page.getByRole("button", { name: "保存并编译预览" }).waitFor();

  const explorer = page.locator(".lightdash-root").first();
  await explorer.getByText("线上订单数", { exact: true }).first().waitFor({ timeout: 60_000 });
  assert.equal(
    await page.locator('[data-workspace-panel="inspector"]').count(),
    0,
    "试查询没有右栏",
  );
  await explorer.getByText("渠道", { exact: true }).first().click();
  await explorer.getByText("线上订单数", { exact: true }).first().click();
  await explorer.getByTestId("RefreshButton/RunQueryButton").first().click();
  await explorer.getByRole("cell", { name: "42" }).first().waitFor({ timeout: 30_000 });
  const run = queryCalls.find((c) => c.query.dimensions?.length);
  assert.equal(run.artifact_id, "a".repeat(64), "查询钉在预览产物上");
  assert.deepEqual(run.query.measures, ["sales.online_orders"]);

  const headPosition = await explorer
    .locator("thead")
    .first()
    .evaluate((head) => getComputedStyle(head).position);
  assert.equal(headPosition, "sticky", "结果表头锁定");


  assert.ok(
    await explorer.getByRole("button", { name: "保存图表" }).first().isDisabled(),
    "没有写代码仓库的权限：试查询和取数页一样不能存图表",
  );


  const chartCard = explorer.getByText("图表", { exact: true }).first();
  await chartCard.click();
  await explorer.getByRole("button", { name: /^配置/ }).first().click();
  await explorer.getByText("修改", { exact: true }).first().click();
  await explorer.getByText("表格", { exact: true }).first().click();
  const chartTable = explorer.locator("table").first();
  const heads = async (table) =>
    (await table.locator("thead th").allInnerTexts()).map((t) => t.trim()).filter(Boolean);
  await chartTable.getByText("线上订单数").first().waitFor();
  assert.deepEqual((await heads(chartTable)).slice(-2), ["渠道", "线上订单数"]);
  const from = await chartTable.locator("thead th").filter({ hasText: "线上订单数" }).boundingBox();
  const to = await chartTable.locator("thead th").filter({ hasText: "渠道" }).boundingBox();
  await page.mouse.move(from.x + 20, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x - 30, from.y + from.height / 2, { steps: 8 });
  await page.mouse.move(to.x + 5, to.y + to.height / 2, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(800);
  assert.deepEqual((await heads(chartTable)).slice(-2), ["线上订单数", "渠道"], "图表表头能拖");
  const resultsTable = explorer.locator("table").last();
  assert.deepEqual(
    (await heads(resultsTable)).slice(-2).map((t) => t.replace(/…|\.\.\./g, "").trim()),
    ["线上订单数", "渠道"],
    "和「结果」表是同一份顺序",
  );

  await page.getByRole("button", { name: "数据流转与调用方式" }).click();
  const sheet = page.getByRole("dialog", { name: "数据流转与调用方式" });
  await sheet.getByText("最近一次运行的查询：trial_smoke · sales").waitFor();
  const tabs = sheet.getByRole("tablist");
  assert.deepEqual(await tabs.getByRole("tab").allInnerTexts(), [
    "数据流转",
    "生成的 SQL",
    "REST API",
    "SQL API",
    "GraphQL API",
  ]);
  const showTab = (name) => tabs.getByRole("tab", { name, exact: true }).click();

  const graph = sheet.getByRole("region", { name: "数据流转图谱" });
  await graph.locator('.react-flow__node[data-id="member:orders.rows_online"]').waitFor();
  await graph.getByRole("button", { name: "1 处筛选" }).waitFor();
  await graph.locator('.react-flow__node[data-id="member:orders.channel"]').click();
  await sheet.getByText('{CUBE}."channel"').waitFor();
  await graph.getByText("只看有逻辑的步骤").click();
  await page.waitForFunction(() => !document.querySelector('.react-flow__node[data-id^="col:"]'));
  await showTab("生成的 SQL");
  if (sqlFails) await sheet.getByText(/取不到 SQL：Cube 编译失败（模拟）/).waitFor();
  else await sheet.locator(".cm-content", { hasText: "假 Cube" }).waitFor();
  assert.ok(
    sqlCalls.length && sqlCalls.every((c) => c.artifact_id === "a".repeat(64)),
    "SQL 走同一个预览产物",
  );

  await showTab("REST API");
  await sheet.getByText("现在看的是草稿的预览").first().waitFor();
  const curl = await sheet.locator("figure", { hasText: "curl" }).locator("code").innerText();
  assert.match(curl, /"model_id": "trial_smoke"/);
  assert.match(curl, /"sales\.online_orders"/);
  assert.doesNotMatch(curl, /release_id|snapshot_set_id|cursor|artifact_id/);
  await showTab("SQL API");
  await sheet
    .getByText(/MEASURE\(online_orders\)/)
    .first()
    .waitFor();
  await showTab("GraphQL API");
  await sheet.getByText(/GraphQL API 没有对外开放/).waitFor();
  await page.keyboard.press("Escape");

  assert.equal(compiles, 1);
  await page.getByRole("tab", { name: "画布", exact: true }).click();
  await page.locator('.react-flow__node[data-id="orders"]').waitFor();
  await page.getByRole("tab", { name: "试查询" }).click();
  await explorer.getByRole("cell", { name: "42" }).first().waitFor();
  assert.equal(compiles, 1, "定义没改，回来不重新编译");

  await page.getByRole("tab", { name: "画布", exact: true }).click();
  await page
    .locator('section[aria-label="模型中的表"]')
    .getByRole("button", { name: "编辑 orders" })
    .click();
  await page.getByRole("dialog", { name: "编辑表" }).getByLabel("显示名").fill("订单（改过）");
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: "试查询" }).click();
  for (let i = 0; i < 100 && compiles < 2; i++) await page.waitForTimeout(100);
  assert.equal(compiles, 2, "定义改过，回来自动保存并重新编译");
  const before = queryCalls.length;
  await explorer.getByTestId("RefreshButton/RunQueryButton").first().click();
  for (let i = 0; i < 50 && queryCalls.length === before; i++) await page.waitForTimeout(100);
  assert.deepEqual(
    queryCalls.at(-1).query.dimensions,
    ["sales.channel"],
    "重新编译后选好的字段还在",
  );

  aiChanged = true;
  await refreshButton.click();
  await explorer.getByText("门店订单数", { exact: true }).first().waitFor({ timeout: 60_000 });
  assert.equal(compiles, 3, "刷新：重新编译一次");

  await refreshButton.click();
  await page
    .getByText(/已经是最新的定义/)
    .first()
    .waitFor();
  assert.equal(compiles, 4);
  assert.deepEqual(liveCalls, [], "试查询不该查线上");
  assert.deepEqual(errors, [], `页面报错：${errors.join("\n")}`);
  await context.close();
}


async function problemsAndRemoval() {
  const context = await browser.newContext({
    locale: "zh-CN",
    viewport: { width: 1440, height: 900 },
  });
  const state = await installModelFixtures(context, "problems_smoke", {
    mutate: (draft) => {
      draft.native.views = [
        { name: "sales", cubes: [{ join_path: "orders", includes: ["channel", "online_orders"] }] },
        { name: "spare", cubes: [{ join_path: "orders", includes: ["channel"] }] },
        { name: "extra", cubes: [{ join_path: "orders", includes: ["count"] }] },
      ];
    },
    issues: () => [
      {
        code: "measure_bad",
        severity: "error",
        path: ["cubes", "orders", "measures", "online_orders"],
        message: "度量 online_orders 的表达式有问题（模拟）",
      },
      {
        code: "view_hint",
        severity: "warning",
        path: ["views", "spare"],
        message: "视图 spare 只有一个成员（模拟）",
      },
    ],
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(base + "/models/edit?id=problems_smoke", { waitUntil: "networkidle" });
  const inspector = page.locator('[data-slot="table-page"]');
  const bar = page.getByRole("region", { name: "问题" });

  await bar.getByRole("button", { name: /1 个错误/ }).click({ timeout: 60_000 });
  await bar.getByRole("button", { name: /度量 online_orders 的表达式有问题/ }).click();
  await inspector.getByRole("region", { name: "编辑度量 online_orders" }).waitFor();
  assert.equal(
    await inspector.getByRole("tab", { name: /度量/ }).getAttribute("aria-selected"),
    "true",
  );
  await bar.getByRole("button", { name: /视图 spare 只有一个成员/ }).click();
  assert.equal(
    await inspector.getByText("视图 spare 只有一个成员（模拟）").count(),
    0,
    "问题只在底部问题栏里列",
  );


  const outline = page.locator('section[aria-label="模型中的表"]');
  await outline.getByRole("button", { name: "编辑 customers" }).click();
  await page
    .getByRole("dialog", { name: "编辑表" })
    .getByRole("button", { name: "从模型移除" })
    .click();
  await page.getByRole("alertdialog").getByRole("button", { name: "移除" }).click();
  await page.locator('.react-flow__node[data-id="customers"]').waitFor({ state: "detached" });


  const views = page.locator('section[aria-label="视图"]');
  await views.getByRole("button", { name: /^extra/ }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "删除视图" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "删除" }).click();
  await views.getByRole("button", { name: /^extra/ }).waitFor({ state: "detached" });

  await views.getByRole("button", { name: "编辑 spare" }).click();
  await page
    .getByRole("dialog", { name: "视图设置" })
    .getByRole("button", { name: "删除视图" })
    .click();
  await page.getByRole("alertdialog").getByRole("button", { name: "删除" }).click();
  await views.getByRole("button", { name: /^spare/ }).waitFor({ state: "detached" });

  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.waitForFunction(() => document.body.innerText.includes("已保存到草稿"));
  const saved = state.puts.at(-1);
  assert.deepEqual(
    saved.native.views.map((v) => v.name),
    ["sales"],
  );
  assert.deepEqual(
    saved.native.cubes.map((c) => c.name),
    ["orders"],
  );
  assert.deepEqual(errors, [], `页面报错：${errors.join("\n")}`);
  await context.close();
}


async function measureAuthoring() {
  const context = await browser.newContext({
    locale: "zh-CN",
    viewport: { width: 1440, height: 900 },
  });
  const state = await installModelFixtures(context, "measure_smoke");
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(base + "/models/edit?id=measure_smoke", { waitUntil: "networkidle" });
  const inspector = page.locator('[data-slot="table-page"]');
  const row = (name) => inspector.locator(`tr[data-member="${name}"]`);
  await page
    .locator('section[aria-label="模型中的表"]')
    .getByRole("button", { name: /^订单/ })
    .click({ timeout: 60_000 });
  await inspector.getByRole("tab", { name: /度量/ }).click();
  assert.equal(
    await inspector.getByRole("group", { name: "建议的度量" }).count(),
    0,
    "不再自动列出一排建议",
  );


  await inspector.getByRole("button", { name: "添加度量" }).click();
  const creator = inspector.getByRole("region", { name: "新增度量" });
  await creator.getByRole("combobox", { name: "算法" }).click();
  await page.getByRole("option", { name: "求和", exact: true }).click();
  await creator.getByRole("button", { name: "选择列" }).click();
  await page.getByPlaceholder("搜索列").fill("amou");
  await page.getByRole("option", { name: /amount/ }).click();
  assert.equal(await creator.getByLabel("度量名称").inputValue(), "amount_sum");
  await creator.getByRole("button", { name: "添加", exact: true }).click();
  const editor = inspector.getByRole("region", { name: "编辑度量 amount_sum" });
  await editor.locator(".cm-content", { hasText: '{CUBE}."amount"' }).waitFor();
  await inspector.getByRole("button", { name: "返回列表" }).click();


  await inspector.getByRole("button", { name: "添加度量" }).click();
  await creator.getByRole("combobox", { name: "算法" }).click();
  await page.getByRole("option", { name: "自定义表达式" }).click();
  await creator.getByRole("button", { name: "添加", exact: true }).click();
  const custom = inspector.getByRole("region", { name: "编辑度量 measure" });
  await custom.locator(".cm-content").click();
  await page.keyboard.type("COUNT(DISTINCT {chan");
  const popup = page.locator(".cm-tooltip-autocomplete");
  await popup.getByText("{CUBE}.channel").waitFor();
  await popup.getByText("下单渠道（来源表备注）").waitFor();
  assert.equal(await popup.getByText("char_length").count(), 0, "{ 里不混 SQL 关键字补全");

  await page.waitForTimeout(300);
  await page.keyboard.press("Enter");
  await custom.locator(".cm-content", { hasText: 'COUNT(DISTINCT {CUBE}."channel"' }).waitFor();

  await page.keyboard.press("End");
  await page.keyboard.type(" + amo");
  await popup.getByText("{CUBE}.amount").waitFor();
  await page.waitForTimeout(300);
  await page.keyboard.press("Enter");
  await custom.locator(".cm-content", { hasText: '+ {CUBE}."amount"' }).waitFor();

  await page.keyboard.type(" * su");
  await popup.getByText("SUM", { exact: true }).waitFor();
  await page.locator(".cm-completionInfo", { hasText: "不要再套 SUM()" }).waitFor();
  await page.keyboard.press("Escape");

  await custom.getByRole("button", { name: "写法速查" }).click();
  assert.equal(
    await custom.getByRole("link", { name: /Cube 文档/ }).getAttribute("href"),
    "https://docs.cube.dev/docs/data-modeling/measures",
  );

  const forms = custom.getByRole("region", { name: "引用写法" });
  await forms.getByText('{CUBE}."amount"', { exact: true }).waitFor();
  await forms.getByText("{CUBE}.amount", { exact: true }).waitFor();
  assert.equal(
    await custom.getByRole("link", { name: "命名与引用规范（帮助文档）" }).getAttribute("href"),
    "/docs?p=modeling/naming",
  );
  await custom.getByRole("button", { name: "套用 两个度量相除（比率）" }).click();
  await custom.locator(".cm-content", { hasText: "NULLIF({count}, 0)" }).waitFor();
  await inspector.getByRole("button", { name: "返回列表" }).click();


  await inspector.getByRole("tab", { name: /维度/ }).click();
  await row("amount").click({ button: "right" });
  await page.getByRole("menuitem", { name: "新建度量：求和" }).click();
  await row("channel").click({ button: "right" });
  assert.equal(
    await page.getByRole("menuitem", { name: "新建度量：求和" }).count(),
    0,
    "文本列不给求和",
  );
  await page.getByRole("menuitem", { name: "新建度量：去重计数" }).click();
  await inspector.getByRole("tab", { name: /度量/ }).click();
  await row("amount_sum_2").waitFor();
  await row("channel_distinct").waitFor();

  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.waitForFunction(() => document.body.innerText.includes("已保存到草稿"));
  const measures = state.puts.at(-1).native.cubes.find((c) => c.name === "orders").measures;
  const byName = Object.fromEntries(measures.map((m) => [m.name, m]));
  assert.deepEqual([byName.amount_sum.type, byName.amount_sum.sql], ["sum", '{CUBE}."amount"']);
  assert.deepEqual(
    [byName.measure.type, byName.measure.sql, byName.measure.format],
    ["number", "1.0 * {paid_count} / NULLIF({count}, 0)", "percent"],
  );
  assert.equal(byName.amount_sum_2.type, "sum");
  assert.deepEqual(
    [byName.channel_distinct.type, byName.channel_distinct.sql],
    ["count_distinct", '{CUBE}."channel"'],
  );

  await page.goto(base + "/docs?p=modeling/naming", { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "命名与引用规范" }).first().waitFor();
  await page.getByRole("cell", { name: '{CUBE}."amount"', exact: true }).waitFor();
  await page.getByRole("cell", { name: "{CUBE.amount_sum}", exact: true }).waitFor();
  assert.deepEqual(errors, [], `页面报错：${errors.join("\n")}`);
  await context.close();
}


async function memberCodeMode() {
  const context = await browser.newContext({
    locale: "zh-CN",
    viewport: { width: 1440, height: 900 },
  });
  const state = await installModelFixtures(context, "member_code_smoke");
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(base + "/models/edit?id=member_code_smoke", { waitUntil: "networkidle" });
  const inspector = page.locator('[data-slot="table-page"]');
  const row = (name) => inspector.locator(`tr[data-member="${name}"]`);
  await page
    .locator('section[aria-label="模型中的表"]')
    .getByRole("button", { name: /^订单/ })
    .click({ timeout: 60_000 });
  await inspector.getByRole("tab", { name: /度量/ }).click();


  await row("count").click();
  const plain = inspector.getByRole("region", { name: "编辑度量 count" });
  assert.equal(
    await plain.getByRole("tab", { name: "表单" }).getAttribute("aria-selected"),
    "true",
  );
  await plain.getByRole("tab", { name: "代码" }).click();
  await plain.locator(".cm-content", { hasText: "type: count" }).waitFor();

  await plain.locator(".cm-content").click();
  await page.keyboard.press("Control+Home");
  await page.keyboard.press("End");
  for (let i = 0; i < "count".length; i++) await page.keyboard.press("Backspace");
  await page.keyboard.type("order_count");
  await plain.getByText("有未应用的代码修改").waitFor();
  assert.ok(
    await plain.getByRole("tab", { name: "表单" }).isDisabled(),
    "有没应用的代码时不能切回表单",
  );
  await plain.getByRole("button", { name: "应用", exact: true }).click();
  const renamed = inspector.getByRole("region", { name: "编辑度量 order_count" });
  await renamed.waitFor();


  await renamed.getByRole("button", { name: "写法速查" }).click();
  await renamed.getByRole("textbox", { name: "搜索写法" }).fill("排名");
  assert.equal(await renamed.getByRole("button", { name: "套用 对一列求和" }).count(), 0);
  const rank = renamed.locator("li", { hasText: "排名" });
  await rank.getByText("发布需平台管理员").waitFor();
  await rank.getByRole("button", { name: "套用 排名" }).click();
  assert.equal(
    await renamed.getByRole("tab", { name: "代码" }).getAttribute("aria-selected"),
    "true",
  );
  await renamed.locator(".cm-content", { hasText: "order_by:" }).waitFor();
  await renamed.getByRole("button", { name: "放弃", exact: true }).click();
  await inspector.getByRole("button", { name: "返回列表" }).click();


  await inspector.getByRole("button", { name: /不公开的度量（1）/ }).click();
  await row("rows_online").click();
  const coded = inspector.getByRole("region", { name: "编辑度量 rows_online" });
  assert.equal(
    await coded.getByRole("tab", { name: "代码" }).getAttribute("aria-selected"),
    "true",
  );
  await coded.locator(".cm-content", { hasText: "filters:" }).waitFor();

  await coded.locator(".cm-content").click();
  await page.keyboard.press("Control+Home");
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.type("tit");
  const popup = page.locator(".cm-tooltip-autocomplete");
  await popup.getByText("title", { exact: true }).waitFor();
  await page.locator(".cm-completionInfo", { hasText: "显示名" }).waitFor();
  await page.waitForTimeout(300);
  await page.keyboard.press("Enter");
  await page.keyboard.type("线上行数");

  await coded.getByRole("button", { name: "写法速查" }).click();
  await coded.getByRole("button", { name: "套用 累计 / 滚动窗口" }).click();
  await coded.locator(".cm-content", { hasText: "rolling_window:" }).waitFor();
  await coded.getByRole("button", { name: "应用", exact: true }).click();
  await coded.getByText("有未应用的代码修改").waitFor({ state: "detached" });
  await inspector.getByRole("button", { name: "返回列表" }).click();
  await row("rows_online").getByText("线上行数").waitFor();

  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.waitForFunction(() => document.body.innerText.includes("已保存到草稿"));
  const measures = state.puts.at(-1).native.cubes.find((c) => c.name === "orders").measures;
  const byName = Object.fromEntries(measures.map((m) => [m.name, m]));
  assert.ok(byName.order_count && !byName.count, "代码里改的名字生效");
  assert.equal(byName.rows_online.title, "线上行数");
  assert.deepEqual(byName.rows_online.rolling_window, { type: "to_date", granularity: "year" });
  assert.equal(byName.rows_online.filters.length, 1, "原来的筛选条件还在");
  assert.equal(byName.online_orders.sql, "{rows_online}", "引用它的度量不受影响");
  assert.deepEqual(errors, [], `页面报错：${errors.join("\n")}`);
  await context.close();
}


async function viewBatch() {
  const context = await browser.newContext({
    locale: "zh-CN",
    viewport: { width: 1440, height: 900 },
  });
  const state = await installModelFixtures(context, "view_batch_smoke", {
    mutate: (draft) => {
      draft.native.cubes[0].joins = [
        {
          name: "customers",
          relationship: "many_to_one",
          sql: '{CUBE}."customer_id" = {customers}."customer_id"',
        },
      ];
      draft.native.views = [
        { name: "sales", cubes: [{ join_path: "orders", includes: ["channel"] }] },
      ];
    },
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(base + "/models/edit?id=view_batch_smoke", { waitUntil: "networkidle" });
  const inspector = page.locator('[data-workspace-panel="inspector"]');
  await page
    .locator('section[aria-label="视图"]')
    .getByRole("button", { name: "编辑 sales" })
    .click({ timeout: 60_000 });
  const box = (key) => inspector.locator(`[data-view-member="${key}"]`);
  const on = async (key) => (await box(key).getAttribute("aria-pressed")) === "true";
  const node = (path) => inspector.locator(`[data-view-node="${path}"]`);
  const toggle = (state, path) => inspector.getByRole("button", { name: `${state} ${path}` });
  const panel = page.locator('[data-slot="view-columns"]');



  const settings = page.getByRole("dialog", { name: "视图设置" });
  await settings.locator('[data-view-root="orders"]').waitFor();
  await settings.getByLabel("显示名").fill("销售视图");
  await settings.getByRole("button", { name: "删除视图" }).waitFor();
  await settings.getByRole("button", { name: "完成" }).click();
  await settings.waitFor({ state: "detached" });
  assert.equal(
    await inspector
      .locator(
        "#view-editor-title, #view-editor-description, #view-editor-public, #view-editor-root",
      )
      .count(),
    0,
    "视图属性和根表不占右栏",
  );
  assert.equal(await inspector.getByRole("checkbox").count(), 0, "字段树里没有勾选框");
  await page.locator('section[aria-label="视图"]').getByText("销售视图").waitFor();


  await inspector.getByRole("button", { name: "视图设置" }).click();
  await settings.getByRole("combobox").filter({ hasText: "添加根表" }).click();
  await page.getByRole("option", { name: /customers/ }).click();
  await settings.locator('[data-view-root="customers"]').waitFor();
  await settings.getByRole("button", { name: "完成" }).click();
  await settings.waitFor({ state: "detached" });
  await node("customers").waitFor();
  await inspector.getByRole("button", { name: "视图设置" }).click();
  await settings.getByRole("button", { name: "移除根表 customers" }).click();
  await settings.locator('[data-view-root="customers"]').waitFor({ state: "detached" });
  await settings.getByRole("button", { name: "完成" }).click();
  await node("customers").waitFor({ state: "detached" });


  await box("orders|channel").waitFor();
  assert.equal(await box("orders.customers|region").count(), 0, "没加字段的关联表默认收起");
  await toggle("展开", "orders.customers").click();
  await box("orders.customers|region").waitFor();
  await toggle("收起", "orders.customers").click();
  await box("orders.customers|region").waitFor({ state: "detached" });
  await inspector.getByRole("button", { name: "全部展开" }).click();
  await box("orders.customers|region").waitFor();
  await inspector.getByRole("button", { name: "全部收起" }).waitFor();


  await node("orders.customers").getByRole("button", { name: "全部加入" }).click();
  for (const name of ["region", "level", "count"])
    assert.equal(await on(`orders.customers|${name}`), true, name);
  await node("orders.customers").getByRole("button", { name: "清空" }).waitFor();


  const order = async (path, kind) =>
    node(path)
      .locator(`[data-kind-group="${kind}"] [data-view-member]`)
      .evaluateAll((els) => els.map((el) => el.getAttribute("data-view-member").split("|")[1]));
  assert.deepEqual(await order("orders", "dimension"), [
    "amount",
    "channel",
    "customer_id",
    "order_date",
  ]);

  assert.deepEqual(await order("orders", "measure"), ["online_orders", "count", "rows_online"]);


  await box("orders|amount").click();
  await box("orders|customer_id").click({ modifiers: ["Shift"] });
  for (const name of ["amount", "channel", "customer_id"])
    assert.equal(await on(`orders|${name}`), true, name);
  assert.equal(await on("orders|order_date"), false, "范围外的没动");


  await panel.waitFor();
  const columns = () =>
    panel
      .locator("[data-column]")
      .evaluateAll((els) => els.map((el) => el.getAttribute("data-column")));
  assert.deepEqual(
    (await columns()).filter((k) => k.startsWith("orders|")),
    ["orders|amount", "orders|channel", "orders|customer_id"],
  );
  const kinds = await panel
    .locator("[data-kind-group]")
    .evaluateAll((els) => els.map((el) => el.getAttribute("data-kind-group")));
  assert.deepEqual(kinds, ["dimension", "measure"]);


  await box("orders|order_date").dragTo(panel);
  await panel.locator('[data-column="orders|order_date"]').waitFor();
  assert.equal(await on("orders|order_date"), true, "拖进去就加入了");
  await panel
    .locator('[data-column="orders|order_date"]')
    .dragTo(inspector.locator('[data-view-node="orders"]'));
  await panel.locator('[data-column="orders|order_date"]').waitFor({ state: "detached" });
  await panel.getByRole("button", { name: "从视图移出 channel" }).click();
  assert.equal(await on("orders|channel"), false, "点 × 移出");
  await box("orders|channel").click();


  await inspector.getByRole("textbox", { name: "搜索名称、显示名或 SQL" }).fill("online");
  await box("orders.customers|region").waitFor({ state: "detached" });
  await box("orders|channel").waitFor({ state: "detached" });
  await node("orders").getByRole("button", { name: "全部加入" }).click();
  assert.equal(await on("orders|online_orders"), true);


  await inspector.locator('[data-view-member="orders|online_orders"]').hover();
  const card = page.locator('[data-slot="hover-card-content"]');
  await card.getByText("线上订单数").waitFor();
  await card.getByText("视图里的名字：").waitFor();
  await card.getByText("计算：").waitFor();
  await card.getByText("{rows_online}", { exact: true }).waitFor();
  await inspector.getByRole("textbox", { name: "搜索名称、显示名或 SQL" }).fill("");

  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.waitForFunction(() => document.body.innerText.includes("已保存到草稿"));
  const names = (path) =>
    state.puts
      .at(-1)
      .native.views[0].cubes.find((c) => c.join_path === path)
      .includes.map((item) => (typeof item === "string" ? item : item.name))
      .sort();
  assert.deepEqual(names("orders"), [
    "amount",
    "channel",
    "customer_id",
    "online_orders",
    "rows_online",
  ]);
  assert.deepEqual(names("orders.customers"), ["count", "level", "region"]);
  assert.deepEqual(errors, [], `页面报错：${errors.join("\n")}`);
  await context.close();
}

try {
  const context = await browser.newContext({
    locale: "zh-CN",
    viewport: { width: 1440, height: 900 },
  });
  const state = await installModelFixtures(context, "grid_smoke", {
    mutate: (draft) => {
      draft.native.views = [
        { name: "sales", cubes: [{ join_path: "orders", includes: ["channel", "count"] }] },
      ];
    },
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(base + "/models/edit?id=grid_smoke", { waitUntil: "networkidle" });
  const outline = page.locator('section[aria-label="模型中的表"]');

  const inspector = page.locator('[data-slot="table-page"]');
  const fieldTree = page.locator('[data-workspace-panel="inspector"] [data-slot="field-tree"]');
  const row = (name) => inspector.locator(`tr[data-member="${name}"]`);


  await outline.getByRole("button", { name: "编辑 orders" }).click({ timeout: 60_000 });
  const tableDialog = page.getByRole("dialog", { name: "编辑表" });
  await tableDialog.getByLabel("显示名").fill("订单表");
  await tableDialog.getByRole("button", { name: "关闭", exact: true }).first().click();
  await page.locator('.react-flow__node[data-id="orders"]').getByText("订单表").waitFor();


  const ordersNode = page.locator('.react-flow__node[data-id="orders"]');
  await ordersNode.click();
  await fieldTree.locator('[data-field="orders.channel"]').waitFor();
  assert.equal(await inspector.count(), 0, "单击不进表页面");
  await ordersNode.dblclick();
  await inspector.getByRole("tab", { name: /维度/ }).waitFor();
  await page.locator('[data-slot="model-crumbs"]').getByRole("button", { name: "关系图" }).click();
  await inspector.waitFor({ state: "detached" });
  await ordersNode.waitFor();
  await outline.getByRole("button", { name: /^订单表/ }).click();
  await inspector.getByRole("tab", { name: /维度/ }).waitFor();
  assert.equal(await inspector.getByRole("tab").count(), 3, "表页面只有 维度 / 度量 / 关联");
  assert.equal(await inspector.getByText("数据来源").count(), 0, "数据来源挪到左栏的编辑弹窗");
  assert.equal(
    await page.locator('[data-workspace-panel="canvas"] [data-slot="table-page"]').count(),
    1,
    "表页面在中间，不在右栏",
  );

  await fieldTree.locator('[data-field="orders.count"]').click();
  await inspector.getByRole("region", { name: "编辑度量 count" }).waitFor();
  await inspector.getByRole("button", { name: "返回列表" }).click();
  await inspector.getByRole("tab", { name: /维度/ }).click();

  await row("channel")
    .getByText(/下单渠道（来源表备注）/)
    .waitFor();


  assert.equal(await inspector.getByRole("checkbox").count(), 0, "平时没有勾选框");
  await inspector.getByRole("button", { name: "批量操作" }).click();

  await row("customer_id").click();
  await row("order_date").click({ modifiers: ["Shift"] });
  await row("amount").click();
  await inspector.getByText("已选 3 项").waitFor();
  await inspector.getByRole("button", { name: "隐藏", exact: true }).click();
  await inspector.getByRole("button", { name: /不公开的维度（3）/ }).waitFor();

  await inspector.getByText("点一行勾选").waitFor();
  assert.equal(await row("customer_id").count(), 0);

  await inspector.getByRole("checkbox", { name: "全选当前显示的" }).click();
  await inspector.getByRole("button", { name: "删除", exact: true }).click();
  const keyConfirm = page.getByRole("alertdialog");
  await keyConfirm.getByText("删除 1 个维度？").waitFor();
  await keyConfirm.getByText(/跳过了 1 个主键/).waitFor();
  await keyConfirm.getByText("channel", { exact: true }).waitFor();
  await keyConfirm.getByRole("button", { name: "取消" }).click();
  await inspector.getByRole("button", { name: "完成", exact: true }).click();
  assert.equal(await inspector.getByRole("checkbox").count(), 0, "退出批量操作，勾选框收起");


  await row("channel").click();
  const editor = inspector.getByRole("region", { name: "编辑维度 channel" });

  await editor.getByText("列备注：下单渠道（来源表备注）").waitFor();
  await editor.getByRole("button", { name: "填入说明" }).click();
  assert.equal(
    await editor.getByRole("textbox", { name: "channel 说明" }).inputValue(),
    "下单渠道（来源表备注）",
  );
  await editor.getByLabel("维度名称").fill("sales_channel");
  await editor.getByLabel("维度名称").press("Enter");
  await page.getByRole("alertdialog").getByRole("button", { name: "确认改名" }).click();
  await inspector.getByRole("region", { name: "编辑维度 sales_channel" }).waitFor();
  await inspector.getByRole("button", { name: "返回列表" }).click();
  await row("sales_channel").waitFor();

  await row("order_id").focus();
  await page.keyboard.press("Enter");
  await inspector.getByRole("region", { name: "编辑维度 order_id" }).waitFor();
  await inspector.getByRole("button", { name: "返回列表" }).click();

  await row("sales_channel").click({ button: "right" });
  await page.getByRole("menuitem", { name: "编辑" }).click();
  await inspector.getByRole("region", { name: "编辑维度 sales_channel" }).waitFor();
  await inspector.getByRole("button", { name: "返回列表" }).click();


  await inspector.getByRole("tab", { name: /度量/ }).click();
  await row("online_orders").click();
  await inspector.getByRole("region", { name: "编辑度量 online_orders" }).waitFor();
  await inspector.getByRole("button", { name: "返回列表" }).click();
  await inspector.getByRole("button", { name: "批量操作" }).click();
  await row("online_orders").click();
  await inspector.getByRole("button", { name: "加入视图" }).click();
  await page.getByRole("menuitem", { name: /sales/ }).click();


  await inspector.getByRole("checkbox", { name: "全选当前显示的" }).click();
  await inspector.getByText("已选 2 项").waitFor();
  await inspector.getByRole("button", { name: "删除", exact: true }).click();
  const confirm = page.getByRole("alertdialog");
  await confirm.getByText("sales.count").waitFor();
  await confirm.getByText("sales.online_orders").waitFor();

  await confirm.getByText("count", { exact: true }).waitFor();
  await confirm.getByText("online_orders", { exact: true }).waitFor();
  await confirm.getByRole("button", { name: "删除", exact: true }).click();
  await inspector.getByRole("button", { name: "完成", exact: true }).click();
  await inspector.getByRole("button", { name: /不公开的度量（1）/ }).click();
  await row("rows_online").waitFor();
  assert.equal(await row("count").count(), 0);


  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.waitForFunction(() => document.body.innerText.includes("已保存到草稿"));
  const saved = state.puts.at(-1);
  const orders = saved.native.cubes.find((c) => c.name === "orders");
  assert.equal(orders.title, "订单表");
  const hidden = orders.dimensions.filter((d) => d.public === false).map((d) => d.name);
  assert.deepEqual(hidden, ["customer_id", "order_date", "amount"]);
  assert.deepEqual(
    orders.measures.map((m) => m.name),
    ["rows_online"],
    "全选只删了可见的两个，收起的 rows_online 留着",
  );
  assert.deepEqual(saved.native.views[0].cubes[0].includes, ["sales_channel"]);



  await page.locator("body").press("Escape");
  await inspector.waitFor({ state: "detached" });
  await fieldTree.getByRole("button", { name: "展开 orders" }).click();
  await fieldTree.locator('[data-field="orders.rows_online"]').click();
  await ordersNode.locator('[data-highlighted="true"]').first().waitFor();
  assert.equal(await inspector.count(), 0, "关系图上点字段不进表页面");
  await page.locator("body").press("Escape");
  await page.waitForFunction(
    () => !document.querySelector('.react-flow__node [data-highlighted="true"]'),
  );
  assert.deepEqual(errors, [], `页面报错：${errors.join("\n")}`);
  await context.close();


  for (const sqlFails of [false, true]) await trialQuery(sqlFails);


  await problemsAndRemoval();


  await measureAuthoring();


  await memberCodeMode();


  await viewBatch();


  await tableTrial();
  console.log("✅ semantic-model-grid-smoke 通过");
} finally {
  await browser.close();
}
