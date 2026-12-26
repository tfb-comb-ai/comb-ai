















import assert from "node:assert/strict";
import { chromium } from "playwright";

import { installModelFixtures } from "./semantic-model-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const SPACE = "visual-space";
const CATALOG = `/api/v1/spaces/${SPACE}/connections/reg-1/catalog`;
const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-gpu"],
  ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
});

const SQL_COLUMNS = [
  { column: "order_id", type: "string", nullable: true },
  { column: "amount", type: "decimal", nullable: true },
];
const RESULT = {
  columns: [
    { name: "order_id", type: "string" },
    { name: "amount", type: "decimal" },
  ],
  rows: [["A-001", "1234.50"]],
  row_count: 1,
  truncated: false,
  duration_ms: 12,
  versions: {},
};

try {
  const context = await browser.newContext({
    locale: "zh-CN",
    viewport: { width: 1440, height: 900 },
  });

  const state = await installModelFixtures(context, "wh_smoke", {
    mutate: (draft) => {
      draft.space_id = SPACE;
      draft.native = { cubes: [], views: [] };
      draft.bindings = {};
      draft.layout = {};
      draft.collections = ["col_sales"];
    },
  });

  const actions = ["view", "use", "create", "edit", "delete", "preview", "run", "publish"];
  await context.route(
    (url) => url.pathname === "/api/v1/spaces",
    (route) =>
      route.fulfill({
        json: [
          {
            id: SPACE,
            tenant_id: "default",
            name: "个人空间",
            kind: "personal",
            owner_id: "visual-review",
            owner_name: "设计验收",
            archived: false,
            revision: 1,
            permissions: [
              ...["tables", "datasets", "models", "workflows", "reports"].flatMap((m) =>
                [...actions, "schedule", "export", "share", "manage"].map((a) => `${m}.${a}`),
              ),
              "connections.use",
            ],
            member_count: 1,
            resource_count: 0,
          },
        ],
      }),
  );
  await context.route(
    (url) => url.pathname === `/api/v1/spaces/${SPACE}/connections`,
    (route) =>
      route.fulfill({
        json: [
          {

            id: "reg-1",
            connection_id: "impala_dw",
            name: "Impala 数仓",
            kind: "impala",
            source_space_id: SPACE,
            shared: false,
            all_tables: true,
            tables: [],
            excluded: [{ schema_name: "dw", name: "secret" }],
            preview_all: true,
            direct_query: true,
          },
          {
            id: "reg-3",
            connection_id: "doris_mart",
            name: "Doris 集市",
            kind: "doris",
            source_space_id: SPACE,
            shared: false,
            all_tables: true,
            tables: [],
            excluded: [],
            preview_all: true,
            direct_query: true,
          },
          {

            id: "reg-2",
            connection_id: "pg_ods",
            name: "业务库",
            kind: "postgresql",
            source_space_id: SPACE,
            shared: false,
            tables: [{ schema_name: "public", name: "not_direct", preview: true }],
            direct_query: false,
          },
        ],
      }),
  );

  await context.route(
    (url) => url.pathname.startsWith(CATALOG),
    (route) => {
      const url = new URL(route.request().url());
      const rest = url.pathname.slice(CATALOG.length);
      if (rest === "/schemas")
        return route.fulfill({
          json: [{ name: "dw", is_default: true }, { name: "ods" }],
        });
      if (rest === "/tables")
        return route.fulfill({
          json:
            url.searchParams.get("schema") === "ods"
              ? [{ name: "orders_raw" }]
              : [{ name: "fact_sales" }, { name: "dim_region" }],
        });
      return route.fulfill({
        json: {
          table: { name: rest.split("/").pop(), schema_name: url.searchParams.get("schema") },
          columns: [
            { name: "order_id", type: "STRING" },
            { name: "amount", type: "DECIMAL" },
          ],
          sample: [],
        },
      });
    },
  );
  const runs = [];
  await context.route(
    (url) => url.pathname === `/api/v1/spaces/${SPACE}/connections/reg-1/sql-run`,
    (route) => {
      const body = route.request().postDataJSON();
      runs.push(body);
      if (body.sql.includes("fact_salez"))
        return route.fulfill({
          status: 422,
          json: {
            error: {
              code: "INVALID_QUERY",
              message: "SQL 在数仓上执行失败：Table not found 'dw.fact_salez'",
            },
          },
        });
      if (body.sql.includes("restricted"))
        return route.fulfill({
          json: {
            columns: SQL_COLUMNS,
            skipped: [],
            result: null,
            hidden: "本空间没有预览这些表原始数据的权限：只显示列",
          },
        });
      return route.fulfill({
        json: { columns: SQL_COLUMNS, skipped: [], result: RESULT, hidden: "" },
      });
    },
  );

  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(base + "/models/edit?id=wh_smoke", { waitUntil: "networkidle" });
  const panel = page.locator('[data-workspace-panel="resources"]');

  await panel.getByText("数仓直连", { exact: true }).click({ timeout: 60_000 });
  await panel.getByRole("button", { name: "用 SQL 从「Doris 集市」添加表" }).waitFor();
  assert.equal(await panel.getByText("业务库").count(), 0, "没打开直连的连接不该列出来");
  assert.equal(await panel.getByText(/fact_sales|not_direct/).count(), 0, "左栏不逐张列表");


  await panel.getByRole("button", { name: "用 SQL 从「Impala 数仓」添加表" }).click();
  const ws = page.getByRole("dialog", { name: /用 SQL 添加表/ });
  await ws.waitFor();
  const typeSql = async (text) => {
    await ws.locator(".cm-content").click();
    await page.keyboard.press("Control+a");
    await page.keyboard.type(text);
  };

  await ws.getByRole("button", { name: "预览 fact_sales 的列" }).click();
  await ws.locator(".cm-content", { hasText: "SELECT * FROM dw.fact_sales" }).waitFor();
  await ws.getByLabel("表名").fill("fact_recent");
  const add = ws.getByRole("button", { name: "加入模型" });
  assert.ok(await add.isDisabled(), "没运行之前不能加入");


  await typeSql("SELECT order_id, amount FROM dw.fact_salez WHERE dt >= '2026-01-01'");
  await ws.getByRole("button", { name: "运行", exact: true }).click();
  await ws.getByText("Table not found 'dw.fact_salez'").first().waitFor();
  const SQL = "SELECT order_id, amount FROM dw.fact_sales WHERE dt >= '2026-01-01'";
  await typeSql(SQL);
  await ws.getByRole("button", { name: "运行", exact: true }).click();

  await ws.getByText("A-001").waitFor();
  await ws.getByText("1,234.5").waitFor();
  assert.equal(runs.at(-1).limit, 100);


  await ws.getByRole("tab", { name: "列与主键" }).click();
  await ws.locator("label", { hasText: "order_id" }).getByRole("checkbox").check();
  assert.ok(await add.isEnabled(), "跑通了、选了主键就能加入");


  const FINAL = SQL + " AND amount > 0";
  await typeSql(FINAL);
  await ws.getByText("SQL 改过了，请重新运行").first().waitFor();
  assert.ok(await add.isDisabled());
  await ws.getByRole("button", { name: "运行", exact: true }).click();
  await ws.getByRole("tab", { name: "列与主键" }).click();
  assert.ok(
    await ws.locator("label", { hasText: "order_id" }).getByRole("checkbox").isChecked(),
    "已选的主键还在结果里：保留",
  );


  await ws.getByRole("tab", { name: "执行记录" }).click();
  const log = ws.getByRole("list", { name: "执行记录" });
  assert.equal(await log.getByRole("listitem").count(), 3);
  await log.getByRole("listitem").nth(2).getByRole("button").click();
  await ws.locator(".cm-content", { hasText: "fact_salez" }).waitFor();
  await log.getByRole("listitem").nth(0).getByRole("button").click();
  await ws.locator(".cm-content", { hasText: "amount > 0" }).waitFor();
  assert.ok(await add.isEnabled(), "放回的就是最后一次跑通的 SQL：不用重跑");


  await typeSql("SELECT order_id, amount FROM dw.restricted");
  await ws.getByRole("button", { name: "运行", exact: true }).click();
  await ws.locator("label", { hasText: "order_id" }).waitFor();
  await ws.getByRole("tab", { name: "数据预览" }).click();
  await ws.getByText("本空间没有预览这些表原始数据的权限：只显示列").waitFor();
  await ws.getByRole("tab", { name: "执行记录" }).click();
  await log.getByRole("listitem").nth(1).getByRole("button").click();
  await ws.locator(".cm-content", { hasText: "amount > 0" }).waitFor();
  await ws.getByRole("button", { name: "运行", exact: true }).click();
  await ws.getByText("A-001").waitFor();
  await add.click();
  await page.locator('.react-flow__node[data-id="fact_recent"]').waitFor();
  await page.getByText("直连 · 实时").waitFor();


  await panel.getByRole("button", { name: "添加 订单" }).click();
  await page
    .getByText(/一个模型只能有一个数据源/)
    .first()
    .waitFor();
  assert.equal(await page.locator('.react-flow__node[data-id="orders"]').count(), 0);


  await page
    .locator('section[aria-label="模型中的表"]')
    .getByRole("button", { name: "编辑 fact_recent" })
    .click();
  const editTable = page.getByRole("dialog", { name: "编辑表" });
  await editTable.getByText("数仓 SQL").waitFor();
  await editTable.getByText(FINAL).waitFor();
  await editTable.getByRole("button", { name: "修改 SQL" }).click();
  const edit = page.getByRole("dialog", { name: /修改 SQL/ });
  await edit.locator(".cm-content", { hasText: "amount > 0" }).waitFor();
  const EDITED = FINAL.replace("2026-01-01", "2026-06-01");
  await edit.locator(".cm-content").click();
  await page.keyboard.press("Control+a");
  await page.keyboard.type(EDITED);
  await edit.getByRole("button", { name: "运行", exact: true }).click();
  await edit.getByText("A-001").waitFor();
  await edit.getByRole("button", { name: "应用" }).click();
  await editTable.getByText(EDITED).waitFor();
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.waitForFunction(() => document.body.innerText.includes("已保存到草稿"));
  assert.deepEqual(state.puts.at(-1).bindings.fact_recent, {
    registration_id: "reg-1",
    schema_name: "",
    sql: EDITED,
    primary_key: ["order_id"],
    columns: SQL_COLUMNS,
  });
  const cube = state.puts.at(-1).native.cubes.find((c) => c.name === "fact_recent");
  assert.ok(
    cube.dimensions.find((d) => d.name === "order_id")?.primary_key,
    "主键列标成 primary_key",
  );
  assert.deepEqual(errors, [], `页面报错：${errors.join("\n")}`);
  await context.close();
  console.log("✅ semantic-model-warehouse-smoke 通过");
} finally {
  await browser.close();
}
