







import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const shots = process.env.SHOT_DIR;
if (shots) mkdirSync(shots, { recursive: true });

const OPEN = {
  postgresql: "PostgreSQL",
  mysql: "MySQL",
  oracle: "Oracle",
  sqlserver: "SQL Server",
  clickhouse: "ClickHouse",
  hive: "Hive",
  spark: "Spark",
};
const PAID = { impala: "Impala", doris: "Doris" };

const DEFAULTS = {
  postgresql: [5432, ""],
  mysql: [3306, "charset=utf8mb4"],
  oracle: [1521, ""],
  sqlserver: [1433, "charset=UTF-8"],
  clickhouse: [8123, ""],
  hive: [10000, "auth_mechanism=PLAIN"],
  spark: [10000, "auth_mechanism=PLAIN"],
  impala: [21050, "auth_mechanism=NOSASL"],
  doris: [9030, "charset=utf8mb4"],
  tidb: [4000, "charset=utf8mb4"],
  duckdb: [null, ""],
};
const NEVER = { tidb: "TiDB", duckdb: "DuckDB" };
const kinds = Object.entries({ ...OPEN, ...PAID, ...NEVER }).map(([kind, label]) => ({
  kind,
  label,
  category: "olap",
  category_label: "数据库",
  available: true,
  driver: kind,
  dsn_example: `${kind}://u:p@h/db`,
  default_port: DEFAULTS[kind][0],
  default_params: DEFAULTS[kind][1],
  supports_direct_query: !(kind in NEVER),
  direct_query_feature: kind in PAID ? "warehouse_direct" : "",
}));
const licenses = {
  community: { edition: "community", state: "community", features: [] },
  licensed: { edition: "enterprise", state: "valid", features: ["warehouse_direct"] },
};


const inView = (locator) =>
  locator.evaluate(
    (node) =>
      new Promise((resolve) => {
        new IntersectionObserver(([entry], observer) => {
          observer.disconnect();
          resolve(entry.intersectionRatio > 0.99);
        }).observe(node);
      }),
  );

const browser = await chromium.launch({ args: ["--no-sandbox"] });
try {
  for (const [edition, license] of Object.entries(licenses)) {
    const context = await browser.newContext({
      viewport: { width: 1366, height: 900 },
      locale: "zh-CN",
    });
    await installVisualFixtures(context);
    await context.route("**/api/v1/license", (route) => route.fulfill({ json: license }));
    await context.route("**/api/v1/connections", (route) => route.fulfill({ json: [] }));
    await context.route("**/api/v1/connections/kinds", (route) => route.fulfill({ json: kinds }));
    await context.route("**/api/v1/credentials", (route) => route.fulfill({ json: [] }));
    const page = await context.newPage();
    page.setDefaultTimeout(60_000);
    await page.goto(`${base}/admin/connections?scope=platform`, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "新建数据源" }).first().click();
    const dialog = page.getByRole("dialog");
    const direct = dialog.locator("#c-direct");
    const note = dialog.getByText("需要商业版的「数仓直连」功能");
    const pick = async (label) => {
      await dialog.locator("#c-kind").click();
      await page.getByRole("option", { name: label, exact: true }).click();
    };
    const filled = async (port, extra, why) => {
      assert.equal(await dialog.locator("#c-port").inputValue(), String(port), `${why}：端口`);
      assert.equal(await dialog.locator("#c-extra").inputValue(), extra, `${why}：连接参数`);
    };
    for (const [kind, label] of Object.entries(OPEN)) {
      await pick(label);
      await direct.waitFor();
      await filled(...DEFAULTS[kind], `换成 ${label}`);
      assert.equal(await note.count(), 0, `${label} 不该出现版本说明`);
    }
    await pick("Hive");
    await direct.click();
    assert.equal(await direct.getAttribute("data-state"), "checked");
    await direct.scrollIntoViewIfNeeded();
    if (shots) await page.screenshot({ path: `${shots}/${edition}-hive.png` });
    await pick("Impala");
    await filled(...DEFAULTS.impala, "从 Hive 换成 Impala");
    if (edition === "community") {
      await note.waitFor();
      const said = await note.textContent();
      for (const label of Object.values(OPEN)) assert.ok(said.includes(label), `没写 ${label}`);
      assert.equal(await direct.count(), 0, "社区版换成 Impala 后开关要跟着关掉、不再显示");
    } else {
      await direct.waitFor();
      assert.equal(await note.count(), 0);
    }

    const shown = edition === "community" ? note : direct;
    await shown.scrollIntoViewIfNeeded();
    assert.ok(await inView(shown), "直连这一块要在截图里");
    if (shots) await page.screenshot({ path: `${shots}/${edition}-impala.png` });
    await pick("DuckDB");
    await pick("Impala");
    await filled(...DEFAULTS.impala, "从文件型换回 Impala");
    await dialog.locator("#c-port").fill("12345");
    await dialog.locator("#c-extra").fill("auth_mechanism=LDAP");
    await pick("Hive");
    await filled(12345, "auth_mechanism=LDAP", "手改过的要留着");
    await pick("TiDB");
    assert.equal(await direct.count(), 0);
    assert.equal(await note.count(), 0, "哪个版本都不能直连的类型，不说要商业版");
    await context.close();
    console.log(`${edition} 通过`);
  }
} finally {
  await browser.close();
}
