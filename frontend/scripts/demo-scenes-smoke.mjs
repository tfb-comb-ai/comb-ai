
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const privateFile =
  process.env.DEMO_CREDENTIALS_FILE ?? join(homedir(), ".local/state/shuzi-demo/credentials.json");
const credentials = JSON.parse(await readFile(privateFile, "utf8"));
const output = process.env.DEMO_SHOT_DIR ?? "/tmp/shuzi-demo-screenshots";
await mkdir(output, { recursive: true });
const browser = await chromium.launch();
const results = [];
const overviewNames = {
  sales: "销售经营总览",
  valuation: "估值总览",
  finance: "经营与预算总览",
};

try {
  for (const scene of ["sales", "valuation", "finance"]) {
    const account = credentials.accounts.find((a) => a.code === `demo_${scene}_owner`);
    assert.ok(account, `Missing ${scene} credentials`);
    const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
    const page = await context.newPage();
    page.setDefaultTimeout(45000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`${base}/login`);
    await page.locator('input[autocomplete="username"]').fill(account.code);
    await page.locator('input[autocomplete="current-password"]').fill(account.password);
    await page.locator('form button[type="submit"]').click();
    await page.waitForURL((url) => url.pathname === "/");
    const token = await page.evaluate(() => localStorage.getItem("shuzi.access_token"));
    assert.ok(token, `${scene}: missing access token after form login`);
    const headers = { Authorization: `Bearer ${token}` };
    const get = async (path) => {
      const response = await context.request.get(`${base}/api/v1${path}`, { headers });
      assert.equal(response.status(), 200, `${scene}: GET ${path}`);
      return response.json();
    };
    const me = await get("/auth/me");

    assert.equal(me.actor_id, account.user_id, `${scene}: 需要 DEV_SKIP_AUTH=false 的栈`);
    assert.equal(me.role, "viewer");
    const spaces = await get("/spaces");
    const teams = spaces.filter((s) => s.kind === "team");
    assert.equal(teams.length, 1);
    const space = teams[0];
    await page.evaluate(
      (id) => [localStorage, sessionStorage].forEach((s) => s.setItem("shuzi.space", id)),
      space.id,
    );
    const models = await get("/semantic-models/published");
    assert.equal(models.length, scene === "sales" ? 1 : 3);
    let views = 0;
    for (const model of models) {
      assert.equal(model.space_id, space.id);
      for (const view of model.members) {
        await page.goto(
          `${base}/explore?model=${encodeURIComponent(model.id)}&view=${encodeURIComponent(view.name)}`,
        );
        const measure = view.measures.find((m) => m.format !== "percent");
        const dimension = view.dimensions.find((d) => d.type !== "time");
        assert.ok(measure && dimension, `${model.id}/${view.name}: missing members`);

        const search = page.getByPlaceholder("Search metrics + dimensions");
        for (const label of [measure.label, dimension.label]) {
          await search.fill(label);
          await page.getByText(label, { exact: true }).first().click();
        }
        await search.fill("");
        assert.equal(await page.getByTestId("explore-data-not-ready").count(), 0);
        const queried = page.waitForResponse(
          (response) =>
            new URL(response.url()).pathname === "/api/v1/query" &&
            response.request().method() === "POST",
        );
        await page.getByTestId("RefreshButton/RunQueryButton").first().click();
        const response = await queried;
        assert.equal(response.status(), 200, `${model.id}/${view.name}: run query`);
        const query = await response.json();
        assert.ok(query.data.length > 0, `${model.id}/${view.name}: empty results`);
        await page.screenshot({ path: join(output, `${scene}-${view.name}.png`) });
        views += 1;
      }
    }
    const reports = await get(`/spaces/${space.id}/files?recursive=true&limit=200`);
    const dashboard = reports.items.find(
      (item) => item.kind === "dashboard" && item.name === overviewNames[scene],
    );
    assert.ok(dashboard?.published_version, `${scene}: missing published dashboard`);
    const dashboardFile = await get(`/spaces/${space.id}/files/${dashboard.id}?published=true`);
    const chartTiles = dashboardFile.document.config.tiles.filter(
      (item) => item.type === "saved_chart",
    );
    const tile = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/v1/query" &&
        response.request().method() === "POST",
    );
    await page.goto(`${base}/reports?file=${dashboard.id}&published=1`);
    const rendered = await tile;
    assert.equal(rendered.status(), 200, `${scene}: dashboard query`);
    await page.getByText(dashboard.name, { exact: true }).first().waitFor();

    for (const chartTile of chartTiles) {
      const chart = reports.items.find((item) => item.id === chartTile.properties.savedChartUuid);
      assert.ok(chart, `${scene}: missing referenced chart`);
      const card = page
        .getByText(chartTile.properties.title || chart.name, { exact: true })
        .first()
        .locator("xpath=ancestor::*[@data-has-error][1]");
      await card.scrollIntoViewIfNeeded();
      await card
        .locator('[data-testid="big-number-value"], [_echarts_instance_] svg, tbody tr')
        .first()
        .waitFor();
      await page.waitForFunction(
        () => document.querySelectorAll(".loading_chart_overlay, .loading_chart").length === 0,
      );
    }
    await page.getByText(dashboard.name, { exact: true }).first().scrollIntoViewIfNeeded();
    assert.equal(await page.getByTestId("unmet-requirements-placeholder").count(), 0);
    assert.equal(await page.locator('[data-has-error="true"]').count(), 0);
    await page.screenshot({ path: join(output, `${scene}-dashboard.png`) });
    assert.deepEqual(errors, [], `${scene}: runtime errors`);
    results.push({ scene, views, models: models.length, login: "PASS", dashboard: "PASS" });
    await context.close();
  }
  console.log(JSON.stringify({ status: "PASS", results }, null, 2));
} finally {
  await browser.close();
}
