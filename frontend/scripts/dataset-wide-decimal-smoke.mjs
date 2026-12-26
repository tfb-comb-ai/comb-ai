






import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createCodeFixture, fulfillCode, selectChange } from "./code-fixtures.mjs";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const locale = process.env.LOCALE ?? "zh-CN";
const zh = locale === "zh-CN";
const browser = await chromium.launch(
  process.env.CHROME ? { executablePath: process.env.CHROME, args: ["--no-sandbox"] } : {},
);
const context = await browser.newContext({ locale, viewport: { width: 1440, height: 1000 } });
await installVisualFixtures(context);
const page = await context.newPage();
page.setDefaultTimeout(30_000);
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
const shot = async (name) => {
  if (process.env.SHOT_DIR)
    await page.screenshot({ path: `${process.env.SHOT_DIR}/wide-decimal-${locale}-${name}.png` });
};

const columns = [
  { column: "region", type: "string", nullable: true },
  { column: "amount", type: "decimal", precision: 38, scale: 2, nullable: true },
];
const draft = {
  id: "wide_smoke",
  name: "超宽小数",
  space_id: null,
  tables: [
    {
      id: "query",
      name: "订单",
      source: {
        kind: "sql",
        sql: "SELECT region, SUM(amount) / 3 AS amount FROM dw.orders GROUP BY region",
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
const code = createCodeFixture({ datasets: { wide_smoke: draft } });
await selectChange(context, {
  tenant: undefined,
  actorType: "user",
  actorId: "visual-review",
  spaceId: "visual-space",
  changeId: code.openChange(),
});


const TOO_WIDE =
  "列「amount」要 40 位（整数位加小数位）才放得下，超过 DECIMAL 的 38 位上限，继续取会丢小数或变成错数，" +
  "所以停下了。在 SQL 里用 ROUND 和 CAST 定下精度再取，例如 CAST(ROUND(x, 6) AS DECIMAL(38, 6)) AS amount" +
  "（x 换成这一列原来的写法）。 / " +
  'Column "amount" needs 40 digits (integer plus fractional), more than the 38 that DECIMAL can hold; ' +
  "continuing would lose decimals or produce wrong values.";
const rows = [
  { region: "华东", amount: "123.33" },
  { region: "华南", amount: "45.67" },
];
let posts = 0;
const result = () => ({
  columns,
  rows,
  complete: true,
  capped: false,
  available_rows: rows.length,
  total_rows: rows.length,
  matched_rows: rows.length,
  has_more: false,
  page: 1,
  page_size: 200,
});

await page.route("**/api/v1/**", async (route) => {
  const req = route.request(),
    url = new URL(req.url()),
    path = url.pathname.replace("/api/v1", "");
  const reply = (body, status = 200) =>
    route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  if (/\/preview\/datasets\/wide_smoke\/tables\/query$/.test(path) && req.method() === "POST") {
    posts++;
    return reply({ job_id: `wide_job_${posts}` }, 202);
  }
  let body;
  try {
    body = req.postDataJSON();
  } catch {}
  const handled = code.handle(req.method(), path, body);
  if (handled) return fulfillCode(route, handled);
  if (path === "/dataset-collections/wide_smoke")
    return reply({ error: { code: "NOT_FOUND", message: "数据集不存在", request_id: "v" } }, 404);
  const match = path.match(/\/jobs\/wide_job_(\d+)(\/rows)?$/);
  if (match) {

    const failed = match[1] === "1";
    if (match[2]) return reply(result());
    return reply({
      job_id: `wide_job_${match[1]}`,
      collection_id: "wide_smoke",
      table_id: "query",
      kind: "preview",
      status: failed ? "failed" : "success",
      error: failed ? TOO_WIDE : "",
      result: failed ? null : result(),
    });
  }
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method())) return route.abort();
  return route.fallback();
});

try {
  await page.goto(
    (process.env.SHOT_BASE || "http://127.0.0.1:5173") + "/admin/collections/edit?id=wide_smoke",
  );
  const choice = page.getByTestId("wide-decimal-choice");
  await choice.waitFor();
  await choice
    .getByText(zh ? "列「amount」超过 38 位" : 'Column "amount" exceeds 38 digits')
    .waitFor();
  assert.equal(posts, 1);
  await shot("1-choice");


  await choice.getByRole("spinbutton").fill("2");
  await choice
    .getByRole("button", { name: zh ? "应用并重新预览" : "Apply and preview again" })
    .click();
  await page.getByRole("cell", { name: "123.33" }).waitFor();
  assert.equal(posts, 2, "选了存法自动重新预览");
  const saved = JSON.stringify(code.writes.map((w) => w.body ?? null));
  assert.ok(saved.includes('"wide_decimals":{"amount":2}'), `定义里存下了选择：${saved}`);
  assert.equal(await choice.count(), 0, "取到数后不再显示选择");


  const settings = page.locator('[data-workspace-panel="inspector"]');
  await settings
    .getByText(zh ? "amount：保留 2 位小数" : "amount: decimal places kept: 2")
    .waitFor();
  await shot("2-settings");
  await settings.getByRole("button", { name: zh ? "恢复默认" : "Restore default" }).click();
  await page.waitForFunction(
    () =>
      !document.body.innerText.includes("amount：保留 2 位小数") &&
      !document.body.innerText.includes("amount: decimal places kept: 2"),
  );
  await shot("3-restored");
  assert.deepEqual(errors, [], errors.join("\n"));
  console.log("PASS: 超宽小数在预览报错处选存法、能看见、能恢复");
} finally {
  await browser.close();
}
