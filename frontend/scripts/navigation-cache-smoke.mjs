import assert from "node:assert/strict";
import { setTimeout } from "node:timers/promises";
import { chromium } from "playwright";
import { installVisualFixtures } from "./visual-fixtures.mjs";


const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ locale: "zh-CN" });
  const requests = await installVisualFixtures(context);
  await context.route(/\/api\/v1\/spaces(?:\/navigation\/files)?(?:\?.*)?$/, (route) =>
    route.fulfill({
      json: new URL(route.request().url()).pathname.endsWith("/spaces")
        ? [{ id: "navigation", name: "导航验收", kind: "personal", permissions: [] }]
        : { items: [], total: 0, limit: 200, offset: 0 },
    }),
  );
  const page = await context.newPage();
  page.setDefaultTimeout(120_000);
  const errors = [];
  const routes = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route(/\?_rsc=/, async (route) => {
    routes.push(new URL(route.request().url()).pathname);

    await setTimeout(300);
    await route.continue();
  });
  await page.goto(base, { waitUntil: "networkidle" });
  const tabs = page.getByRole("tablist", { name: "已打开的页面" });
  const navigate = async (path) => {
    const start = Date.now();
    const tab = tabs.locator(`a[href="${path}"]`);
    await ((await tab.count()) ? tab : page.locator(`a[href="${path}"]:visible`).first()).click();
    await page.waitForURL((url) => url.pathname + url.search === path);
    await tabs.locator(`[aria-selected="true"] a[href="${path}"]`).waitFor();
    console.log(`${path}: ${Date.now() - start}ms`);
  };

  for (const path of ["/data-factory", "/", "/reports", "/"]) await navigate(path);
  routes.length = 0;
  for (const path of ["/data-factory", "/reports", "/", "/data-factory"]) {
    await navigate(path);
  }





  assert.deepEqual(
    routes.filter((path) => path !== "/"),
    [],
    "已访问页面的重复切换不应再等待 RSC 路由请求",
  );


  const count = () => requests.filter((request) => request.path === "/datasets").length;
  const before = count();
  assert.ok(before > 0, "数据工厂已读取数据集");
  await Promise.all([
    page.waitForResponse((response) => new URL(response.url()).pathname === "/api/v1/datasets"),
    tabs.getByRole("button", { name: "刷新此页", exact: true }).click(),
  ]);
  assert.ok(count() > before, "刷新此页仍须重新读取业务数据");
  assert.deepEqual(errors, []);
  console.log("PASS: 重复切换复用路由，主动刷新仍读取业务数据");
} finally {
  await browser.close();
}
