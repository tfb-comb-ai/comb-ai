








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

const columns = [
  { column: "region", type: "string", nullable: true },
  { column: "amount", type: "decimal", nullable: true },
];

const source = Array.from({ length: 9000 }, (_, i) => ({
  region: i < 300 ? "华东" : i % 2 ? "华南" : "华东",
  amount: String(i),
}));


const draft = {
  name: "筛选预览",
  space_id: null,
  tables: [
    {
      id: "query",
      name: "订单",
      source: {
        kind: "sql",
        sql: "SELECT region, amount FROM dw.orders",
        inputs: [],
        query_context: { connection_id: "dw", schema_name: "dw" },
      },
      columns,
      grain: [],
      storage_mode: "materialized",
      readiness: "never_refreshed",
    },
  ],
};
const code = createCodeFixture({ datasets: { filter_smoke: draft } });
await selectChange(context, {
  tenant: undefined,
  actorType: "user",
  actorId: "visual-review",
  spaceId: "visual-space",
  changeId: code.openChange(),
});

const jobs = new Map();
const posts = [];
const valuePosts = [];
const CAP = 300;

const keeps = (row, f) =>
  f.operator === "not_in"
    ? row[f.column] == null || !f.values.includes(String(row[f.column]))
    : f.values.includes(String(row[f.column]));
const jobResult = (job, current = 1, size = 200, filters = []) => {
  const matching = job.rows.filter((row) => filters.every((f) => keeps(row, f)));
  return {
    columns,
    rows: matching.slice((current - 1) * size, current * size).map((r) => r),
    complete: true,
    capped: job.capped,
    available_rows: job.rows.length,
    total_rows: job.capped ? null : job.rows.length,
    matched_rows: matching.length,
    has_more: false,
    page: current,
    page_size: size,
  };
};

await page.route("**/api/v1/**", async (route) => {
  const req = route.request(),
    url = new URL(req.url()),
    path = url.pathname.replace("/api/v1", "");
  const reply = (body, status = 200) =>
    route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  if (/\/preview\/datasets\/filter_smoke\/tables\/query$/.test(path) && req.method() === "POST") {
    let body = null;
    try {
      body = req.postDataJSON();
    } catch {}
    posts.push(body);
    const filters = body?.filters ?? [];

    const matching = source.filter((row) => filters.every((f) => keeps(row, f)));
    const id = `filter_job_${posts.length}`;
    jobs.set(id, { rows: matching.slice(0, CAP), capped: matching.length > CAP });
    return reply({ job_id: id }, 202);
  }
  if (/\/preview\/datasets\/filter_smoke\/tables\/query\/values$/.test(path)) {

    const asked = req.postDataJSON();
    valuePosts.push(asked);
    const others = asked.filters.filter((f) => f.column !== asked.column);
    const values = [
      ...new Set(
        source
          .filter((row) => others.every((f) => keeps(row, f)))
          .map((row) => String(row[asked.column])),
      ),
    ].filter((v) => v.includes(asked.search ?? ""));
    return reply({ column: asked.column, values, distinct: values.length, truncated: false });
  }
  let body;
  try {
    body = req.postDataJSON();
  } catch {}
  const handled = code.handle(req.method(), path, body);
  if (handled) return fulfillCode(route, handled);
  if (path === "/dataset-collections/filter_smoke")
    return reply({ error: { code: "NOT_FOUND", message: "数据集不存在", request_id: "v" } }, 404);
  const match = path.match(/\/jobs\/(filter_job_\d+)(\/rows|\/values)?$/);
  if (match) {
    const job = jobs.get(match[1]);
    if (match[2] === "/rows")
      return reply(
        jobResult(
          job,
          Number(url.searchParams.get("page")),
          Number(url.searchParams.get("page_size")),
          JSON.parse(url.searchParams.get("filters") || "[]"),
        ),
      );
    if (match[2] === "/values") {
      const values = [...new Set(job.rows.map((r) => r.region))];
      return reply({ values, distinct: values.length, truncated: false });
    }
    return reply({
      job_id: match[1],
      collection_id: "filter_smoke",
      table_id: "query",
      kind: "preview",
      status: "success",
      error: "",
      result: jobResult(job),
    });
  }
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method())) return route.abort();
  return route.fallback();
});

try {
  await page.goto(
    (process.env.SHOT_BASE || "http://127.0.0.1:5173") + "/admin/collections/edit?id=filter_smoke",
  );
  const preview = page.getByRole("region", { name: "数据预览", exact: true });
  await preview.getByText(/仅预览前 300 行/).waitFor();
  if (process.env.SHOT_DIR)
    await page.screenshot({ path: `${process.env.SHOT_DIR}/preparation-preview-no-id.png` });
  assert.equal(posts.length, 1);
  assert.equal(posts[0], null, "第一次预览不带筛选");



  await preview.getByRole("button", { name: "筛选 region" }).click();
  const menu = page.locator('[data-slot="popover-content"][data-state="open"]');
  await menu.getByText("华南", { exact: true }).waitFor();
  assert.equal(valuePosts[0].column, "region");
  assert.deepEqual(valuePosts[0].filters, []);

  await menu.locator("label", { hasText: "华东" }).getByRole("checkbox").uncheck();
  await menu.getByRole("button", { name: "应用勾选" }).click();
  await preview.getByText(/已按筛选从全量数据取：符合的前 300 行/).waitFor();
  assert.equal(posts.length, 2, "改筛选就带着筛选重新取一单");
  assert.deepEqual(posts[1].filters, [{ column: "region", operator: "not_in", values: ["华东"] }]);
  assert.deepEqual(posts[1].types, { region: "string", amount: "decimal" });
  await preview.getByRole("cell", { name: "华南" }).first().waitFor();
  assert.equal(await preview.getByRole("cell", { name: "华东", exact: true }).count(), 0);


  await preview.getByRole("button", { name: /清除/ }).first().click();
  await preview.getByText(/仅预览前 300 行/).waitFor();
  assert.equal(posts.length, 3);
  assert.equal(posts[2], null);
  assert.deepEqual(errors, [], errors.join("\n"));
  console.log("PASS: 预览被截断时按筛选从全量取数");
} finally {
  await browser.close();
}
