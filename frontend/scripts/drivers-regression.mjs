
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const SHA = "a".repeat(64);
const row = {
  id: "regression-driver",
  driver: "hive-jdbc",
  sha256: SHA,
  filename: "hive-jdbc-2.3.9-standalone.jar",
  version: "2.3.9",
  driver_class: "org.apache.hive.jdbc.HiveDriver",
  size: 59770221,
  source: "upload",
  status: "ready",
  error: "",
  active: true,
  created_at: "2026-10-12T00:00:00Z",
  created_by: "admin",
  path: `/runtime/jars/hive-jdbc__${SHA}.jar`,
};
const instance = (state, index) => ({
  instance: `node-${index}:cube`,
  node: `node-${index}`,
  service: "cube",
  state,
  loaded: state === "active" ? `hive-jdbc__${SHA}.jar` : "",
  message: "",
});
const overview = (states) => ({
  jar_dir: "/runtime/jars",
  jdbc: [
    {
      id: "hive-jdbc",
      label: "Apache Hive JDBC",
      kinds: ["hive"],
      driver_class: row.driver_class,
      builtin: false,
      downloadable: true,
      download_url: "https://repo1.maven.org/hive.jar",
      download_version: "2.3.9",
      help_url: "",
      current: row,
      pending: null,
      instances: states.map(instance),
      needs_restart: states.includes("pending_restart"),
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
    },
  ],
  platform: [],
  oracle: { mode: "thin", lib_dir: "", version: "", error: "" },
});
const browser = await chromium.launch();
const failures = [];
let passed = 0;
async function check(name, test) {
  try {
    await test();
    passed += 1;
    console.log(`PASS: ${name}`);
  } catch (error) {
    failures.push(name);
    console.error(`FAIL: ${name}\n${error.stack}`);
  }
}
async function setup(viewport) {
  const context = await browser.newContext({ viewport, locale: "zh-CN" });
  await installVisualFixtures(context);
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
  const open = () =>
    page.goto(`${base}/settings?scope=platform&section=drivers`, { waitUntil: "domcontentloaded" });
  return { context, page, errors, open };
}
try {

  const scenario = await setup({ width: 1366, height: 900 });
  let states = [];
  await scenario.context.route("**/api/v1/admin/drivers", (route) =>
    route.fulfill({ json: overview(states) }),
  );
  const hive = scenario.page.locator('[data-driver="hive-jdbc"]');
  for (const [label, list, expected] of [
    ["尚无实例上报", [], "unconfirmed"],
    ["全部离线", ["offline", "offline"], "unconfirmed"],
    ["旧代理状态未知", ["unknown"], "unconfirmed"],
    ["在线实例未安装", ["missing"], "unconfirmed"],
    ["已生效与未知并存", ["active", "unknown"], "unconfirmed"],
    ["已生效与未安装并存", ["active", "missing"], "unconfirmed"],
    ["已确认在线实例及离线实例", ["active", "offline"], "active"],
    ["所有在线实例确认生效", ["active", "active"], "active"],
    ["未知与待重启并存", ["unknown", "pending_restart"], "pending_restart"],
    ["未知与同步失败并存", ["unknown", "sync_failed"], "sync_failed"],
    ["未知与同步中并存", ["unknown", "syncing"], "syncing"],
  ]) {
    states = list;
    await scenario.open();
    await hive.waitFor();
    await check(`卡片状态：${label}`, async () => {
      assert.equal(await hive.getAttribute("data-status"), expected);
      if (expected === "unconfirmed") {
        await hive.getByText("生效待确认", { exact: true }).waitFor();
        await hive.getByText(/尚未收到所有在线实例已加载该版本的确认/).waitFor();
      }
      assert.equal(
        await scenario.page.locator('[data-driver="doris"]').getAttribute("data-status"),
        "builtin",
      );
    });
  }
  await check("状态切换没有未处理异常", () => assert.deepEqual(scenario.errors, []));
  await scenario.context.close();


  for (const [label, viewport] of [
    ["桌面", { width: 1366, height: 900 }],
    ["手机", { width: 390, height: 844 }],
  ]) {
    const scenario = await setup(viewport);
    await scenario.context.route("**/api/v1/admin/drivers", (route) =>
      route.fulfill({ json: overview(["active"]) }),
    );
    let calls = 0,
      release,
      fail = true;
    const gate = new Promise((resolve) => (release = resolve));
    await scenario.context.route(
      "**/api/v1/admin/drivers/jdbc/regression-driver/file",
      async (route) => {
        calls += 1;
        if (fail) {
          await gate;
          await route.fulfill({
            status: 500,
            json: { error: { code: "MOCK_TEST_ERROR", message: "MOCK_FILE_DOWNLOAD_FAILED" } },
          });
        } else {
          await route.fulfill({
            contentType: "application/java-archive",
            headers: { "Content-Disposition": "attachment; filename=hive-export.jar" },
            body: "PK mock jar",
          });
        }
      },
    );
    await scenario.open();
    const card = scenario.page.locator('[data-driver="hive-jdbc"]');
    const button = card.getByRole("button", { name: "下载到本地" });
    await card.waitFor();
    const fileRequest = (request) => request.url().endsWith("/regression-driver/file");
    const request = scenario.page.waitForRequest(fileRequest);
    await button.click();
    await request;
    await check(`${label}文件下载请求期间禁用按钮并显示进度`, async () => {
      await button.locator('[data-slot="spinner"]').waitFor({ timeout: 3000 });
      assert.equal(await button.isDisabled(), true);
    });
    const duplicate = scenario.page.waitForRequest(fileRequest, { timeout: 400 }).catch(() => null);
    await button.evaluate((element) => element.click());
    await check(`${label}文件下载防止重复请求`, async () => {
      assert.equal((await duplicate) === null, true, "pending期间不应产生第二次请求");
      assert.equal(calls, 1);
    });
    const response = scenario.page.waitForResponse((response) =>
      response.url().endsWith("/regression-driver/file"),
    );
    release();
    await response;
    await check(`${label}文件下载500显示提示且按钮恢复，无未处理异常`, async () => {
      await scenario.page
        .locator("[data-sonner-toast]")
        .getByText("MOCK_FILE_DOWNLOAD_FAILED", { exact: true })
        .waitFor({ timeout: 3000 });
      assert.equal(await button.isEnabled(), true);
      assert.equal(await button.locator('[data-slot="spinner"]').count(), 0);
      assert.deepEqual(scenario.errors, []);
      await card.getByText(row.filename, { exact: true }).waitFor();
    });
    fail = false;
    await check(`${label}失败后能重试成功并保留服务端文件名`, async () => {
      const [download] = await Promise.all([
        scenario.page.waitForEvent("download"),
        button.click(),
      ]);
      assert.equal(download.suggestedFilename(), "hive-export.jar");
      assert.equal(await download.failure(), null);
      assert.equal(calls, 2);
      assert.deepEqual(scenario.errors, []);
    });
    await scenario.context.close();
  }
  console.log(`drivers-regression: ${passed} passed, ${failures.length} failed`);
  if (failures.length) process.exitCode = 1;
} finally {
  await browser.close();
}
