import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createCodeFixture, fulfillCode, selectChange } from "./code-fixtures.mjs";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const browser = await chromium.launch();
const page = await browser.newPage({ locale: "zh-CN", viewport: { width: 1440, height: 1000 } });
page.setDefaultTimeout(30_000);
await installVisualFixtures(page.context());
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
page.on("dialog", (dialog) => dialog.accept());
const columns = [
  { column: "id", type: "integer", nullable: false },
  { column: "amount", type: "decimal", precision: 38, scale: 6 },

  ...Array.from({ length: 24 }, (_, i) => ({ column: `dim_${i}`, type: "string" })),
  { column: "note", type: "string" },
];
const wide = Object.fromEntries(Array.from({ length: 24 }, (_, i) => [`dim_${i}`, `维度值 ${i}`]));
const allRows = Array.from({ length: 450 }, (_, id) => ({
  id,
  amount: "12345678901234567890.123456",
  ...wide,
  note: "超长备注文本".repeat(40),
}));
let record = {
  draft: {
    id: "pages_smoke",
    name: "SQL 与完整预览",


    space_id: null,
    tables: [
      {
        id: "calendar",
        name: "源数据",
        source: { kind: "date_table", start: "2024-01-01", end: "2024-12-31", grain: "day" },
        columns,
        grain: ["id"],
        storage_mode: "materialized",
        readiness: "never_refreshed",
      },
    ],
  },
};


const code = createCodeFixture({ datasets: { pages_smoke: record.draft } });
await selectChange(page.context(), {
  tenant: undefined,
  actorType: "user",
  actorId: "visual-review",
  spaceId: "visual-space",
  changeId: code.openChange(),
});
const saved = () => code.resources.get("dataset/pages_smoke").definition;







async function editorShows(page, text) {
  await page.waitForFunction(
    (expected) => document.querySelector(".cm-content")?.innerText.trim() === expected,
    text,
  );
}


const columnMenu = (column) =>
  page.locator('[data-slot="popover-content"][data-state="open"]').filter({
    has: page.getByLabel(`搜索 ${column} 的值`, { exact: true }),
  });

let executions = 0;
let queryTable = "calendar";
let failPage = true;
await page.route("**/api/v1/**", async (route) => {
  const req = route.request(),
    url = new URL(req.url()),
    path = url.pathname.replace("/api/v1", "");
  const reply = (body, status = 200) =>
    route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  if (path === "/datasets")
    return reply(
      ["valuation", "other_domain"].map((domain_id) => ({
        id: `${domain_id}_permissions`,
        name: `${domain_id} 权限演示表`,
        table: "demo_sales_permissions",
        domain_id,
        space_id: null,
        columns,
        primary_key: ["id"],
      })),
    );
  const previewing = path.match(/\/preview\/datasets\/pages_smoke\/tables\/([^/]+)$/);
  if (previewing && req.method() === "POST") {
    queryTable = previewing[1];
    executions++;
    return reply({ job_id: "page_job_" + executions }, 202);
  }
  let body;
  try {
    body = req.postDataJSON();
  } catch {}
  const handled = code.handle(req.method(), path, body);
  if (handled) return fulfillCode(route, handled);

  if (path === "/dataset-collections/pages_smoke")
    return reply({ draft: record.draft, draft_revision: 1, published_revision: 1 });
  if (path.endsWith("/pages_smoke/revisions")) return reply([]);
  if (path.endsWith("/pages_smoke/runs"))
    return reply(
      Array.from({ length: executions }, (_, i) => ({
        job_id: "page_job_" + (i + 1),
        kind: "preview",
        table_id: queryTable,
        status: "success",
        actor_id: "仲鹏博",
        started_at: "2026-09-20T10:00:0" + i + "Z",
        finished_at: "2026-09-20T10:00:0" + i + ".500Z",
        sql: "SELECT * FROM 源数据",
        error: "",
        row_count: 450,
      })).reverse(),
    );
  if (/\/jobs\/page_job_\d+\/values$/.test(path)) {
    const col = url.searchParams.get("column");
    const term = url.searchParams.get("search") || "";
    const all = [...new Set(allRows.map((row) => String(row[col])))]
      .filter((v) => v.includes(term))
      .sort();
    return reply({
      column: col,
      values: all.slice(0, 200),
      distinct: all.length,
      truncated: all.length > 200,
    });
  }
  if (/\/jobs\/page_job_\d+\/rows$/.test(path)) {
    const current = Number(url.searchParams.get("page"));
    const size = Number(url.searchParams.get("page_size"));
    assert.ok([100, 200, 500, 1000].includes(size), "每页行数只给这几档");


    const sortBy = url.searchParams.get("sort") || "";
    const desc = url.searchParams.get("direction") === "desc";
    const conditions = JSON.parse(url.searchParams.get("filters") || "[]");
    let matching = allRows;
    for (const item of conditions)
      matching = matching.filter((row) => String(row[item.column]).includes(item.values[0]));
    if (sortBy)
      matching = [...matching].sort((a, b) =>
        desc ? Number(b[sortBy]) - Number(a[sortBy]) : Number(a[sortBy]) - Number(b[sortBy]),
      );
    if (current === 2 && failPage) {
      failPage = false;
      return reply({ detail: "分页暂时失败" }, 503);
    }
    return reply({
      columns,
      rows: matching.slice((current - 1) * size, current * size),
      total_rows: 450,
      matched_rows: matching.length,
      page: current,
      page_size: size,
    });
  }
  if (/\/jobs\/page_job_\d+$/.test(path))
    return reply({
      job_id: path.split("/").at(-1),
      collection_id: "pages_smoke",
      table_id: queryTable,
      kind: "preview",
      status: "success",
      result: { columns, rows: allRows.slice(0, 200), total_rows: 450, page: 1, page_size: 200 },
    });
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method())) return route.abort();
  return route.fallback();
});
try {
  await page.goto(base + "/admin/collections/edit?id=pages_smoke");
  const preview = page.getByRole("region", { name: "数据预览", exact: true });
  await preview.getByText("第 1 / 3 页", { exact: true }).waitFor();
  assert.equal(executions, 1, "打开即自动执行一次，不要求用户先点预览");
  assert.equal(await preview.locator("tbody tr").count(), 200);
  await preview.getByRole("button", { name: "下一页", exact: true }).click();
  await preview.getByRole("button", { name: "重试本页", exact: true }).click();
  await preview.getByRole("cell", { name: "200", exact: true }).waitFor();
  assert.equal(await preview.locator("tbody tr").count(), 200);
  await preview.getByLabel("跳转页码", { exact: true }).fill("3");
  await preview.getByRole("button", { name: "跳转", exact: true }).click();
  await preview.getByRole("cell", { name: "449", exact: true }).waitFor();
  assert.equal(await preview.locator("tbody tr").count(), 50);
  assert.ok(await preview.getByRole("button", { name: "下一页", exact: true }).isDisabled());
  assert.equal(executions, 1, "翻页不重新执行 SQL");

  await preview.getByLabel("每页行数").click();
  await page.getByRole("option", { name: "每页 500 行", exact: true }).click();
  await preview.getByText("第 1 / 1 页", { exact: true }).waitFor();
  assert.equal(await preview.locator("tbody tr").count(), 450, "450 行一页装得下");
  await preview.getByLabel("每页行数").click();
  await page.getByRole("option", { name: "每页 200 行", exact: true }).click();
  await preview.getByText("第 1 / 3 页", { exact: true }).waitFor();
  assert.equal(await preview.locator("tbody tr").count(), 200);


  await preview.getByText("第 1 / 3 页", { exact: true }).waitFor();


  await preview.getByRole("button", { name: "筛选 id" }).click();
  await columnMenu("id").getByRole("button", { name: "以降序排序", exact: true }).click();
  await preview.getByRole("rowheader", { name: "1", exact: true }).waitFor();
  assert.equal(
    await preview.locator("tbody tr").first().locator("td").first().innerText(),
    "449",
    "倒序要跨整份结果，不是只排屏幕上这一页",
  );


  await preview.getByRole("button", { name: "筛选 dim_0" }).click();

  const menu = columnMenu("dim_0");
  await menu.getByText("（全选）", { exact: true }).waitFor();
  await menu.getByText("维度值 0", { exact: true }).waitFor();
  await menu.getByRole("button", { name: "清除所有筛选", exact: true }).click();


  await preview.getByRole("button", { name: "筛选 id" }).click();
  await columnMenu("id").getByPlaceholder("数值").fill("44");
  await columnMenu("id").getByRole("button", { name: "应用条件", exact: true }).click();
  await preview.getByText(/筛出 \d+ \/ 共 450 行/).waitFor();
  await preview.getByRole("button", { name: /清除筛选和排序/ }).click();
  await preview.getByText("27 列 · 共 450 行", { exact: true }).waitFor();
  const pagerBox = await preview.getByRole("button", { name: "下一页", exact: true }).boundingBox();
  assert.ok(pagerBox && pagerBox.y + pagerBox.height < 1000, "分页按钮始终位于可见工作区");
  const scrollers = await preview.evaluate(
    (root) =>
      [...root.querySelectorAll("*")].filter((el) => {
        const style = getComputedStyle(el);
        return /auto|scroll/.test(style.overflowX) || /auto|scroll/.test(style.overflowY);
      }).length,
  );
  assert.equal(scrollers, 1, "预览区只能有一个滚动容器：套两层的话横向溢出被内层吃掉");
  const box = preview.locator('[data-slot="table-container"]');
  const geometry = await box.evaluate((el) => ({
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
    bottom: el.getBoundingClientRect().bottom,
  }));
  assert.ok(geometry.scrollWidth > geometry.clientWidth + 1, "宽表必须横向可滚");
  assert.ok(geometry.bottom <= 1000, "横向滚动条跟着可视区，不在整张表的最底下");
  await box.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  const [head, container] = [
    await preview.locator("thead th").first().boundingBox(),
    await box.boundingBox(),
  ];
  assert.ok(Math.abs(head.y - container.y) < 2, "纵向滚到底，表头仍吸在容器顶部");



  const rowBox = await preview.locator("tbody tr").first().boundingBox();
  assert.ok(rowBox.height < 30, `预览行高应压到 30px 以内，实际 ${rowBox.height}`);
  const note = await preview.locator("tbody tr").first().locator("td").last().boundingBox();
  assert.ok(note.width < 400, "超长文本列被列宽上限截住，不会把表撑到看不完");
  await box.evaluate((el) => {
    el.scrollTop = 0;
  });
  await page.screenshot({ path: "/tmp/preparation-pagination.png" });
  const left = page.getByRole("navigation", { name: "数据集表列表" });
  await left.getByRole("button", { name: "删除表 源数据", exact: true }).waitFor();
  await page.getByRole("button", { name: "添加数据", exact: true }).click();

  const picker = page.getByRole("dialog");
  await picker.getByText("选一种方式把数据带进这个数据集。").waitFor();

  assert.ok(
    await picker.getByRole("button", { name: /数据源连接表（未开放）/ }).isDisabled(),
    "未开放的来源要留在列表里、但点不动",
  );
  await picker.getByRole("button", { name: /^SQL 查询/ }).click();

  const builder = page.getByRole("dialog", { name: "SQL 查询器" });
  await builder.waitFor();
  const editor = builder.locator('.cm-content[contenteditable="true"]');

  await editor.click();
  await page.keyboard.insertText("SELECT 1");
  await editorShows(page, "SELECT 1");
  assert.ok(
    await builder.getByRole("button", { name: /^运行/ }).isDisabled(),
    "SQL 没引用任何已知的表时不该能运行",
  );
  assert.ok(
    await builder.getByRole("button", { name: /下一步/ }).isDisabled(),
    "没跑通就不该能存——存一段自己都没跑过的查询，等于把错误留到刷新那一刻",
  );


  await editor.click();
  await editor.press("ControlOrMeta+A");
  await page.keyboard.press("Backspace");
  await builder.getByRole("button", { name: "本数据集的表" }).click();
  const sourceTable = builder.getByRole("button", { name: /源数据/ });
  await sourceTable.hover();
  const columnFilter = page.getByRole("textbox", { name: "搜索 源数据 的列" });
  await columnFilter.waitFor();
  await columnFilter.fill("amount");
  const columnPreview = page.locator('[data-slot="popover-content"]').filter({ has: columnFilter });
  assert.equal(await columnPreview.locator("tbody tr").count(), 1, "列搜索只保留匹配字段");
  await columnPreview.getByRole("button", { name: "关闭列预览" }).click();
  await sourceTable.click();
  await editorShows(page, "SELECT * FROM 源数据");

  const sql = "WITH daily AS (SELECT * FROM 源数据) SELECT * FROM daily ORDER BY id";
  await editor.click();
  await editor.press("ControlOrMeta+A");
  await page.keyboard.insertText(sql);
  await editorShows(page, sql);

  await builder.getByRole("button", { name: /^运行/ }).click();
  await builder.getByText("第 1 / 3 页", { exact: true }).waitFor();
  assert.equal(executions, 2, "运行要真的跑一次");

  assert.equal(saved().tables.length, 2, "一段查询只产出一张表");
  assert.equal(saved().tables[1].source.kind, "sql");
  assert.equal(saved().tables[1].source.sql, sql);


  assert.deepEqual(saved().tables[1].source.inputs, [{ alias: "源数据", table_id: "calendar" }]);

  const previewTab = builder.getByRole("tab", { name: "数据预览", exact: true });
  await page.screenshot({ path: "/tmp/sql-builder-layout.png" });
  const tabStyle = await previewTab.evaluate((el) => ({
    fontSize: parseFloat(getComputedStyle(el).fontSize),
    height: el.getBoundingClientRect().height,
  }));
  assert.ok(tabStyle.fontSize <= 12 && tabStyle.height <= 30, "结果页签应紧凑，给表格留空间");
  const editorPane = builder.getByTestId("sql-editor-pane");
  const resultsPane = builder.getByTestId("sql-results-pane");
  const editorBefore = await editorPane.boundingBox();
  assert.ok(
    (await resultsPane.boundingBox()).height > editorBefore.height,
    "默认让结果区占更多空间",
  );
  const divider = builder.getByRole("separator", { name: "调整 SQL 编辑器与结果区高度" });
  const grip = await divider.boundingBox();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2 - 70, { steps: 12 });
  await page.mouse.up();
  assert.ok(
    (await editorPane.boundingBox()).height < editorBefore.height - 40,
    "拖拽应改变区域比例",
  );
  await divider.focus();
  const draggedHeight = (await editorPane.boundingBox()).height;
  await divider.press("ArrowDown");
  assert.ok((await editorPane.boundingBox()).height > draggedHeight, "分隔条也支持键盘调整");
  const resizedHeight = (await editorPane.boundingBox()).height;
  const builderPreview = builder.getByRole("region", { name: "数据预览", exact: true });
  await builderPreview.getByRole("button", { name: "下一页", exact: true }).click();
  await builderPreview.getByRole("cell", { name: "200", exact: true }).waitFor();
  const beforeFullscreen = executions;
  await page.screenshot({ path: "/tmp/sql-builder-resizable.png" });
  await builder.getByRole("button", { name: "全屏展示数据", exact: true }).click();
  await builder.getByRole("button", { name: "退出全屏", exact: true }).waitFor();
  const fullscreenBox = await builder.boundingBox();
  assert.ok(fullscreenBox.width >= 1438 && fullscreenBox.height >= 998, "数据全屏应覆盖浏览器视口");
  await builderPreview.getByRole("cell", { name: "200", exact: true }).waitFor();
  assert.equal(executions, beforeFullscreen, "切换全屏不得重新执行查询");
  await builderPreview.getByRole("button", { name: "筛选 id" }).click();
  await columnMenu("id").getByRole("button", { name: "以降序排序", exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await builder.getByRole("button", { name: "退出全屏", exact: true }).waitFor();
  await page.screenshot({ path: "/tmp/sql-builder-fullscreen.png" });

  await page.waitForFunction(
    () => !document.querySelector('[data-slot="popover-content"][data-state="closed"]'),
  );
  await page.keyboard.press("Escape");
  await builder.getByRole("button", { name: "全屏展示数据", exact: true }).waitFor();
  await editorShows(page, sql);
  assert.ok(
    Math.abs((await editorPane.boundingBox()).height - resizedHeight) < 3,
    "退出全屏恢复拖拽比例",
  );
  await builderPreview.getByRole("cell", { name: "200", exact: true }).waitFor();
  await builder.getByRole("button", { name: "全屏展示数据", exact: true }).click();
  await builder.getByRole("button", { name: "退出全屏", exact: true }).click();
  assert.equal(executions, beforeFullscreen);
  await builderPreview.getByRole("button", { name: "上一页", exact: true }).click();
  await builderPreview.getByRole("cell", { name: "0", exact: true }).waitFor();

  const resizedGrip = await divider.boundingBox();
  await page.mouse.move(resizedGrip.x + resizedGrip.width / 2, resizedGrip.y);
  await page.mouse.down();
  await page.mouse.move(resizedGrip.x + resizedGrip.width / 2, resizedGrip.y + 600, { steps: 12 });
  await page.mouse.up();
  const smallestResults = await resultsPane.boundingBox();
  const compactPager = await builderPreview
    .getByRole("button", { name: "下一页", exact: true })
    .boundingBox();
  assert.ok(
    compactPager.y + compactPager.height <= smallestResults.y + smallestResults.height,
    "结果区缩到最小时分页仍可见",
  );
  const lowestGrip = await divider.boundingBox();
  await page.mouse.move(lowestGrip.x + lowestGrip.width / 2, lowestGrip.y);
  await page.mouse.down();
  await page.mouse.move(resizedGrip.x + resizedGrip.width / 2, resizedGrip.y, { steps: 12 });
  await page.mouse.up();



  await builder.getByRole("tab", { name: "执行记录", exact: true }).click();
  const log = builder.getByRole("tabpanel");
  await log.getByText("仲鹏博", { exact: true }).first().waitFor();
  await log.getByText("SELECT * FROM 源数据", { exact: true }).first().waitFor();
  await log.getByText("成功", { exact: true }).first().waitFor();
  await log.getByText("耗时 0.5s", { exact: true }).first().waitFor();
  await builder.getByRole("tab", { name: "数据预览", exact: true }).click();


  await editor.click();
  await page.keyboard.press("ControlOrMeta+Enter");
  await builder.getByText("第 1 / 3 页", { exact: true }).waitFor();
  assert.equal(executions, 3, "Ctrl+Enter 走的是同一条链路");



  await builder.getByRole("button", { name: /下一步/ }).click();
  const storage = builder.getByRole("region", { name: "存储与字段" });
  await storage.getByText("dim_23", { exact: true }).waitFor();
  assert.equal(await storage.getByRole("checkbox").count(), 0, "结果唯一键默认收在「高级」里");

  assert.equal(await storage.getByRole("radio").count(), 1, "平台来源只能本地物化");
  assert.equal(await storage.getByRole("radio", { name: /^本地物化/ }).isChecked(), true);
  await storage.getByRole("button", { name: /高级/ }).click();
  await storage.getByRole("checkbox", { name: "id", exact: true }).click();

  await builder.getByRole("button", { name: "上一步", exact: true }).click();
  await builder.getByText("第 1 / 3 页", { exact: true }).waitFor();
  assert.equal(executions, 3, "回到上一步不重跑");
  await builder.getByRole("button", { name: /下一步/ }).click();
  assert.equal(await storage.getByRole("radio", { name: /^本地物化/ }).isChecked(), true);
  assert.equal(await storage.getByRole("checkbox", { name: "id", exact: true }).isChecked(), true);


  await builder.getByRole("button", { name: "完成", exact: true }).click();
  await builder.waitFor({ state: "detached" });
  await preview.getByText("第 1 / 3 页", { exact: true }).waitFor();
  for (let i = 0; i < 100; i++) {
    const t = saved().tables.find((table) => table.source.kind === "sql");
    if (t?.storage_mode === "materialized") break;
    await page.waitForTimeout(100);
  }
  const stored = saved().tables.find((table) => table.source.kind === "sql");
  assert.equal(stored.storage_mode, "materialized");
  assert.equal(stored.readiness, "never_refreshed");
  assert.deepEqual(stored.grain, ["id"]);
  assert.deepEqual(
    stored.columns.map((c) => c.column),
    columns.map((c) => c.column),
    "字段结构取自运行结果",
  );
  assert.equal(stored.columns.find((c) => c.column === "id").nullable, false, "唯一键列不可空");
  assert.equal(executions, 3, "「完成」不重跑");
  assert.equal(
    await preview.getByText("定义已修改", { exact: false }).count(),
    0,
    "「完成」之后结果不算过期",
  );



  await left.locator("button").filter({ hasText: "源数据" }).click();
  await preview.getByText("第 1 / 3 页", { exact: true }).waitFor();
  const ran = executions;
  await left.locator("button").filter({ hasText: "SQL 查询" }).click();
  await preview.getByText("第 1 / 3 页", { exact: true }).waitFor();
  assert.equal(executions, ran, "切回已经跑过的表不该重跑预览");


  await page.getByRole("tab", { name: "数据来源", exact: true }).click();
  await page.getByText(sql, { exact: true }).waitFor();
  await page.getByRole("button", { name: /编辑查询/ }).click();
  const again = page.getByRole("dialog", { name: "SQL 查询器" });
  await again.waitFor();
  await editorShows(page, sql);
  await again.getByRole("button", { name: "取消" }).click();
  await again.waitFor({ state: "detached" });

  await left.locator("button").filter({ hasText: "SQL 查询" }).waitFor();
  await page.getByRole("tab", { name: "数据预览", exact: true }).click();
  await left.getByRole("button", { name: "删除表 SQL 查询", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "移除", exact: true }).click();
  assert.equal(await left.getByRole("button", { name: "删除表 SQL 查询", exact: true }).count(), 0);


  await page.getByRole("button", { name: "添加数据", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^SQL 查询/ })
    .click();
  await builder.waitFor();
  await builder.getByRole("button", { name: "demo_sales_permissions" }).first().click();
  await editorShows(page, "SELECT * FROM valuation.demo_sales_permissions");
  await builder.getByRole("button", { name: /^运行/ }).click();
  await builder.getByText("第 1 / 3 页", { exact: true }).waitFor();
  const platformQuery = saved().tables.find((table) => table.source.kind === "sql");
  assert.equal(platformQuery.source.sql, "SELECT * FROM valuation.demo_sales_permissions");
  assert.deepEqual(platformQuery.source.inputs, [
    { alias: "demo_sales_permissions", table_asset_id: "valuation_permissions" },
  ]);
  await builder.getByRole("button", { name: /下一步/ }).click();
  await builder.getByRole("button", { name: "完成", exact: true }).click();
  await builder.waitFor({ state: "detached" });
  await left.getByRole("button", { name: "删除表 SQL 查询", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "移除", exact: true }).click();


  await page.getByRole("button", { name: "添加数据", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^SQL 查询/ })
    .click();
  await page.getByRole("dialog", { name: "SQL 查询器" }).waitFor();
  await page
    .getByRole("dialog", { name: "SQL 查询器" })
    .getByRole("button", { name: "取消" })
    .click();
  await page.getByRole("dialog", { name: "SQL 查询器" }).waitFor({ state: "detached" });
  assert.equal(await left.getByRole("button", { name: "删除表 SQL 查询", exact: true }).count(), 0);

  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2),
    false,
  );
  assert.deepEqual(errors, []);
  console.log(
    "PASS: automatic preview, full 200/200/50 pagination, retry/jump, one snapshot, single scroll container + sticky head + column cap on a 27-column table, add-data dialog with gated options, SQL builder (write SQL freely, clicking a tree table inserts its name, bindings derived from the SQL text, run gated on resolvable tables, run log shows who/when/what/outcome, run and Ctrl+Enter share one execution path, 下一步 only after a green run, cancel leaves no stray table, switching tables reuses the cached run, 数据来源 shows and re-opens the same builder), left-row removal, mobile; writes intercepted",
  );
} catch (error) {
  console.error("FAILED:", error);
  console.error(
    "Popover state",
    await page.locator('[data-slot="popover-content"]').evaluateAll((nodes) =>
      nodes.map((node) => ({
        id: node.id,
        state: node.getAttribute("data-state"),
        text: node.textContent?.slice(0, 100),
      })),
    ),
    errors,
  );
  await page.screenshot({ path: "/tmp/preparation-sql-pages-failure.png" });
  throw error;
} finally {
  await browser.close();
}
