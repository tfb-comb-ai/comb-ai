
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const SHA = "93d621413448413cf8e39ef1b79e9b27ec60b6aaef6bfd92b08bc8e7082d457f";
const JAR = `hive-jdbc__${SHA}.jar`;

const driverRow = (over = {}) => ({
  id: "row-1",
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
  created_at: new Date().toISOString(),
  created_by: "admin",
  path: `/runtime/jars/${JAR}`,
  ...over,
});

function store() {
  const state = { current: null, pending: null, loaded: { cube: "", worker: "" }, calls: [] };
  const instances = (driver) =>
    [
      ["local:cube", "cube", state.loaded.cube],
      ["local:cube-refresh-worker", "cube-refresh-worker", state.loaded.worker],
    ].map(([instance, service, loaded]) => {
      let stateName = "missing";
      if (driver === "hive-jdbc" && state.current)
        stateName = loaded ? "active" : "pending_restart";
      return { instance, node: "local", service, state: stateName, loaded, message: "" };
    });
  const overview = () => {
    const hive = instances("hive-jdbc");
    return {
      jar_dir: "/runtime/jars",
      jdbc: [
        {
          id: "hive-jdbc",
          label: "Apache Hive JDBC",
          kinds: ["hive", "spark", "impala"],
          driver_class: "org.apache.hive.jdbc.HiveDriver",
          builtin: false,
          downloadable: true,
          download_url:
            "https://repo1.maven.org/maven2/org/apache/hive/hive-jdbc/2.3.9/hive-jdbc-2.3.9-standalone.jar",
          download_version: "2.3.9",
          help_url: "https://repo1.maven.org/maven2/org/apache/hive/hive-jdbc/",
          current: state.current,
          pending: state.pending,
          instances: hive,
          needs_restart: hive.some((item) => item.state === "pending_restart"),
        },
        {
          id: "impala-jdbc",
          label: "Cloudera Impala JDBC",
          kinds: ["impala"],
          driver_class: "com.cloudera.impala.jdbc.Driver",
          builtin: false,
          downloadable: false,
          download_url: "",
          download_version: "",
          help_url: "https://www.cloudera.com/downloads/connectors/impala/jdbc.html",
          current: null,
          pending: null,
          instances: instances("impala-jdbc"),
          needs_restart: false,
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
      platform: [
        {
          kind: "mysql",
          label: "MySQL / MariaDB",
          dialect: "mysql+pymysql",
          module: "pymysql",
          package: "PyMySQL",
          version: "1.2.0",
          path: "/app/.venv/lib/python3.12/site-packages/pymysql",
          installed: true,
          error: "",
        },
        {
          kind: "oracle",
          label: "Oracle",
          dialect: "oracle+oracledb",
          module: "oracledb",
          package: "oracledb",
          version: "4.0.2",
          path: "/app/.venv/lib/python3.12/site-packages/oracledb",
          installed: true,
          error: "",
        },
        {
          kind: "sqlserver",
          label: "SQL Server",
          dialect: "mssql+pymssql",
          module: "",
          package: "",
          version: "",
          path: "",
          installed: false,
          error: "No module named 'pymssql'",
        },
      ],
      oracle: { mode: "thin", lib_dir: "", version: "", error: "" },
    };
  };
  return { state, overview };
}

const browser = await chromium.launch();
try {
  const context = await browser.newContext({
    viewport: { width: 1366, height: 900 },
    locale: "zh-CN",
  });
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
  const { state, overview } = store();
  await context.route("**/api/v1/admin/drivers", (route) => route.fulfill({ json: overview() }));
  await context.route("**/api/v1/admin/drivers/jdbc/hive-jdbc/download", async (route) => {
    state.calls.push("download");
    state.pending = driverRow({
      id: "row-dl",
      status: "downloading",
      active: false,
      sha256: null,
      path: "",
    });

    setTimeout(() => {
      state.pending = {
        ...state.pending,
        status: "failed",
        error:
          "主机 repo1.maven.org 未命中站点规则：在 系统设置 → 出站访问 放行 repo1.maven.org 后重试",
      };
    }, 1500);
    await route.fulfill({ status: 202, json: state.pending });
  });
  await context.route("**/api/v1/admin/drivers/jdbc", async (route) => {
    const body = route.request().postDataBuffer();
    assert.ok(body && body.includes(Buffer.from("hive-jdbc-2.3.9-standalone.jar")), "上传要带文件");
    state.calls.push("upload");
    state.pending = null;
    state.current = driverRow();
    await route.fulfill({ status: 201, json: state.current });
  });
  await context.route("**/api/v1/admin/drivers/jdbc/row-1", async (route) => {
    assert.equal(route.request().method(), "DELETE");
    state.calls.push("delete");
    const removed = state.current;
    state.current = null;
    state.loaded = { cube: "", worker: "" };
    await route.fulfill({ json: removed });
  });
  await context.route("**/api/v1/admin/semantic-server/restart", async (route) => {
    assert.deepEqual(route.request().postDataJSON(), { services: ["cube-refresh-worker"] });
    state.calls.push("restart-workers");
    state.loaded.worker = JAR;
    await route.fulfill({ json: { generations: { "cube-refresh-worker": 2 } } });
  });
  await context.route("**/api/v1/admin/semantic-server/rolling-restart", async (route) => {
    state.calls.push("rolling");
    setTimeout(() => (state.loaded.cube = JAR), 800);
    await route.fulfill({ json: { id: "job-1", kind: "restart", status: "running" } });
  });

  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${base}/settings?scope=platform&section=drivers`, {
    waitUntil: "domcontentloaded",
  });
  const content = page.locator('[data-slot="settings-content"]');
  await content.getByRole("heading", { name: "驱动", exact: true }).waitFor();
  const hive = content.locator('[data-driver="hive-jdbc"]');
  await hive.waitFor();
  assert.equal(await hive.getAttribute("data-status"), "missing");
  assert.equal(
    await content.locator('[data-driver="doris"]').getAttribute("data-status"),
    "builtin",
  );
  await content
    .locator('[data-driver="impala-jdbc"]')
    .getByRole("link", { name: "官方下载页" })
    .waitFor();


  const platform = content.getByTestId("platform-drivers");
  await platform
    .locator('[data-kind="mysql"]')
    .getByRole("cell", { name: "PyMySQL · pymysql" })
    .waitFor();
  await platform
    .locator('[data-kind="sqlserver"]')
    .getByText("No module named 'pymssql'")
    .waitFor();
  await content.getByTestId("oracle-client").getByText("thin 模式（无需客户端）").waitFor();


  await hive.getByRole("button", { name: "一键下载 2.3.9" }).click();
  await hive.getByText("正在从官方仓库下载 2.3.9…").waitFor();
  await hive
    .getByRole("alert")
    .getByText(/repo1\.maven\.org/)
    .waitFor();
  await hive.getByRole("link", { name: "手动从官方地址下载，再上传" }).waitFor();
  assert.equal(await hive.getAttribute("data-status"), "failed");


  await content.getByTestId("driver-upload-hive-jdbc").setInputFiles({
    name: "hive-jdbc-2.3.9-standalone.jar",
    mimeType: "application/java-archive",
    buffer: Buffer.from("PK fake jar"),
  });
  await hive.getByTestId("driver-path").getByText(`/runtime/jars/${JAR}`).waitFor();
  await hive.locator('[data-instance="local:cube"][data-state="pending_restart"]').waitFor();
  await hive.getByRole("button", { name: "滚动重启" }).click();
  await hive.locator('[data-instance="local:cube"][data-state="active"]').waitFor();
  await hive.locator('[data-instance="local:cube-refresh-worker"][data-state="active"]').waitFor();
  await page.waitForFunction(
    () =>
      document.querySelector('[data-driver="hive-jdbc"]')?.getAttribute("data-status") === "active",
  );


  await hive.getByRole("button", { name: "删除" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "删除" }).click();
  await page.waitForFunction(
    () =>
      document.querySelector('[data-driver="hive-jdbc"]')?.getAttribute("data-status") ===
      "missing",
  );

  assert.deepEqual(state.calls, ["download", "upload", "restart-workers", "rolling", "delete"]);
  assert.deepEqual(errors, []);
  await context.close();
  console.log(
    "drivers-smoke: PASS（直连驱动卡片与内置驱动、平台驱动与 Oracle 模式、一键下载失败给官方地址、上传后显示路径、待重启实例一键生效（含刷新进程）、删除）",
  );
} finally {
  await browser.close();
}
