







import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createCodeFixture, fulfillCode, selectChange } from "./code-fixtures.mjs";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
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

const draft = {
  id: "imported_ds",
  name: "维度构建",
  space_id: null,
  tables: [
    {
      id: "noi",
      name: "NOI",
      source: {
        kind: "sql",
        sql: "select * from dw.noi",
        inputs: [],
        query_context: { connection_id: "ds_elsewhere", schema_name: "" },
      },
      columns: [{ column: "park_code", type: "string", nullable: false }],
      grain: [],
      storage_mode: "materialized",
      readiness: "ready",
    },
  ],
};
const code = createCodeFixture({ datasets: { imported_ds: draft } });
await selectChange(context, {
  tenant: undefined,
  actorType: "user",
  actorId: "visual-review",
  spaceId: "visual-space",
  changeId: code.openChange(),
});

const storageReads = [];
const versionRows = [
  { park_code: "21269", noi_ytd: "5194273.250000" },
  { park_code: "21270", noi_ytd: "123.400000" },
];
let previewPosts = 0;
await page.route("**/api/v1/**", async (route) => {
  const req = route.request();
  const url = new URL(req.url());
  const path = url.pathname.replace("/api/v1", "");
  const reply = (body, status = 200) =>
    route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

  if (path === "/connections")
    return reply([
      { spec: { id: "ds_here", name: "这里的数仓", kind: "impala", dsn: "x", enabled: true } },
    ]);

  if (/\/preview\/datasets\/imported_ds\/tables\/noi$/.test(path) && req.method() === "POST") {
    previewPosts++;
    return reply(
      { error: { code: "NOT_FOUND", message: "资源不存在或不可访问", request_id: "v" } },
      404,
    );
  }
  if (path === "/dataset-collections/imported_ds/snapshots")
    return reply([
      {
        id: "snap1",
        collection_id: "imported_ds",
        number: 1,
        definition_revision: 1,
        trigger: "publish",
        status: "ready",
        failed_tables: {},
        error: null,
        retry_of: null,
        job_id: "j1",
        created_by: "visual-review",
        created_at: "2026-10-27T03:11:13Z",
        finished_at: "2026-10-27T03:11:19Z",
        current: true,
        tables: {
          noi: {
            asset_id: "ta_int_noi",
            version_id: "v20261027",
            rows: 2,
            origin: "imported",
            from_number: null,
          },
        },
      },
    ]);

  const versionTable = "/platform/storage/ta_int_noi/versions/v20261027/tables/ta_int_noi";
  if (path === `${versionTable}/rows`) {
    storageReads.push(url.search);
    const sort = url.searchParams.get("sort");
    const filters = JSON.parse(url.searchParams.get("filters") ?? "[]");
    let matching = versionRows.filter((row) =>
      filters.every((f) => f.values.includes(String(row[f.column]))),
    );
    if (sort)
      matching = [...matching].sort(
        (a, b) =>
          String(a[sort]).localeCompare(String(b[sort]), "en", { numeric: true }) *
          (url.searchParams.get("direction") === "desc" ? -1 : 1),
      );
    const size = Number(url.searchParams.get("page_size"));
    const at = Number(url.searchParams.get("page"));
    return reply({
      columns: [
        { column: "park_code", type: "string", nullable: false },
        { column: "noi_ytd", type: "decimal", nullable: true },
      ],
      rows: matching.slice((at - 1) * size, at * size),
      total_rows: versionRows.length,
      matched_rows: matching.length,
      complete: true,
      available_rows: versionRows.length,
      has_more: false,
      page: at,
      page_size: size,
    });
  }
  if (path === `${versionTable}/values`) {
    const column = url.searchParams.get("column");
    const values = versionRows.map((row) => String(row[column]));
    return reply({ column, values, distinct: values.length, truncated: false });
  }
  let body;
  try {
    body = req.postDataJSON();
  } catch {}
  const handled = code.handle(req.method(), path, body);
  if (handled) return fulfillCode(route, handled);

  if (path === "/dataset-collections/imported_ds")
    return reply({ draft, draft_revision: 1, published_revision: 1 });
  if (path === "/dataset-collections/imported_ds/revisions")
    return reply([{ revision: 1, definition: draft, created_at: "2026-10-27T03:11:13Z" }]);
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method())) return route.abort();
  return route.fallback();
});

try {
  await page.goto(`${base}/admin/collections/edit?id=imported_ds`);
  const sample = page.locator('[data-slot="version-table-sample"]');
  await sample.waitFor();

  await sample.getByText(/定义和线上一样/).waitFor();
  await sample.getByRole("cell", { name: "5194273.250000" }).waitFor();
  assert.equal(previewPosts, 0, "默认看版本数据，不按定义跑");

  await sample.getByText("共 2 行").waitFor();
  await sample.getByRole("button", { name: "筛选 noi_ytd" }).waitFor();
  await sample.getByRole("form", { name: "预览分页" }).waitFor();
  await sample.getByRole("button", { name: "noi_ytd", exact: true }).click();
  await sample.getByRole("rowheader").first().waitFor();
  await page.waitForFunction(() => document.body.innerText.includes("共 2 行"));
  assert.ok(
    storageReads.some((q) => q.includes("sort=noi_ytd") && q.includes("direction=asc")),
    "排序发给后端算",
  );
  const firstRow = sample.locator("tbody tr").first();
  await firstRow.getByRole("cell", { name: "123.400000" }).waitFor();

  await sample.getByRole("button", { name: "按当前定义试跑" }).click();
  await sample.getByText(/在这个环境里读不到（资源不存在或不可访问）/).waitFor();
  assert.ok(previewPosts >= 1, "点了才按定义跑");
  await sample.getByText(/正在用的第 1 版/).waitFor();
  await sample.getByText(/迁移包导入/).waitFor();
  await sample.getByRole("cell", { name: "5194273.250000" }).waitFor();
  const link = sample.getByRole("link", { name: "在数据资产里查看" });
  assert.match(
    (await link.getAttribute("href")) ?? "",
    /\/admin\/datasets\/edit\?id=ta_int_noi&version=v20261027/,
  );
  assert.equal(
    await page.getByText("资源不存在或不可访问", { exact: true }).count(),
    0,
    "不再只给一句红字",
  );
  assert.ok(storageReads.length >= 1, "读的是那一版物化下来的数据");

  const banner = page.locator('[data-slot="connection-switch"]');
  await banner.getByText(/连接「ds_elsewhere」在这个环境里没有/).waitFor();
  await banner.getByRole("combobox", { name: "选一个这里的连接" }).click();
  await page.getByRole("option", { name: "这里的数仓" }).click();
  const datasetWrites = () => code.writes.filter((write) => write.kind === "dataset").length;
  const before = datasetWrites();
  await banner.getByRole("button", { name: "改用这个连接" }).click();
  await page
    .getByText(/已改用这里的连接/)
    .first()
    .waitFor();
  const put = code.writes.find((write) => write.kind === "environment");
  assert.deepEqual(put?.body.connections, { ds_elsewhere: "ds_here" });
  assert.equal(datasetWrites(), before, "不改数据集定义");
  assert.deepEqual(errors, [], `页面报错：${errors.join("\n")}`);
  console.log("✅ dataset-imported-preview-smoke 通过");
} finally {
  await browser.close();
}
