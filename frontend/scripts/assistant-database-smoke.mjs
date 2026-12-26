







import assert from "node:assert/strict";
import { chromium } from "playwright";

import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const until = async (check, what) => {
  const end = Date.now() + 15_000;
  for (;;) {
    const found = check();
    if (found) return found;
    if (Date.now() > end) throw new Error(`等不到：${what}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
};
const TABLES = [
  { name: "session", rows: 4 },
  { name: "message", rows: 19 },
];
const EMPTY_URL = "postgresql://u:p@db-empty:5432/assistant";
const FULL_URL = "postgresql://u:p@db-full:5432/assistant";
const BAD_URL = "postgresql://u:p@db-bad:5432/assistant";

let status = {
  kind: "system",
  label: "postgresql+psycopg://shuzi:***@pg:5432/shuzi",
  schema_version: "0006_connection",
  tables: TABLES,
  migrated_at: null,
  last_error: null,
  secret_key_configured: true,
  migrating: false,
};
const calls = [];
let forbidden = false;

const handle = async (route) => {
  const request = route.request();
  const path = new URL(request.url()).pathname.replace("/api/v1/assistant/admin/database", "");
  const method = request.method();
  const body = method === "GET" ? null : request.postDataJSON();
  if (forbidden)
    return route.fulfill({
      status: 403,
      json: { error: { code: "FORBIDDEN", message: "只有平台管理员能管理助手的数据库" } },
    });
  if (path === "" && method === "GET") return route.fulfill({ json: status });
  if (path === "/test") {
    calls.push(["test", body.url]);
    if (body.url === BAD_URL)
      return route.fulfill({
        json: {
          ok: false,
          server_version: "",
          schema_state: "absent",
          tables: [],
          message: "账号或口令不正确",
        },
      });
    const full = body.url === FULL_URL;
    return route.fulfill({
      json: {
        ok: true,
        server_version: "PostgreSQL 16.3",
        schema_state: full ? "has_data" : "empty",
        tables: full ? [{ name: "session", rows: 2 }] : [],
        message: "",
      },
    });
  }
  if (path === "/migrate") {
    calls.push(["migrate", body.url, body.overwrite]);
    if (body.url === FULL_URL && !body.overwrite)
      return route.fulfill({
        status: 409,
        json: {
          error: { code: "TARGET_NOT_EMPTY", message: "目标库里已有助手数据（会话 2 个）。" },
        },
      });
    status = {
      ...status,
      kind: "external",
      label: "postgresql+psycopg://u:***@db:5432/assistant",
      migrated_at: new Date().toISOString(),
    };
    return route.fulfill({
      json: {
        kind: "external",
        label: status.label,
        tables: TABLES,
        migrated_at: status.migrated_at,
      },
    });
  }
  if (path === "/reset") {
    calls.push(["reset", body.overwrite]);
    if (!body.overwrite)
      return route.fulfill({
        status: 409,
        json: { error: { code: "TARGET_NOT_EMPTY", message: "系统库里还有旧数据（会话 4 个）。" } },
      });
    status = { ...status, kind: "system", label: "postgresql+psycopg://shuzi:***@pg:5432/shuzi" };
    return route.fulfill({
      json: {
        kind: "system",
        label: "系统数据库",
        tables: TABLES,
        migrated_at: new Date().toISOString(),
      },
    });
  }
  return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: path } } });
};

const launch = { args: [] };
if (process.env.SHOT_CHROME) {
  launch.executablePath = process.env.SHOT_CHROME;
  launch.args = ["--no-sandbox", "--disable-gpu"];
}
const browser = await chromium.launch(launch);
const problems = [];
const open = async () => {
  const context = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
  await installVisualFixtures(context);
  await context.route("**/api/v1/admin/ai-providers", (route) => route.fulfill({ json: [] }));
  await context.route("**/api/v1/admin/ai-settings", (route) =>
    route.fulfill({ json: { default_model_id: null, daily_token_quota: null } }),
  );
  await context.route("**/api/v1/assistant/admin/database**", handle);
  const page = await context.newPage();
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && problems.push(`console: ${m.text()}`));
  await page.goto(`${base}/settings/ai-provider`, {
    waitUntil: "domcontentloaded",
    timeout: 180_000,
  });
  await page.getByRole("tab", { name: /^(数据库|Database)$/ }).click({ timeout: 120_000 });
  return page;
};
const dialogButton = (page, name) => page.getByRole("button", { name }).last();

let page = await open();
const current = page.locator('[data-slot="database-current"]');
await current.waitFor();
assert.equal(await current.getAttribute("data-kind"), "system");
await page.getByText(/系统数据库（默认）|System database \(default\)/).waitFor();
await page.getByText(/pg:5432\/shuzi/).waitFor();
assert.equal(await page.getByText("s3cret").count(), 0);
await page.getByText(/各表数据量|Rows per table/).click();
await page.locator('[data-slot="database-tables"]').getByText("message").waitFor();


const test = page.getByRole("button", { name: /^(测试连接|Test connection)$/ });
const migrate = page.getByRole("button", { name: /^(迁移并切换|Migrate and switch)$/ });
assert.equal(await test.isDisabled(), true);
assert.equal(await migrate.isDisabled(), true);


const urlInput = page.getByLabel(/^(目标数据库地址|Target database address)$/);
const result = page.locator('[data-slot="database-test-result"]');
await urlInput.fill(BAD_URL);
await test.click();
await result.getByText(/连接失败：账号或口令不正确|Connection failed: 账号或口令不正确/).waitFor();
await urlInput.fill(EMPTY_URL);
assert.equal(await result.count(), 0, "地址变了，旧的测试结论要清掉");
await test.click();
await result.getByText(/PostgreSQL 16\.3/).waitFor();
await result.getByText(/没有数据，可以直接迁移|no data; you can migrate right away/).waitFor();
await urlInput.fill(FULL_URL);
await test.click();
await result
  .getByText(/已有助手数据（会话 2 个）|already has assistant data \(2 conversations\)/)
  .waitFor();


await migrate.click();
await dialogButton(page, /^(迁移并切换|Migrate and switch)$/).click();
await dialogButton(page, /^(覆盖并迁移|Overwrite and migrate)$/).click();
await until(() => calls.filter((c) => c[0] === "migrate").length === 2, "两次迁移请求");
assert.deepEqual(
  calls.filter((c) => c[0] === "migrate"),
  [
    ["migrate", FULL_URL, false],
    ["migrate", FULL_URL, true],
  ],
);
await page.getByText(/已迁移并切换到新的数据库|Migrated and switched/).waitFor();
await until(async () => true, "状态刷新");
await page.locator('[data-slot="database-current"][data-kind="external"]').waitFor();
await page.getByText(/db:5432\/assistant/).waitFor();
assert.equal(await urlInput.inputValue(), "", "成功后清掉输入框里的地址");


await page
  .getByRole("button", { name: /^(恢复为系统数据库|Restore the system database)$/ })
  .click();
await dialogButton(page, /^(恢复为系统数据库|Restore the system database)$/).click();
await dialogButton(page, /^(覆盖并迁移|Overwrite and migrate)$/).click();
await until(() => calls.filter((c) => c[0] === "reset").length === 2, "两次恢复请求");
assert.deepEqual(
  calls.filter((c) => c[0] === "reset"),
  [
    ["reset", false],
    ["reset", true],
  ],
);
await page.locator('[data-slot="database-current"][data-kind="system"]').waitFor();


status = { ...status, last_error: "迁移失败：目标库拒绝写入某些行（违反约束），已回滚" };
await page.reload({ waitUntil: "domcontentloaded" });
await page.getByRole("tab", { name: /^(数据库|Database)$/ }).click({ timeout: 120_000 });
await page
  .locator('[data-slot="database-last-error"]')
  .getByText(/违反约束/)
  .waitFor();


status = { ...status, last_error: null, secret_key_configured: false };
await page.reload({ waitUntil: "domcontentloaded" });
await page.getByRole("tab", { name: /^(数据库|Database)$/ }).click({ timeout: 120_000 });
await page.locator('[data-slot="database-secret-missing"]').waitFor();
await page.getByLabel(/^(目标数据库地址|Target database address)$/).fill(EMPTY_URL);
assert.equal(
  await page.getByRole("button", { name: /^(迁移并切换|Migrate and switch)$/ }).isDisabled(),
  true,
);


forbidden = true;
await page.reload({ waitUntil: "domcontentloaded" });
await page.getByRole("tab", { name: /^(数据库|Database)$/ }).click({ timeout: 120_000 });
await page.getByText("只有平台管理员能管理助手的数据库").waitFor();

await browser.close();
const blocking = problems.filter((p) => !/Failed to load resource|favicon|403|404/i.test(p));
assert.deepEqual(blocking, [], `页面有报错:\n${blocking.join("\n")}`);
console.log("✅ assistant-database-smoke 通过");
