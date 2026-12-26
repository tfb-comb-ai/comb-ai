






import assert from "node:assert/strict";
import { chromium } from "playwright";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const LIVE = "c".repeat(40);
const summary = (id, status) => ({
  id,
  commit: LIVE,
  kind: "deploy",
  status,
  phase: status === "succeeded" ? "done" : "compile",
  error: "",
  created_by: "zhang.san",
  created_at: "2026-10-18T01:00:00Z",
  started_at: null,
  finished_at: null,
  approved_by: null,
});
const environment = (id, name, extra = {}) => ({
  id,
  name,
  auto_deploy: name === "production",
  connections: {},
  uploads: {},
  row_policies: {},
  deployed_commit: LIVE,
  deployment: summary(`dep-${name}`, "succeeded"),
  active: null,
  refresh_cron: null,
  approvers: [],
  separate_author: false,
  pending: null,
  revision: 1,
  inherit: true,
  ...extra,
});
const calls = [];

const browser = await chromium.launch();
try {
  const context = await browser.newContext({
    locale: "zh-CN",
    viewport: { width: 1440, height: 900 },
  });
  await installVisualFixtures(context);
  const errors = [];
  await context.route(
    /\/api\/v1\/spaces\/[^/]+\/code\/(environments|deployments).*/,
    async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname.replace(/^.*\/code/, "");
      const method = request.method();
      if (method !== "GET") {
        calls.push({ method, path, body: request.postData() ? request.postDataJSON() : null });
        if (method === "DELETE") return route.fulfill({ status: 204, body: "" });
        if (path === "/environments")
          return route.fulfill({ status: 201, json: environment("env-new", "staging") });
        return route.fulfill({ status: 202, json: { ...summary("dep-new", "queued"), log: [] } });
      }
      if (path === "/environments")
        return route.fulfill({
          json: [environment("env-prod", "production"), environment("env-test", "test")],
        });
      if (path.endsWith("/deployments"))
        return route.fulfill({ json: [summary(`dep-${path.split("/")[2]}`, "succeeded")] });
      return route.fulfill({ json: { ...summary("dep", "succeeded"), log: [] } });
    },
  );
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  const headers = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/v1/"))
      headers.push(request.headers()["x-shuzi-environment"] ?? null);
  });
  await page.goto(`${base}/code`, { waitUntil: "networkidle" });
  await page.getByRole("tab", { name: "部署", exact: true }).click();
  const test = page.getByRole("region", { name: "test", exact: true });
  await test.getByText("test 环境").waitFor();
  await test.getByText("继承生产").waitFor();


  await page.getByRole("button", { name: "添加环境", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("环境名").fill("staging");
  await dialog.getByRole("switch").click();
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByText("环境已添加").waitFor();
  assert.deepEqual(calls.at(-1), {
    method: "POST",
    path: "/environments",
    body: { name: "staging", inherit: false },
  });


  await test.getByRole("button", { name: "部署主线", exact: true }).click();
  await page.getByText("部署已排队").waitFor();
  assert.deepEqual(calls.at(-1), {
    method: "POST",
    path: "/environments/test/deployments",
    body: { kind: "deploy" },
  });


  const production = page.getByRole("region", { name: "生产环境", exact: true });
  assert.equal(await production.getByRole("button", { name: "删除环境" }).count(), 0);
  await test.getByRole("button", { name: "删除环境", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "删除环境" }).click();
  await page.getByText("环境已删除").waitFor();
  assert.deepEqual(calls.at(-1), { method: "DELETE", path: "/environments/test", body: null });


  assert.ok(headers.every((value) => value === null));
  headers.length = 0;
  await test.getByRole("button", { name: "在此环境中查看", exact: true }).click();
  await page.waitForURL(`${base}/`);
  await page.getByText(/正在查看「.+」的 test 环境/).waitFor();
  await page.waitForLoadState("networkidle");
  assert.ok(headers.length > 0 && headers.every((value) => value === "env-test"), headers);
  headers.length = 0;
  await page.getByRole("button", { name: "回到生产", exact: true }).click();
  await page.waitForLoadState("networkidle");
  assert.equal(await page.getByText(/正在查看「/).count(), 0);
  assert.ok(headers.length > 0 && headers.every((value) => value === null), headers);
  assert.deepEqual(errors, []);
  console.log(
    "code-environments-smoke: PASS（环境逐个列出、加环境、部署到测试环境、删环境、在测试环境里看与回到生产）",
  );
} finally {
  await browser.close();
}
