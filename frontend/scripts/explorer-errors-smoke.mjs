
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { reportFixture } from "./report-fixture.mjs";
const browser = await chromium.launch();
const fixtures = [];
let page;

const ROWS = "**/api/v1/table-data/rows";
const isRows = (r) => r.url().endsWith("/table-data/rows");


const rowsOf = (dataset) => (r) => isRows(r) && r.postDataJSON()?.dataset_id === dataset;
try {




  const context = await browser.newContext({
    locale: "zh-CN",
    viewport: { width: 1500, height: 1050 },
  });
  page = await context.newPage();


  page.setDefaultTimeout(60000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });



  await page.route("**/api/v1/users/me/preferences", (route) =>
    route.fulfill({ json: { locale: "zh-CN" } }),
  );

  fixtures.push(
    await reportFixture(page, "graphic"),
    await reportFixture(page, "graphic", 0, "demo_valuation"),
  );
  const first = page.waitForResponse(isRows);
  await page.goto(fixtures[0].url);
  assert.equal((await first).status(), 200);
  await page.locator('[data-rbd-droppable-id="rows"]').waitFor();
  assert.equal(await page.locator("[coltype]").count(), 0);
  await page.route(ROWS, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1200));
    await route.continue().catch(() => {});
  });
  const pending = page.waitForRequest(rowsOf("demo_trade"));
  await page.reload();
  await pending;
  const switched = page.waitForRequest(rowsOf("demo_valuation"));
  await page.goto(fixtures[1].url);
  await switched;
  await page.locator('a[href="/"]').first().click();
  await page.waitForTimeout(1800);
  await page.unroute(ROWS);
  await page.goto(fixtures[0].url);

  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page
    .getByText(/^已保存到草稿/)
    .first()
    .waitFor();
  const { document } = await fixtures[0].saved();
  assert.equal(document.definition.binding.dataset_id, "demo_trade");
  assert.ok(Array.isArray(document.definition.config) && document.definition.config.length > 0);
  assert.deepEqual(errors, []);
  console.log(
    "Initial render, delayed-query source switch, route departure and remount: no console/page errors",
  );
} finally {

  await page?.close();
  for (const fixture of fixtures) await fixture.cleanup();
  await browser.close();
}
