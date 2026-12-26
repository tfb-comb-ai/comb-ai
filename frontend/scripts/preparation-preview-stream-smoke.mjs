
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createCodeFixture, fulfillCode, selectChange } from "./code-fixtures.mjs";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const browser = await chromium.launch(
  process.env.CHROME ? { executablePath: process.env.CHROME, args: ["--no-sandbox"] } : {},
);
const context = await browser.newContext({
  locale: "zh-CN",
  viewport: { width: 1440, height: 1000 },
});
await installVisualFixtures(context);
const page = await context.newPage();
page.setDefaultTimeout(30_000);
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
const columns = [{ column: "id", type: "integer", nullable: false }];
const fullRows = Array.from({ length: 100001 }, (_, id) => ({ id }));
let rows = fullRows;
const snapshots = new Map();
const pageJobs = new Set();
let record = {
  draft: {
    id: "stream_smoke",
    name: "增量预览",
    space_id: null,
    tables: [
      {
        id: "query",
        name: "已有查询",

        source: {
          kind: "sql",
          sql: "SELECT * FROM dw.orders",
          inputs: [],
          query_context: { connection_id: "stream_dw", schema_name: "dw" },
        },
        columns,
        grain: [],
        storage_mode: "materialized",
        readiness: "never_refreshed",
      },
    ],
  },
};


const code = createCodeFixture({ datasets: { stream_smoke: record.draft } });
await selectChange(context, {
  tenant: undefined,
  actorType: "user",
  actorId: "visual-review",
  spaceId: "visual-space",
  changeId: code.openChange(),
});
const saved = () => code.resources.get("dataset/stream_smoke").definition;
let status = "running",
  available = 250,
  executions = 0,
  cancelled = 0,
  metadata = 0;
let fullOperations = 0;
let releaseCatalog, releaseCancelRefresh;
const catalogGate = new Promise((resolve) => {
  releaseCatalog = resolve;
});
const cancelRefreshGate = new Promise((resolve) => {
  releaseCancelRefresh = resolve;
});
const snapshotRows = (path) => snapshots.get(path.match(/\/jobs\/([^/]+)/)?.[1]);
const result = (current = 1, size = 200, descending = false, filters = [], sourceRows = rows) => {
  let matching = sourceRows.filter((row) =>
    filters.every((filter) => filter.values.includes(String(row[filter.column]))),
  );
  if (descending) matching = [...matching].reverse();
  return {
    columns,
    rows: matching.slice((current - 1) * size, Math.min(current * size, available)),
    complete: status === "success",
    available_rows: available,
    total_rows: status === "success" ? sourceRows.length : null,
    matched_rows: status === "success" ? matching.length : null,
    has_more: status === "running",
    page: current,
    page_size: size,
  };
};
const columnMenu = (column) =>
  page.locator('[data-slot="popover-content"][data-state="open"]').filter({
    has: page.getByLabel(`搜索 ${column} 的值`, { exact: true }),
  });
await page.route("**/api/v1/**", async (route) => {
  const req = route.request(),
    url = new URL(req.url()),
    path = url.pathname.replace("/api/v1", "");
  const reply = (body, code = 200) =>
    route.fulfill({ status: code, contentType: "application/json", body: JSON.stringify(body) });
  if (path === "/connections")
    return reply([
      {
        spec: {
          id: "stream_dw",
          name: "Impala 测试",
          kind: "impala",
          dsn: "fixture",
          default_schema: "dw",
          enabled: true,
        },
      },
    ]);
  if (path.endsWith("/stream_dw/schemas")) {
    metadata++;
    await catalogGate;
    return reply([{ name: "dw", is_default: true }]);
  }
  if (path.endsWith("/stream_dw/tables")) {
    metadata++;
    return reply([{ name: "orders", schema_name: "dw", kind: "table" }]);
  }
  if (path === "/datasets") return reply([]);
  if (/\/preview\/datasets\/stream_smoke\/tables\/[^/]+$/.test(path) && req.method() === "POST") {
    executions++;
    snapshots.set(`stream_job_${executions}`, rows);
    return reply({ job_id: `stream_job_${executions}` }, 202);
  }
  let body;
  try {
    body = req.postDataJSON();
  } catch {}
  const handled = code.handle(req.method(), path, body);
  if (handled) return fulfillCode(route, handled);

  if (path === "/dataset-collections/stream_smoke")
    return reply({ error: { code: "NOT_FOUND", message: "数据集不存在", request_id: "v" } }, 404);
  if (/\/jobs\/stream_job_\d+\/cancel$/.test(path)) {
    cancelled++;
    status = "cancelled";
    return reply({ job_id: path.split("/").at(-2), kind: "preview", status, result: null });
  }
  if (/\/jobs\/stream_job_\d+\/rows$/.test(path)) {
    pageJobs.add(path.match(/\/jobs\/([^/]+)/)[1]);
    const sort = url.searchParams.get("sort"),
      filters = url.searchParams.get("filters");
    if (sort || filters) {
      fullOperations++;
      assert.equal(status, "success", "未完成结果不能全表排序筛选");
    }
    const current = Number(url.searchParams.get("page")),
      size = Number(url.searchParams.get("page_size"));
    const conditions = JSON.parse(filters || "[]");
    for (const condition of conditions) assert.equal(condition.operator, "eq");
    assert.ok((current - 1) * size < available, "不能请求尚未落盘的页");
    return reply(
      result(
        current,
        size,
        url.searchParams.get("direction") === "desc",
        conditions,
        snapshotRows(path),
      ),
    );
  }
  if (/\/jobs\/stream_job_\d+\/values$/.test(path)) {
    fullOperations++;
    assert.equal(status, "success");
    const data = snapshotRows(path);
    return reply({ values: [String(data.at(-1).id)], distinct: data.length, truncated: true });
  }
  if (/\/jobs\/stream_job_\d+$/.test(path)) {
    if (status === "cancelled") await cancelRefreshGate;
    return reply({
      job_id: path.split("/").at(-1),
      collection_id: "stream_smoke",
      table_id: "query",
      kind: "preview",
      status,
      error: status === "failed" ? "最后一批读取失败" : "",
      result: result(1, 200, false, [], snapshotRows(path)),
    });
  }
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method())) return route.abort();
  return route.fallback();
});
try {
  await page.goto(
    (process.env.SHOT_BASE || "http://127.0.0.1:5173") + "/admin/collections/edit?id=stream_smoke",
  );
  const preview = page.getByRole("region", { name: "数据预览", exact: true });
  await preview.getByText("已读取 250 行，总行数待确定", { exact: false }).waitFor();
  assert.equal(await preview.locator("tbody tr").count(), 200, "running应先显示第一页");
  assert.equal(metadata, 0, "查询器关闭时不能全目录扫描");
  assert.equal(fullOperations, 0);
  assert.equal(await preview.getByRole("button", { name: "id", exact: true }).isDisabled(), true);
  assert.equal(
    await preview.getByRole("button", { name: "使用预览字段结构", exact: true }).isDisabled(),
    true,
  );
  await preview.getByRole("button", { name: "下一页", exact: true }).click();
  await preview.getByRole("cell", { name: "249", exact: true }).waitFor();
  assert.equal(await preview.locator("tbody tr").count(), 50);
  assert.equal(
    await preview.getByRole("button", { name: "下一页", exact: true }).isDisabled(),
    true,
  );
  available = 400;
  await preview.getByRole("cell", { name: "399", exact: true }).waitFor();
  assert.equal(await preview.locator("tbody tr").count(), 200, "尾页应随下一批增长刷新");
  await page.getByRole("tab", { name: "数据来源", exact: true }).click();
  await page.getByRole("button", { name: "编辑查询", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "SQL 查询器" });
  await dialog.getByTestId("sql-engine").getByText("Impala 测试", { exact: false }).waitFor();
  assert.equal(
    await dialog.getByRole("button", { name: "下一步", exact: false }).isDisabled(),
    true,
  );
  available = rows.length;
  status = "success";
  const activePreview = dialog.getByRole("region", { name: "数据预览", exact: true });
  await activePreview.getByText("第 1 / 501 页", { exact: true }).waitFor();
  await activePreview.getByText("1 列 · 共 100001 行", { exact: true }).waitFor();
  assert.equal(
    await dialog.getByRole("button", { name: "重新运行", exact: false }).isEnabled(),
    true,
    "未改SQL的已有明确绑定无需等待全目录即可执行",
  );

  await dialog.getByRole("button", { name: "下一步", exact: false }).click();
  const storage = dialog.getByRole("region", { name: "存储与字段" });
  assert.equal(await storage.getByRole("radio", { name: /^本地物化/ }).isChecked(), true);
  assert.equal(await storage.getByRole("radio", { name: /^数仓直连/ }).isChecked(), false);
  await storage.getByText("模型每次查询都去数仓现跑", { exact: false }).waitFor();
  await dialog.getByRole("button", { name: "上一步", exact: true }).click();
  releaseCatalog();

  await activePreview.getByLabel("跳转页码", { exact: true }).fill("501");
  await activePreview.getByRole("button", { name: "跳转", exact: true }).click();
  await activePreview.getByRole("cell", { name: "100000", exact: true }).waitFor();
  assert.equal(await activePreview.locator("tbody tr").count(), 1);
  assert.equal(
    await activePreview.getByRole("button", { name: "下一页", exact: true }).isDisabled(),
    true,
  );
  await activePreview.getByLabel("跳转页码", { exact: true }).fill("237");
  await activePreview.getByRole("button", { name: "跳转", exact: true }).click();
  await activePreview.getByRole("cell", { name: "47200", exact: true }).waitFor();
  assert.equal(await activePreview.locator("tbody tr").count(), 200);
  await activePreview.getByLabel("跳转页码", { exact: true }).fill("1");
  await activePreview.getByRole("button", { name: "跳转", exact: true }).click();
  await activePreview.getByText("第 1 / 501 页", { exact: true }).waitFor();
  await activePreview.getByRole("button", { name: "下一页", exact: true }).click();
  await activePreview.getByText("第 2 / 501 页", { exact: true }).waitFor();
  await activePreview.getByRole("button", { name: "筛选 id", exact: true }).click();
  await columnMenu("id").getByRole("button", { name: "以降序排序", exact: true }).click();
  await activePreview.getByRole("cell", { name: "100000", exact: true }).waitFor();
  assert.ok(fullOperations > 0, "完整后排序及distinct仍在服务端进行");
  assert.equal(executions, 1, "分批与分页不重跑SQL");
  assert.deepEqual([...pageJobs], ["stream_job_1"], "任意跳转与排序始终读取同一job");

  await activePreview.getByRole("button", { name: /清除筛选和排序/ }).click();
  for (const value of ["44", "100001"]) {
    await activePreview.getByRole("button", { name: "筛选 id", exact: true }).click();
    await columnMenu("id").getByPlaceholder("数值").fill(value);
    await columnMenu("id").getByRole("button", { name: "应用条件", exact: true }).click();
    const matched = value === "44" ? 1 : 0;
    await activePreview
      .getByText(`1 列 · 筛出 ${matched} / 共 100001 行`, { exact: true })
      .waitFor();
    await activePreview.getByText("第 1 / 1 页", { exact: true }).waitFor();
    assert.equal(await activePreview.locator("tbody tr").count(), matched);
    assert.equal(
      await activePreview.getByRole("button", { name: "下一页", exact: true }).isDisabled(),
      true,
    );
    await activePreview.getByRole("button", { name: /清除筛选和排序/ }).click();
    await activePreview.getByText("1 列 · 共 100001 行", { exact: true }).waitFor();
  }
  assert.equal(executions, 1, "筛选与零匹配同样不重跑SQL");

  rows = fullRows.slice(0, 150);
  available = rows.length;
  await dialog.getByRole("button", { name: "重新运行", exact: false }).click();
  await activePreview.getByText("1 列 · 共 150 行", { exact: true }).waitFor();
  assert.equal(await activePreview.locator("tbody tr").count(), 150);
  await activePreview.getByLabel("每页行数").click();
  await page.getByRole("option", { name: "每页 100 行", exact: true }).click();
  await activePreview.getByText("第 1 / 2 页", { exact: true }).waitFor();

  await activePreview.getByRole("cell", { name: "99", exact: true }).waitFor();
  assert.equal(await activePreview.locator("tbody tr").count(), 100);
  await activePreview.getByRole("button", { name: "下一页", exact: true }).click();
  await activePreview.getByRole("cell", { name: "149", exact: true }).waitFor();
  assert.equal(await activePreview.locator("tbody tr").count(), 50);
  assert.equal(executions, 2, "inline换页大小、翻页也只读取当前job");
  await activePreview.getByLabel("每页行数").click();
  await page.getByRole("option", { name: "每页 200 行", exact: true }).click();
  await activePreview.getByText("第 1 / 1 页", { exact: true }).waitFor();
  rows = fullRows;

  status = "running";
  available = 250;
  await dialog.getByRole("button", { name: "重新运行", exact: false }).click();
  await activePreview.getByText("已读取 250 行，总行数待确定", { exact: false }).waitFor();
  status = "failed";
  await activePreview.getByText("最后一批读取失败", { exact: true }).waitFor();
  await activePreview.getByText("不完整：仅显示已读取的 250 行", { exact: true }).waitFor();
  assert.equal(await activePreview.locator("tbody tr").count(), 200);
  assert.equal(
    await dialog.getByRole("button", { name: "下一步", exact: false }).isDisabled(),
    true,
  );

  status = "running";
  await dialog.getByRole("button", { name: "运行", exact: false }).click();
  await activePreview.getByRole("button", { name: "停止预览", exact: true }).click();
  await activePreview.getByText("预览已取消", { exact: true }).waitFor();
  assert.equal(
    await activePreview.locator("tbody tr").count(),
    200,
    "cancel响应result:null且后续轮询未返回时，已读取结果也不能消失",
  );
  releaseCancelRefresh();
  assert.equal(cancelled, 1);
  await dialog.getByRole("button", { name: "取消", exact: true }).click();
  assert.equal(
    saved().tables.some((table) => table.id === "query"),
    true,
  );
  await page.getByText("已有查询", { exact: true }).first().waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "PASS: 增量首屏/真实100001总数/501页与任意跳转/inline150分页/准确筛选与零匹配/完整排序/晚失败/停止/编辑取消/目录懒加载",
  );
} catch (error) {
  await page.screenshot({ path: "/tmp/preparation-preview-stream-fail.png", fullPage: true });
  throw error;
} finally {
  releaseCatalog();
  releaseCancelRefresh();
  await browser.close();
}
