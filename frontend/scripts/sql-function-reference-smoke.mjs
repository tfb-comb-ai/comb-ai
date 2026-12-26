

import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createCodeFixture, fulfillCode } from "./code-fixtures.mjs";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const browser = await chromium.launch(
  process.env.CHROME ? { executablePath: process.env.CHROME, args: ["--no-sandbox"] } : {},
);
const context = await browser.newContext({
  locale: "zh-CN",
  viewport: { width: 1440, height: 900 },
});
await installVisualFixtures(context);
const page = await context.newPage();
page.setDefaultTimeout(60_000);
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
const connections = [
  {
    spec: {
      id: "functions_impala",
      name: "Impala 测试库",
      kind: "impala",
      dsn: "x",
      default_schema: "dw",
      enabled: true,
    },
  },
  {
    spec: {
      id: "functions_doris",
      name: "Doris 测试库",
      kind: "doris",
      dsn: "x",
      default_schema: "analytics",
      enabled: true,
    },
  },
];
const sql =
  'SELECT SUM(leased_area)/SUM(nla) AS occupancy FROM dw.leases WHERE version_name="Working" -- "保留原SQL"';
let record = {
  draft: {
    id: "function_reference",
    name: "函数参考验证",
    space_id: null,
    tables: [
      {
        id: "sql_table",
        name: "出租率",
        source: {
          kind: "sql",
          sql,
          inputs: [],
          externals: [
            { alias: "leases", connection_id: "functions_impala", sql: "SELECT * FROM dw.leases" },
          ],
        },
        columns: [{ column: "occupancy", type: "decimal", nullable: true }],
        grain: [],
        prep_steps: [],
        storage_mode: "materialized",
        readiness: "never_refreshed",
      },
    ],
  },
  draft_revision: 1,
  published_revision: null,
};

const code = createCodeFixture({ datasets: { function_reference: record.draft } });
const saved = () => code.resources.get("dataset/function_reference").definition;
await page.route("**/api/v1/**", async (route) => {
  const request = route.request();
  const url = new URL(request.url());
  const path = url.pathname.replace("/api/v1", "");
  const handled = code.handle(request.method(), path, request.postDataJSON?.());
  if (handled) return fulfillCode(route, handled);
  const reply = (body, status = 200) =>
    route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  if (path === "/connections") return reply(connections);
  if (path.endsWith("/functions_impala/schemas"))
    return reply([
      { name: "dw", is_default: true },
      { name: "archive", is_default: false },
      { name: "operations", is_default: false },
    ]);
  if (path.endsWith("/functions_doris/schemas"))
    return reply([{ name: "analytics", is_default: true }]);
  if (path.endsWith("/functions_impala/tables"))
    return reply([
      { name: "leases", schema_name: url.searchParams.get("schema") || "dw", kind: "table" },
      {
        name: "ads_operation_report_building_ops_ds",
        schema_name: url.searchParams.get("schema") || "dw",
        kind: "table",
      },
    ]);
  if (path.endsWith("/functions_doris/tables"))
    return reply([{ name: "events", schema_name: "analytics", kind: "table" }]);
  if (path.includes("/tables/leases"))
    return reply({
      table: { name: "leases" },
      columns: [
        { name: "leased_area", type: "decimal" },
        { name: "nla", type: "decimal" },
        { name: "version_name", type: "string" },
      ],
      sample: [],
    });
  if (path === "/datasets" || path === "/sql/history") return reply([]);
  if (path === "/sql/schema") return reply({ datasets: [] });
  if (path === "/sql/validate") return reply({ ok: true });

  if (path === "/dataset-collections/function_reference")
    return reply({ error: { code: "NOT_FOUND", message: "数据集不存在", request_id: "v" } }, 404);
  if (path.endsWith("/function_reference/revisions") || path.endsWith("/function_reference/runs"))
    return reply([]);
  if (path === "/dataset-collections/jobs/preview-function_reference-sql_table")
    return reply({
      job_id: "preview-function_reference-sql_table",
      collection_id: "function_reference",
      table_id: "sql_table",
      kind: "preview",
      status: "success",
      result: {
        columns: saved().tables[0].columns,
        rows: [{ occupancy: "0.9" }],
        total_rows: 1,
        matched_rows: 1,
        page: 1,
        page_size: 200,
      },
    });
  if (!["GET", "HEAD", "OPTIONS"].includes(request.method())) return route.abort();
  return route.fallback();
});

const reference = (scope = page) => scope.getByTestId("sql-functions");
const choose = async (name) => {
  await page.getByRole("combobox", { name: "来源" }).click();
  await page.getByRole("option", { name, exact: true }).click();
};
try {
  await page.goto(base + "/sql");
  await reference()
    .getByTestId("sql-functions-engine")
    .getByText("DuckDB", { exact: true })
    .waitFor();
  await choose("Impala 测试库");
  await reference()
    .getByTestId("sql-functions-engine")
    .getByText("Impala", { exact: true })
    .waitFor();
  const editor = page.locator('.cm-content[contenteditable="true"]').first();



  const assertResultsVisible = async (label) => {
    const results = await page.locator('[data-workspace-panel="results"]').boundingBox();
    const functions = await reference().boundingBox();
    assert.ok(results && results.height >= 300, `${label}：结果区高 ${results?.height}`);
    assert.ok(
      functions && Math.abs(functions.y + functions.height - (results.y + results.height)) <= 2,
      `${label}：函数栏应和结果区一起到底 ${JSON.stringify({ functions, results })}`,
    );
  };
  await assertResultsVisible("函数栏展开");
  await editor.click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.insertText(
    Array.from({ length: 80 }, (_, i) => `SELECT ${i} AS c${i} UNION ALL`).join("\n") +
      "\nSELECT 0",
  );
  await assertResultsVisible("80 行 SQL");

  assert.equal(await reference().getByRole("textbox", { name: "搜索函数" }).count(), 0);
  await reference().getByRole("button", { name: "展开函数参考" }).click();
  const search = reference().getByRole("textbox", { name: "搜索函数" });
  await search.fill("group");
  const fn = (name, scope = page) => reference(scope).getByRole("button", { name, exact: true });
  await fn("group_concat").waitFor();
  assert.equal(await fn("collect_list").count(), 0);
  await editor.click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.insertText("SELECT  FROM dw.leases");
  await page.keyboard.press("Home");
  for (let i = 0; i < 7; i++) await page.keyboard.press("ArrowRight");

  await fn("group_concat").click();
  const detail = reference().getByTestId("sql-function-detail");
  assert.match(await detail.innerText(), /SELECT/i, "说明区应包含可执行示例");
  assert.match(await detail.innerText(), /group_concat\(/i, "说明区应包含当前函数语法");
  assert.equal(await editor.innerText(), "SELECT  FROM dw.leases", "单击函数不应插入");

  await fn("group_concat").dblclick();
  await page.waitForFunction(
    () =>
      document.querySelector(".cm-content")?.innerText === "SELECT group_concat( FROM dw.leases",
  );
  assert.ok(
    await editor.evaluate((element) => element.contains(document.activeElement)),
    "插入函数后焦点应回到 SQL 编辑器",
  );
  await detail.getByRole("button", { name: "插入", exact: true }).click();
  await page.waitForFunction(
    () =>
      document.querySelector(".cm-content")?.innerText ===
      "SELECT group_concat(group_concat( FROM dw.leases",
  );
  await choose("Doris 测试库");
  await reference()
    .getByTestId("sql-functions-engine")
    .getByText("Doris", { exact: true })
    .waitFor();
  assert.equal(await detail.count(), 0, "换引擎后不该留着上一个引擎的说明");
  await fn("bitmap_union").focus();
  await page.keyboard.press("Enter");
  assert.match(
    await detail.innerText(),
    /SELECT bitmap_union\(to_bitmap/i,
    "键盘选中也应展示当前引擎的函数示例",
  );
  assert.equal(await fn("appx_median").count(), 0);
  await reference().getByRole("button", { name: "收起函数参考" }).click();
  assert.equal(await reference().getByRole("textbox", { name: "搜索函数" }).count(), 0);
  assert.ok(await reference().getByText("Doris", { exact: true }).isVisible());
  await reference().getByRole("button", { name: "展开函数参考" }).click();
  await fn("bitmap_union").waitFor();
  console.log("✓ 控制台：当前引擎、搜索、函数集合切换、光标插入和折叠");

  await page.goto(base + "/admin/collections/edit?id=function_reference");
  await page.getByRole("tab", { name: "数据来源", exact: true }).click();
  await page.getByRole("button", { name: "编辑查询", exact: true }).click();
  const builder = page.getByRole("dialog", { name: "SQL 查询器" });
  const chooseBuilderSource = async (name) => {
    await builder.getByRole("combobox", { name: "来源", exact: true }).click();
    await page.getByRole("option", { name, exact: true }).click();
  };
  const chooseDatabase = async (name) => {
    await builder.getByRole("combobox", { name: "数据库", exact: true }).click();
    await page.getByRole("option", { name, exact: true }).click();
  };
  await chooseBuilderSource("Impala 测试库");
  await chooseDatabase("archive");
  await reference(builder)
    .getByTestId("sql-functions-engine")
    .getByText("Impala", { exact: true })
    .waitFor();

  const builderFunctions = await reference(builder).boundingBox();
  const builderEditor = await builder.getByTestId("sql-editor-pane").boundingBox();
  assert.ok(
    builderFunctions && builderEditor && builderFunctions.height > builderEditor.height * 2,
    `查询器函数栏应纵跨编辑器与结果 ${JSON.stringify({ builderFunctions, builderEditor })}`,
  );
  assert.ok(
    builderFunctions.x >= builderEditor.x + builderEditor.width,
    "函数栏应在编辑器右侧，不占编辑器宽度",
  );
  assert.equal(await builder.locator(".cm-content").innerText(), sql);
  await reference(builder).getByRole("button", { name: "展开函数参考" }).click();
  assert.equal(await fn("collect_list", builder).count(), 0);
  await reference(builder).getByRole("textbox", { name: "搜索函数" }).fill("group_concat");
  await fn("group_concat", builder).waitFor();
  assert.match(await builder.getByTestId("sql-engine").innerText(), /Impala 测试库/);
  const preparationEditor = builder.locator('.cm-content[contenteditable="true"]');
  for (const query of [sql.replace("dw.leases", "leases"), sql]) {
    await preparationEditor.click();
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.insertText(query);
    await page.waitForFunction(
      (expected) => document.querySelector('[role="dialog"] .cm-content')?.innerText === expected,
      query,
    );
    await reference(builder).getByText("Impala", { exact: true }).waitFor();
    assert.match(await builder.getByTestId("sql-engine").innerText(), /Impala 测试库/);
  }
  await chooseBuilderSource("Doris 测试库");
  await reference(builder)
    .getByTestId("sql-functions-engine")
    .getByText("Doris", { exact: true })
    .waitFor();
  await chooseBuilderSource("Impala 测试库");
  await chooseDatabase("archive");
  const reportedSql = `SELECT
  building_code,
  sum(leased_area) / sum(nla)
-- ,
-- *
FROM ads_operation_report_building_ops_ds
WHERE pt_day ="20261011" AND park_code ='21327'
GROUP BY building_code`;
  await preparationEditor.click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.insertText(reportedSql);
  await builder.getByRole("button", { name: /^运行/ }).click();
  await page.waitForFunction(() =>
    document.querySelector('[role="dialog"]')?.textContent.includes("重新运行"),
  );
  assert.equal(saved().tables[0].source.sql, reportedSql, "保存时不能改写引号、注释或 SQL 文本");
  assert.deepEqual(saved().tables[0].source.query_context, {
    connection_id: "functions_impala",
    schema_name: "archive",
  });

  assert.deepEqual(saved().tables[0].source.inputs ?? [], []);
  await page.goto(base + "/admin/collections/edit?id=function_reference");
  await page.getByRole("tab", { name: "数据来源", exact: true }).click();
  await page.getByRole("button", { name: "编辑查询", exact: true }).click();
  await builder
    .getByRole("combobox", { name: "数据库", exact: true })
    .getByText("archive", { exact: true })
    .waitFor();
  assert.equal(await builder.locator(".cm-content").innerText(), reportedSql);
  console.log("✓ 准备查询器：三库同名裸表、显式来源与数据库、切换方言、保存和重开恢复");

  await page.setViewportSize({ width: 800, height: 900 });
  await reference(builder).waitFor({ state: "hidden" });
  assert.match(await builder.getByTestId("sql-engine").innerText(), /Impala 测试库/);
  console.log("✓ 准备查询器：双引号/注释 SQL 原样保留，仍显示 Impala，窄屏不占编辑器宽度");
  await page.setViewportSize({ width: 1440, height: 900 });
  assert.deepEqual(errors, []);
  console.log("PASS: SQL 函数参考");
} catch (error) {
  await page.screenshot({ path: "/tmp/sql-function-reference-smoke-fail.png" });
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser.close();
}
