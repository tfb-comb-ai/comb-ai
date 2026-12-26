
import "./report-library-smoke.mjs";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { reportFixture } from "./report-fixture.mjs";
const browser = await chromium.launch();
let fixture, page;
try {




  const context = await browser.newContext({
    locale: "zh-CN",
    viewport: { width: 1500, height: 1050 },
  });
  page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  fixture = await reportFixture(page, "perspective");
  let columns;



  await page.route("**/api/v1/query", async (route) => {
    const query = route.request().postDataJSON();
    const [group] = query.query.dimensions;
    const [count, amount] = query.query.measures;

    columns = {
      count: count.slice(query.view.length + 1),
      amount: amount.slice(query.view.length + 1),
    };
    await route.fulfill({
      json: {
        release_id: query.release_id,
        snapshot_set_id: "fixture",
        annotation: {
          dimensions: { [group]: { type: "string" } },
          measures: { [count]: { type: "number" }, [amount]: { type: "number" } },
        },
        data: [
          { [group]: "large", [count]: "4294967296", [amount]: "123.4500" },
          { [group]: "max", [count]: "9007199254740991", [amount]: "0.0100" },
        ],
      },
    });
  });
  await page.goto(fixture.url);


  await page.locator("perspective-viewer").waitFor();
  assert.ok(columns, "opening a report must query without user action");
  assert.equal(await page.getByRole("button", { name: "重新加载模型" }).count(), 0);
  await page.getByRole("button", { name: "保存版本", exact: true }).click();
  await page.getByRole("status").filter({ hasText: "已保存版本 v1" }).waitFor();
  const rows = await page.evaluate(async () => {
    const table = await document.querySelector("perspective-viewer").getTable();
    const view = await table.view();
    const rows = await view.to_json();
    await view.delete();
    return rows;
  });
  assert.deepEqual(
    rows.map((r) => r[columns.count]),
    [4294967296, 9007199254740991],
  );
  assert.deepEqual(
    rows.map((r) => r[columns.amount]),
    ["123.4500", "0.0100"],
  );
  assert.deepEqual(errors, []);
  console.log("Perspective large integers and exact decimal strings passed; no page errors");
} finally {


  await page?.close();
  await fixture?.cleanup();
  await browser.close();
}
