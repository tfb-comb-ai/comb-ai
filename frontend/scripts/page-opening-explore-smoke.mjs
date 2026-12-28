


import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const credentials = JSON.parse(
  await readFile(
    process.env.DEMO_CREDENTIALS_FILE ??
      join(homedir(), ".local/state/shuzi-demo/credentials.json"),
    "utf8",
  ),
);
const account = credentials.accounts.find((item) => item.code === "demo_sales_owner");
assert.ok(account, "Missing demo sales owner");
const browser = await chromium.launch();
const results = [];
try {
  for (const mode of ["app_tabs", "browser_tabs"]) {
    let currentMode = mode;
    const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
    const errors = [];
    const writes = [];
    context.on("page", (page) => page.on("pageerror", (error) => errors.push(error.message)));
    context.on("request", (request) => {
      const path = new URL(request.url()).pathname;
      if (
        path.startsWith("/api/v1/") &&
        !["GET", "HEAD"].includes(request.method()) &&
        !["/api/v1/auth/password", "/api/v1/auth/refresh", "/api/v1/query"].includes(path)
      )
        writes.push(`${request.method()} ${path}`);
    });
    await context.route("**/api/v1/users/me/preferences", async (route) => {
      assert.equal(route.request().method(), "GET", "Preference must remain read-only");
      const response = await route.fetch();
      assert.equal(response.status(), 200);
      await route.fulfill({ json: { ...(await response.json()), page_open_mode: currentMode } });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(45000);
    await page.goto(`${base}/login`);
    await page.locator('input[autocomplete="username"]').fill(account.code);
    await page.locator('input[autocomplete="current-password"]').fill(account.password);
    await page.locator('form button[type="submit"]').click();
    await page.waitForURL((url) => url.pathname === "/");
    const token = await page.evaluate(() => localStorage.getItem("shuzi.access_token"));
    assert.ok(token);
    const get = async (path) => {
      const response = await context.request.get(`${base}/api/v1${path}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(response.status(), 200, `GET ${path}`);
      return response.json();
    };
    const me = await get("/auth/me");
    const space = (await get("/spaces")).find((item) => item.kind === "team");
    assert.ok(space);
    const models = await get("/semantic-models/published");
    assert.ok(models.length);
    await page.evaluate(
      (id) => [localStorage, sessionStorage].forEach((s) => s.setItem("shuzi.space", id)),
      space.id,
    );
    await page.goto(`${base}/explore`);

    await page.locator('[data-tour-anchor="explore-search"]').fill(models[0].id);
    const explore = page.locator('[data-tour-anchor="explore-table"]:not([data-disabled])').first();
    await explore.waitFor();
    const exploreLabel = await explore.getAttribute("data-tour-value");
    assert.ok(exploreLabel);
    if (mode === "browser_tabs") {
      const nextPage = context.waitForEvent("page");
      await explore.click();
      const opened = await nextPage;
      await opened.waitForURL(
        (url) => url.pathname === "/explore" && url.searchParams.has("explore"),
      );
      assert.equal(new URL(opened.url()).searchParams.get("space"), space.id);
      assert.equal(new URL(page.url()).search, "", "Original explore catalog should remain open");
      await opened.getByTestId("RefreshButton/RunQueryButton").first().waitFor();
      await opened
        .getByTestId("page-breadcrumbs")
        .locator('[aria-current="page"]')
        .filter({ hasText: exploreLabel })
        .waitFor();
      assert.equal(await opened.evaluate(() => window.opener), null);
      await opened.close();

      const files = (await get(`/spaces/${space.id}/files?recursive=true&limit=200`)).items;
      const chart = files.find((item) => item.kind === "chart" && item.published_version);
      assert.ok(chart);
      const config = (await get(`/spaces/${space.id}/files/${chart.id}?published=true`)).document
        .config;
      const search = new URLSearchParams({
        create_saved_chart_version: JSON.stringify(config),
        isExploreFromHere: "true",
      }).toString();
      const identity = JSON.stringify([me.tenant_id, me.actor_id]);
      const id = randomUUID();
      const sharedKey = `shuzi.explore-handoff.shared.${encodeURIComponent(identity)}.${id}`;
      await page.evaluate(
        ({ sharedKey, search, identity }) =>
          localStorage.setItem(
            sharedKey,
            JSON.stringify({ at: Date.now(), search, account: identity }),
          ),
        { sharedKey, search, identity },
      );
      const handoffPage = context.waitForEvent("page");
      await page.evaluate(
        (href) => window.open(href, "_blank", "noopener,noreferrer"),
        `/explore?${new URLSearchParams({ explore: config.tableName, handoff: id, space: space.id })}`,
      );
      const received = await handoffPage;
      await received.getByTestId("RefreshButton/RunQueryButton").first().waitFor();
      await received.waitForFunction(
        ({ id, sharedKey }) =>
          sessionStorage.getItem(`shuzi.explore-handoff.${id}`) && !localStorage.getItem(sharedKey),
        { id, sharedKey },
      );
      const transferred = await received.evaluate(
        (id) => JSON.parse(sessionStorage.getItem(`shuzi.explore-handoff.${id}`)).search,
        id,
      );
      assert.equal(transferred, search);
      assert.equal(await received.evaluate(() => window.opener), null);
      await received.reload();
      await received.getByTestId("RefreshButton/RunQueryButton").first().waitFor();
      assert.equal(
        await received.evaluate(
          (id) => JSON.parse(sessionStorage.getItem(`shuzi.explore-handoff.${id}`)).search,
          id,
        ),
        search,
      );
      results.push({ mode, directory: "PASS", handoff: "PASS", reload: "PASS" });
    } else {
      await explore.click();
      await page.getByTestId("RefreshButton/RunQueryButton").first().waitFor();
      assert.equal(context.pages().length, 1, "App tab mode must stay in current browser tab");
      assert.equal(new URL(page.url()).search, "", "Existing in-app memory route remains intact");
      const run = page.getByTestId("RefreshButton/RunQueryButton").first();
      const marker = randomUUID();
      await run.evaluate((element, value) => (element.dataset.openingMarker = value), marker);

      currentMode = "browser_tabs";
      const notifier = await context.newPage();
      await notifier.goto(`${base}/login`);
      await notifier.evaluate(
        (identity) =>
          localStorage.setItem(
            `shuzi.page-open-mode.${identity}`,
            JSON.stringify({ at: Date.now() }),
          ),
        JSON.stringify([me.tenant_id, me.actor_id]),
      );
      await page
        .getByTestId("page-breadcrumbs")
        .locator('[aria-current="page"]')
        .filter({ hasText: exploreLabel })
        .waitFor();
      assert.equal(await run.getAttribute("data-opening-marker"), marker);
      assert.equal(new URL(page.url()).search, "");
      await notifier.close();
      results.push({ mode, directory: "PASS", existingViewModeSwitch: "PASS" });
    }
    assert.deepEqual(writes, [], "Business data must stay read-only");
    assert.deepEqual(errors, [], "No runtime errors");
    await context.close();
  }
  console.log(JSON.stringify({ status: "PASS", results }, null, 2));
} finally {
  await browser.close();
}
