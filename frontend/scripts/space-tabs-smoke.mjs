


import assert from "node:assert/strict";
import { chromium } from "playwright";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const browser = await chromium.launch(
  process.env.CHROME ? { executablePath: process.env.CHROME, args: ["--no-sandbox"] } : {},
);
const spaces = ["a", "b"].map((id) => ({
  id: `tabs-${id}`,
  tenant_id: "default",
  code: `tabs_${id}`,
  name: `页签空间 ${id.toUpperCase()}`,
  kind: "team",
  archived: false,
  role: "admin",
  owner_id: "visual-review",
  can_manage: true,
  permissions: [],
  member_count: 1,
  resource_count: 0,
}));
const at = (page, path) =>
  page.waitForURL((url) => url.pathname.replace(/\/$/, "") === path, { timeout: 60_000 });

const state = (page) =>
  page.evaluate(() => {
    const space = sessionStorage.getItem("shuzi.space");
    const key = Object.keys(sessionStorage).find(
      (k) => k.startsWith("shuzi.page-tabs:") && k.endsWith(`/${space}`),
    );
    return { space, tabs: JSON.parse(sessionStorage.getItem(key) ?? "[]").map((tab) => tab.path) };
  });
const switchTo = async (page, from, to) => {
  await page.getByRole("button", { name: from.name }).first().click();
  await Promise.all([
    page.waitForEvent("load"),
    page.getByRole("menuitem", { name: to.name }).click(),
  ]);
  await page.getByRole("button", { name: to.name }).first().waitFor();
};

try {
  const context = await browser.newContext({
    viewport: { width: 1366, height: 900 },
    locale: "zh-CN",
  });
  await installVisualFixtures(context);
  await context.route(/\/api\/v1\/spaces(\?.*)?$/, (route) => route.fulfill({ json: spaces }));
  const [a, b] = spaces;
  const first = await context.newPage();
  first.setDefaultTimeout(60_000);
  await first.goto(base);
  await first.evaluate((id) => {
    localStorage.setItem("shuzi.space", id);
    sessionStorage.setItem("shuzi.space", id);
  }, a.id);
  await first.goto(`${base}/workflows`);
  await first.getByRole("button", { name: a.name }).first().waitFor();
  await first.goto(`${base}/sql`);
  await first.locator(".cm-content").waitFor();
  const inA = await state(first);
  assert.deepEqual(inA, { space: a.id, tabs: ["/", "/workflows", "/sql"] });


  await switchTo(first, a, b);
  await at(first, "/sql");
  assert.deepEqual(await state(first), { space: b.id, tabs: ["/", "/sql"] });


  const second = await context.newPage();
  second.setDefaultTimeout(60_000);
  await second.goto(`${base}/sql`);
  await second.getByRole("button", { name: b.name }).first().waitFor();
  await switchTo(first, b, a);
  await at(first, "/sql");
  assert.deepEqual(await state(first), inA, "切回来还是离开时的页签");
  await second.reload();
  await second.getByRole("button", { name: b.name }).first().waitFor();
  assert.equal((await state(second)).space, b.id);
  await first.reload();
  await first.getByRole("button", { name: a.name }).first().waitFor();
  assert.deepEqual(await state(first), inA);
  console.log("✓ 切空间往返页签不变；两个浏览器标签页互不影响");
} finally {
  await browser.close();
}
