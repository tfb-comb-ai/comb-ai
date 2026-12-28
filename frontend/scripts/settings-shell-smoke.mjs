
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const browser = await chromium.launch();
const spaces = [
  {
    id: "workspace-a",
    code: "workspace-a",
    name: "当前工作空间",
    kind: "personal",
    archived: false,
    role: "owner",
    owner_id: "visual-review",
    can_manage: true,
    tenant_id: "default",
    permissions: ["members.manage", "roles.manage", "groups.manage", "access.manage"],
    member_count: 1,
    resource_count: 0,
  },
  {
    id: "target-b",
    code: "target-b",
    name: "设置管理目标",
    kind: "team",
    archived: false,
    role: "admin",
    owner_id: "visual-review",
    can_manage: true,
    tenant_id: "default",
    permissions: ["members.manage", "roles.manage", "groups.manage", "access.manage"],
    member_count: 2,
    resource_count: 0,
  },
];

const savedTabs = (page) =>
  page.evaluate(() => {
    const key = Object.keys(sessionStorage).find(
      (k) => k.startsWith("shuzi.page-tabs:") && k.endsWith("/workspace-a"),
    );
    return key ? sessionStorage.getItem(key) : null;
  });
try {
  for (const mobile of [false, true]) {
    const context = await browser.newContext({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1366, height: 900 },
      locale: "zh-CN",
      isMobile: mobile,
      hasTouch: mobile,
    });
    await installVisualFixtures(context);
    await context.addInitScript(() => localStorage.setItem("shuzi.space", "workspace-a"));

    await context.route(/\/api\/v1\/spaces(\?.*)?$/, (route) => route.fulfill({ json: spaces }));
    await context.route("**/api/v1/spaces/capabilities", (route) =>
      route.fulfill({ json: { can_create_team: true } }),
    );
    await context.route("**/api/v1/users/me", (route) =>
      route.fulfill({
        json: {
          id: "visual-review",
          code: "visual-review",
          display_name: "设计验收",
          role: "admin",
          has_password: true,
          enabled: true,
          identities: [],
        },
      }),
    );
    const page = await context.newPage();
    page.setDefaultTimeout(60_000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    if (!mobile) {
      await page.goto(
        `${base}/settings?scope=spaces&section=overview&targetSpace=target-b&space=target-b`,
        { waitUntil: "domcontentloaded", timeout: 60_000 },
      );
      await page
        .locator('[data-slot="settings-content"]')
        .getByText("visual-review", { exact: true })
        .waitFor();
      assert.equal(await page.evaluate(() => localStorage.getItem("shuzi.space")), "workspace-a");
    }
    await page.goto(`${base}/sql`, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await page.locator(".cm-content").fill("SELECT 9876543210.12 AS preserved_draft");
    const tabs = await savedTabs(page);
    assert.ok(tabs, "当前空间的页签存下来了");

    if (mobile) await page.locator('[data-sidebar="trigger"]').first().click();
    await page.locator('a[href="/settings"]').first().click();
    await page.locator('[data-slot="settings-shell"]').waitFor();
    assert.equal(await savedTabs(page), tabs);
    await page.locator('[data-testid="settings-scope"]:visible').first().click();
    await page.locator('[data-settings-scope="spaces"]').click();
    await page.locator('[data-testid="settings-space"]:visible').first().click();
    await page.locator('[data-settings-target="target-b"]').click();
    await page.waitForURL("**/settings?scope=spaces&section=overview&targetSpace=target-b");
    assert.equal(await page.evaluate(() => localStorage.getItem("shuzi.space")), "workspace-a");
    if (mobile) {
      await page.locator('[data-testid="settings-menu"]').click();
      await page.locator('[role="dialog"] [data-settings-section="members"]').click();
      await page.waitForURL("**/settings?scope=spaces&section=members&targetSpace=target-b");
    }
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      true,
      "设置中心不能造成整页横向溢出",
    );
    await page.screenshot({
      path: `/tmp/settings-shell-${mobile ? "mobile" : "desktop"}.png`,
      animations: "disabled",
    });
    await page.locator('[data-testid="settings-return"]:visible').first().click();
    await page.waitForURL("**/sql");
    assert.match(
      await page.locator(".cm-content").innerText(),
      /9876543210\.12 AS preserved_draft/,
    );
    assert.equal(await savedTabs(page), tabs);
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      true,
      "设置中心和返回工作区不能造成整页横向溢出",
    );
    assert.deepEqual(errors, []);
    await context.close();
  }
  const viewer = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await installVisualFixtures(viewer);
  await viewer.route("**/api/v1/auth/me", (route) =>
    route.fulfill({
      json: { actor_id: "settings-viewer", actor_type: "user", role: "viewer" },
    }),
  );
  const page = await viewer.newPage();
  page.setDefaultTimeout(60_000);
  const platformReads = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/v1/users") platformReads.push(request.url());
  });
  for (const path of ["/settings?scope=platform&section=users", "/settings/users?scope=account"]) {
    await page.goto(`${base}${path}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await page.locator('[data-slot="settings-content"] [role="alert"]').waitFor();
    await page.locator('[data-testid="settings-scope"]:visible').first().click();
    assert.equal(await page.locator('[data-settings-scope="platform"]').count(), 0);
    await page.keyboard.press("Escape");
  }
  assert.deepEqual(platformReads, [], "普通用户深链与旧scope参数不能挂载平台管理内容");
  await viewer.close();
  console.log(
    "设置中心桌面/手机范围导航、目标空间隔离、返回SQL草稿与页签保持、普通用户平台深链隔离通过。",
  );
} finally {
  await browser.close();
}
