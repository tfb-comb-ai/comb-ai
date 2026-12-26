
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const DEFAULT_SHA = "ca492b4ad303ea6f94a08214717e20b0b874bb3612c96d8274f8f4a145cbbe2b";
const CUSTOM_SHA = "b".repeat(64);
const bundled = {
  filename: "ImpalaJDBC42-2.6.42.1076.jar",
  version: "2.6.42.1076",
  driver_class: "com.cloudera.impala.jdbc.Driver",
  size: 14389948,
  sha256: DEFAULT_SHA,
};
const makeRow = (id, metadata, actor) => ({
  ...metadata,
  id,
  driver: "impala-jdbc",
  source: "upload",
  status: "ready",
  error: "",
  active: false,
  created_at: "2026-10-13T00:00:00Z",
  created_by: actor,
  path: `/runtime/jars/impala-jdbc__${metadata.sha256}.jar`,
});
const original = makeRow("impala-default", bundled, "system:bundled");
const custom = makeRow(
  "impala-custom",
  {
    ...bundled,
    filename: "ImpalaJDBC42-custom.jar",
    version: "2.6.37.1061",
    sha256: CUSTOM_SHA,
  },
  "admin",
);
const browser = await chromium.launch();
let passed = 0;
const check = async (name, test) => {
  await test();
  passed += 1;
  console.log(`PASS: ${name}`);
};

try {
  for (const viewport of [
    { width: 1366, height: 900 },
    { width: 390, height: 844 },
  ]) {
    const label = `${viewport.width}px`;
    const context = await browser.newContext({ viewport, locale: "zh-CN" });
    await installVisualFixtures(context);
    await context.route("**/api/v1/users/me", (route) =>
      route.fulfill({
        json: {
          id: "visual-review",
          code: "visual-review",
          display_name: "验收",
          role: "admin",
          has_password: true,
          enabled: true,
          identities: [],
        },
      }),
    );
    const state = {
      rows: [original],
      current: original.id,
      loaded: { cube: DEFAULT_SHA, "cube-refresh-worker": DEFAULT_SHA },
      default_driver: bundled,
      default_error: "",
      calls: [],
    };
    const current = () => state.rows.find((row) => row.id === state.current);
    const overview = () => {
      const row = current();
      const instances = Object.entries(state.loaded).map(([service, sha]) => ({
        instance: `local:${service}`,
        node: "local",
        service,
        state: row
          ? sha === row.sha256
            ? "active"
            : "pending_restart"
          : sha
            ? "pending_restart"
            : "missing",
        loaded: sha ? `impala-jdbc__${sha}.jar` : "",
        message: "",
      }));
      return {
        jar_dir: "/runtime/jars",
        platform: [],
        oracle: { mode: "thin", lib_dir: "", version: "", error: "" },
        jdbc: [
          {
            id: "impala-jdbc",
            label: "Cloudera Impala JDBC",
            kinds: ["impala"],
            driver_class: bundled.driver_class,
            builtin: false,
            downloadable: false,
            download_url: "",
            download_version: "",
            help_url: "https://www.cloudera.com/downloads/connectors/impala/jdbc.html",
            current: row ? { ...row, active: true } : null,
            pending: null,
            instances,
            needs_restart: instances.some((item) => item.state === "pending_restart"),
            default_driver: state.default_driver,
            default_error: state.default_error,
            available_versions: state.rows.map((item) => ({
              ...item,
              active: item.id === state.current,
            })),
          },
          {
            id: "doris",
            label: "Cube 内置 MySQL 驱动",
            kinds: ["doris"],
            driver_class: "",
            builtin: true,
            downloadable: false,
            download_url: "",
            download_version: "",
            help_url: "",
            current: null,
            pending: null,
            instances: [],
            needs_restart: false,
            default_driver: null,
            default_error: "",
            available_versions: [],
          },
        ],
      };
    };
    await context.route("**/api/v1/admin/drivers", (route) => route.fulfill({ json: overview() }));
    await context.route("**/api/v1/admin/drivers/jdbc", (route) => {
      assert.ok(route.request().postDataBuffer().includes(Buffer.from(custom.filename)));
      state.calls.push("upload");
      state.rows = [original, custom];
      state.current = custom.id;
      return route.fulfill({ status: 201, json: { ...custom, active: true } });
    });
    let releaseDefault;
    const defaultGate = new Promise((resolve) => {
      releaseDefault = resolve;
    });
    let defaults = 0;
    await context.route("**/api/v1/admin/drivers/jdbc/impala-jdbc/default", async (route) => {
      defaults += 1;
      state.calls.push("default");
      if (defaults === 1) {
        await defaultGate;
        return route.fulfill({
          status: 500,
          json: { error: { code: "MOCK_ERROR", message: "MOCK_DEFAULT_SWITCH_FAILED" } },
        });
      }
      if (!state.rows.some((row) => row.id === original.id)) state.rows.push(original);
      state.current = original.id;
      return route.fulfill({ json: { ...original, active: true } });
    });
    let activations = 0;
    await context.route("**/api/v1/admin/drivers/jdbc/*/activate", (route) => {
      activations += 1;
      const id = route.request().url().split("/").at(-2);
      assert.equal(id, custom.id);
      state.calls.push("activate");
      if (activations === 1)
        return route.fulfill({
          status: 400,
          json: { error: { code: "MOCK_ERROR", message: "MOCK_SAVED_VERSION_SWITCH_FAILED" } },
        });
      state.current = id;
      return route.fulfill({ json: { ...custom, active: true } });
    });
    await context.route("**/api/v1/admin/semantic-server/restart", (route) => {
      assert.deepEqual(route.request().postDataJSON(), { services: ["cube-refresh-worker"] });
      state.loaded["cube-refresh-worker"] = current()?.sha256 || "";
      return route.fulfill({ json: { generations: { "cube-refresh-worker": 1 } } });
    });
    await context.route("**/api/v1/admin/semantic-server/rolling-restart", (route) => {
      state.loaded.cube = current()?.sha256 || "";
      return route.fulfill({ json: { id: "fixture-restart", kind: "restart", status: "running" } });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const open = () =>
      page.goto(`${base}/settings?scope=platform&section=drivers`, {
        waitUntil: "domcontentloaded",
        timeout: 120_000,
      });
    const card = page.locator('[data-driver="impala-jdbc"]');
    const useDefault = card.getByRole("button", { name: "使用默认驱动", exact: true });
    const picker = card.getByRole("combobox", { name: "选择驱动版本" });
    const pickCustom = async () => {
      await picker.click();
      await page.getByRole("option", { name: /2\.6\.37\.1061/ }).click();
    };
    const restart = async () => {
      await card.getByRole("button", { name: "滚动重启", exact: true }).click();
      await card.locator('[data-instance="local:cube"][data-state="active"]').waitFor();
      assert.equal(await card.getAttribute("data-status"), "active");
    };
    try {
      await open();
      await card.waitFor();
      await check(`${label}默认版本可见且保持真实生效状态`, async () => {
        await useDefault.waitFor({ timeout: 2000 });
        assert.equal(await useDefault.isDisabled(), true);
        await card.getByText(/^默认内置 ·/).waitFor();
        assert.equal(await card.getAttribute("data-status"), "active");
        assert.equal(await card.getByTestId("driver-upload-impala-jdbc").count(), 1);
        assert.equal(
          await page.locator('[data-driver="doris"]').getAttribute("data-status"),
          "builtin",
        );
      });
      await card.getByTestId("driver-upload-impala-jdbc").setInputFiles({
        name: custom.filename,
        mimeType: "application/java-archive",
        buffer: Buffer.from("PK fixture jar"),
      });
      await check(`${label}上传其他版本后仍待重启且默认包保留`, async () => {
        await card.getByText(custom.filename, { exact: true }).waitFor();
        await card.locator('[data-instance="local:cube"][data-state="pending_restart"]').waitFor();
        assert.equal(await card.getAttribute("data-status"), "pending_restart");
        assert.equal(await useDefault.isEnabled(), true);
        await picker.waitFor();
      });
      await restart();
      await useDefault.click();
      await check(`${label}使用默认请求防重复并阻止并发版本操作`, async () => {
        await useDefault.locator('[data-slot="spinner"]').waitFor();
        assert.equal(await useDefault.isDisabled(), true);
        assert.equal(await picker.isDisabled(), true);
        assert.equal(
          await card.getByRole("button", { name: "上传替换", exact: true }).isDisabled(),
          true,
        );
        await useDefault.evaluate((button) => button.click());
        assert.equal(defaults, 1);
      });
      releaseDefault();
      await check(`${label}默认切换失败保留旧选择并可重试`, async () => {
        await page.getByText("MOCK_DEFAULT_SWITCH_FAILED", { exact: true }).waitFor();
        await card.getByText(custom.filename, { exact: true }).waitFor();
        assert.match(await picker.innerText(), /2\.6\.37\.1061/);
        assert.equal(await useDefault.isEnabled(), true);
      });
      await useDefault.click();
      await check(`${label}切回默认仅选定版本并保留已上传包`, async () => {
        await card.getByText(bundled.filename, { exact: true }).waitFor();
        await card.getByText(/^默认内置 ·/).waitFor();
        await card.locator('[data-instance="local:cube"][data-state="pending_restart"]').waitFor();
        assert.equal(await card.getAttribute("data-status"), "pending_restart");
        assert.equal(await useDefault.isDisabled(), true);
      });
      await restart();
      await pickCustom();
      await check(`${label}已保存版本切换失败保持默认选择`, async () => {
        await page.getByText("MOCK_SAVED_VERSION_SWITCH_FAILED", { exact: true }).waitFor();
        assert.match(await picker.innerText(), /2\.6\.42\.1076/);
        await card.getByText(bundled.filename, { exact: true }).waitFor();
      });
      await pickCustom();
      await check(`${label}无需重新上传即可再切回自定义版本`, async () => {
        await card.getByText(custom.filename, { exact: true }).waitFor();
        await card.locator('[data-instance="local:cube"][data-state="pending_restart"]').waitFor();
        assert.equal(state.calls.filter((call) => call === "upload").length, 1);
        assert.equal(activations, 2);
      });
      await restart();
      state.rows = [
        makeRow("manual-same-sha", { ...bundled, filename: "manual-official.jar" }, "admin"),
      ];
      state.current = "manual-same-sha";
      state.loaded = { cube: DEFAULT_SHA, "cube-refresh-worker": DEFAULT_SHA };
      await open();
      await check(`${label}默认身份只按SHA不按actor或文件名`, async () => {
        await card.getByText("manual-official.jar", { exact: true }).waitFor();
        await card.getByText(/^默认内置 ·/).waitFor();
        assert.equal(await useDefault.isDisabled(), true);
      });
      state.rows = [custom];
      state.current = null;
      state.loaded = { cube: "", "cube-refresh-worker": "" };
      await open();
      await check(`${label}未安装时能离线使用默认包`, async () => {
        await useDefault.waitFor();
        assert.equal(await useDefault.isEnabled(), true);
        await useDefault.click();
        await card.getByText(bundled.filename, { exact: true }).waitFor();
        await card.locator('[data-instance="local:cube"][data-state="pending_restart"]').waitFor();
      });
      state.default_driver = null;
      state.default_error = "MOCK_DEFAULT_RESOURCE_UNAVAILABLE";
      state.current = custom.id;
      await open();
      await check(`${label}默认资源异常显示原因且保留自定义上传能力`, async () => {
        await card.getByText(/MOCK_DEFAULT_RESOURCE_UNAVAILABLE/).waitFor();
        await card.getByText(custom.filename, { exact: true }).waitFor();
        assert.equal(await useDefault.count(), 0);
        assert.equal(
          await card.getByRole("button", { name: "上传替换", exact: true }).isEnabled(),
          true,
        );
        assert.deepEqual(errors, []);
      });
    } finally {
      releaseDefault();
      await context.close();
    }
  }
  console.log(`drivers-default-regression: ${passed} passed, 0 failed`);
} finally {
  await browser.close();
}
