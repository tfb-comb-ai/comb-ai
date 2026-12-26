



import assert from "node:assert/strict";
import { chromium } from "playwright";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const browser = await chromium.launch(
  process.env.CHROME ? { executablePath: process.env.CHROME, args: ["--no-sandbox"] } : {},
);
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  locale: "zh-CN",
});
await installVisualFixtures(context);
const page = await context.newPage();
page.setDefaultTimeout(90_000);
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const posts = [];
const validations = [];

let slowNext = null;
const STALE = "STALE_ROW_7731";

const reply = (route, body, status = 200) =>
  route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
await page.route("**/api/v1/**", async (route) => {
  const url = new URL(route.request().url());
  const path = url.pathname.replace("/api/v1", "");
  const method = route.request().method();
  if (path === "/connections")
    return reply(route, [
      {
        spec: {
          id: "c_mysql",
          name: "销售库",
          kind: "mysql",
          dsn: "x",
          default_schema: "sales",
          enabled: true,
        },
      },
      {
        spec: {
          id: "c_hive",
          name: "数仓",
          kind: "hive",
          dsn: "x",
          default_schema: "default",
          enabled: true,
        },
      },
    ]);
  if (path === "/connections/c_mysql/schemas")
    return reply(route, [
      { name: "sales", is_default: true },
      { name: "Dim", is_default: false },
    ]);
  if (path === "/connections/c_hive/schemas")
    return reply(route, [{ name: "default", is_default: true }]);
  if (path === "/connections/c_mysql/tables")
    return reply(
      route,
      url.searchParams.get("schema") === "Dim"
        ? [{ name: "cust", kind: "table", schema_name: "Dim" }]
        : [{ name: "orders", kind: "table", schema_name: "sales", comment: "订单" }],
    );
  if (path === "/connections/c_mysql/tables/orders")
    return reply(route, {
      table: { name: "orders" },
      columns: [
        { name: "id", type: "int", comment: "主键" },
        { name: "amount", type: "decimal", comment: "" },
      ],
      sample: [],
    });

  if (path === "/datasets")
    return reply(
      route,
      ["ds_a", "ds_b"].map((id) => ({
        id,
        name: id,
        table: "orders",
        primary_key: ["id"],
        columns: [{ column: "id", type: "string", nullable: false }],
      })),
    );
  if (path === "/sql/schema")
    return reply(route, {
      datasets: [
        {
          name: "orders",
          label: "订单",
          source_id: "ds_a",
          database: "fund",
          conflict_with: [],
          columns: [{ name: "id", type: "string", label: "编号" }],
        },
        { name: "orders", source_id: "ds_b", database: "energy", conflict_with: [], columns: [] },
      ],
    });
  if (path === "/sql/history")
    return reply(route, [
      {
        id: "h1",
        sql: "SELECT 1 FROM sales.orders",
        version_spec: null,
        source_kind: "connection",
        connection_id: "c_mysql",
        status: "success",
        row_count: 1,
        duration_ms: 3,
        error: null,
        executed_at: new Date().toISOString(),
      },
      {
        id: "h2",
        sql: "SELECT 2",
        version_spec: null,
        source_kind: null,
        connection_id: null,
        status: "success",
        row_count: 1,
        duration_ms: 3,
        error: null,
        executed_at: new Date().toISOString(),
      },
    ]);

  if (path === "/sql/validate" && method === "POST") {
    const { sql } = route.request().postDataJSON();
    validations.push(sql);
    return reply(
      route,
      /amonut/.test(sql)
        ? { ok: false, error: 'Binder Error: Referenced column "amonut" not found in FROM clause!' }
        : { ok: true },
    );
  }
  if (path === "/sql/count" && method === "POST") {

    await new Promise((resolve) => setTimeout(resolve, 800));
    return reply(route, { total: 12345 });
  }
  if (path === "/sql" && method === "POST") {
    posts.push(route.request().postDataJSON());
    const slow = slowNext;
    slowNext = null;
    if (slow) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      if (slow === "fail") return reply(route, { detail: "慢查询在旧来源上失败了" }, 400);
      return reply(route, {
        columns: [{ name: "stale", type: "VARCHAR", label: "stale" }],
        rows: [[STALE]],
        row_count: 1,
        truncated: false,
        duration_ms: 1500,
        versions: {},
        live_sources: {},
      });
    }

    const many = posts.at(-1)?.sql?.includes("many_values");
    return reply(route, {
      columns: [{ name: "x", type: "integer", label: "x" }],
      rows: many ? Array.from({ length: 40 }, (_, i) => [i + 1]) : [[1]],
      row_count: many ? 40 : 1,

      truncated: many,
      duration_ms: 2,
      versions: {},
      live_sources: {},
    });
  }
  return route.fallback();
});

const wait = (ms) => page.waitForTimeout(ms);
const step = (text) => console.log(`✓ ${text}`);
const mod = process.platform === "darwin" ? "Meta" : "Control";
const editor = () => page.locator(".cm-content").first();
const typeInEditor = async (text) => {
  await editor().click();
  await page.keyboard.press(`${mod}+A`);
  await page.keyboard.press("Backspace");
  if (text) await page.keyboard.type(text);
  await page.waitForFunction((expected) => {
    const actual = document.querySelector(".cm-content")?.innerText;
    return actual !== undefined && (expected ? actual === expected : actual.trim() === "");
  }, text);
};
const editorText = () => editor().innerText();
const sourceSelect = () => page.getByRole("combobox", { name: "来源" });
const pickSource = async (name) => {
  await sourceSelect().click();
  await page.getByRole("option", { name }).click();
};
const resultsPanel = () => page.locator('[data-workspace-panel="results"]');
const statusBar = () => page.locator('[data-slot="workspace-statusbar"]');

try {
  await page.goto(`${base}/sql`);
  await editor().waitFor();
  await wait(1500);


  assert.equal(await page.locator("h1.minimal-doc-title").count(), 0, "顶部大标题还在");
  const layout = await page.evaluate(() => {
    const box = (selector) => document.querySelector(selector).getBoundingClientRect();
    const root = document.querySelector(".minimal-dots");
    const workspace = box(".responsive-workspace");
    const resources = box('[data-workspace-panel="resources"]');
    return {
      overflow: document.documentElement.scrollHeight - window.innerHeight,
      scrollHeight: document.documentElement.scrollHeight,
      innerHeight: window.innerHeight,

      contentBottom:
        root.getBoundingClientRect().bottom - parseFloat(getComputedStyle(root).paddingBottom),

      ringRoom: {
        left: resources.left - workspace.left,
        bottom: workspace.bottom - resources.bottom,
      },
      workspaceHeight: workspace.height,
    };
  });
  assert.ok(
    layout.overflow <= 0,
    `页面有纵向滚动条（超出 ${layout.overflow}px），调 lg:h-[calc(100dvh-…)]`,
  );
  const bar = await statusBar().boundingBox();
  assert.ok(bar && bar.y + bar.height <= 900, "状态栏不在可视区内");
  const slack = layout.contentBottom - (bar.y + bar.height);
  assert.ok(slack >= 0 && slack <= 2, `状态栏没贴底：离内容区底边 ${slack}px`);
  assert.ok(
    layout.ringRoom.left >= 1 && layout.ringRoom.bottom >= 1,
    `左栏的边被裁掉：${JSON.stringify(layout.ringRoom)}`,
  );
  const px = (value) => `${Math.round(value * 10) / 10}px`;
  step(
    `布局：没有大标题、没有纵向滚动条（scrollHeight ${layout.scrollHeight} / innerHeight ${layout.innerHeight}）、` +
      `工作区高 ${px(layout.workspaceHeight)}、状态栏 y=${px(bar.y)} h=${px(bar.height)}，` +
      `离内容区底边 ${px(slack)}、离视口底边 ${px(900 - bar.y - bar.height)}、左栏的边没被裁`,
  );


  await page
    .getByRole("button", { name: /平台数据表/ })
    .first()
    .waitFor();
  await typeInEditor("");
  await page.getByRole("button", { name: "预览 orders 的列" }).first().click();
  await wait(300);

  assert.match(await editorText(), /^SELECT \* FROM (fund|energy)\.orders$/);
  assert.doesNotMatch(await editorText(), /平台数据表/);
  await page.getByRole("button", { name: "预览 orders 的列" }).first().click();
  await wait(300);
  assert.equal((await editorText()).match(/\.orders/g)?.length, 2, "再点一次只插表名");
  assert.equal((await editorText()).match(/SELECT/g)?.length, 1, "再点一次不该再给起手式");
  step("平台来源：空编辑器点表给 SELECT * FROM 业务域.表，再点只插表名，不带来源");


  await page.getByRole("button", { name: "销售库" }).first().click();
  await page.getByText("Dim", { exact: true }).first().waitFor();
  assert.match(await sourceSelect().innerText(), /销售库/, "点树里的连接没切换来源选择器");
  await typeInEditor("");
  await page.getByRole("button", { name: "预览 orders 的列" }).last().click();
  await wait(300);
  assert.match(await editorText(), /sales\.orders/);
  assert.doesNotMatch(await editorText(), /销售库/);
  await page.getByRole("button", { name: "执行" }).click();
  await wait(800);
  assert.equal(posts.at(-1)?.connection_id, "c_mysql", "执行请求没带来源");
  step("连接来源：库列表可见，SQL 只有库.表，执行请求带 connection_id");


  for (const outcome of ["ok", "fail"]) {
    await pickSource("平台数据表");
    await wait(300);
    await typeInEditor("SELECT 42");
    slowNext = outcome;
    const before = posts.length;
    await page.getByRole("button", { name: "执行" }).click();
    for (let i = 0; i < 20 && posts.length === before; i++) await wait(50);
    assert.equal(posts.length, before + 1, "慢查询没发出去");
    assert.equal(posts.at(-1)?.connection_id, undefined, "平台来源的请求不该带 connection_id");
    await pickSource("销售库");
    assert.match(await statusBar().innerText(), /销售库/, "切来源后状态栏没跟着变");
    await wait(2500);
    const panel = await resultsPanel().innerText();
    assert.doesNotMatch(panel, new RegExp(STALE), `旧来源的结果落到了新来源下：${panel}`);
    assert.doesNotMatch(panel, /\b1\s*行/, "结果区有旧结果的行数");
    const toasts = await page.locator("[data-sonner-toast]").allInnerTexts();
    assert.ok(
      !toasts.some((t) => t.includes("执行失败")),
      `旧来源的失败提示弹出来了：${toasts.join(" | ")}`,
    );
    assert.match(await statusBar().innerText(), /销售库/);
  }

  await typeInEditor("SELECT 43");
  slowNext = "ok";
  await page.getByRole("button", { name: "执行" }).click();
  await resultsPanel().getByText(STALE).waitFor({ timeout: 5000 });
  slowNext = "fail";
  await page.getByRole("button", { name: "执行" }).click();
  await page
    .locator("[data-sonner-toast]", { hasText: "执行失败" })
    .first()
    .waitFor({ timeout: 5000 });
  step(
    "慢查询返回前切到连接：旧结果不显示，失败也不弹提示（成功 / 失败两种；不切来源的对照照常显示）",
  );


  await typeInEditor("SELECT many_values");
  await page.getByRole("button", { name: "执行" }).click();

  await resultsPanel()
    .getByText(/40\+ 行/)
    .first()
    .waitFor();
  assert.match(await resultsPanel().innerText(), /正在统计总行数/);
  await resultsPanel()
    .getByText(/共 12,345 行/)
    .first()
    .waitFor();
  assert.match(await resultsPanel().innerText(), /显示前 40 行/);
  assert.doesNotMatch(await resultsPanel().innerText(), /已达查询行数上限/);
  await resultsPanel().locator("th").getByRole("button", { name: /^筛选/ }).first().click();
  const filterPopover = page.locator('[data-slot="popover-content"]').last();
  await filterPopover.getByText("以升序排序").waitFor();
  await wait(300);
  const filterBox = await filterPopover.boundingBox();
  assert.ok(
    filterBox && filterBox.y >= 0 && filterBox.y + filterBox.height <= 900,
    `列筛选浮层超出视口：${JSON.stringify(filterBox)}`,
  );

  const applyBox = await filterPopover.getByRole("button", { name: "应用勾选" }).boundingBox();
  assert.ok(
    applyBox &&
      applyBox.y >= filterBox.y &&
      applyBox.y + applyBox.height <= filterBox.y + filterBox.height + 1,
    `「应用勾选」要滚动才看得到：${JSON.stringify({ applyBox, filterBox })}`,
  );
  assert.equal(
    await filterPopover.evaluate((el) => el.scrollHeight > el.clientHeight + 1),
    false,
    "浮层整块不该滚动",
  );
  await page.keyboard.press("Escape");
  step("列筛选浮层：取值多、表头在屏幕中间时也不伸出视口，「应用勾选」不用滚动");


  await typeInEditor("SELECT * FROM sa");
  await page.keyboard.press("Control+Space");
  await page.locator(".cm-tooltip-autocomplete li", { hasText: "sales" }).first().waitFor();

  await wait(200);
  await page.keyboard.press("Enter");
  await wait(300);
  assert.match(await editorText(), /sales\.$/);
  await page.keyboard.press("Control+Space");
  await page.locator(".cm-tooltip-autocomplete li", { hasText: "orders" }).first().waitFor();
  step("补全：先补库（带点），再补这个库的表");
  await page.keyboard.press("Escape");
  await typeInEditor("SELECT o. FROM sales.orders o");
  for (let i = 0; i < " FROM sales.orders o".length; i++) await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Control+Space");
  await page.locator(".cm-tooltip-autocomplete li", { hasText: "amount" }).first().waitFor();
  step("补全：别名. 后补那张表的列，带类型");
  await page.keyboard.press("Escape");

  for (const sql of [
    "SELECT * FROM sales.orders WHERE id = 1",
    "SELECT * FROM sales.orders LIMIT 10",
  ]) {
    await typeInEditor(sql);
    await wait(1200);
    assert.equal(await page.locator(".cm-tooltip-autocomplete").count(), 0, `${sql} 后面弹了补全`);
    await page.keyboard.press("Enter");
    await page.keyboard.type("x");
    assert.equal(await editorText(), `${sql}\nx`);
  }
  step("补全：数字字面量后面不弹，回车照常换行");


  await typeInEditor("select a,b from sales.orders where a=1");
  await page.getByRole("button", { name: "格式化" }).click();
  await wait(150);
  assert.match(await editorText(), /^SELECT\n/);
  await typeInEditor("select c from sales.orders");
  await page.keyboard.press("Shift+Alt+KeyF");
  await wait(150);
  assert.match(await editorText(), /^SELECT\n\s+c\nFROM/);
  await page.keyboard.press(`${mod}+z`);
  await wait(150);
  assert.equal(await editorText(), "select c from sales.orders", "格式化不能撤销");
  await editor().dispatchEvent("keydown", {
    key: "Ï",
    code: "KeyF",
    keyCode: 70,
    which: 70,
    shiftKey: true,
    altKey: true,
  });
  await wait(150);
  assert.match(await editorText(), /^SELECT\n\s+c\nFROM/, "macOS Option 字符应按物理 KeyF 格式化");
  step("格式化：按钮和 Shift+Alt+F 都立刻生效、关键字大写换行，Ctrl+Z 能撤回");


  await pickSource("平台数据表");
  await page.getByRole("tab", { name: "历史" }).click();
  await page.getByRole("button", { name: /SELECT 2/ }).click();
  await page.getByText("这条历史没有记录来源").waitFor();
  assert.match(await sourceSelect().innerText(), /平台数据表/, "来源未知的历史不该改来源");
  assert.match(await editorText(), /SELECT 2/);
  await page.getByRole("button", { name: /SELECT 1 FROM sales\.orders/ }).click();
  await wait(300);
  assert.match(await sourceSelect().innerText(), /销售库/);
  assert.match(await editorText(), /SELECT 1 FROM sales\.orders/);
  step("历史：来源缺失只回填 SQL 并提示；有来源就恢复");


  await typeInEditor("SELECT * FROM sa");
  await page.keyboard.press("Control+Space");
  await page.locator(".cm-tooltip-autocomplete li", { hasText: "sales" }).first().waitFor();
  await wait(200);
  await page.keyboard.press("Tab");
  await wait(300);
  assert.match(await editorText(), /sales\.$/, "Tab 没有接受补全");
  await page.keyboard.press("Escape");
  await typeInEditor("SELECT o. FROM sales.orders o");
  for (let i = 0; i < " FROM sales.orders o".length; i++) await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Control+Space");
  await page.locator(".cm-tooltip-autocomplete li", { hasText: "主键" }).first().waitFor();
  await page.keyboard.press("Escape");
  step("补全：Tab 接受；列右侧显示中文注释");


  await typeInEditor("SELECT a FORM sales.orders");

  await page.locator(".cm-lintRange-warning").first().waitFor({ timeout: 15_000 });
  await typeInEditor("SELECT a FROM sales.orders");
  await page.waitForFunction(() => !document.querySelector(".cm-lintRange-warning"), null, {
    timeout: 15_000,
  });
  step("语法检查：连接来源（MySQL）写错有波浪线、改对就消失");


  await pickSource("平台数据表");
  await typeInEditor("SELECT * FROM fund.");
  await page.keyboard.press("Control+Space");
  await page.locator(".cm-tooltip-autocomplete li", { hasText: "订单" }).first().waitFor();
  await page.keyboard.press("Escape");
  await typeInEditor("SELECT amonut FROM fund.orders");
  const flagged = page.locator(".cm-lintRange-error").first();
  await flagged.waitFor({ timeout: 15_000 });
  assert.equal(await flagged.innerText(), "amonut");
  assert.ok(
    validations.some((sql) => sql.includes("amonut")),
    "平台来源没调后端校验",
  );
  step("平台来源：补全显示表的中文名；后端校验的列名错误标在列名上");


  await page.getByRole("tab", { name: "表" }).click();
  await editor().click();
  const trigger = page.getByRole("button", { name: "预览 orders 的列" }).first();
  await trigger.hover();
  const panel = page.getByTestId("column-preview");
  await panel.waitFor();
  await wait(400);
  let box = await panel.boundingBox();
  assert.ok(
    box && Math.abs(box.width - 560) <= 4 && Math.abs(box.height - 400) <= 4,
    `默认大小 ${JSON.stringify(box)}`,
  );
  assert.equal(
    await panel
      .locator("td")
      .first()
      .evaluate((el) => getComputedStyle(el).fontSize),
    "11px",
  );
  await panel.getByText("订单").first().waitFor();

  assert.ok(
    await page.evaluate(() => !!document.activeElement?.closest(".cm-editor")),
    "悬停预览抢走了编辑器焦点",
  );
  await page.mouse.move(box.x + box.width - 3, box.y + box.height - 3);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width + 117, box.y + box.height + 77, { steps: 8 });
  await page.mouse.up();
  await wait(300);
  box = await panel.boundingBox();
  assert.ok(box && box.width > 640 && box.height > 400, `拖动后大小 ${JSON.stringify(box)}`);
  await page.mouse.move(5, 5);
  await wait(600);
  assert.ok(await panel.isVisible(), "拖过之后鼠标移出就关了");
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "detached" });
  await trigger.hover();
  await panel.waitFor();
  await wait(400);
  const again = await panel.boundingBox();
  assert.ok(again && Math.abs(again.width - box.width) <= 4, "调过的大小没沿用");
  step("表结构预览：默认小一号、能拖动调大小、操作后钉住、下次沿用大小");

  assert.deepEqual(errors, []);
  console.log("PASS: SQL 控制台改造");
} catch (error) {
  await page.screenshot({ path: "/tmp/sql-console-smoke-fail.png" });
  console.error("FAIL:", error);
  console.error(errors.join("\n"));
  process.exitCode = 1;
} finally {
  await browser.close();
}
