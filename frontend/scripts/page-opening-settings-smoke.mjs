
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const browser = await chromium.launch();
const refreshOnly = process.env.PAGE_OPENING_REFRESH_ONLY === "1";

async function checked(page, value) {
  await page.waitForFunction((mode) => {
    const control = document.querySelector(`[data-testid="page-opening-${mode}"]`);
    return control?.getAttribute("aria-checked") === "true" && !control.disabled;
  }, value);
}

async function verifyBackgroundPreferenceRefresh() {
  const context = await browser.newContext({
    viewport: { width: 1366, height: 900 },
    locale: "zh-CN",
    reducedMotion: "reduce",
  });
  const requests = await installVisualFixtures(context);
  await context.addInitScript(() => localStorage.setItem("shuzi.locale.guest", "zh-CN"));
  await context.route("**/api/v1/semantic-models/published", (route) =>
    route.fulfill({
      json: [
        {
          id: "background_refresh_model",
          name: "后台偏好刷新验证模型",
          artifact_id: "fixture-artifact",
          release_id: "fixture-release",
          semantic_revision: 1,
          space_id: null,
          views: [],
          members: [],
        },
      ],
    }),
  );
  let rejectReads = false;
  await context.route("**/api/v1/users/me/preferences", (route) =>
    rejectReads
      ? route.fulfill({
          status: 503,
          json: {
            error: {
              code: "FIXTURE_REFRESH_REJECTED",
              message: "Fixture preference background refresh failed",
              request_id: "fixture-background-preferences",
            },
          },
        })
      : route.fulfill({ json: { locale: "zh-CN", page_open_mode: "browser_tabs" } }),
  );
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  await page.goto(`${base}/`, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "外观", exact: true }).click();
  await checked(page, "browser_tabs");
  await page.keyboard.press("Escape");
  const originalUrl = page.url();
  const model = page.getByRole("link", { name: /后台偏好刷新验证模型/ });
  await model.waitFor();


  const notifier = await context.newPage();
  await notifier.goto(`${base}/login`, { waitUntil: "domcontentloaded" });
  rejectReads = true;
  const failedRefresh = page.waitForResponse(
    (response) => response.url().endsWith("/users/me/preferences") && response.status() === 503,
  );
  await notifier.evaluate(() => {
    localStorage.setItem(
      `shuzi.page-open-mode.${JSON.stringify([null, "visual-review"])}`,
      JSON.stringify({ mode: "browser_tabs", at: Date.now() }),
    );
  });
  await failedRefresh;
  await page.getByRole("button", { name: "外观", exact: true }).click();
  await page.getByTestId("page-opening-settings").getByRole("alert").waitFor();
  const retained = await page.getByTestId("page-opening-browser_tabs").getAttribute("aria-checked");
  const disabled = await page.getByTestId("page-opening-browser_tabs").isDisabled();
  assert.equal(retained, "true", "a failed refresh preserves the last confirmed preference");
  await page.keyboard.press("Escape");

  const nextTab = context.waitForEvent("page", { timeout: 3000 }).catch(() => null);
  await model.click();
  const popup = await nextTab;
  assert.ok(
    popup,
    "background preference GET 503 must preserve new-browser-tab navigation; " +
      JSON.stringify({ retained, disabled, originalUrl, currentUrl: page.url() }),
  );
  await popup.waitForURL((url) => url.searchParams.get("model") === "background_refresh_model");
  assert.equal(page.url(), originalUrl, "the original workspace stays on its current page");
  assert.equal(
    disabled,
    false,
    "confirmed preferences remain available after a background failure",
  );
  await popup.close();


  const fresh = await context.newPage();
  fresh.setDefaultTimeout(60_000);
  await fresh.goto(`${base}/`, { waitUntil: "domcontentloaded" });
  await fresh.getByRole("button", { name: "外观", exact: true }).click();
  await fresh.getByTestId("page-opening-settings").getByRole("alert").waitFor();
  assert.equal(
    await fresh.getByTestId("page-opening-app_tabs").isDisabled(),
    true,
    "an initial preference read failure cannot be treated as a confirmed mode",
  );
  assert.equal(await fresh.getByTestId("page-opening-browser_tabs").isDisabled(), true);
  await fresh.close();
  assert.equal(
    requests.filter((request) => !["GET", "HEAD"].includes(request.method)).length,
    0,
    "background refresh verification never writes business data",
  );
  await context.close();
}

try {
  await verifyBackgroundPreferenceRefresh();
  const scenarios = refreshOnly
    ? []
    : [
        { locale: "zh-CN", mobile: false },
        { locale: "en", mobile: true },
      ];
  for (const { locale, mobile } of scenarios) {
    const context = await browser.newContext({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1366, height: 900 },
      locale,
      isMobile: mobile,
      hasTouch: mobile,
      reducedMotion: "reduce",
    });
    const requests = await installVisualFixtures(context);
    await context.addInitScript((language) => {
      localStorage.setItem("shuzi.locale.guest", language);
      localStorage.setItem("shuzi.design-theme", "minimal");
    }, locale);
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
    let mode = "app_tabs";
    let rejectNextSave = false;
    let pendingSave = null;
    const saves = [];
    await context.route("**/api/v1/users/me/preferences", async (route) => {
      const request = route.request();
      if (request.method() === "PUT") {
        const body = request.postDataJSON();
        saves.push(body);
        if (pendingSave) {
          const wait = pendingSave;
          pendingSave = null;
          await wait;
        }
        if (rejectNextSave) {
          rejectNextSave = false;
          return route.fulfill({
            status: 503,
            json: {
              error: {
                code: "FIXTURE_SAVE_REJECTED",
                message: "Fixture preference save failed",
                request_id: "fixture-preferences",
              },
            },
          });
        }
        if (body.page_open_mode) mode = body.page_open_mode;
      }
      await route.fulfill({ json: { locale, page_open_mode: mode } });
    });
    const page = await context.newPage();
    const second = await context.newPage();
    const errors = [];
    for (const tab of [page, second]) {
      tab.setDefaultTimeout(60_000);
      tab.on("pageerror", (error) => errors.push(error.message));
      await tab.goto(`${base}/settings/profile`, { waitUntil: "domcontentloaded" });
      await checked(tab, "app_tabs");
    }

    let releaseSave;
    pendingSave = new Promise((resolve) => {
      releaseSave = resolve;
    });
    await page.getByTestId("page-opening-browser_tabs").click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid="page-opening-browser_tabs"]')?.disabled,
    );
    assert.equal(
      await page.getByTestId("page-opening-app_tabs").getAttribute("aria-checked"),
      "true",
      "the confirmed preference remains selected during saving",
    );
    releaseSave();
    await checked(page, "browser_tabs");
    await checked(second, "browser_tabs");
    assert.equal(mode, "browser_tabs");


    await second.goto(`${base}/`, { waitUntil: "domcontentloaded" });
    if (mobile) await second.locator('[data-sidebar="trigger"]').first().click();
    await second
      .getByRole("button", { name: locale === "zh-CN" ? "外观" : "Appearance", exact: true })
      .click();
    await checked(second, "browser_tabs");
    const dialog = second.locator('[data-slot="dialog-content"]');
    await second.getByTestId("page-opening-settings").scrollIntoViewIfNeeded();
    const dialogLayout = await dialog.evaluate((element) => ({
      height: element.clientHeight,
      viewport: innerHeight,
      maxHeight: getComputedStyle(element).maxHeight,
      overflow: getComputedStyle(element).overflowY,
      rect: element.getBoundingClientRect().toJSON(),
    }));
    await second.screenshot({
      path: `/tmp/shuzi-page-opening-dialog-${mobile ? "mobile" : "desktop"}.png`,
      animations: "disabled",
    });
    assert.equal(
      dialogLayout.rect.top >= 0 && dialogLayout.rect.bottom <= dialogLayout.viewport + 1,
      true,
      "appearance controls fit the viewport: " + JSON.stringify(dialogLayout),
    );

    rejectNextSave = true;
    await second.getByTestId("page-opening-app_tabs").click();
    await second.getByTestId("page-opening-settings").getByRole("alert").waitFor();
    await checked(second, "browser_tabs");
    await checked(page, "browser_tabs");
    assert.equal(mode, "browser_tabs", "a failed save preserves the confirmed account mode");

    await second.getByTestId("page-opening-app_tabs").click();
    await checked(second, "app_tabs");
    await checked(page, "app_tabs");
    assert.equal(await second.getByTestId("page-opening-settings").getByRole("alert").count(), 0);
    assert.deepEqual(
      saves.map((body) => body.page_open_mode),
      ["browser_tabs", "app_tabs", "app_tabs"],
    );
    assert.ok(
      saves.every((body) => !Object.hasOwn(body, "locale")),
      "navigation saves preserve locale",
    );

    await page.reload({ waitUntil: "domcontentloaded" });
    await checked(page, "app_tabs");
    await page.screenshot({
      path: `/tmp/shuzi-page-opening-${mobile ? "mobile" : "desktop"}.png`,
      animations: "disabled",
    });
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      true,
      "personal settings do not overflow on mobile",
    );
    assert.deepEqual(errors, []);
    assert.equal(
      requests.filter((request) => !["GET", "HEAD"].includes(request.method)).length,
      0,
      "only the mocked preference endpoint receives writes",
    );
    await second.goto(`${base}/settings?scope=account&section=appearance`, {
      waitUntil: "domcontentloaded",
    });
    await checked(second, "app_tabs");
    assert.equal(
      await second.getByTestId("page-opening-settings").count(),
      1,
      "the account appearance page reuses one shared control",
    );
    await context.close();
  }
  if (!refreshOnly) {
    const guest = await browser.newContext({ locale: "zh-CN" });
    await installVisualFixtures(guest);
    await guest.addInitScript(() => localStorage.setItem("shuzi.locale.guest", "zh-CN"));
    const login = await guest.newPage();
    login.setDefaultTimeout(60_000);
    await login.goto(`${base}/login`, { waitUntil: "domcontentloaded" });
    await login.getByRole("button", { name: "外观", exact: true }).click();
    assert.equal(
      await login.getByTestId("page-opening-settings").count(),
      0,
      "account page-opening preferences are hidden before sign-in",
    );
    await guest.close();
  }
  console.log(
    refreshOnly
      ? "PASS: 后台偏好读取失败保留已确认的新标签导航与当前页面，首次读取失败仍禁用设置。"
      : "PASS: 账户与外观入口同步、默认应用页签、保存状态、失败保留原值、跨浏览器标签同步、刷新保留、后台读取失败保留导航、中文/英文及移动端设置布局。",
  );
} finally {
  await browser.close();
}
