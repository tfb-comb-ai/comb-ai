
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const browser = await chromium.launch();

async function checked(page, mode) {
  await page.waitForFunction(
    (value) => {
      const control = document.querySelector(`[data-testid="page-opening-${value}"]`);
      return control?.getAttribute("aria-checked") === "true" && !control.disabled;
    },
    mode,
    { timeout: 8000 },
  );
}

try {
  for (const scenario of ["identity", "late_success", "late_unauthenticated"]) {
    const lateSave = scenario !== "identity";
    const expiredSave = scenario === "late_unauthenticated";
    const context = await browser.newContext({
      viewport: { width: 1366, height: 900 },
      reducedMotion: "reduce",
    });
    const writes = await installVisualFixtures(context);
    await context.addInitScript(() => {
      if (!localStorage.getItem("shuzi.access_token"))
        localStorage.setItem("shuzi.access_token", "fixture-alice");
      if (!localStorage.getItem("shuzi.refresh_token"))
        localStorage.setItem("shuzi.refresh_token", "fixture-alice-refresh");
      localStorage.setItem("shuzi.locale.guest", "zh-CN");
    });
    const accountOf = (request) =>
      request.headers().authorization === "Bearer fixture-bob" ? "bob" : "alice";
    const modes = { alice: "app_tabs", bob: "app_tabs" };
    const saves = [];
    const canceledSaves = [];
    const refreshes = [];
    context.on("requestfailed", (request) => {
      if (request.url().endsWith("/users/me/preferences") && request.method() === "PUT")
        canceledSaves.push({ actor: accountOf(request), failure: request.failure() });
    });
    const identityReads = [];
    let resolveStarted;
    const started = new Promise((resolve) => {
      resolveStarted = resolve;
    });
    let releaseSave;
    const waitingSave = new Promise((resolve) => {
      releaseSave = resolve;
    });
    let finishOldSave;
    const oldSaveFinished = new Promise((resolve) => {
      finishOldSave = resolve;
    });
    await context.route("**/api/v1/auth/refresh", (route) => {
      refreshes.push(route.request().postData());
      return route.fulfill({
        json: { access_token: "fixture-bob", refresh_token: "fixture-bob-refresh" },
      });
    });
    await context.route("**/api/v1/auth/me", async (route) => {
      const actor = accountOf(route.request());
      identityReads.push(actor);

      await new Promise((resolve) => setTimeout(resolve, 50));
      return route.fulfill({
        json: {
          tenant_id: "default",
          actor_type: "user",
          actor_id: actor,
          display_name: actor,
          role: "admin",
        },
      });
    });
    await context.route("**/api/v1/users/me", (route) => {
      const actor = accountOf(route.request());
      return route.fulfill({
        json: {
          tenant_id: "default",
          id: actor,
          code: actor,
          display_name: actor,
          role: "admin",
          has_password: true,
          enabled: true,
          identities: [],
        },
      });
    });
    await context.route("**/api/v1/users/me/preferences", async (route) => {
      const request = route.request();
      const actor = accountOf(request);
      if (request.method() === "PUT") {
        const body = request.postDataJSON();
        saves.push({ actor, body });
        if (lateSave && actor === "alice") {
          resolveStarted();
          await waitingSave;
          try {
            if (expiredSave)
              await route.fulfill({
                status: 401,
                json: {
                  error: {
                    code: "TOKEN_EXPIRED",
                    message: "Fixture old account expired",
                    request_id: "fixture-old-save",
                  },
                },
              });
            else {

              modes[actor] = body.page_open_mode;
              await route.fulfill({ json: { locale: "zh-CN", page_open_mode: modes[actor] } });
            }
          } finally {
            finishOldSave();
          }
          return;
        }
        modes[actor] = body.page_open_mode;
      }
      await route.fulfill({ json: { locale: "zh-CN", page_open_mode: modes[actor] } });
    });

    const page = await context.newPage();
    const writer = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`${base}/settings/profile`, { waitUntil: "domcontentloaded" });
    await checked(page, "app_tabs");
    await writer.goto(`${base}/settings/profile`, { waitUntil: "domcontentloaded" });
    await checked(writer, "app_tabs");

    if (lateSave) {
      await page.getByTestId("page-opening-browser_tabs").click();
      await started;
    }
    const identitySwitched = page.waitForResponse(
      (response) =>
        response.request().url().endsWith("/auth/me") && accountOf(response.request()) === "bob",
    );
    await writer.evaluate(() => {
      localStorage.setItem("shuzi.refresh_token", "fixture-bob-refresh");
      localStorage.setItem("shuzi.access_token", "fixture-bob");
    });
    await identitySwitched;
    try {
      await checked(page, "app_tabs");
    } catch (error) {
      console.error({
        lateSave,
        identityReads,
        controls: await page.getByTestId("page-opening-settings").count(),
        saves,
      });
      releaseSave();
      throw error;
    }
    assert.ok(identityReads.includes("bob"), "another browser tab reloads the actual identity");
    if (lateSave)
      assert.ok(
        canceledSaves.some((save) => save.actor === "alice"),
        "the previous account's outstanding preference request was canceled",
      );
    await page.getByTestId("page-opening-browser_tabs").click();
    await page.waitForFunction(
      () =>
        document
          .querySelector('[data-testid="page-opening-browser_tabs"]')
          ?.getAttribute("aria-checked") === "true",
      undefined,
      { timeout: 8000 },
    );
    await checked(page, "browser_tabs");
    assert.ok(
      saves.some((save) => save.actor === "bob" && save.body.page_open_mode === "browser_tabs"),
      "the new account can save while the old account still has an outstanding request",
    );
    if (lateSave) {

      await page.getByTestId("page-opening-app_tabs").click();
      await checked(page, "app_tabs");
      releaseSave();
      await oldSaveFinished;

      await page.reload({ waitUntil: "domcontentloaded" });
      await checked(page, "app_tabs");
      assert.equal(modes.bob, "app_tabs");
      assert.equal(modes.alice, expiredSave ? "app_tabs" : "browser_tabs");
      assert.deepEqual(refreshes, [], "a canceled 401 cannot refresh the new account's token");
      assert.equal(
        saves.filter((save) => save.actor === "bob").length,
        2,
        "the old account's PUT was not retried under the new account",
      );
    } else releaseSave();
    const switchedBack = page.waitForResponse(
      (response) =>
        response.request().url().endsWith("/auth/me") && accountOf(response.request()) === "alice",
    );
    await writer.evaluate(() => {
      localStorage.setItem("shuzi.refresh_token", "fixture-alice-refresh");
      localStorage.setItem("shuzi.access_token", "fixture-alice");
    });
    await switchedBack;
    await checked(page, lateSave && !expiredSave ? "browser_tabs" : "app_tabs");
    assert.deepEqual(errors, []);
    assert.equal(
      writes.filter((request) => !["GET", "HEAD"].includes(request.method)).length,
      0,
      "all writes were intercepted by preference fixtures",
    );
    await context.close();
  }
  console.log(
    "PASS: 跨标签身份切换恢复、旧保存取消后新身份可保存、迟到服务端提交保持隔离、旧401不跨账号刷新/重试、回切重读偏好。",
  );
} finally {
  await browser.close();
}
