
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const now = () => new Date().toISOString();
const denied = "主机 registry-1.docker.io 解析到未授权的私网或回环地址 198.18.0.42";
const browser = await chromium.launch();

try {
  for (const viewport of [
    { width: 1366, height: 900 },
    { width: 390, height: 844 },
  ]) {
    const context = await browser.newContext({ viewport, locale: "zh-CN" });
    await installVisualFixtures(context);
    const cluster = {
      id: "default",
      name: "默认集群",
      target_version: "1.7.8",
      version_mismatch: false,
      job: null,
      public_api_url: "",
      nodes: [
        {
          id: "local",
          role: "primary",
          hostname: "",
          address: "",
          local: true,
          agent_version: "2026-10-12",
          last_seen_at: now(),
          online: true,
          instances: ["cube", "cube-refresh-worker", "cubestore"].map((service) => ({
            id: `local:${service}`,
            service,
            url: service === "cube" ? "http://local:4000" : "",
            state: "online",
            version: "1.7.8",
            target_version: "1.7.8",
            version_mismatch: false,
            drained: false,
            generation: 0,
            running_generation: 0,
            started_at: now(),
            fallback: false,
            error: "",
          })),
        },
      ],
    };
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
    await context.route("**/api/v1/admin/semantic-server/settings", (route) =>
      route.fulfill({
        json: { catalog: [], values: {}, revision: 0, updated_by: "", updated_at: null },
      }),
    );
    await context.route("**/api/v1/admin/semantic-server/status", (route) =>
      route.fulfill({
        json: {
          services: ["cube", "cube-refresh-worker", "cubestore", "cube-agent"].map((service) => ({
            service,
            online: true,
            generation: 0,
            running_generation: 0,
            started_at: now(),
            fallback: false,
            pending_restart: false,
            reported_at: now(),
          })),
        },
      }),
    );
    await context.route("**/api/v1/admin/semantic-server/cluster", (route) =>
      route.fulfill({ json: cluster }),
    );
    await context.route("**/api/v1/admin/semantic-server/versions", (route) =>
      route.fulfill({
        json: {
          fetched_at: now(),
          error: "",
          versions: [
            { version: "1.8.3", status: "unverified", removed_params: [], current: false },
            { version: "1.7.50", status: "trial", removed_params: [], current: false },
            { version: "1.7.8", status: "stable", removed_params: [], current: true },
          ],
        },
      }),
    );
    await context.route("**/api/v1/admin/semantic-server/versions/*/notes", (route) =>
      route.fulfill({
        json: { version: "fixture", notes: "", url: "" },
      }),
    );
    let calls = 0;
    await context.route("**/api/v1/admin/semantic-server/target-version", (route) => {
      calls += 1;
      assert.equal(route.request().postDataJSON().version, "1.8.3");
      if (calls === 1)
        return route.fulfill({
          status: 400,
          json: { error: { code: "VALIDATION", message: denied } },
        });

      cluster.job = {
        id: "response-lost-job",
        kind: "upgrade",
        target_version: "1.8.3",
        instances: ["local:cube"],
        position: 0,
        step: "waiting_pipeline",
        status: "running",
        error: "",
        created_by: "admin",
        created_at: now(),
        updated_at: now(),
      };
      return route.abort("failed");
    });
    const page = await context.newPage();
    page.setDefaultTimeout(20_000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    try {
      await page.goto(`${base}/settings?scope=platform&section=semantic-server`, {
        waitUntil: "domcontentloaded",
        timeout: 120_000,
      });
      const panel = page.locator('[data-testid="cluster-panel"]');
      await panel.locator('[data-instance="local:cube"]').waitFor();
      const choose = async (version) => {
        await panel.getByRole("combobox", { name: "目标版本" }).click();
        await page
          .getByRole("option", { name: new RegExp(version.replaceAll(".", "\\.")) })
          .click();
      };
      const start = async () => {
        await panel.getByRole("button", { name: "升级", exact: true }).click();
        const dialog = page.getByRole("alertdialog");
        await dialog.getByText(/有未升级的在线旧版本实例/).waitFor();
        await dialog.getByText(/单实例没有旧版本基线时无法自动/).waitFor();
        await dialog.getByRole("button", { name: "发起", exact: true }).click();
      };
      await choose("1.8.3");
      const note = panel.getByTestId("cube-version-validation-note");
      await note.getByText("版本验证说明", { exact: true }).waitFor({ timeout: 2000 });
      await note.getByText(/单实例没有旧版本基线时无法自动/).waitFor();
      assert.equal(await note.getByRole("alert").count(), 0);
      await start();
      const failure = panel.getByTestId("cube-upgrade-request-error");
      await failure.getByText("升级请求失败（目标 1.8.3）", { exact: true }).waitFor();
      await failure.getByText(denied, { exact: true }).waitFor();
      assert.equal(await note.isVisible(), true, "验证说明与真正失败须分别展示");
      assert.equal(
        await panel.getByRole("button", { name: "升级", exact: true }).isDisabled(),
        false,
      );
      await choose("1.7.50");
      assert.equal(await note.count(), 0, "已维护的试用版本不显示未验证说明");
      assert.equal(await failure.count(), 0, "切换目标应清除旧请求错误");
      await choose("1.8.3");
      await start();
      await failure.getByText("升级请求失败（目标 1.8.3）", { exact: true }).waitFor();
      assert.doesNotMatch(await failure.innerText(), /未发起|未创建/);
      await panel.getByTestId("rolling-job").getByText("等待本机部署", { exact: true }).waitFor();
      assert.equal(calls, 2, "失败后的重试保留一次用户请求");
      assert.deepEqual(errors, []);
      console.log(`cube-version-feedback: PASS (${viewport.width}px)`);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
